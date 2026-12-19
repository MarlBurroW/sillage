import { lstat, readFile, realpath } from 'node:fs/promises'
import { basename, isAbsolute, relative } from 'node:path'
import { and, eq } from 'drizzle-orm'
import { projectActions, type Db } from '@sillage/db'
import {
  NOTIFICATION_MAX_ATTACHMENT_BYTES,
  NOTIFICATION_MAX_ATTACHMENTS,
  NOTIFICATION_MAX_BUTTON_CHARS,
  NOTIFICATION_MAX_LINKS,
  NOTIFICATION_MAX_RUN_BUTTONS,
  type NotificationAction,
} from '@sillage/protocol'
import { DomainError, Refusal } from '../errors.js'
import { refuseGitInternals, resolveRealInside } from '../workspace.js'
import type { NotificationFile } from './dispatcher.js'

/**
 * What a notice may carry, checked the same way whoever writes it: an agent (`notify_user`) or a
 * task's check script (its notify exit). Each message says what to change, since its reader (the
 * agent, or the run history) can fix the call.
 */
export class NoticeContentError extends Refusal {}

export function noticeText(value: unknown, name: string, max: number): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) throw new NoticeContentError(`The \`${name}\` parameter is required.`)
  if (text.length > max) throw new NoticeContentError(`\`${name}\` is ${text.length} characters long; the limit is ${max}.`)
  return text
}

/** Buttons that open a page: an http(s) address, or a Sillage path. Never another scheme, whatever the writer asks. */
export function noticeLinks(value: unknown): NotificationAction[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new NoticeContentError('`links` must be a list of `{ label, url }`.')
  if (value.length > NOTIFICATION_MAX_LINKS) throw new NoticeContentError(`At most ${NOTIFICATION_MAX_LINKS} links.`)
  return value.map((entry: unknown, index) => {
    const item = (entry ?? {}) as { label?: unknown; url?: unknown }
    const text = noticeText(item.label, `links[${index}].label`, NOTIFICATION_MAX_BUTTON_CHARS)
    const url = typeof item.url === 'string' ? item.url.trim() : ''
    if (!openableUrl(url)) throw new NoticeContentError(`links[${index}].url must be an https:// address or a Sillage path starting with a single /.`)
    return { id: `link-${index}`, kind: 'open', to: url, text }
  })
}

/** Buttons that run one of the project's actions: only approved ones, so a writer never decides what a click runs. */
export function noticeRunButtons(db: Db, projectId: string | null, conversationId: string | null, value: unknown): NotificationAction[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new NoticeContentError('`actions` must be a list of `{ action, label? }`.')
  // Buttons run project actions: a personal task has none to offer.
  if (projectId === null) {
    if (value.length === 0) return []
    throw new NoticeContentError('`actions` run project actions, and a personal task belongs to no project: use `links` instead.')
  }
  if (value.length > NOTIFICATION_MAX_RUN_BUTTONS) throw new NoticeContentError(`At most ${NOTIFICATION_MAX_RUN_BUTTONS} action buttons.`)
  return value.map((entry: unknown, index) => {
    const item = (entry ?? {}) as { action?: unknown; label?: unknown }
    const actionId = typeof item.action === 'string' ? item.action.trim() : ''
    const row = actionId
      ? db.select().from(projectActions).where(and(eq(projectActions.id, actionId), eq(projectActions.projectId, projectId))).get()
      : undefined
    if (!row) throw new NoticeContentError(`actions[${index}]: this project has no action “${actionId}”; list_actions gives the IDs.`)
    if (!row.approvedAt) throw new NoticeContentError(`actions[${index}]: “${row.label}” awaits the user's review; only approved actions can become buttons.`)
    const text = item.label === undefined ? row.label.slice(0, NOTIFICATION_MAX_BUTTON_CHARS) : noticeText(item.label, `actions[${index}].label`, NOTIFICATION_MAX_BUTTON_CHARS)
    return { id: `action-${index}`, kind: 'run', text, operation: { type: 'action.run', actionId: row.id, conversationId } }
  })
}

/**
 * Files to send, copied when sent: the tree that produced them may be gone when the user opens
 * them. Relative paths resolve inside `root` (no `.git`, no escape through links); an absolute path
 * is accepted inside `scratch` only, a check script's state directory, where it keeps what it
 * fetched between runs.
 */
export async function readNoticeFiles(value: unknown, root: string, scratch?: string): Promise<NotificationFile[]> {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string' || !entry.trim())) {
    throw new NoticeContentError('`files` must be a list of paths relative to the working directory.')
  }
  const paths = [...new Set(value.map((entry: string) => entry.trim()))]
  if (paths.length > NOTIFICATION_MAX_ATTACHMENTS) throw new NoticeContentError(`At most ${NOTIFICATION_MAX_ATTACHMENTS} files.`)
  const files: NotificationFile[] = []
  for (const path of paths) {
    const absolute = isAbsolute(path) && scratch ? await insideScratch(path, scratch) : await insideRoot(path, root, Boolean(scratch))
    const info = await lstat(absolute)
    if (!info.isFile()) throw new NoticeContentError(`${path} is not a regular file.`)
    if (info.size > NOTIFICATION_MAX_ATTACHMENT_BYTES) {
      throw new NoticeContentError(`${path} is larger than ${NOTIFICATION_MAX_ATTACHMENT_BYTES / 1024 / 1024} MB: attach a smaller extract and say where the full file is.`)
    }
    files.push({ filename: basename(path), content: await readFile(absolute) })
  }
  return files
}

async function insideRoot(path: string, root: string, scratchAllowed: boolean): Promise<string> {
  try {
    refuseGitInternals(path)
    return await resolveRealInside(root, path)
  } catch (err) {
    const hint = scratchAllowed ? 'Give a path relative to the working directory, or one inside SILLAGE_STATE_DIR.' : 'Give a path relative to your working directory, copying the file into it first if needed.'
    if (err instanceof DomainError) throw new NoticeContentError(`${path}: ${err.message} ${hint}`)
    throw err
  }
}

async function insideScratch(path: string, scratch: string): Promise<string> {
  const [base, target] = await Promise.all([realpath(scratch), realpath(path)]).catch(() => [null, null])
  if (!base || !target) throw new NoticeContentError(`${path}: no such file.`)
  const rel = relative(base, target)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new NoticeContentError(`${path}: an absolute path must lie inside SILLAGE_STATE_DIR.`)
  return path
}

export function openableUrl(url: string): boolean {
  if (!url || url.length > 2000 || /\s/.test(url)) return false
  if (url.startsWith('/')) return !/^\/[/\\]/.test(url)
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}
