import { existsSync } from 'node:fs'
import { eq } from 'drizzle-orm'
import { projects, type ConversationRow, type Db } from '@sillage/db'
import type { CheckpointFile } from '@sillage/protocol'
import {
  CheckpointError, MAX_PATCH_BYTES, changedFiles, checked, checkpointRef, currentTree, deleteRefs, locate, readSnapshot, run, stripPrefix,
  type Repo,
} from '../checkpoints.js'
import { resolveConversationCwd } from '../workspace.js'
import { GitRunError, runGit } from '../platform/git-runner.js'
import { defaultBase } from '../worktrees/assess.js'

/** The change a guided review reads: two Git trees, frozen when it is asked for. */
export interface ReviewChange {
  before: string
  after: string
  branch: string | null
  base: string | null
  files: CheckpointFile[]
}

async function repoAt(cwd: string): Promise<Repo> {
  const repo = existsSync(cwd) ? await locate(cwd) : null
  if (!repo) throw new CheckpointError('checkpoint_not_repository', 'This directory is not inside a git repository.')
  return repo
}

/** Paths as the conversation names them, relative to its directory. */
function scoped(repo: Repo, files: CheckpointFile[]): CheckpointFile[] {
  return files.map((file) => ({ ...file, path: stripPrefix(repo, file.path), oldPath: file.oldPath === null ? null : stripPrefix(repo, file.oldPath) }))
}

/**
 * `files` comes from the journal: it already leaves out what a pull or a rebase brought during the
 * turn. Null when the journal cut the list: read it again, since a review must not miss a file.
 */
export async function turnChange(cwd: string, conversationId: string, key: string, files: CheckpointFile[] | null): Promise<ReviewChange> {
  const repo = await repoAt(cwd)
  const [before, after] = await Promise.all([
    readSnapshot(cwd, checkpointRef(conversationId, key, 'before')),
    readSnapshot(cwd, checkpointRef(conversationId, key, 'after')),
  ])
  if (!before || !after) throw new CheckpointError('checkpoint_missing', 'The captures of this turn are no longer in the repository.')
  return { before: before.tree, after: after.tree, branch: null, base: null, files: files ?? scoped(repo, await changedFiles(repo, before.tree, after.tree)) }
}

/** Everything the tree has beyond the default branch: its commits, and the files not committed yet. */
export async function branchChange(cwd: string): Promise<ReviewChange> {
  const repo = await repoAt(cwd)
  const base = await defaultBase(repo.top)
  const fork = base ? await run(repo.top, 'read', ['merge-base', base, 'HEAD']) : null
  if (!base || !fork || fork.code !== 0) throw new CheckpointError('review_no_base', 'This branch has no commit in common with the default branch.')
  const [before, after, branch] = await Promise.all([
    checked(repo.top, 'read', ['rev-parse', `${fork.stdout.trim()}^{tree}`]).then((out) => out.trim()),
    currentTree(repo),
    run(repo.top, 'read', ['symbolic-ref', '--short', '-q', 'HEAD']).then((result) => (result.code === 0 ? result.stdout.trim() : null)),
  ])
  return { before, after, branch, base, files: scoped(repo, await changedFiles(repo, before, after)) }
}

/** Commits a slow connection can bring; a first fetch of a busy repository is long. */
const FETCH_MS = 180_000

/**
 * A pull request's change, as GitHub shows it: from where its branch left the base to its last
 * commit. GitHub keeps that commit in the base repository, a fork's too, so its author's own
 * repository is never contacted. Only objects arrive: no branch, no tree on disk, nothing to run.
 */
export async function pullChange(
  cwd: string,
  pull: { url: string; number: number; base: string; branch: string },
  guideId: string,
  env: NodeJS.ProcessEnv,
): Promise<ReviewChange & { head: string }> {
  const repo = await repoAt(cwd)
  const ref = (name: string) => `refs/sillage/fetch/${guideId}/${name}`
  try {
    const fetched = await runGit(repo.top, [
      'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--no-auto-maintenance', '--refmap=', pull.url,
      `+refs/pull/${pull.number}/head:${ref('head')}`, `+refs/heads/${pull.base}:${ref('base')}`,
    ], { mode: 'write', timeout: FETCH_MS, env }).catch((error: unknown) => {
      if (error instanceof GitRunError) throw new CheckpointError('review_fetch_failed', error.message)
      throw error
    })
    if (fetched.code !== 0) throw new CheckpointError('review_fetch_failed', 'GitHub did not give this pull request\'s commits.')
    const fork = await run(repo.top, 'read', ['merge-base', ref('base'), ref('head')])
    if (fork.code !== 0) throw new CheckpointError('review_no_base', 'This branch has no commit in common with the default branch.')
    const [before, after, head] = (await checked(repo.top, 'read', ['rev-parse', `${fork.stdout.trim()}^{tree}`, `${ref('head')}^{tree}`, ref('head')])).trim().split('\n')
    // From the root whatever folder the project is: GitHub's paths, which the remarks go back to.
    return { before: before!, after: after!, head: head!, branch: pull.branch, base: pull.base, files: await changedFiles({ ...repo, prefix: '' }, before!, after!) }
  } finally {
    // The trees are pinned next. A failure here leaves two refs behind, not a wrong guide.
    await deleteRefs(repo, `refs/sillage/fetch/${guideId}/`).catch(() => {})
  }
}

