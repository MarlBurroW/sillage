import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { openDatabase, projects, runMigrations, users } from '@sillage/db'
import { reviewPullRequestBodySchema } from '@sillage/protocol'
import { DomainError } from '../src/errors.js'
import { PullRequestInbox } from '../src/pull-requests/inbox.js'

const HEAD = 'a'.repeat(40)
const NEXT = 'b'.repeat(40)
const ref = { owner: 'acme', name: 'nimbus', number: 42 }

const pull = (over: Record<string, unknown> = {}) => ({
  number: 42, title: 'Limit sign-in attempts', url: 'https://github.com/acme/nimbus/pull/42', isDraft: false,
  createdAt: '2026-12-20T10:00:00Z', updatedAt: '2026-12-21T10:00:00Z', additions: 12, deletions: 3, changedFiles: 2,
  baseRefName: 'main', headRefName: 'auth/throttle', headRefOid: HEAD, mergeable: 'MERGEABLE', reviewDecision: 'REVIEW_REQUIRED',
  viewerDidAuthor: false, author: { login: 'camille' }, repository: { nameWithOwner: 'acme/nimbus' }, comments: { totalCount: 1 },
  statusCheckRollup: { state: 'SUCCESS' }, reviewRequests: { nodes: [{ requestedReviewer: { __typename: 'User', login: 'Me' } }] },
  viewerLatestReview: null, ...over,
})

type Handler = (call: { method: string; path: string; body: Record<string, unknown> }) => Response | object
interface Call { method: string; path: string; body: Record<string, unknown> }

function fixture(t: TestContext, handler: Handler, token: string | null = 'fixture-token') {
  const root = mkdtempSync(join(tmpdir(), 'sillage-pulls-'))
  const file = join(root, 'db.sqlite')
  const { db, sqlite } = openDatabase(file)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => { sqlite.close(); rmSync(root, { recursive: true, force: true }) })
  for (const id of ['me', 'other']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: 'x', createdAt: 1 }).run()
  const project = (id: string, repo: string | null, ownerId = 'me', visibility: 'private' | 'shared' = 'private') => {
    const workspacePath = join(root, id)
    mkdirSync(workspacePath)
    execFileSync('git', ['init', '-q'], { cwd: workspacePath })
    if (repo) execFileSync('git', ['remote', 'add', 'origin', `https://github.com/${repo}.git`], { cwd: workspacePath })
    db.insert(projects).values({ id, name: id, slug: id, ownerId, workspacePath, visibility, createdAt: Date.now(), updatedAt: Date.now() } as typeof projects.$inferInsert).run()
  }
  const calls: Call[] = []
  let now = 1_000_000
  const inbox = new PullRequestInbox(db, { resolve: () => (token ? { token } : null) } as never, {
    now: () => now, mergeDelayMs: 0,
    fetcher: async (url, init) => {
      const call = { method: init!.method!, path: new URL(url).pathname, body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {} }
      calls.push(call)
      const answer = handler(call)
      return answer instanceof Response ? answer : Response.json(answer)
    },
  })
  return { inbox, project, calls, advance: (ms: number) => { now += ms } }
}

const lists = (requested: unknown[] = [], reviewed: unknown[] = [], mine: unknown[] = []) =>
  ({ data: { viewer: { login: 'me' }, requested: { nodes: requested }, reviewed: { nodes: reviewed }, mine: { nodes: mine } } })
const code = (expected: string) => (error: unknown) => error instanceof DomainError && error.code === expected

test('what awaits a review: asked by name, through a team, or changed since one\'s own review', async (t) => {
  const team = { nodes: [{ requestedReviewer: { __typename: 'Team' } }] }
  const none = { nodes: [] }
  const reviewed = (state: string, oid: string) => ({ reviewRequests: none, viewerLatestReview: { state, commit: { oid } } })
  const { inbox, project } = fixture(t, () => lists(
    // The last one was answered seconds ago: the search still returns it, its own fields do not.
    [pull(), pull({ number: 2, reviewRequests: team, repository: { nameWithOwner: 'other/repo' } }), pull({ number: 3, ...reviewed('APPROVED', HEAD) })],
    [pull(), pull({ number: 4, ...reviewed('CHANGES_REQUESTED', NEXT) }), pull({ number: 5, ...reviewed('COMMENTED', HEAD) }),
      pull({ number: 6, ...reviewed('APPROVED', NEXT) }), { number: 7 }, null],
    [pull({ number: 8, viewerDidAuthor: true, author: { login: 'me' }, mergeable: 'CONFLICTING', reviewDecision: 'APPROVED', statusCheckRollup: null })],
  ))
  project('nimbus', 'Acme/Nimbus')
  project('notes', null)
  const result = await inbox.inbox('me')
  assert.deepEqual(result.toReview.map(({ number, reason, projectId }) => [number, reason, projectId]),
    [[42, 'requested', 'nimbus'], [2, 'team', null], [4, 'newCommits', 'nimbus']])
  assert.deepEqual(result.projects, ['nimbus'])
  const [mine] = result.mine
  assert.deepEqual([mine!.mine, mine!.conflict, mine!.decision, mine!.checks, mine!.reason], [true, true, 'approved', 'none', null])
})

