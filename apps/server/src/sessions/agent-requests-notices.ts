import { lstat, readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { and, eq } from 'drizzle-orm'
import { notificationRecords, projectActions, projects, users, type ConversationRow } from '@sillage/db'
import {
  NOTIFICATION_MAX_ATTACHMENT_BYTES,
  NOTIFICATION_MAX_ATTACHMENTS,
  NOTIFICATION_MAX_BODY_CHARS,
  NOTIFICATION_MAX_BUTTON_CHARS,
  NOTIFICATION_MAX_LINKS,
  NOTIFICATION_MAX_MARKDOWN_CHARS,
  NOTIFICATION_MAX_RUN_BUTTONS,
  NOTIFICATION_MAX_TITLE_CHARS,
  type NotificationAction,
} from '@sillage/protocol'
import type { DecisionService } from '../decisions/service.js'
import type { AppContext } from '../http/context.js'
import { HttpError } from '../http/errors.js'
import { NotificationContentError, type NotificationFile, type Notifications } from '../notifications/dispatcher.js'
import { refuseGitInternals, resolveConversationCwd, resolveRealInside } from '../workspace.js'
import { Refusal } from './agent-requests-shared.js'

/**
 * `notify_user`: an autonomous session tells the owner of its task or board something, once per
 * run, with its own text, files from its working directory and a few buttons. It reaches them like
 * any notification (toast, push, Activity, history). The session's source and owner are the ones
 * decisions use (`DecisionService.sourceOf`), so both tools agree on who is behind a run.
 */
export class NoticeRequests {
  constructor(
    private readonly ctx: AppContext,
    private readonly decisions: Pick<DecisionService, 'sourceOf'>,
    private readonly notifications: Pick<Notifications, 'dispatch'>,
  ) {}

  async notify(requester: ConversationRow, payload: Record<string, unknown>): Promise<string> {
    const source = this.decisions.sourceOf(requester)
    if (!source || !requester.projectId) {
      throw new Refusal('This tool is only for autonomous sessions (scheduled tasks, automations, board maintenance). A person is reading this thread: say it in your reply.')
    }
    const title = textParam(payload.title, 'title', NOTIFICATION_MAX_TITLE_CHARS)
    const body = textParam(payload.body, 'body', NOTIFICATION_MAX_BODY_CHARS)
    const details = payload.details === undefined || payload.details === null || payload.details === ''
      ? null
      : textParam(payload.details, 'details', NOTIFICATION_MAX_MARKDOWN_CHARS)

    // One per run: a session that keeps notifying would bury the one notification that matters.
    const tag = `notice-${requester.id}`
    const earlier = this.ctx.db.select({ title: notificationRecords.title }).from(notificationRecords).where(eq(notificationRecords.tag, tag)).get()
    if (earlier) {
      throw new Refusal(`You already notified the user in this run (“${earlier.title}”): one notification per run. Everything belongs in that single notification; say anything else in your final reply.`)
    }

    const actions = [...links(payload.links), ...this.runButtons(requester.projectId, requester.id, payload.actions)]
    const files = await this.readFiles(requester, payload.files)
    const project = this.ctx.db.select({ name: projects.name }).from(projects).where(eq(projects.id, requester.projectId)).get()
    try {
      await this.notifications.dispatch(source.userId, {
        kind: 'notice',
        // A task's notices go with its other notifications (and its mute, later); board maintenance has its project.
        source: source.taskId ? { type: 'schedule', id: source.taskId } : { type: 'board', id: requester.projectId },
        projectId: requester.projectId,
        markdown: details ?? undefined,
        attachments: files,
        actions,
        // The history shows the text and files; the newest notification is at its top.
        push: { kind: 'notice', title, body, url: '/notifications', tag },
        toast: {
          kind: 'notice', title, body, conversationId: requester.id, projectId: requester.projectId,
          projectName: project?.name ?? '', sourceLabel: source.label, sourceKind: source.kind,
        },
      })
    } catch (err) {
      if (err instanceof NotificationContentError) throw new Refusal(err.message)
      throw err
    }
    const owner = this.ctx.db.select({ name: users.displayName }).from(users).where(eq(users.id, source.userId)).get()?.name ?? 'the owner'
    const attached = files.length ? `, with ${files.length} file${files.length > 1 ? 's' : ''}` : ''
    return `Notification sent to ${owner}: “${title}”${attached}. It stays in their Sillage history. Do not send another one in this run.`
  }

  /** Files from the session's own tree, copied when sent: the run's worktree may be gone when the user opens them. */
  private async readFiles(requester: ConversationRow, value: unknown): Promise<NotificationFile[]> {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string' || !entry.trim())) {
      throw new Refusal('`files` must be a list of paths relative to your working directory.')
    }
    const paths = [...new Set(value.map((entry: string) => entry.trim()))]
    if (paths.length > NOTIFICATION_MAX_ATTACHMENTS) throw new Refusal(`At most ${NOTIFICATION_MAX_ATTACHMENTS} files.`)
    const root = resolveConversationCwd(this.ctx.db, requester)
    const files: NotificationFile[] = []
    for (const path of paths) {
      let absolute: string
      try {
        refuseGitInternals(path)
        absolute = await resolveRealInside(root, path)
      } catch (err) {
        if (err instanceof HttpError) throw new Refusal(`${path}: ${err.message} Give a path relative to your working directory, copying the file into it first if needed.`)
        throw err
      }
      const info = await lstat(absolute)
      if (!info.isFile()) throw new Refusal(`${path} is not a regular file.`)
      if (info.size > NOTIFICATION_MAX_ATTACHMENT_BYTES) {
        throw new Refusal(`${path} is larger than ${NOTIFICATION_MAX_ATTACHMENT_BYTES / 1024 / 1024} MB: attach a smaller extract and say where the full file is.`)
      }
      files.push({ filename: basename(path), content: await readFile(absolute) })
    }
    return files
  }

  /** Buttons that run one of the project's actions: only approved ones, so an agent never decides what a click runs. */
  private runButtons(projectId: string, conversationId: string, value: unknown): NotificationAction[] {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value)) throw new Refusal('`actions` must be a list of `{ action, label? }`.')
    if (value.length > NOTIFICATION_MAX_RUN_BUTTONS) throw new Refusal(`At most ${NOTIFICATION_MAX_RUN_BUTTONS} action buttons.`)
    return value.map((entry: unknown, index) => {
      const item = (entry ?? {}) as { action?: unknown; label?: unknown }
      const actionId = typeof item.action === 'string' ? item.action.trim() : ''
      const row = actionId
        ? this.ctx.db.select().from(projectActions).where(and(eq(projectActions.id, actionId), eq(projectActions.projectId, projectId))).get()
        : undefined
      if (!row) throw new Refusal(`actions[${index}]: this project has no action “${actionId}”; list_actions gives the IDs.`)
      if (!row.approvedAt) throw new Refusal(`actions[${index}]: “${row.label}” awaits the user's review; only approved actions can become buttons.`)
      const text = item.label === undefined ? row.label.slice(0, NOTIFICATION_MAX_BUTTON_CHARS) : textParam(item.label, `actions[${index}].label`, NOTIFICATION_MAX_BUTTON_CHARS)
      return { id: `action-${index}`, kind: 'run', text, operation: { type: 'action.run', actionId: row.id, conversationId } }
    })
  }
}

/** Buttons that open a page: an http(s) address, or a Sillage path. Never another scheme, whatever an agent writes. */
function links(value: unknown): NotificationAction[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Refusal('`links` must be a list of `{ label, url }`.')
  if (value.length > NOTIFICATION_MAX_LINKS) throw new Refusal(`At most ${NOTIFICATION_MAX_LINKS} links.`)
  return value.map((entry: unknown, index) => {
    const item = (entry ?? {}) as { label?: unknown; url?: unknown }
    const text = textParam(item.label, `links[${index}].label`, NOTIFICATION_MAX_BUTTON_CHARS)
    const url = typeof item.url === 'string' ? item.url.trim() : ''
    if (!openableUrl(url)) throw new Refusal(`links[${index}].url must be an https:// address or a Sillage path starting with a single /.`)
    return { id: `link-${index}`, kind: 'open', to: url, text }
  })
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

function textParam(value: unknown, name: string, max: number): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) throw new Refusal(`The \`${name}\` parameter is required.`)
  if (text.length > max) throw new Refusal(`\`${name}\` is ${text.length} characters long; the limit is ${max}.`)
  return text
}