/** Where the guides of pull requests pin their trees, no conversation owning them. */
export const PULL_REFS = 'pulls'

const reviewRef = (scope: string, guideId: string, phase: 'before' | 'after') => `refs/sillage/reviews/${scope}/${guideId}/${phase}`

/**
 * Keeps both trees from `git gc`. Apart from the conversation's checkpoints: archiving drops those,
 * since no turn is left to undo, while a guide stays readable as long as its conversation exists.
 * `scope` is that conversation, or `PULL_REFS`.
 */
export async function pinChange(cwd: string, scope: string, guideId: string, change: ReviewChange): Promise<void> {
  const repo = await repoAt(cwd)
  for (const [phase, tree] of [['before', change.before], ['after', change.after]] as const) {
    await checked(repo.top, 'write', ['update-ref', reviewRef(scope, guideId, phase), tree])
  }
}

export async function unpinChange(cwd: string, scope: string, guideId: string): Promise<void> {
  const repo = await repoAt(cwd)
  for (const phase of ['before', 'after'] as const) await run(repo.top, 'write', ['update-ref', '-d', reviewRef(scope, guideId, phase)])
}

export async function readChangePatch(
  cwd: string,
  trees: { before: string; after: string },
  file: Pick<CheckpointFile, 'path' | 'oldPath'>,
): Promise<{ patch: string; truncated: boolean }> {
  const repo = await repoAt(cwd)
  const paths = [file.path, ...(file.oldPath ? [file.oldPath] : [])].map((path) => `:(top,literal)${repo.prefix}${path}`)
  const patch = await checked(repo.top, 'read', ['diff-tree', '-r', '-p', '-M', trees.before, trees.after, '--', ...paths])
  const truncated = Buffer.byteLength(patch) > MAX_PATCH_BYTES
  return { patch: truncated ? patch.slice(0, MAX_PATCH_BYTES) : patch, truncated }
}

/** A file as the change leaves it, touched or not. Null when it holds none by that name, or no text. */
export async function readChangedTree(cwd: string, tree: string, path: string): Promise<string | null> {
  const repo = await repoAt(cwd)
  const blob = await run(repo.top, 'read', ['cat-file', 'blob', `${tree}:${repo.prefix}${path}`])
  return blob.code !== 0 || blob.stdout.includes('\0') ? null : blob.stdout
}

/** The repository's root: a pull request's paths start there, wherever in it the project is. */
export async function repositoryRoot(cwd: string): Promise<string> {
  return (await repoAt(cwd)).top
}

/** Whether the tree on disk still is the one reviewed. A tree that cannot be read counts as unchanged: nothing says otherwise. */
export async function changeMoved(cwd: string, after: string): Promise<boolean> {
  try {
    return (await currentTree(await repoAt(cwd))) !== after
  } catch {
    return false
  }
}

/** Called with the conversation's deletion, whose cascade only reaches the guides' rows. */
export async function deleteReviewRefs(cwd: string, conversationId: string): Promise<void> {
  const repo = existsSync(cwd) ? await locate(cwd) : null
  if (repo) await deleteRefs(repo, `refs/sillage/reviews/${conversationId}/`)
}

/**
 * Where to read a conversation's guides: `cwd`, or the project once that worktree is gone, since
 * they share the repository's objects.
 */
export function reviewDirectory(db: Db, conversation: Pick<ConversationRow, 'projectId' | 'worktreeId' | 'workspaceId'>, cwd?: string): string {
  try {
    const path = cwd ?? resolveConversationCwd(db, conversation)
    if (existsSync(path)) return path
  } catch {
    // The worktree's row is gone too.
  }
  return conversation.projectId ? db.select({ path: projects.workspacePath }).from(projects).where(eq(projects.id, conversation.projectId)).get()?.path ?? '' : ''
}
