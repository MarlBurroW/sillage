import { eq } from 'drizzle-orm'
import { notificationRecords, projects, users, type ConversationRow } from '@sillage/db'
import { NOTIFICATION_MAX_BODY_CHARS, NOTIFICATION_MAX_MARKDOWN_CHARS, NOTIFICATION_MAX_TITLE_CHARS, NOTIFICATIONS_PATH } from '@sillage/protocol'
import type { DecisionService } from '../decisions/service.js'
import type { AppContext } from '../http/context.js'
import { NotificationContentError, type Notifications } from '../notifications/dispatcher.js'
import { NoticeContentError, noticeLinks, noticeRunButtons, noticeText, readNoticeFiles } from '../notifications/notice-content.js'
import { resolveConversationCwd } from '../workspace.js'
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
    try {
      return await this.send(requester, payload)
    } catch (err) {
      if (err instanceof NoticeContentError || err instanceof NotificationContentError) throw new Refusal(err.message)
      throw err
    }
  }

  private async send(requester: ConversationRow, payload: Record<string, unknown>): Promise<string> {
    const source = this.decisions.sourceOf(requester)
    if (!source || !requester.projectId) {
      throw new Refusal('This tool is only for autonomous sessions (scheduled tasks, automations, board maintenance). A person is reading this thread: say it in your reply.')
    }
    const title = noticeText(payload.title, 'title', NOTIFICATION_MAX_TITLE_CHARS)
    const body = noticeText(payload.body, 'body', NOTIFICATION_MAX_BODY_CHARS)
    const details = payload.details === undefined || payload.details === null || payload.details === ''
      ? null
      : noticeText(payload.details, 'details', NOTIFICATION_MAX_MARKDOWN_CHARS)

    // One per run: a session that keeps notifying would bury the one notification that matters.
    const tag = `notice-${requester.id}`
    const earlier = this.ctx.db.select({ title: notificationRecords.title }).from(notificationRecords).where(eq(notificationRecords.tag, tag)).get()
    if (earlier) {
      throw new Refusal(`You already notified the user in this run (“${earlier.title}”): one notification per run. Everything belongs in that single notification; say anything else in your final reply.`)
    }

    const actions = [...noticeLinks(payload.links), ...noticeRunButtons(this.ctx.db, requester.projectId, requester.id, payload.actions)]
    const files = await readNoticeFiles(payload.files, resolveConversationCwd(this.ctx.db, requester))
    const project = this.ctx.db.select({ name: projects.name }).from(projects).where(eq(projects.id, requester.projectId)).get()
    await this.notifications.dispatch(source.userId, {
      kind: 'notice',
      // A task's notices go with its other notifications (and its mute, later); board maintenance has its project.
      source: source.taskId ? { type: 'schedule', id: source.taskId } : { type: 'board', id: requester.projectId },
      projectId: requester.projectId,
      markdown: details ?? undefined,
      attachments: files,
      actions,
      // The history shows the text and files; the newest notification is at its top.
      push: { kind: 'notice', title, body, url: NOTIFICATIONS_PATH, tag },
      toast: {
        kind: 'notice', title, body, conversationId: requester.id, taskId: source.taskId, projectId: requester.projectId,
        projectName: project?.name ?? '', sourceLabel: source.label, sourceKind: source.kind,
      },
    })
    const owner = this.ctx.db.select({ name: users.displayName }).from(users).where(eq(users.id, source.userId)).get()?.name ?? 'the owner'
    const attached = files.length ? `, with ${files.length} file${files.length > 1 ? 's' : ''}` : ''
    return `Notification sent to ${owner}: “${title}”${attached}. It stays in their Sillage history. Do not send another one in this run.`
  }
}
