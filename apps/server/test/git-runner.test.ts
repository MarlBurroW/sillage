import assert from 'node:assert/strict'
import { mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runStatusGit } from '../src/platform/status-git.js'
import { GitRunError, gitEnv, runGit, runGitSync } from '../src/platform/git-runner.js'

async function repository(t: import('node:test').TestContext): Promise<string> {
  const repo = await mkdtemp(join(tmpdir(), 'sillage-git-runner-'))
  t.after(() => rm(repo, { recursive: true, force: true }))
  const git = (...args: string[]) => runGit(repo, ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { mode: 'write', timeout: 10_000 })
  await writeFile(join(repo, 'a.txt'), 'a\n')
  await git('init', '-q')
  await git('add', 'a.txt')
  await git('commit', '-qm', 'init')
  return repo
}

/** Makes the next status want to refresh the index stat cache, and returns the index's mtime. */
async function staleIndex(repo: string): Promise<number> {
  const index = join(repo, '.git/index')
  const past = new Date(Date.now() - 60_000)
  await utimes(index, past, past)
  await utimes(join(repo, 'a.txt'), new Date(), new Date())
  return (await stat(index)).mtimeMs
}

test('reads take no optional lock and never prompt; the caller may override either', () => {
  assert.equal(gitEnv('read').GIT_OPTIONAL_LOCKS, '0')
  assert.equal(gitEnv('write').GIT_OPTIONAL_LOCKS, process.env.GIT_OPTIONAL_LOCKS)
  assert.equal(gitEnv('read').GIT_TERMINAL_PROMPT, '0')
  assert.equal(gitEnv('write').GIT_TERMINAL_PROMPT, '0')
  assert.equal(gitEnv('read', { GIT_TERMINAL_PROMPT: '1', GIT_DIR: '/x' }).GIT_TERMINAL_PROMPT, '1')
  assert.equal(gitEnv('read', { GIT_DIR: '/x' }).GIT_DIR, '/x')
})

// The lock a plain `git status` takes is what broke agents' commits next to the worktree list.
test('a read status leaves the index alone, a write one refreshes it', async (t) => {
  const repo = await repository(t)
  const before = await staleIndex(repo)
  const read = await runGit(repo, ['status', '--porcelain'], { mode: 'read', timeout: 10_000 })
  assert.deepEqual([read.code, read.stdout], [0, ''])
  assert.equal((await stat(join(repo, '.git/index'))).mtimeMs, before)
  await runGit(repo, ['status', '--porcelain'], { mode: 'write', timeout: 10_000 })
  assert.notEqual((await stat(join(repo, '.git/index'))).mtimeMs, before)
})

test('a nonzero exit is a result, with its output and the input it was given', async (t) => {
  const repo = await repository(t)
  const missing = await runGit(repo, ['rev-parse', '--verify', '--quiet', 'refs/heads/nope'], { mode: 'read', timeout: 10_000 })
  assert.equal(missing.code, 1)
  const hashed = await runGit(repo, ['hash-object', '--stdin'], { mode: 'read', timeout: 10_000, input: 'hello\n' })
  assert.deepEqual([hashed.code, hashed.stdout.trim()], [0, 'ce013625030ba8dba906f756967f9e9ca394464a'])
  const sync = runGitSync(repo, ['rev-parse', '--is-inside-work-tree'], { mode: 'read', timeout: 10_000 })
  assert.deepEqual([sync.code, sync.stdout.trim()], [0, 'true'])
})

test('no exit code is a GitRunError that says why: the clock, the output size, a signal, or git not starting', async (t) => {
  const repo = await repository(t)
  const reason = (promise: Promise<unknown>) => promise.then(() => 'resolved', (error: unknown) => error instanceof GitRunError ? error.reason : String(error))
  assert.equal(await reason(runGit(repo, ['-c', 'alias.slow=!sleep 3', 'slow'], { mode: 'read', timeout: 200 })), 'timeout')
  // Stopped from outside (here by its own alias): not our clock, so not a timeout.
  assert.equal(await reason(runGit(repo, ['-c', 'alias.die=!kill -TERM $PPID', 'die'], { mode: 'read', timeout: 10_000 })), 'killed')
  assert.equal(await reason(runGit(repo, ['-c', 'alias.big=!head -c 100000 /dev/zero', 'big'], { mode: 'read', timeout: 10_000, maxBuffer: 1000 })), 'too_large')
  assert.equal(await reason(runGit(join(repo, 'missing'), ['status'], { mode: 'read', timeout: 10_000 })), 'unavailable')
  assert.equal(runGitSync(join(repo, 'missing'), ['status'], { mode: 'read', timeout: 10_000 }).code, null)
})

test('background Git checks keep each result, stdin, environment and failure with its own caller', async (t) => {
  const repo = await repository(t)
  const options = { mode: 'read', timeout: 10_000 } as const
  const calls = Array.from({ length: 10 }, (_, index) => {
    const input = String(index)
    return runStatusGit(repo, ['hash-object', '--stdin'], { ...options, input })
  })
  const results = await Promise.all(calls)
  for (const [index, result] of results.entries()) {
    assert.deepEqual(result, await runGit(repo, ['hash-object', '--stdin'], { ...options, input: String(index) }))
  }
  assert.equal((await runStatusGit(repo, ['rev-parse', '--verify', '--quiet', 'refs/heads/nope'], options)).code, 1)
  await assert.rejects(runStatusGit(repo, ['status'], { ...options, env: { PATH: repo } }), { reason: 'unavailable' })
  await assert.rejects(runStatusGit(repo, ['log'], { ...options, maxBuffer: 8 }), { reason: 'too_large' })
  assert.equal((await runStatusGit(repo, ['status', '--porcelain'], options)).stdout, '')
})
