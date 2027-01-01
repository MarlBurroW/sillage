import { readableConversation } from './conversations/access.js'
import { personalWorkspace } from './conversations/personal-workspaces.js'
import { createWriteStream, statSync } from 'node:fs'
import { cp, lstat, mkdir, readdir, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { and, eq } from 'drizzle-orm'
import { projects, worktrees, type ConversationRow, type Db } from '@sillage/db'
import { MAX_UPLOAD_BYTES, type TreeEntryDto } from '@sillage/protocol'
import { DomainError, notFound, badRequest, conflict } from './errors.js'
import { isUnder, samePath } from './agents/paths.js'
import { requireReadableProject } from './projects/access.js'

/**
 * Conversation working directory and boundaries for paths inside it.
 *
 * Extracted from the session manager because the side panel needs it even when
 * no session is running: browsing the tree does not require a running agent.
 */

/** One level per request: expanding an entire `node_modules` takes megabytes. */
const MAX_ENTRIES = 1000

/**
 * Working directory of a conversation this account is allowed to view.
 *
 * Visibility is checked alongside path resolution instead of being copied into
 * every panel route: three copies mean three places to forget it. Denied access
 * returns 'not found', like the rest of the API: distinguishing the two would
 * reveal to a third party that a conversation exists.
 */
export function conversationWorkspace(db: Db, conversationId: string, userId: string): string {
  return resolveConversationCwd(db, readableConversation(db, conversationId, userId))
}

/**
 * Workspace of a project this account is allowed to view. Counterpart to
 * `conversationWorkspace` for the project panel, where no conversation exists.
 */
export function projectWorkspace(db: Db, projectId: string, userId: string): string {
  return requireReadableProject(db, projectId, userId, { archived: 'include' }).workspacePath
}

/**
 * Throws `working_directory_missing` when `dir` is not a directory on disk.
 *
 * A CLI spawned in a vanished directory fails with `spawn <binary> ENOENT`, which names the binary:
 * the Claude SDK even blames the libc. Users went looking for a broken install while their project
 * folder or worktree had been moved or deleted. Check before spawning and name the real culprit.
 */
export function assertWorkingDirectory(dir: string): void {
  let exists = false
  try {
    exists = statSync(dir).isDirectory()
  } catch {
    // Missing or unreadable: both leave the CLI without a working directory.
  }
  if (!exists) {
    throw conflict('working_directory_missing', `The working directory ${dir} no longer exists. Restore it, or move the project or worktree to its new location.`, { path: dir })
  }
}

/** A worktree must belong to the target project and must not have been removed. */
export function assertWorktreeBelongs(
  db: Db,
  projectId: string,
  worktreeId: string,
): void {
  const row = db
    .select({ removedAt: worktrees.removedAt })
    .from(worktrees)
    .where(and(eq(worktrees.id, worktreeId), eq(worktrees.projectId, projectId)))
    .get()

  if (!row) throw notFound('worktree_not_found', 'Worktree not found in this project.')
  if (row.removedAt !== null) {
    throw badRequest('worktree_removed', 'This worktree has been removed.')
  }
}

/**
 * Directory targeted by a conversation draft: its worktree when specified,
 * otherwise the project workspace.
 *
 * Uses the same policy as existing conversations (`resolveConversationCwd`): a
 * removed worktree falls back to the workspace so `@` mentions, `/` commands and
 * conversation creation all resolve from the same directory. A worktree belonging
 * to another project is not found: its identifier must not grant access elsewhere.
 */
export function projectCwd(
  db: Db,
  projectId: string,
  userId: string,
  worktreeId: string | null | undefined,
): string {
  const workspace = projectWorkspace(db, projectId, userId)
  if (!worktreeId) return workspace

  const worktree = db.select().from(worktrees).where(eq(worktrees.id, worktreeId)).get()
  if (!worktree || worktree.projectId !== projectId) {
    throw notFound('worktree_not_found', 'Worktree not found.')
  }
  return worktree.removedAt ? workspace : worktree.path
}

export function resolveConversationCwd(db: Db, conversation: Pick<ConversationRow, 'worktreeId' | 'projectId'> & Partial<Pick<ConversationRow, 'workspaceId' | 'userId'>>): string {
  if (conversation.projectId === null) {
    if (!conversation.workspaceId || !conversation.userId) throw notFound('workspace_not_found', 'Directory not found.')
    return personalWorkspace(db, conversation.workspaceId, conversation.userId).path
  }
  if (conversation.worktreeId) {
    const worktree = db
      .select()
      .from(worktrees)
      .where(eq(worktrees.id, conversation.worktreeId))
      .get()
    if (worktree && !worktree.removedAt) return worktree.path
  }

  const project = db.select().from(projects).where(eq(projects.id, conversation.projectId)).get()
  if (!project) throw notFound('project_not_found', 'Project not found.')
  return project.workspacePath
}

/**
 * Absolute path to a workspace entry, rejected if it escapes the workspace.
 *
 * Without this boundary, `..` in a path would give anyone with access to a shared
 * project a file browser for the entire machine.
 */
export function resolveInside(root: string, relativePath: string): string {
  const absolute = resolve(root, relativePath)
  if (escapes(root, absolute)) throw outsideWorkspace(relativePath)
  return absolute
}

function escapes(root: string, absolute: string): boolean {
  const inside = relative(root, absolute)
  return inside.startsWith('..') || isAbsolute(inside)
}

/** Names the requested path, never a symlink target: the refusal must not reveal where a link leads. */
function outsideWorkspace(relativePath: string): DomainError {
  return badRequest('path_outside_workspace', 'Path {path} is outside the working directory.', {
    path: relativePath,
  })
}

/** Like `resolveInside`, but also returns the name for `@` mentions. */
export function resolveMention(
  root: string,
  relativePath: string,
): { relativePath: string; path: string; name: string } {
  const path = resolveInside(root, relativePath)
  return { relativePath, path, name: basename(path) }
}

/**
 * Rejects any path passing through `.git`.
 *
 * The explorer already hides this directory, but the interface is not the
 * safeguard: renaming or deleting git storage through a direct request would
 * destroy the repository history with no way to recover it.
 */
export function refuseGitInternals(relativePath: string): void {
  if (relativePath.split('/').includes('.git')) {
    throw badRequest('git_internals', 'The .git folder cannot be manipulated here.')
  }
}

async function exists(absolute: string): Promise<boolean> {
  return stat(absolute).then(
    () => true,
    () => false,
  )
}

/** Creates an empty file or directory. Refuses to overwrite an existing entry. */
export async function createEntry(
  root: string,
  parent: string,
  name: string,
  kind: 'file' | 'directory',
  before?: () => void,
): Promise<string> {
  const relativePath = parent ? `${parent}/${name}` : name
  refuseGitInternals(relativePath)

  const absolute = await resolveEntryInside(root, relativePath)
  if (await exists(absolute)) {
    throw conflict('entry_exists', '{name} already exists.', { name })
  }

  before?.()
  try {
    if (kind === 'directory') await mkdir(absolute, { recursive: !before })
    // `wx` fails if the file appears between checking and writing:
    // the check above informs the caller; this one enforces the rule.
    else await writeFile(absolute, '', { flag: 'wx' })
  } catch (err) {
    throw badRequest('create_failed', 'Could not create {name}: {reason}.', {
      name,
      reason: err instanceof Error ? err.message : String(err),
    })
  }

  return relativePath
}

/**
 * Streams a file uploaded through the explorer.
 *
 * Content is never assembled in memory: a hundred-megabyte upload would fit in
 * the server heap, but ten simultaneous uploads would not. Missing directories
 * are created so dropping an entire folder preserves its structure.
 *
 * `wx` rejects existing files: silently overwriting an agent's work because a
 * drop missed its target would cause an unnoticed loss. The filesystem enforces
 * this instead of a preliminary `stat`, which would leave a race between checking
 * and writing.
 */
export async function writeUpload(
  root: string,
  relativePath: string,
  content: Readable,
  onTooLarge: () => boolean,
): Promise<void> {
  refuseGitInternals(relativePath)

  const absolute = await resolveEntryInside(root, relativePath)
  await mkdir(dirname(absolute), { recursive: true })

  // Uses a different code from attachments: the two limits differ in both
  // value and scale, and sharing one message would say
  // 'maximum 10240 MB' where gigabytes are expected.
  const tooLarge = (): never => {
    throw new DomainError('upload_too_large', 'File is too large (maximum {maxGb} GB).', {
      status: 413,
      params: { maxGb: Math.round(MAX_UPLOAD_BYTES / 1024 / 1024 / 1024) },
    })
  }

  try {
    await pipeline(content, createWriteStream(absolute, { flags: 'wx' }))

    // The multipart stream stops at the limit without always reporting an error:
    // without this check, an oversized file was truncated and reported as received.
    if (onTooLarge()) {
      await unlink(absolute).catch(() => {})
      tooLarge()
    }
  } catch (err) {
    if (err instanceof DomainError) throw err

    // A partial file is worse than no file: the tree would show an apparently
    // normal entry truncated halfway through. Unless opening failed, in which
    // case it belongs to someone else and must never be removed.
    const existed = (err as NodeJS.ErrnoException).code === 'EEXIST'
    if (!existed) await unlink(absolute).catch(() => {})

    if (existed) {
      throw conflict('entry_exists', '{name} already exists.', { name: relativePath })
    }
    if (onTooLarge()) tooLarge()
    throw badRequest('upload_failed', 'Could not write {path}: {reason}.', {
      path: relativePath,
      reason: err instanceof Error ? err.message : String(err),
    })
  }
}

/**
 * Renames or moves an entry: both are the same operation with a different path.
 *
 * Creates the destination directory when needed so moving to a deeply nested
 * path does not require preparing it first.
 */
export async function moveEntry(root: string, from: string, to: string, before?: () => void): Promise<void> {
  refuseGitInternals(from)
  refuseGitInternals(to)

  const [source, destination] = await Promise.all([resolveEntryInside(root, from), resolveEntryInside(root, to)])
  if (source === destination) return

  // Moving a directory into itself would destroy its contents: `rename` rejects
  // it on some systems and accepts it on others, so enforce the rule here.
  // A case-only rename on macOS or Windows is the same entry, not a move into itself.
  if (!samePath(source, destination) && isUnder(source, destination)) {
    throw badRequest('move_into_self', 'A folder cannot be moved into itself.')
  }
  if (await exists(destination)) {
    throw conflict('entry_exists', '{name} already exists.', { name: to })
  }

  // A guarded move has already checked the existing destination directory. Do not
  // recreate one that disappeared while the person was choosing the destination.
  before?.()
  try {
    if (!before) await mkdir(dirname(destination), { recursive: true })
    await rename(source, destination)
  } catch (err) {
    throw badRequest('move_failed', 'Could not move {from} to {to}: {reason}.', {
      from,
      to,
      reason: err instanceof Error ? err.message : String(err),
    })
  }
}

/**
 * Like `resolveInside`, but also checks the real path.
 *
 * Lexical boundaries cannot see symlinks: `link/secret` stays 'inside' the workspace
 * even if `link` points to `/etc`. Anything reading an entry to copy or export its
 * contents must therefore check where it actually leads.
 */
export async function resolveRealInside(root: string, relativePath: string): Promise<string> {
  const absolute = resolveInside(root, relativePath)
  const resolved = await Promise.all([realpath(root), realpath(absolute)]).catch(() => null)
  if (!resolved) throw notFound('entry_not_found', 'Entry not found.')
  if (escapes(resolved[0], resolved[1])) throw outsideWorkspace(relativePath)
  return absolute
}

/**
 * Like `resolveRealInside`, for operations on the entry itself rather than what it leads to:
 * creating, renaming, deleting. Checks the real path of the directory holding it, which may not
 * exist yet: through a symlinked directory, `link/new.txt` would otherwise be created, moved or
 * deleted wherever `link` points. The entry may itself be a symlink: the operation then applies
 * to the link, never to its target.
 */
export async function resolveEntryInside(root: string, relativePath: string): Promise<string> {
  const absolute = resolveInside(root, relativePath)
  if (absolute === resolve(root)) return absolute

  const resolved = await Promise.all([realpath(root), realAncestor(dirname(absolute))]).catch(() => null)
  if (!resolved) throw notFound('entry_not_found', 'Entry not found.')
  if (escapes(resolved[0], resolved[1])) throw outsideWorkspace(relativePath)
  return absolute
}

/**
 * Destination of a content write, which follows a symlink in last position: the link must lead
 * inside the workspace, and a dangling link is refused because writing would create its target.
 */
export async function resolveWritableInside(root: string, relativePath: string): Promise<string> {
  const absolute = await resolveEntryInside(root, relativePath)
  const entry = await lstat(absolute).catch(() => null)
  if (entry?.isSymbolicLink()) await resolveRealInside(root, relativePath)
  return absolute
}

/** Real path of the closest existing ancestor, the path itself included. */
async function realAncestor(absolute: string): Promise<string> {
  for (let current = absolute; ; current = dirname(current)) {
    try {
      return await realpath(current)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(current) === current) throw err
    }
  }
}

