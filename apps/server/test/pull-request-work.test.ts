import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { cards, conversations, openDatabase, projects, pullRequestWatches, runMigrations, users, worktrees } from '@sillage/db'
import type { PullRequestDetailDto } from '@sillage/protocol'
import { DomainError } from '../src/errors.js'
import type { AppContext } from '../src/context.js'
import { PullRequestWork, pullsOfCards } from '../src/pull-requests/work.js'

const ref = { owner: 'Acme', name: 'Nimbus', number: 7 }
const code = (expected: string) => (error: unknown) => error instanceof DomainError && error.code === expected

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'sillage-pull-work-'))
  const { db, sqlite } = openDatabase(join(dir, 'db.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => { sqlite.close(); rmSync(dir, { recursive: true, force: true }) })
  const identity = { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.org', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.org' }
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: { ...process.env, ...identity }, encoding: 'utf8' }).trim()

  const repo = join(dir, 'repo')
  const origin = join(dir, 'origin/Acme/Nimbus.git')
  const fork = join(dir, 'fork')
  mkdirSync(repo)
  mkdirSync(origin, { recursive: true })
  git(origin, 'init', '-q', '--bare', '-b', 'main')
  git(repo, 'init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'a.ts'), 'one\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'Initial')
  git(repo, 'push', '-q', origin, 'main')
  git(repo, 'config', `url.${join(dir, 'origin')}/.insteadOf`, 'https://github.com/')
  git(dir, 'clone', '-q', origin, fork)
  const push = (text: string, ...options: string[]) => {
    writeFileSync(join(fork, 'a.ts'), text)
    git(fork, 'add', '-A')
    git(fork, 'commit', '-qm', text.trim(), ...options)
    git(fork, 'push', '-q', '--force', 'origin', 'HEAD:refs/pull/7/head')
    return git(fork, 'rev-parse', 'HEAD')
  }

  for (const id of ['me', 'other']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: 'x', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'p', slug: 'p', ownerId: 'me', workspacePath: repo, visibility: 'private', createdAt: 1, updatedAt: 1 } as typeof projects.$inferInsert).run()
  db.insert(cards).values({ id: 'card', projectId: 'p', number: 12, title: 'Throttle', column: 'todo', createdBy: 'me', createdAt: 1, updatedAt: 1 }).run()
  const session = (id: string, over: Partial<typeof conversations.$inferInsert>) => db.insert(conversations)
    .values({ id, projectId: 'p', userId: 'me', agent: 'claude', title: id, status: 'idle', config: '{}', createdAt: 1, updatedAt: 1, ...over } as typeof conversations.$inferInsert).run()

  const pull = { repo: 'Acme/Nimbus', number: 7, title: 'Limit sign-in attempts', base: 'main', branch: 'throttle', state: 'open', projectId: 'p' } as PullRequestDetailDto
  const paths = { data: join(dir, 'data'), database: join(dir, 'db.sqlite'), worktrees: join(dir, 'trees') }
  const changed: string[] = []
  const work = new PullRequestWork({ db, config: { paths } } as unknown as AppContext, {
    pulls: { detail: async () => ({ ...pull }) }, treesChanged: (id) => changed.push(id),
  })
  const tree = (id: string) => db.select().from(worktrees).where(eq(worktrees.id, id)).get()!
  return { dir, db, repo, fork, git, push, pull, work, tree, session, changed }
}

test('an agent gets the pull request\'s commit on a local branch, and nothing of it runs on the way', async (t) => {
  const { dir, repo, fork, git, push, work, tree, changed } = setup(t)
  // Hooks kept in the repository, as many projects do: the author then chooses what they contain.
  git(repo, 'config', 'core.hooksPath', '.hooks')
  mkdirSync(join(fork, '.hooks'))
  for (const hook of ['post-checkout', 'post-merge']) {
    writeFileSync(join(fork, '.hooks', hook), `#!/bin/sh\ntouch "${dir}/ran-${hook}"\n`)
    chmodSync(join(fork, '.hooks', hook), 0o755)
  }
  const head = push('two\n')
  const before = [git(repo, 'status', '--porcelain'), git(repo, 'rev-parse', 'HEAD'), git(repo, 'symbolic-ref', 'HEAD')]
  const [first, twin] = await Promise.all([work.worktree('me', ref), work.worktree('me', ref)])
  assert.deepEqual(twin, first, 'two tabs share one tree')
  assert.deepEqual([first.branch, first.head, first.projectId], ['pr-7', head, 'p'])
  const { path, pull } = tree(first.worktreeId)
  assert.equal(pull, 'acme/nimbus#7')
  assert.deepEqual([git(path, 'rev-parse', 'HEAD'), git(path, 'branch', '--show-current')], [head, 'pr-7'])
  assert.deepEqual([git(repo, 'status', '--porcelain'), git(repo, 'rev-parse', 'HEAD'), git(repo, 'symbolic-ref', 'HEAD')], before)
  assert.equal(git(repo, 'for-each-ref', 'refs/sillage'), '')
  assert.deepEqual(changed, ['p'])

  // New commits, nobody inside: the same tree moves on.
  const next = push('three\n')
  assert.equal((await work.worktree('me', ref)).worktreeId, first.worktreeId)
  assert.equal(git(path, 'rev-parse', 'HEAD'), next)
  assert.ok(!existsSync(join(dir, 'ran-post-checkout')) && !existsSync(join(dir, 'ran-post-merge')), 'no hook of the pull request ran')
})

