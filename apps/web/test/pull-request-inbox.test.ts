import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isAgentFile } from '@sillage/protocol'
import type { OpenPullRequestsDto, ProjectDto, PullRequestFileDto, PullRequestInboxDto, PullRequestSummaryDto } from '@sillage/protocol'
import './helpers/storage'

// The status socket, reached through the features hook, registers page listeners when it loads.
Object.assign(globalThis, {
  window: Object.assign(new EventTarget(), { setTimeout, clearTimeout, setInterval, clearInterval }),
  document: Object.assign(new EventTarget(), { visibilityState: 'hidden' }),
})
const { groupPulls, handoffPrompt, hunksOf, mergeLists, placeRemarks, pullNote, pullPath, pullPlaces, pullRefOf, pullSections, remarksKeyOf, reviewBody } = await import('../src/lib/pull-request-inbox')
const { translate } = await import('../src/lib/i18n')
const { remarkKey, withRemark } = await import('../src/lib/diff-remarks')

const pull = (over: Partial<PullRequestSummaryDto> = {}): PullRequestSummaryDto => ({
  repo: 'Acme/Nimbus', number: 42, title: 'Limit sign-in attempts', url: 'https://github.com/acme/nimbus/pull/42', author: 'camille', mine: false,
  draft: false, createdAt: 1, updatedAt: 2, added: 3, removed: 1, files: 1, comments: 0, base: 'main', branch: 'auth/throttle',
  checks: 'success', conflict: false, decision: null, reason: null, projectId: null, ...over,
})
const file = (patch: string | null, over: Partial<PullRequestFileDto> = {}): PullRequestFileDto => ({ path: 'a.ts', oldPath: null, kind: 'modified', added: 1, removed: 1, patch, ...over })

test('groups follow the projects, then the repositories Sillage has none for, and answer a search', () => {
  const projects = [{ id: 'z', name: 'Zephyr' }, { id: 'a', name: 'Atelier' }] as ProjectDto[]
  const pulls = [pull({ repo: 'aaa/first' }), pull({ projectId: 'z', number: 1 }), pull({ projectId: 'a', number: 2, title: 'Dates in UTC' }), pull({ projectId: 'z', number: 3 })]
  assert.deepEqual(groupPulls(pulls, projects).map(({ name, pulls }) => [name, pulls.length]), [['Atelier', 1], ['Zephyr', 2], ['aaa/first', 1]])
  assert.deepEqual(groupPulls(pulls, projects, ' utc').map(({ name }) => name), ['Atelier'])
  assert.deepEqual(groupPulls(pulls, projects, '#3').flatMap(({ pulls }) => pulls.map(({ number }) => number)), [3])
  assert.deepEqual(groupPulls(pulls, projects, 'nothing'), [])
})

test('a page sorts the list by what is expected, and leaves no pull request out', () => {
  const asked = [pull({ number: 1, reason: 'team' }), pull({ number: 2, reason: 'requested' }), pull({ number: 3, reason: 'newCommits' })]
  assert.deepEqual(pullSections(asked, { tab: 'review', projects: [] }).map(({ expects, pulls }) => [expects, pulls.map(({ number }) => number)]), [['pulls.reason.requested', [2]], ['pulls.reason.newCommits', [3]], ['pulls.reason.team', [1]]])
  const own = [
    pull({ number: 1, mine: true, decision: 'approved', conflict: true }), pull({ number: 2, mine: true, decision: 'approved' }),
    pull({ number: 3, mine: true, decision: 'approved', draft: true }), pull({ number: 4, mine: true }), pull({ number: 5, mine: true, decision: 'changesRequested' }),
  ]
  assert.deepEqual(pullSections(own, { tab: 'mine', projects: [] }).map(({ expects, pulls }) => [expects, pulls.map(({ number }) => number)]), [['pulls.group.fix', [1, 5]], ['pulls.group.ready', [2]], ['pulls.note.waiting', [3, 4]]])
  assert.deepEqual(pullSections(own, { tab: 'mine', projects: [], query: '#4' }).flatMap(({ pulls }) => pulls.map(({ number }) => number)), [4])
})

test('kept to one repository, the page says its name once; the choice stays when nothing is left in it', () => {
  const projects = [{ id: 'a', name: 'Atelier' }, { id: 'z', name: 'Zephyr' }] as ProjectDto[]
  const pulls = [pull({ projectId: 'a' }), pull({ number: 7 })]
  assert.deepEqual(pullSections(pulls, { tab: 'all', projects }).map(({ name }) => name), ['Atelier', 'Acme/Nimbus'])
  assert.deepEqual(pullSections(pulls, { tab: 'all', projects, place: 'acme/nimbus' }).map(({ name, pulls }) => [name, pulls.length]), [[undefined, 1]])
  const lists = { pulls: { review: pulls }, projects: ['a'], unreadable: ['acme/vault'], connected: true } as unknown as Parameters<typeof pullPlaces>[0]
  assert.deepEqual(pullPlaces(lists, projects, 'gone/repo'), { projects: [projects[0]], repos: ['Acme/Nimbus', 'gone/repo'], unreadable: ['acme/vault'] })
  assert.deepEqual(pullPlaces(null, projects), { projects: [], repos: [], unreadable: [] })
})

