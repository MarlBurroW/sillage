import { cp, lstat, mkdtemp, rm, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { CheckpointFile } from '@sillage/protocol'
import { toSlashPath } from './agents/paths.js'
import { GitRunError, runGit, type GitMode, type GitRunResult } from './platform/git-runner.js'

/** Turn checkpoints capture workspace state before and after execution. Each snapshot is a git tree under `refs/sillage/checkpoints/`, never a commit: the user's branch, index and HEAD stay unchanged; `git log --all` sees nothing because tree refs have no history. Objects live in the repository, allowing git to diff snapshots and `checkout-index` to restore files. Capture uses a temporary index (`GIT_INDEX_FILE`) copied from the real one to reuse its stat cache: on large repositories `git add -u` hashes only changed files. Ignored files and untracked files above `MAX_UNTRACKED_BYTES` are excluded so uploaded archives do not enter the object store each turn. Refs are shared across repository worktrees but named by conversation and turn, preventing collisions. */

/** Capture or restore exceeding this duration indicates an unusable repository. */
const TIMEOUT_MS = 60_000

/** Larger untracked files are neither captured nor deleted during restoration. */
export const MAX_UNTRACKED_BYTES = 5 * 1024 * 1024

/** Beyond this size, file diffs are no longer useful to display. */
export const MAX_PATCH_BYTES = 512 * 1024
/** A thread excerpt shows a few dozen lines: the editor's own limit is generous enough. */
const MAX_EXCERPT_FILE_BYTES = 2 * 1024 * 1024

export class CheckpointError extends Error {
  constructor(
    readonly code: string,
    readonly detail: string,
  ) {
    super(detail || code)
    this.name = 'CheckpointError'
  }
}

/**
 * The mode follows what a command changes, not which index it points at: building a scratch index
 * through `GIT_INDEX_FILE` still locks that file and writes objects, so it is a `write`. Every look
 * at the user's real index (`ls-files`, `diff-index`) is a `read` and never locks it under an
 * agent's commit; only a restore writes that index, on purpose.
 */
export async function run(cwd: string, mode: GitMode, args: string[], env?: NodeJS.ProcessEnv, input?: string): Promise<GitRunResult> {
  try {
    return await runGit(cwd, args, { mode, timeout: TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, env, input })
  } catch (error) {
    if (!(error instanceof GitRunError)) throw error
    if (error.reason === 'timeout') throw new CheckpointError('checkpoint_timeout', error.message)
    // Output past `maxBuffer` is a failure, not a slow run: keep the timeout code for the clock.
    throw new CheckpointError('checkpoint_git_failed', error.message)
  }
}

/** Command whose failure is an error: return output or throw. */
export async function checked(cwd: string, mode: GitMode, args: string[], env?: NodeJS.ProcessEnv, input?: string): Promise<string> {
  const result = await run(cwd, mode, args, env, input)
  if (result.code !== 0) {
    const detail = result.stderr.trim().split('\n').slice(0, 3).join(' ') || `git ${args[0]} exited with ${result.code}`
    throw new CheckpointError('checkpoint_git_failed', detail)
  }
  return result.stdout
}

function splitZ(raw: string): string[] {
  return raw.split('\0').filter((field) => field.length > 0)
}

export interface Repo {
  /** Worktree root as resolved by git. */
  top: string
  /** Conversation directory relative to the root, with trailing `/`, or empty. */
  prefix: string
  /** Absolute path of the index file; worktrees keep theirs outside the main `.git`. */
  index: string
}

/** Repository location and conversation directory within it. Projects may target subdirectories: capture and restore then affect only that subtree and return relative paths like the rest of the panel. Null outside repositories because projects may point anywhere. The index path rides along in the same call: every git process costs tens of milliseconds on Windows, and capture runs before each turn. */
export async function locate(cwd: string): Promise<Repo | null> {
  const result = await run(cwd, 'read', ['rev-parse', '--show-toplevel', '--show-prefix', '--git-path', 'index'])
  if (result.code !== 0) return null
  const [top, prefix, index] = result.stdout.split('\n')
  if (!top || !index) return null
  return { top, prefix: prefix ?? '', index: resolve(cwd, index) }
}

/** Pathspec limiting commands to the conversation directory. */
export function scopeOf(repo: Repo): string[] {
  return repo.prefix ? ['--', repo.prefix] : []
}

export function stripPrefix(repo: Repo, path: string): string {
  return repo.prefix && path.startsWith(repo.prefix) ? path.slice(repo.prefix.length) : path
}

/** `undo` holds the workspace as it was just before the last restoration of this turn, so that restoration can be undone. */
export type CheckpointPhase = 'before' | 'after' | 'undo'

function refBase(conversationId: string): string {
  return `refs/sillage/checkpoints/${conversationId}`
}

export function checkpointRef(conversationId: string, key: string, phase: CheckpointPhase): string {
  return `${refBase(conversationId)}/${key}/${phase}`
}

export interface Snapshot {
  ref: string
  /** Working-directory tree: tracked and untracked files, excluding ignored files. */
  tree: string
  /** Index tree at the same instant; null when conflicts existed. */
  indexTree: string | null
  /** HEAD at the same instant; null for repositories without commits. */
  head: string | null
}

interface Meta {
  head: string | null
  indexTree: string | null
  ts: number
}

/** Captures workspace state under a ref. Conflicted files are captured exactly as on disk, including markers. The index cannot become a tree while it has unmerged entries; record it as absent and leave it unchanged during restoration. */
export async function captureSnapshot(cwd: string, ref: string): Promise<Snapshot> {
  const repo = await locate(cwd)
  if (!repo) throw new CheckpointError('checkpoint_not_repository', 'This directory is not inside a git repository.')

  const tmp = await mkdtemp(join(tmpdir(), 'sillage-checkpoint-'))
  try {
    const workIndex = join(tmp, 'work')
    const snapIndex = join(tmp, 'snap')
    // Newly initialized repositories have no index yet: start from nothing. Keep the index's date:
    // git rereads entries as new as the index ("racily clean"), and a fresh date would make it
    // trust stale stat data and miss a same-size edit made within the same clock tick.
    const copy = { preserveTimestamps: true }
    await Promise.all([cp(repo.index, workIndex, copy).catch(() => {}), cp(repo.index, snapIndex, copy).catch(() => {})])

    // The working-tree walk, the index tree and HEAD are independent: run them side by side.
    // Sends wait for this capture, and sequential git processes made Windows users wait seconds
    // after pressing Enter. Each process has its own index file or none, so nothing races.
    const scope = scopeOf(repo)
    const [tree, indexTree, head] = await Promise.all([
      captureWorkTree(repo, workIndex, scope),
      run(repo.top, 'write', ['write-tree'], { GIT_INDEX_FILE: snapIndex }).then((result) => (result.code === 0 ? result.stdout.trim() : null)),
      run(repo.top, 'read', ['rev-parse', '--verify', '-q', 'HEAD']).then((result) => (result.code === 0 ? result.stdout.trim() : null)),
    ])

    const meta: Meta = { head, indexTree, ts: Date.now() }
    const metaBlob = (await checked(repo.top, 'write', ['hash-object', '-w', '--stdin'], undefined, JSON.stringify(meta))).trim()
    const wrapper = (
      await checked(
        repo.top,
        'write',
        ['mktree', '-z'],
        undefined,
        [
          `040000 tree ${tree}\tworktree`,
          ...(indexTree ? [`040000 tree ${indexTree}\tindex`] : []),
          `100644 blob ${metaBlob}\tmeta`,
        ].join('\0') + '\0',
      )
    ).trim()
    await checked(repo.top, 'write', ['update-ref', ref, wrapper])

    return { ref, tree, indexTree, head }
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

/** The working tree as a tree object, pinned by no ref: enough to compare it with an earlier one. */
export async function currentTree(repo: Repo): Promise<string> {
  const tmp = await mkdtemp(join(tmpdir(), 'sillage-tree-'))
  try {
    const index = join(tmp, 'work')
    await cp(repo.index, index, { preserveTimestamps: true }).catch(() => {})
    return await captureWorkTree(repo, index, scopeOf(repo))
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

/** Tree of tracked and untracked files as on disk, built in a scratch index so the real one is never touched. */
async function captureWorkTree(repo: Repo, workIndex: string, scope: string[]): Promise<string> {
  const work = { GIT_INDEX_FILE: workIndex }
  await checked(repo.top, 'write', ['add', '-u', '--ignore-errors', '--', repo.prefix || '.'], work)

  const untracked = splitZ(await checked(repo.top, 'read', ['ls-files', '-z', '-o', '--exclude-standard', ...scope], work))
  const infos = await Promise.all(untracked.map((path) => lstat(join(repo.top, path)).catch(() => null)))
  const kept = untracked.filter((_, i) => {
    const info = infos[i]
    if (!info) return false
    if (info.isFile() && info.size > MAX_UNTRACKED_BYTES) return false
    return info.isFile() || info.isSymbolicLink()
  })
  if (kept.length > 0) {
    await checked(repo.top, 'write', ['update-index', '--add', '-z', '--stdin'], work, `${kept.join('\0')}\0`)
  }
  return (await checked(repo.top, 'write', ['write-tree'], work)).trim()
}

/** Rereads a snapshot. Null if its ref is gone (cleaned conversation or recloned repository). */
export async function readSnapshot(cwd: string, ref: string): Promise<Snapshot | null> {
  const repo = await locate(cwd)
  if (!repo) return null
  const exists = await run(repo.top, 'read', ['rev-parse', '--verify', '-q', `${ref}^{tree}`])
  if (exists.code !== 0) return null

  const tree = (await checked(repo.top, 'read', ['rev-parse', `${ref}:worktree`])).trim()
  let meta: Meta = { head: null, indexTree: null, ts: 0 }
  try {
    meta = JSON.parse(await checked(repo.top, 'read', ['cat-file', '-p', `${ref}:meta`])) as Meta
  } catch {
    // Snapshots without metadata remain usable; only their original HEAD is unknown.
  }
  return { ref, tree, indexTree: meta.indexTree ?? null, head: meta.head ?? null }
}

const KINDS: Record<string, CheckpointFile['kind']> = {
  A: 'added',
  M: 'modified',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
  T: 'typechange',
}

/** Added and removed lines per file from `--numstat -z`. Renames occupy three fields: counters with an empty path, then old and new names. */
function parseNumstat(raw: string): Map<string, { added: number | null; removed: number | null }> {
  const counts = new Map<string, { added: number | null; removed: number | null }>()
  const fields = raw.split('\0')
  for (let i = 0; i < fields.length; i += 1) {
    const field = fields[i]
    if (!field) continue
    const [added, removed, path] = field.split('\t')
    if (path === undefined) continue
    const target = path === '' ? fields[(i += 2)] : path
    if (!target) continue
    counts.set(target, {
      added: added === '-' ? null : Number(added),
      removed: removed === '-' ? null : Number(removed),
    })
  }
  return counts
}

/** Change types from `--name-status -z`; R and C entries have two paths. */
function parseNameStatus(raw: string): CheckpointFile[] {
  const fields = splitZ(raw)
  const files: CheckpointFile[] = []
  for (let i = 0; i < fields.length; i += 1) {
    const status = fields[i]?.[0] ?? ''
    const kind = KINDS[status]
    if (!kind) continue
    if (status === 'R' || status === 'C') {
      const oldPath = fields[i + 1] ?? ''
      const path = fields[i + 2] ?? ''
      i += 2
      files.push({ path, oldPath, kind, added: null, removed: null })
    } else {
      const path = fields[i + 1] ?? ''
      i += 1
      files.push({ path, oldPath: null, kind, added: null, removed: null })
    }
  }
  return files
}

/** Files changed between two trees under the conversation directory, with their line counts, named from the repository root. */
export async function changedFiles(repo: Repo, before: string, after: string): Promise<CheckpointFile[]> {
  const scope = scopeOf(repo)
  const [numstat, nameStatus] = await Promise.all([
    checked(repo.top, 'read', ['diff-tree', '-r', '-M', '-z', '--numstat', before, after, ...scope]),
    checked(repo.top, 'read', ['diff-tree', '-r', '-M', '-z', '--name-status', before, after, ...scope]),
  ])
  const counts = parseNumstat(numstat)
  return parseNameStatus(nameStatus).map((file) => ({ ...file, ...counts.get(file.path) }))
}

export interface CheckpointDiff {
  files: CheckpointFile[]
  /** Files introduced by git during the turn (pull, merge, rebase), excluded from changes. */
  excluded: number
}

/** Journal path resolved relative to the repository root. */
function toRepoPath(repo: Repo, cwd: string, path: string): string | null {
  const rel = isAbsolute(path) ? relative(repo.top, path) : relative(repo.top, resolve(cwd, path))
  if (rel.startsWith('..') || isAbsolute(rel)) return null
  // Compared with git's names, which always use `/`.
  return toSlashPath(rel)
}

/** Changes between the turn's snapshots. When HEAD moved, exclude files changed between those HEADs unless the agent edited them: pull and merge bring files unrelated to the turn's work. Agent-edited files remain even if committed afterward. Known limitation: files modified through shell commands outside editing tools and then committed are also excluded. */
export async function diffCheckpoint(
  cwd: string,
  conversationId: string,
  key: string,
  edited: string[],
): Promise<CheckpointDiff> {
  const repo = await locate(cwd)
  if (!repo) throw new CheckpointError('checkpoint_not_repository', 'This directory is not inside a git repository.')
  const before = await readSnapshot(cwd, checkpointRef(conversationId, key, 'before'))
  const after = await readSnapshot(cwd, checkpointRef(conversationId, key, 'after'))
  if (!before || !after) {
    throw new CheckpointError('checkpoint_missing', 'The captures of this turn are no longer in the repository.')
  }

  const scope = scopeOf(repo)
  const changed = await changedFiles(repo, before.tree, after.tree)

  let broughtByGit = new Set<string>()
  if (before.head && after.head && before.head !== after.head) {
    // Rewritten HEADs may no longer resolve, preventing exclusion.
    const moved = await run(repo.top, 'read', ['diff-tree', '-r', '-z', '--name-only', before.head, after.head, ...scope])
    if (moved.code === 0) broughtByGit = new Set(splitZ(moved.stdout))
  }
  const editedSet = new Set(edited.map((path) => toRepoPath(repo, cwd, path)).filter((path) => path !== null))

  let excluded = 0
  const files: CheckpointFile[] = []
  for (const file of changed) {
    const own = editedSet.has(file.path) || (file.oldPath !== null && editedSet.has(file.oldPath))
    if (!own && broughtByGit.has(file.path)) {
      excluded += 1
      continue
    }
    files.push({
      ...file,
      path: stripPrefix(repo, file.path),
      oldPath: file.oldPath === null ? null : stripPrefix(repo, file.oldPath),
    })
  }
  return { files, excluded }
}

/** File diff between snapshots, read only when expanded. */
export async function readCheckpointFileDiff(
  cwd: string,
  conversationId: string,
  key: string,
  path: string,
  oldPath: string | null,
): Promise<{ patch: string; truncated: boolean }> {
  const repo = await locate(cwd)
  if (!repo) throw new CheckpointError('checkpoint_not_repository', 'This directory is not inside a git repository.')
  const before = await readSnapshot(cwd, checkpointRef(conversationId, key, 'before'))
  const after = await readSnapshot(cwd, checkpointRef(conversationId, key, 'after'))
  if (!before || !after) {
    throw new CheckpointError('checkpoint_missing', 'The captures of this turn are no longer in the repository.')
  }

  const paths = [repo.prefix + path, ...(oldPath ? [repo.prefix + oldPath] : [])]
  const patch = await checked(repo.top, 'read', ['diff-tree', '-r', '-p', '-M', before.tree, after.tree, '--', ...paths])
  const truncated = Buffer.byteLength(patch) > MAX_PATCH_BYTES
  return { patch: truncated ? patch.slice(0, MAX_PATCH_BYTES) : patch, truncated }
}

/**
 * File as it stood at the end of a turn, for code excerpts the agent cites in that turn's answer: its
 * line numbers refer to that state, and later edits must not shift what the thread shows. `path` is
 * relative to the conversation directory or absolute inside the repository. `checkpoint_file_missing`
 * covers a path outside the repository, absent from the capture, or not text.
 */
export async function readCheckpointFile(
  cwd: string,
  conversationId: string,
  key: string,
  path: string,
): Promise<{ content: string }> {
  const repo = await locate(cwd)
  if (!repo) throw new CheckpointError('checkpoint_not_repository', 'This directory is not inside a git repository.')
  const after = await readSnapshot(cwd, checkpointRef(conversationId, key, 'after'))
  if (!after) throw new CheckpointError('checkpoint_missing', 'The capture of this turn is not in the repository.')
  const repoPath = toRepoPath(repo, cwd, path)
  const missing = new CheckpointError('checkpoint_file_missing', 'This file is not in the capture of this turn.')
  if (repoPath === null) throw missing

  const object = `${after.tree}:${repoPath}`
  const size = await run(repo.top, 'read', ['cat-file', '-s', object])
  if (size.code !== 0) throw missing
  if (Number(size.stdout.trim()) > MAX_EXCERPT_FILE_BYTES) throw new CheckpointError('checkpoint_file_too_large', 'This file is too large to excerpt.')
  const content = await checked(repo.top, 'read', ['cat-file', 'blob', object])
  // Same sniff as the editor: a NUL byte early on means binary.
  if (content.slice(0, 8000).includes('\0')) throw missing
  return { content }
}

export interface RestoreResult {
  written: number
  deleted: number
  indexRestored: boolean
  /** Paths that could not be removed (permissions, a directory in the way): reported, not fatal. */
  skipped: number
}

/** Removes directories left empty by deletion without ascending beyond the root. */
async function pruneEmptyDirs(top: string, path: string): Promise<void> {
  let dir = dirname(resolve(top, path))
  while (dir.startsWith(top) && dir !== top) {
    try {
      await rmdir(dir)
    } catch {
      return
    }
    dir = dirname(dir)
  }
}

/** Restores workspace state from a snapshot. Rewrite only differences: a temporary index loaded from the snapshot tree and refreshed identifies exactly which files need `checkout-index`. Rewriting everything would change timestamps and trigger full rebuilds. Delete newly appeared tracked and untracked files except ignored files and untracked files too large to have been captured. Restore the real index only for affected paths; leave HEAD and commits unchanged. Turns that committed retain their commits, with restored files appearing as modifications against them. */
export async function restoreSnapshot(cwd: string, ref: string): Promise<RestoreResult> {
  const repo = await locate(cwd)
  if (!repo) throw new CheckpointError('checkpoint_not_repository', 'This directory is not inside a git repository.')
  const snapshot = await readSnapshot(cwd, ref)
  if (!snapshot) throw new CheckpointError('checkpoint_missing', 'The capture of this turn is no longer in the repository.')

  const scope = scopeOf(repo)
  const tmp = await mkdtemp(join(tmpdir(), 'sillage-restore-'))
  try {
    const work = { GIT_INDEX_FILE: join(tmp, 'index') }
    await checked(repo.top, 'write', ['read-tree', snapshot.tree], work)
    // Exit 1 means files differ: this is the answer being requested, not an error.
    await run(repo.top, 'write', ['update-index', '--refresh', '-q'], work)
    const changed = splitZ(await checked(repo.top, 'read', ['diff-files', '-z', '--name-only', ...scope], work))
    if (changed.length > 0) {
      await checked(repo.top, 'write', ['checkout-index', '-f', '-q', '-z', '--stdin'], work, `${changed.join('\0')}\0`)
    }

    const captured = new Set(splitZ(await checked(repo.top, 'read', ['ls-tree', '-r', '-z', '--name-only', snapshot.tree, ...scope])))
    const tracked = new Set(splitZ(await checked(repo.top, 'read', ['ls-files', '-z', ...scope])))
    const untracked = splitZ(await checked(repo.top, 'read', ['ls-files', '-z', '-o', '--exclude-standard', ...scope]))

    const deleted: string[] = []
    let skipped = 0
    for (const path of [...tracked, ...untracked]) {
      if (captured.has(path)) continue
      const info = await lstat(join(repo.top, path)).catch(() => null)
      if (!info) continue
      if (info.isFile() && info.size > MAX_UNTRACKED_BYTES && !tracked.has(path)) continue
      // One path that resists must not stop halfway: files already rewritten would be left
      // beside an untouched index, a state neither before nor after the turn.
      try {
        await unlink(join(repo.top, path))
      } catch {
        skipped += 1
        continue
      }
      await pruneEmptyDirs(repo.top, path)
      deleted.push(path)
    }

    if (snapshot.indexTree) {
      const staged = splitZ(
        (await run(repo.top, 'read', ['diff-index', '--cached', '-z', '--name-only', snapshot.indexTree, ...scope])).stdout,
      )
      const touched = new Set([...changed, ...deleted, ...staged])
      const entries = new Map<string, string>()
      for (const line of splitZ(await checked(repo.top, 'read', ['ls-tree', '-r', '-z', snapshot.indexTree, ...scope]))) {
        const [info, path] = line.split('\t')
        if (!info || !path) continue
        const [mode, , sha] = info.split(' ')
        if (mode && sha) entries.set(path, `${mode} ${sha}\t${path}`)
      }
      const keep: string[] = []
      const drop: string[] = []
      for (const path of touched) {
        const entry = entries.get(path)
        if (entry) keep.push(entry)
        else drop.push(path)
      }
      if (keep.length > 0) await checked(repo.top, 'write', ['update-index', '-z', '--index-info'], undefined, `${keep.join('\0')}\0`)
      if (drop.length > 0) await checked(repo.top, 'write', ['update-index', '-z', '--force-remove', '--stdin'], undefined, `${drop.join('\0')}\0`)
    }

    return { written: changed.length, deleted: deleted.length, indexRestored: snapshot.indexTree !== null, skipped }
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

/** Points `to` at the snapshot `from` holds and drops `from`, in one ref transaction. */
export async function moveSnapshot(cwd: string, from: string, to: string): Promise<void> {
  const repo = await locate(cwd)
  if (!repo) throw new CheckpointError('checkpoint_not_repository', 'This directory is not inside a git repository.')
  const object = (await checked(repo.top, 'read', ['rev-parse', '--verify', from])).trim()
  await checked(repo.top, 'write', ['update-ref', '--stdin'], undefined, `update ${to} ${object}\ndelete ${from}\n`)
}

/** Gives forked conversations their source snapshots. Copied journals use the same keys and would otherwise show markers with no target. Refs point to the same trees without duplicating object-store data; conversations then retain independent refs so cleaning either does not affect the other. */
export async function copyCheckpoints(cwd: string, fromId: string, toId: string): Promise<number> {
  const repo = await locate(cwd)
  if (!repo) return 0
  const base = `${refBase(fromId)}/`
  const entries = (await checked(repo.top, 'read', ['for-each-ref', '--format=%(objectname) %(refname)', base]))
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  if (entries.length === 0) return 0
  const script = entries
    .map((entry) => {
      const [object, ref] = entry.split(' ')
      return `create ${refBase(toId)}/${ref!.slice(base.length)} ${object}\n`
    })
    .join('')
  await checked(repo.top, 'write', ['update-ref', '--stdin'], undefined, script)
  return entries.length
}

/** Removes all conversation snapshots. No effect outside git or without snapshots. */
export async function deleteCheckpoints(cwd: string, conversationId: string): Promise<number> {
  const repo = await locate(cwd)
  if (!repo) return 0
  return deleteRefs(repo, `${refBase(conversationId)}/`)
}

/** Deletes every ref under `prefix`, in one Git transaction. */
export async function deleteRefs(repo: Repo, prefix: string): Promise<number> {
  const refs = (await checked(repo.top, 'read', ['for-each-ref', '--format=%(refname)', prefix]))
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  if (refs.length === 0) return 0
  await checked(repo.top, 'write', ['update-ref', '--stdin'], undefined, refs.map((ref) => `delete ${ref}\n`).join(''))
  return refs.length
}
