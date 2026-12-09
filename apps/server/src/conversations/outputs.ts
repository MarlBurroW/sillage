import { mkdirSync, renameSync, statSync, symlinkSync } from 'node:fs'
import { readdir, rm, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { inArray } from 'drizzle-orm'
import { conversations, type Db } from '@sillage/db'
import { resolveRealInside } from '../workspace.js'
import { readableConversation } from './access.js'

/**
 * Each conversation's outputs folder: where its agent puts the files it makes for the user
 * (screenshots, renders, exports, generated JSON, reports). Thread links and images only work for
 * places the server agrees to read, and the only one agents had was the repository, so outputs
 * were copied into the tree, where they risked being committed and vanished with the worktree,
 * or pasted whole into the thread. This folder lives in the data directory, outside every
 * repository, and lasts as long as its conversation.
 */

/** Variable naming the folder in every agent process, for shell commands and scripts. */
export const OUTPUTS_DIR_ENV = 'SILLAGE_OUTPUT_DIR'
/** Its name when the folder only held images; still set so scripts written then keep working. */
export const LEGACY_OUTPUTS_DIR_ENV = 'SILLAGE_MEDIA_DIR'

/** Beside the other per-feature folders of the data directory, so backups and Docker volumes carry it. */
export function conversationOutputsRoot(dataDir: string): string {
  return join(dataDir, 'conversation-outputs')
}

/**
 * The folder's former name. Threads written before the rename cite absolute paths under it, so
 * those paths keep resolving, mapped onto the current root.
 */
const LEGACY_ROOT_NAME = 'conversation-media'

function legacyRoot(root: string): string {
  return join(dirname(resolve(root)), LEGACY_ROOT_NAME)
}

/**
 * Moves the former `conversation-media` root to its current name, once, and leaves a link in its
 * place: an agent launched before the upgrade still writes through its old path, and its CLI was
 * given that path as an allowed directory. Must run before anything creates the new root. A
 * failure leaves the old folder where it is: its threads still resolve through the legacy mapping.
 */
export function migrateLegacyOutputsRoot(dataDir: string, log: (message: string, details: Record<string, unknown>) => void): void {
  const root = conversationOutputsRoot(dataDir)
  const legacy = legacyRoot(root)
  const isDirectory = (path: string) => {
    try { return statSync(path).isDirectory() } catch { return false }
  }
  if (isDirectory(root) || !isDirectory(legacy)) return
  try {
    renameSync(legacy, root)
    // A junction on Windows: an ordinary directory symlink needs a privilege users rarely have.
    symlinkSync(root, legacy, process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    log('Could not rename the conversation media folder', { error: String(error), legacy, root })
  }
}

export function conversationOutputsDir(root: string, conversationId: string): string {
  return join(root, conversationId)
}

/** Created before launch: Copilot drops `--add-dir` folders that do not exist, and `cp x "$SILLAGE_OUTPUT_DIR/"` needs it. */
export function ensureConversationOutputsDir(root: string, conversationId: string): string {
  const dir = conversationOutputsDir(root, conversationId)
  mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * The conversation folder an absolute path points into, with the rest of the path, or null when
 * it points anywhere else. Lexical only: callers still resolve the real path.
 */
function outputsTarget(root: string, path: string): { conversationId: string; rest: string } | null {
  if (!isAbsolute(path)) return null
  for (const base of [resolve(root), legacyRoot(root)]) {
    const inside = relative(base, resolve(path))
    if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) continue
    const [conversationId, ...rest] = inside.split(sep)
    if (!conversationId || rest.length === 0) return null
    return { conversationId, rest: rest.join(sep) }
  }
  return null
}

/** Whether `path` names something under the outputs root, readable or not: such a path is never a workspace file. */
export function isConversationOutputsPath(root: string, path: string): boolean {
  return outputsTarget(root, path) !== null
}

/** The conversation whose outputs folder `path` points into, readable or not. */
export function outputsConversation(root: string, path: string): string | null {
  return outputsTarget(root, path)?.conversationId ?? null
}

/**
 * Real file behind a path in an outputs folder, for a reader of that folder's conversation. Not
 * only the conversation being read: a fork or a handoff quotes files from its source, and whoever
 * can open the source can see them there anyway. Null for anything else, including symlinks
 * leading out of the folder, so a refusal reveals nothing about other conversations. A path under
 * the legacy root answers with the file under the current one.
 */
export async function conversationOutputsFile(db: Db, root: string, userId: string, path: string): Promise<string | null> {
  const target = outputsTarget(root, path)
  if (!target) return null
  try {
    readableConversation(db, target.conversationId, userId)
    const absolute = await resolveRealInside(conversationOutputsDir(root, target.conversationId), target.rest)
    return (await stat(absolute)).isFile() ? absolute : null
  } catch {
    return null
  }
}

/** Folders follow their conversations out; files are never shared between two of them. */
export async function removeConversationOutputs(root: string, conversationIds: string[]): Promise<void> {
  for (const id of conversationIds) await rm(conversationOutputsDir(root, id), { recursive: true, force: true })
}

/**
 * Folders whose conversation no longer exists. Deletions remove their folder themselves; this
 * catches what they cannot, such as a conversation deleted while the server was down or by a
 * path that forgot the folder.
 */
export async function purgeOrphanOutputs(db: Db, root: string): Promise<number> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  if (names.length === 0) return 0
  const known = new Set<string>()
  // Bounded batches: SQLite caps bound parameters per statement.
  for (let index = 0; index < names.length; index += 500) {
    const batch = names.slice(index, index + 500)
    for (const row of db.select({ id: conversations.id }).from(conversations).where(inArray(conversations.id, batch)).all()) known.add(row.id)
  }
  const orphans = names.filter((name) => !known.has(name))
  await removeConversationOutputs(root, orphans)
  return orphans.length
}