test('lists are shared for a moment, reread on demand and after a failure', async (t) => {
  let broken = true
  const { inbox, calls, advance } = fixture(t, () => (broken ? new Response('{}', { status: 502 }) : lists([pull()])))
  await assert.rejects(inbox.inbox('me'), code('pull_requests_unreachable'))
  broken = false
  await Promise.all([inbox.inbox('me'), inbox.inbox('me')])
  assert.equal(calls.length, 2)
  inbox.forget('me')
  await inbox.inbox('me')
  assert.equal(calls.length, 3)
  advance(31_000)
  await inbox.inbox('me')
  assert.equal(calls.length, 4)
})

test('without a token GitHub is never called', async (t) => {
  const { inbox, project, calls } = fixture(t, () => assert.fail('called'), null)
  project('nimbus', 'acme/nimbus')
  assert.deepEqual(await inbox.inbox('me'), { connected: false, hiddenBySso: false, toReview: [], mine: [], projects: ['nimbus'] })
  assert.equal((await inbox.open('me', 'nimbus')).repo, 'acme/nimbus')
  await assert.rejects(inbox.comment('me', ref, { body: 'Hi' }), code('pull_requests_no_token'))
  assert.equal(calls.length, 0)
})

test('open pull requests: readable projects only, and one unreadable repository does not hide the others', async (t) => {
  const { inbox, project, calls } = fixture(t, ({ body }) => {
    const variables = body.variables as Record<string, string>
    const data: Record<string, unknown> = { viewer: { login: 'me' } }
    for (let i = 0; variables[`o${i}`]; i++) {
      const repo = `${variables[`o${i}`]}/${variables[`n${i}`]}`
      data[`r${i}`] = repo === 'acme/secret' ? null
        : { pullRequests: { totalCount: repo === 'acme/busy' ? 80 : 1, nodes: [pull({ repository: { nameWithOwner: repo } })] } }
    }
    return Response.json({ data, errors: [{ type: 'NOT_FOUND', path: ['r3'] }] }, { headers: { 'x-github-sso': 'partial-results; organizations=1' } })
  })
  for (const name of ['nimbus', 'busy', 'secret', 'a', 'b', 'c']) project(name, `acme/${name}`)
  project('twin', 'acme/nimbus')
  project('private', 'acme/private', 'other')
  project('shared', 'acme/shared', 'other', 'shared')
  const all = await inbox.open('me')
  assert.equal(calls.length, 2, 'seven repositories in batches of five')
  assert.deepEqual(all.unreadable, ['acme/secret'])
  assert.deepEqual(all.truncated, ['acme/busy'])
  assert.equal(all.hiddenBySso, true)
  assert.deepEqual(all.pulls.map(({ projectId }) => projectId).sort(), ['a', 'b', 'busy', 'c', 'nimbus', 'shared'])
  assert.deepEqual((await inbox.open('me', 'nimbus')).pulls.map(({ repo }) => repo), ['acme/nimbus'])
  await assert.rejects(inbox.open('me', 'private'))
})

const page = (nodes: unknown[], more = false) => ({ pageInfo: { hasPreviousPage: more }, nodes })

