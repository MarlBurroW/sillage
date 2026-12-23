import { existsSync } from 'node:fs'
import { eq } from 'drizzle-orm'
import { projects, type ConversationRow, type Db } from '@sillage/db'
import type { CheckpointFile } from '@sillage/protocol'
import {
  CheckpointError, MAX_PATCH_BYTES, changedFiles, checked, checkpointRef, currentTree, deleteRefs, locate, readSnapshot, run, stripPrefix,
  type Repo,
} from '../checkpoints.js'
import { resolveConversationCwd } from '../workspace.js'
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

const reviewRef = (conversationId: string, guideId: string, phase: 'before' | 'after') => `refs/sillage/reviews/${conversationId}/${guideId}/${phase}`

/**
 * Keeps both trees from `git gc`. Apart from the conversation's checkpoints: archiving drops those,
 * since no turn is left to undo, while a guide stays readable as long as its conversation exists.
 */
export async function pinChange(cwd: string, conversationId: string, guideId: string, change: ReviewChange): Promise<void> {
  const repo = await repoAt(cwd)
  for (const [phase, tree] of [['before', change.before], ['after', change.after]] as const) {
    await checked(repo.top, 'write', ['update-ref', reviewRef(conversationId, guideId, phase), tree])
  }
}

export async function unpinChange(cwd: string, conversationId: string, guideId: string): Promise<void> {
  const repo = await repoAt(cwd)
  for (const phase of ['before', 'after'] as const) await run(repo.top, 'write', ['update-ref', '-d', reviewRef(conversationId, guideId, phase)])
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