/** Suggested name at the nth collision: `nom copy.ext`, then `nom copy 2.ext`… */
function copyName(name: string, isDirectory: boolean, attempt: number): string {
  if (attempt === 0) return name
  // An extensionless hidden file (`.env`) has no dot to preserve at the end.
  const dot = isDirectory ? -1 : name.lastIndexOf('.')
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  return `${stem} copy${attempt > 1 ? ` ${attempt}` : ''}${extension}`
}

/** Beyond this point, collisions are no accident and further searching is pointless. */
const MAX_COPY_ATTEMPTS = 100

/**
 * Copies an entry into a directory, including a directory's contents, and returns
 * the created path.
 *
 * The name never matches an existing entry: pasting where that name already exists
 * is the common case (duplicating in place), and overwriting is never intended.
 * Symlinks inside the entry are copied as-is rather than followed, which would
 * bring their targets into the workspace.
 */
export async function copyEntry(root: string, from: string, toParent: string): Promise<string> {
  refuseGitInternals(from)
  refuseGitInternals(toParent)

  const source = await resolveRealInside(root, from)
  // The copy lands wherever the parent really is.
  const parent = await resolveRealInside(root, toParent).catch((err: unknown) => {
    if (err instanceof DomainError && err.code === 'entry_not_found') {
      throw notFound('directory_not_found', 'Directory {path} does not exist.', { path: toParent })
    }
    throw err
  })
  if (isUnder(source, parent)) {
    throw badRequest('copy_into_self', 'A folder cannot be copied into itself.')
  }
  if (!(await stat(parent).catch(() => null))?.isDirectory()) {
    throw notFound('directory_not_found', 'Directory {path} does not exist.', { path: toParent })
  }

  const isDirectory = (await lstat(source)).isDirectory()
  const name = basename(source)
  for (let attempt = 0; attempt < MAX_COPY_ATTEMPTS; attempt += 1) {
    const candidate = copyName(name, isDirectory, attempt)
    const destination = resolveInside(parent, candidate)
    if (await exists(destination)) continue

    try {
      await cp(source, destination, {
        recursive: true,
        // The name was just found to be free, but may not remain so:
        // copying refuses to overwrite anything that appeared in the meantime.
        errorOnExist: true,
        force: false,
        verbatimSymlinks: true,
      })
    } catch (err) {
      // A partial copy would look successful. The name was free just now, so
      // anything there comes from this copy, unless a collision is precisely
      // what caused it to fail.
      if ((err as NodeJS.ErrnoException).code !== 'ERR_FS_CP_EEXIST') {
        await rm(destination, { recursive: true, force: true }).catch(() => {})
      }
      throw badRequest('copy_failed', 'Could not copy {from}: {reason}.', {
        from,
        reason: err instanceof Error ? err.message : String(err),
      })
    }

    return toParent ? `${toParent}/${candidate}` : candidate
  }

  throw conflict('entry_exists', '{name} already exists.', { name })
}