test('a pull request in full: one timeline, hidden comments left out, unsafe check links dropped', async (t) => {
  const by = { login: 'yanis' }
  const { inbox } = fixture(t, () => ({ data: { viewer: { login: 'me' }, repository: { viewerPermission: 'WRITE', pullRequest: {
    ...pull(), state: 'OPEN', authorAssociation: 'CONTRIBUTOR', body: 'Why\n<!-- template -->',
    reviews: page([
      { id: 'r1', state: 'COMMENTED', body: '', submittedAt: '2026-12-21T09:00:00Z', url: 'u', author: by },
      { id: 'r2', state: 'APPROVED', body: '', submittedAt: '2026-12-21T12:00:00Z', url: 'u', author: by },
      { id: 'r3', state: 'PENDING', body: 'not sent', submittedAt: null, url: 'u', author: { login: 'me' } },
    ], true),
    discussion: page([{ id: 'c1', body: 'Nice', createdAt: '2026-12-21T11:00:00Z', url: 'u', author: null }]),
    reviewThreads: page([{ id: 't1', isResolved: false, path: 'a.ts', line: 3, diffSide: 'LEFT', comments: { nodes: [
      { id: 'x', fullDatabaseId: '987', body: 'Why?', createdAt: '2026-12-21T10:00:00Z', url: 'u', author: by }] } }]),
    statusCheckRollup: { state: 'FAILURE', contexts: { nodes: [
      { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'TIMED_OUT', detailsUrl: 'https://ci.example.org/1' },
      { __typename: 'CheckRun', name: 'lint', status: 'IN_PROGRESS', conclusion: null, detailsUrl: null },
      { __typename: 'StatusContext', context: 'deploy', state: 'SUCCESS', targetUrl: 'javascript:alert(1)' }] } },
  } } } }))
  const detail = await inbox.detail('me', ref)
  assert.deepEqual(detail.entries.map(({ kind, id }) => [kind, id]), [['thread', 't1'], ['comment', 'c1'], ['review', 'r2']])
  const [thread] = detail.entries
  assert.ok(thread?.kind === 'thread' && thread.replyTo === 987 && thread.side === 'old')
  assert.equal(detail.body, 'Why')
  assert.equal(detail.truncated, true)
  assert.deepEqual([detail.canMerge, detail.outsider], [true, true])
  assert.deepEqual(detail.checkRuns, [
    { name: 'test', state: 'failure', url: 'https://ci.example.org/1' }, { name: 'lint', state: 'pending', url: null }, { name: 'deploy', state: 'success', url: null }])
})

test('a review is one message on the commit that was read; an approval needs that commit to be the last', async (t) => {
  let head = HEAD
  const { inbox, calls } = fixture(t, ({ method }) => (method === 'GET' ? { head: { sha: head } } : {}))
  const review = { head: HEAD, body: 'See below', remarks: [{ path: 'a.ts', line: 3, side: 'old' as const, body: 'Why?' }, { path: 'a.ts', line: 9, side: 'new' as const, body: 'Ok' }] }
  await inbox.review('me', ref, { ...review, verdict: 'requestChanges' })
  assert.deepEqual(calls, [{ method: 'POST', path: '/repos/acme/nimbus/pulls/42/reviews', body: {
    commit_id: HEAD, event: 'REQUEST_CHANGES', body: 'See below',
    comments: [{ path: 'a.ts', line: 3, side: 'LEFT', body: 'Why?' }, { path: 'a.ts', line: 9, side: 'RIGHT', body: 'Ok' }],
  } }])
  head = NEXT
  await assert.rejects(inbox.review('me', ref, { ...review, verdict: 'approve' }), code('pull_request_moved'))
  assert.equal(calls.filter(({ method }) => method === 'POST').length, 1)
  assert.equal(reviewPullRequestBodySchema.safeParse({ head: HEAD, verdict: 'approve' }).success, true)
  assert.equal(reviewPullRequestBodySchema.safeParse({ head: HEAD, verdict: 'comment' }).success, false)
  assert.equal(reviewPullRequestBodySchema.safeParse({ head: HEAD, verdict: 'requestChanges', remarks: review.remarks }).success, false)
})

test('comments go to the discussion or to their thread, and refusals speak of pull requests', async (t) => {
  const { inbox, calls } = fixture(t, ({ path }) => (path.includes('/issues/') ? new Response('{}', { status: 403 }) : {}))
  await inbox.comment('me', ref, { body: 'Done', replyTo: 987 })
  assert.equal(calls[0]!.path, '/repos/acme/nimbus/pulls/42/comments/987/replies')
  await assert.rejects(inbox.comment('me', ref, { body: 'Hi' }), code('pull_requests_forbidden'))
})

test('a merge waits for GitHub\'s answer, and never takes commits nobody read', async (t) => {
  const answers = [{ status: 'pending', details: { uuid: '7c3f0b1e-6c1e-4b52-9a5c-0d3a1f2b4c5d' } }, { status: 'pending', details: { uuid: '7c3f0b1e-6c1e-4b52-9a5c-0d3a1f2b4c5d' } }, { status: 'merged' }, { status: 'failed' }]
  const { inbox } = fixture(t, ({ path }) => (path.includes('merge-async') ? answers.shift()! : { head: { sha: HEAD } }))
  await assert.rejects(inbox.merge('me', ref, NEXT), code('pull_request_moved'))
  assert.deepEqual(await inbox.merge('me', ref, HEAD), { status: 'merged' })
  await assert.rejects(inbox.merge('me', ref, HEAD), code('pull_request_merge_refused'))
})
