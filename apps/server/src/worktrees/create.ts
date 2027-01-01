import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { and, eq, isNull } from 'drizzle-orm'
import { worktrees, type ProjectRow, type WorktreeRow } from '@sillage/db'
import { GitError, addWorktree, readGitStatus } from '../git.js'
import type { AppContext } from '../context.js'
import { badRequest, conflict } from '../errors.js'

/** Creates a project worktree on a new or existing branch. Shared by the route, the GitHub responder and agent-launched sessions (`start_session`, `create_worktree`) so directory selection, branch reuse and database records follow the same rules. */
export async function createWorktree(
  ctx: AppContext,
  project: ProjectRow,
  userId: string,
  name: string,
  baseRef: string,
  /** The pull request whose commit `baseRef` is: someone else's code, checked out without running a hook. */
  pull: string | null = null,
  /** A linked request may lose access while waiting on Git. Its base can include third-party hooks. */
  remote?: { check: () => void },
): Promise<WorktreeRow> {
  if (!(await readGitStatus(project.workspacePath))) {
    throw badRequest('not_a_repository', 'This project is not a git repository.')
  }

  remote?.check()
  const existing = ctx.db
    .select()
    .from(worktrees)
    .where(and(eq(worktrees.projectId, project.id), eq(worktrees.name, name), isNull(worktrees.removedAt)))
    .get()
  if (existing) {
    throw conflict('worktree_exists', 'Worktree {name} already exists.', { name })
  }

  // Worktrees live in the data directory, outside projects:
  // they must not clutter the tree users see in their editor.
  const path = join(ctx.config.paths.worktrees, project.id, name.replace(/\//g, '__'))
  const row: WorktreeRow = {
    id: randomUUID(),
    projectId: project.id,
    name,
    path,
    baseRef,
    pull,
    createdBy: userId,
    createdAt: Date.now(),
    removedAt: null,
  }

  // Claim the name in the database first, then let git create the tree: the other order left a
  // directory and a branch behind whenever the insert failed, and every retry then stopped on
  // "already exists". A removed entry of the same name stays (the index covers live trees only).
  try {
    ctx.db.insert(worktrees).values(row).run()
  } catch (err) {
    if (/UNIQUE constraint failed/.test(err instanceof Error ? err.message : '')) {
      throw conflict('worktree_exists', 'Worktree {name} already exists.', { name })
    }
    throw err
  }
  try {
    const { reusedBranch } = await addWorktree(project.workspacePath, path, name, baseRef, { hooks: pull === null && !remote, check: remote?.check })
    if (reusedBranch) {
      row.baseRef = name
      ctx.db.update(worktrees).set({ baseRef: name }).where(eq(worktrees.id, row.id)).run()
    }
  } catch (err) {
    ctx.db.delete(worktrees).where(eq(worktrees.id, row.id)).run()
    if (err instanceof GitError) throw badRequest('git_failed', err.message)
    throw err
  }
  return row
}