/** Deletes an entry, including a directory and its contents. */
export async function deleteEntry(root: string, relativePath: string, before?: () => void): Promise<void> {
  refuseGitInternals(relativePath)

  const absolute = await resolveEntryInside(root, relativePath)
  if (absolute === resolve(root)) {
    throw badRequest('delete_root', 'The working directory cannot be deleted.')
  }
  if (!(await exists(absolute))) throw notFound('entry_not_found', 'Entry not found.')

  before?.()
  try {
    await rm(absolute, { recursive: true, force: !before })
  } catch (err) {
    throw badRequest('delete_failed', 'Could not delete {path}: {reason}.', {
      path: relativePath,
      reason: err instanceof Error ? err.message : String(err),
    })
  }
}

/** Accents in French order, and numbers by value: `file2` before `file10`. */
const ENTRY_ORDER = new Intl.Collator('fr', { numeric: true })

/**
 * One level of the tree, directories first then files, each sorted by name.
 *
 * Symlinks used to be hidden, `CLAUDE.md -> AGENTS.md` included. They are listed as what they lead
 * to when that stays inside the working directory, levels being read one at a time so a link to an
 * ancestor cannot loop; any other link is listed as such and goes nowhere.
 */
export async function listDirectory(
  root: string,
  relativePath: string,
  page?: { offset: number; limit: number; include: (name: string) => boolean; includeTarget: (target: string) => boolean },
): Promise<{ entries: TreeEntryDto[]; total: number }> {
  const absolute = resolveInside(root, relativePath)

  let entries
  try {
    entries = await readdir(absolute, { withFileTypes: true })
  } catch (err) {
    throw notFound('directory_unreadable', 'Directory {path} is unreadable: {reason}.', {
      path: relativePath,
      reason: err instanceof Error ? err.message : String(err),
    })
  }
  // A symlinked directory is listed only if it leads back inside: otherwise expanding it would
  // browse wherever it points.
  await resolveRealInside(root, relativePath)

  const realRoot = await realpath(root)
  const listed = (
    await Promise.all(
      entries
        // `.git` stores git data rather than project content: opening it makes no
        // sense and would expose the root's largest subtree. Other hidden files
        // remain visible because `.gitignore` is ordinary project content.
        .filter((entry) => entry.name !== '.git' && (!page || page.include(entry.name)))
        .map(async (entry): Promise<TreeEntryDto | null> => {
          const path = relativePath ? `${relativePath}/${entry.name}` : entry.name
          if (entry.isDirectory() || entry.isFile()) return { name: entry.name, path, isDirectory: entry.isDirectory() }
          // Sockets and pipes are no project content.
          if (!entry.isSymbolicLink()) return null
          const target = await realpath(join(absolute, entry.name)).catch(() => null)
          if (page && (!target || !page.includeTarget(target))) return null
          const info = target && !escapes(realRoot, target) ? await stat(target).catch(() => null) : null
          if (page && info && !info.isFile() && !info.isDirectory()) return null
          if (!info) return { name: entry.name, path, isDirectory: false, symlink: 'outside' }
          return { name: entry.name, path, isDirectory: info.isDirectory(), symlink: 'inside' }
        }),
    )
  )
    .filter((entry): entry is TreeEntryDto => entry !== null && (!page || entry.symlink !== 'outside'))
    .sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
      return ENTRY_ORDER.compare(a.name, b.name)
    })

  // Sorted before cutting: cut first, the entries kept depended on the order the disk returned.
  const offset = page?.offset ?? 0
  return { entries: listed.slice(offset, offset + (page?.limit ?? MAX_ENTRIES)), total: listed.length }
}
