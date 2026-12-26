import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const identity = { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.org', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.org' }
const LOGIN = ['export async function login(email: string, password: string) {', '  const user = await verify(email, password)', '  return user', '}', ''].join('\n')
const THROTTLE = [
  'const failures = new Map<string, { count: number; until?: number }>()', '',
  'export function registerFailure(key: string) {', '  const entry = failures.get(key) ?? { count: 0 }', '  entry.count += 1',
  '  if (entry.count >= 5) entry.until = Date.now() + 15 * 60_000', '  failures.set(key, entry)', '}', '',
].join('\n')

/**
 * A real clone for one of `samplePulls`' pull requests, its origin in a folder standing for
 * github.com, and its commit where GitHub keeps a fork's: under its own reference, in no branch.
 * The pull request's files, head and thread then follow Git. `extra` adds files to its change.
 */
export async function forkedPull(root, entry, extra = {}) {
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: { ...process.env, ...identity }, encoding: 'utf8' })
  const workspacePath = join(root, 'workshop')
  const origin = join(root, `origin/${entry.repo}.git`)
  const fork = join(root, 'fork')
  await mkdir(join(workspacePath, 'src'), { recursive: true })
  await mkdir(origin, { recursive: true })
  git(origin, 'init', '-q', '--bare', '-b', 'main')
  git(workspacePath, 'init', '-q', '-b', 'main')
  await writeFile(join(workspacePath, 'src/login.ts'), LOGIN)
  git(workspacePath, 'add', '-A')
  git(workspacePath, 'commit', '-qm', 'Initial')
  git(workspacePath, 'push', '-q', origin, 'main')
  git(root, 'clone', '-q', origin, fork)
  const change = {
    'src/index.ts': "export * from './throttle'\n",
    'src/login.ts': LOGIN.replace('  const user', '  if (blockedFor(email) > 0) throw tooMany()\n  const user'),
    'src/throttle.ts': THROTTLE,
    ...extra,
  }
  for (const [path, text] of Object.entries(change)) {
    await mkdir(dirname(join(fork, path)), { recursive: true })
    await writeFile(join(fork, path), text)
  }
  git(fork, 'add', '-A')
  git(fork, 'commit', '-qm', entry.title)
  git(fork, 'push', '-q', 'origin', `HEAD:refs/pull/${entry.number}/head`)
  entry.head = git(fork, 'rev-parse', 'HEAD').trim()
  if (entry.threads[0]) Object.assign(entry.threads[0], { path: 'src/login.ts', line: 2 })
  entry.files = Object.keys(change).sort().map((filename) => {
    const patch = git(fork, 'diff', 'HEAD~', 'HEAD', '--', filename).replace(/^[\s\S]*?(?=^@@)/m, '').trimEnd()
    const count = (sign) => patch.split('\n').filter((line) => line.startsWith(sign)).length
    return { filename, status: filename === 'src/login.ts' ? 'modified' : 'added', additions: count('+'), deletions: count('-'), patch }
  })
  // SSH, so that the rewrite below reaches the fetch and not what the project calls its origin.
  git(workspacePath, 'remote', 'add', 'origin', `git@github.com:${entry.repo}.git`)
  git(workspacePath, 'config', `url.${join(root, 'origin')}/.insteadOf`, 'https://github.com/')
  return { workspacePath, fork, git }
}