test('« All » adds what waits in repositories without a project, each pull request once', () => {
  const waiting = pull({ repo: 'acme/nimbus', reason: 'requested', updatedAt: 5 })
  const all = mergeLists({ toReview: [waiting], mine: [pull({ number: 7, updatedAt: 9 })] } as unknown as PullRequestInboxDto, { pulls: [pull(), pull({ number: 8, updatedAt: 1 })] } as OpenPullRequestsDto)
  assert.deepEqual(all.map(({ number, reason }) => [number, reason]), [[7, null], [42, 'requested'], [8, null]])
})

test('one note per row: why it waits on the reader, else what holds their own back', () => {
  assert.equal(pullNote(pull({ reason: 'newCommits' }))?.key, 'pulls.reason.newCommits')
  assert.equal(pullNote(pull({ checks: 'failure' })), null)
  assert.equal(pullNote(pull({ mine: true, checks: 'failure', decision: 'approved' }))?.key, 'worktrees.pr.checks.failure')
  assert.equal(pullNote(pull({ mine: true, conflict: true, checks: 'failure' }))?.key, 'pulls.note.conflict')
  assert.equal(pullNote(pull({ mine: true, decision: 'approved' }))?.tone, 'positive')
  assert.equal(pullNote(pull({ mine: true })), null)
})

test('addresses: a project keeps its own, and a number that is not one leads nowhere', () => {
  assert.equal(pullPath(pull(), null), '/pulls/Acme/Nimbus/42')
  assert.equal(pullPath(pull(), 'p1'), '/p/p1/pulls/42')
  assert.deepEqual(pullRefOf('acme/nimbus', '42'), { owner: 'acme', name: 'nimbus', number: 42 })
  for (const [repo, number] of [[null, '42'], ['acme', '42'], ['acme/nimbus', '0'], ['acme/nimbus', 'x'], ['acme/nimbus', undefined]] as const) assert.equal(pullRefOf(repo, number), null)
  assert.equal(remarksKeyOf({ owner: 'Acme', name: 'Nimbus', number: 42 }), remarksKeyOf({ owner: 'acme', name: 'nimbus', number: 42 }))
})

test('remarks leave on their line, and with the message once new commits took the line away', () => {
  const before = file('@@ -1,2 +1,2 @@\n one\n-two\n+TWO')
  const [context, removed, added] = hunksOf(before)[0]!.lines
  assert.deepEqual(hunksOf(file(null)), [])
  let remarks = withRemark({}, 'a.ts', added!, ' Why? ')
  remarks = withRemark(remarks, 'a.ts', removed!, 'Keep it')
  remarks = withRemark(remarks, 'a.ts', context!, 'Fine')
  assert.equal(remarks[remarkKey('a.ts', added!)]!.comment, 'Why?')
  assert.deepEqual(placeRemarks([before], remarks).placed.map(({ comment }) => comment).sort(), ['Fine', 'Keep it', 'Why?'])
  const { placed, stray } = placeRemarks([file('@@ -1,2 +1,2 @@\n one\n-two\n+three')], remarks)
  assert.deepEqual(placed.map(({ comment }) => comment), ['Fine', 'Keep it'])
  assert.equal(reviewBody(' Thanks ', stray), 'Thanks\n\n`a.ts`\n````\nTWO\n````\nWhy?')
  assert.equal(reviewBody('  ', []), '')
  assert.deepEqual(withRemark(withRemark({}, 'a.ts', added!, 'x'), 'a.ts', added!, '  '), {})
})

test('the agent is told what to do, with the remarks only when it corrects', () => {
  const line = { kind: 'added', before: null, after: 6, text: '  entry.until = Date.now() + `15`' } as const
  const remarks = withRemark({}, 'src/throttle.ts', line as never, 'Make it configurable.\nPer project.')
  const input = { pull: { ...pull({ title: 'Limit\nsign-in' }) }, tree: { branch: 'pr-42', head: 'a'.repeat(40) }, remarks, instruction: ' Look at the proxy. ' }
  const tried = handoffPrompt(translate, { ...input, task: 'test' })
  assert.match(tried, /#42 .*camille.*Limit sign-in.*pull\/42\n.*a{10}\W.*`pr-42`.*`auth\/throttle`/s)
  assert.match(tried, /\n\nLook at the proxy\.\n\n/)
  assert.doesNotMatch(tried, /configurable/)
  assert.match(handoffPrompt(translate, { ...input, task: 'fix' }), /- `src\/throttle\.ts:6` `entry\.until = Date\.now\(\) \+ '15'`\n {2}Make it configurable\.\n {2}Per project\./)
})

test('files an agent obeys or runs on opening are told apart from the code', () => {
  for (const path of ['CLAUDE.md', 'pkg/AGENTS.md', '.claude/settings.json', 'web/.mcp.json', '.codex/config.toml', '.husky/pre-commit', 'opencode.json', '.github/copilot-instructions.md', '.github/hooks/a.json']) assert.ok(isAgentFile(path), path)
  for (const path of ['src/claude.ts', 'docs/agents.html', '.github/workflows/ci.yml', 'README.md', 'src/mcp.json']) assert.ok(!isAgentFile(path), path)
})