test('a tree someone works in, or edited, or behind a rewritten branch, is left alone', async (t) => {
  const { db, git, push, work, tree, session } = setup(t)
  push('two\n')
  const first = await work.worktree('me', ref)
  session('busy', { worktreeId: first.worktreeId, status: 'running' })
  const second = await work.worktree('me', ref)
  assert.equal(second.branch, 'pr-7-2')
  db.update(conversations).set({ status: 'idle' }).run()

  // A fix committed on top still holds the commit: the next session goes on from it.
  const { path } = tree(second.worktreeId)
  writeFileSync(join(path, 'fix.ts'), 'fix\n')
  git(path, 'add', '-A')
  git(path, 'commit', '-qm', 'Fix')
  assert.equal((await work.worktree('me', ref)).branch, 'pr-7-2')

  writeFileSync(join(tree(first.worktreeId).path, 'a.ts'), 'mine\n')
  const rewritten = push('four\n', '--amend')
  const third = await work.worktree('me', ref)
  assert.deepEqual([third.branch, git(tree(third.worktreeId).path, 'rev-parse', 'HEAD')], ['pr-7-3', rewritten])
  assert.equal(git(path, 'log', '-1', '--format=%s'), 'Fix')

  // A removed tree leaves its branch, whose commits are not ours to reuse.
  db.update(worktrees).set({ removedAt: 1 }).run()
  assert.equal((await work.worktree('me', ref)).branch, 'pr-7-4')
})

test('no worktree for a closed pull request, an unknown project or commits GitHub withholds', async (t) => {
  const { db, repo, git, push, pull, work } = setup(t)
  await assert.rejects(work.worktree('me', ref), code('review_fetch_failed'))
  push('two\n')
  await assert.rejects(work.worktree('other', ref), code('pull_request_no_project'))
  pull.projectId = null
  await assert.rejects(work.worktree('me', ref), code('pull_request_no_project'))
  pull.projectId = 'p'
  pull.state = 'merged'
  await assert.rejects(work.worktree('me', ref), code('pull_request_not_open'))
  assert.equal(db.select().from(worktrees).all().length, 0)
  assert.equal(git(repo, 'for-each-ref', '--format=%(refname)'), 'refs/heads/main')
})

test('a card and a pull request know each other, by hand or through the session following it', async (t) => {
  const { db, push, work, session } = setup(t)
  await assert.rejects(work.linkCard('other', ref, 'card'), code('project_not_found'))
  await assert.rejects(work.linkCard('me', ref, 'none'), code('card_not_found'))
  await work.linkCard('me', ref, 'card')
  await work.linkCard('me', ref, 'card')
  assert.deepEqual(pullsOfCards(db, ['card']).get('card'), [{ repo: 'acme/nimbus', number: 7, title: 'Limit sign-in attempts', linked: true }])
  assert.deepEqual(work.links('me', ref), { cards: [{ id: 'card', number: 12, title: 'Throttle', column: 'todo', projectId: 'p' }], sessions: [] })
  assert.deepEqual(work.links('other', ref), { cards: [], sessions: [] })

  push('two\n')
  const { worktreeId } = await work.worktree('me', ref)
  session('try', { worktreeId, createdAt: 2 })
  session('old', { worktreeId, archivedAt: 3 })
  session('author', { cardId: 'card' })
  const watch = (id: string, number: number) => db.insert(pullRequestWatches).values({
    id, projectId: 'p', conversationId: 'author', userId: 'me', repo: 'acme/nimbus', number, state: 'active',
    automatic: true, history: [], progress: '{}', nextCheckAt: 1, createdAt: 1,
  }).run()
  watch('w7', 7)
  watch('w8', 8)
  assert.deepEqual(work.links('me', ref).sessions, [{ id: 'try', title: 'try', agent: 'claude', projectId: 'p', worktree: 'pr-7' }])
  assert.equal(work.links('me', ref).cards.length, 1)
  assert.deepEqual(work.links('me', { ...ref, number: 8 }).cards.map((card) => card.number), [12])
  assert.throws(() => work.unlinkCard('other', ref, 'card'), code('project_not_found'))
  work.unlinkCard('me', ref, 'card')
  assert.deepEqual(pullsOfCards(db, ['card']).get('card')!.map(({ number, linked }) => [number, linked]), [[7, false], [8, false]])
})
