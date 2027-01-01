import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { gitRefSchema, machineGitResult, writesGit, type MachineGitRequest, type MachineGitResult } from '@sillage/protocol'
import { DomainError, unauthorized } from '../errors.js'
import { readCommitDiff, readCommits } from '../git.js'
import { commit, readFileDiff, readRepoStatus, serialized, stage, unstage } from '../git-workflow.js'
import { GitRunError, runGit } from '../platform/git-runner.js'
import { inside, type FileScope } from './file-access.js'

const reading = { mode: 'read', timeout: 5000 } as const
const changed = { kind: 'error', code: 'changed' } as const
const noRepo = { kind: 'error', code: 'noRepo' } as const

// A linked project can be a subdirectory of a much larger, unshared repository.
// Never let Git walk up to it, or expose a checkout containing the instance database.
async function repository(cwd: string, data: string) {
  const top = await runGit(cwd, ['rev-parse', '--show-toplevel'], reading)
  if (top.code !== 0) return false
  const root = await realpath(cwd)
  if (root !== await realpath(top.stdout.replace(/\r?\n$/, ''))) return false
  const privateRoot = await realpath(data)
  return !inside(root, privateRoot) && (!inside(privateRoot, root) || inside(join(privateRoot, 'worktrees'), root))
}

// The caller only needs a branch to propose for a new tree. A directory that
// Git cannot place, or a repository with no first commit yet, has no base.
export async function worktreeBase(cwd: string, data: string) {
  try {
    if (!await repository(cwd, data)) return
    const branch = await runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'], reading)
    if (!branch.code) return gitRefSchema.safeParse(branch.stdout.trim()).data
  } catch {
    return
  }
}

// Index object IDs catch edits even when line counts stay identical. This is a read
// (unlike write-tree), and works on an unborn branch and with unresolved conflicts.
async function revision(cwd: string) {
  const [head, branch, index] = await Promise.all([
    runGit(cwd, ['rev-parse', '--verify', 'HEAD'], reading),
    // Two branches can point at exactly the same commit, including before the first one.
    runGit(cwd, ['symbolic-ref', '--quiet', 'HEAD'], reading),
    runGit(cwd, ['diff', '--cached', '--raw', '--no-abbrev', '--no-renames', '-z'], reading),
  ])
  if (index.code || (branch.code && branch.code !== 1) || (branch.code && head.code)) throw new Error('Cannot read Git state')
  return createHash('sha256').update([head.stdout, branch.stdout, index.stdout].join('\0')).digest('hex')
}

// Avoid truncating a code point or exceeding the 2 MiB response even for a
// patch full of escaped control characters.
function patch({ patch, truncated }: { patch: string; truncated: boolean }): MachineGitResult {
  while (patch.length > 512 * 1024 || Buffer.byteLength(JSON.stringify(patch)) > 1_500_000) {
    patch = patch.slice(0, Math.floor(patch.length * 0.8)).replace(/[\ud800-\udbff]$/, '')
    truncated = true
  }
  return { kind: 'patch', patch, truncated }
}

async function act(cwd: string, scope: FileScope, req: MachineGitRequest): Promise<MachineGitResult> {
  scope.check()
  if (!await repository(cwd, scope.data)) return noRepo
  if (req.kind === 'history') {
    const page = await readCommits(cwd, 50, req.skip)
    if (!page) return noRepo
    return { kind: 'history', hasMore: page.hasMore, commits: page.commits.map(({ author, hash, shortHash, subject, ts }) =>
      ({ author: author.slice(0, 512), subject: subject.slice(0, 2048), hash, shortHash, ts })) }
  }
  if (req.kind === 'show') {
    // Limit this to history reachable from HEAD, including when a ref changes while paging.
    if ((await runGit(cwd, ['merge-base', '--is-ancestor', req.hash, 'HEAD'], reading)).code !== 0) return changed
    return patch(await readCommitDiff(cwd, req.hash))
  }
  const before = req.kind === 'diff' ? null : await revision(cwd)
  if ('revision' in req && before !== req.revision) return changed
  const status = await readRepoStatus(cwd)
  if (!status) return noRepo
  const { staged, unstaged, conflicted, operation } = status
  // Only literal paths already returned by status can reach git add/reset/diff.
  const literal = (path: string) => ':(literal)' + path
  if (req.kind === 'diff') {
    const items = req.area === 'staged' ? staged : unstaged
    if (!items.some(entry => entry.path === req.path && (entry.kind === 'untracked') === (req.area === 'untracked'))) return changed
    return patch(await readFileDiff(cwd, req.area === 'untracked' ? './' + req.path : literal(req.path), req.area))
  }
  const current = await revision(cwd)
  if (before !== current) return changed
  if (req.kind === 'status') {
    const result = { kind: 'status', revision: current, head: status.head?.hash ?? null, branch: status.branch,
      ahead: status.ahead, behind: status.behind, operation, staged, unstaged, conflicted } as const
    // Do not offer a commit over a partial or unrepresentable list.
    if (Buffer.byteLength(JSON.stringify(result)) > 1_500_000 || !machineGitResult.safeParse(result).success) {
      return { kind: 'error', code: 'tooLarge' }
    }
    return result
  }
  if (operation || conflicted.length > 0) return { kind: 'error', code: 'operation' }
  scope.check()
  if (req.kind === 'commit') {
    if (!staged.length) return changed
    const saved = await commit(cwd, req.message, { amend: false, stageAll: false })
    return { kind: 'updated', shortHash: saved.shortHash }
  }
  const entry = (req.kind === 'stage' ? unstaged : staged).find(item => item.path === req.path)
  if (!entry) return changed
  const paths = [literal(entry.path)]
  if (entry.oldPath && entry.kind === 'renamed') paths.push(literal(entry.oldPath))
  if (req.kind === 'stage') await stage(cwd, paths)
  else await unstage(cwd, paths)
  return { kind: 'updated' }
}

export async function machineGit(scope: FileScope, request: MachineGitRequest): Promise<MachineGitResult> {
  const { root } = scope
  if (!root || (!scope.writable && writesGit(request))) throw unauthorized()
  try {
    const result = await serialized(root, () => act(root, scope, request))
    scope.check()
    return result
  } catch (error) {
    if (error instanceof DomainError) throw error
    // Git's stderr, hooks and configuration can all contain host-only data.
    return { kind: 'error', code: error instanceof GitRunError && error.reason === 'too_large' ? 'tooLarge' : 'failed' }
  }
}
