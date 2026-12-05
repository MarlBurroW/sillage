import { eq } from 'drizzle-orm'
import { conversations } from '@sillage/db'
import type { NotificationAction, NotificationActionResult, NotificationDto } from '@sillage/protocol'
import { loadAction, type ActionRunner } from '../actions/actions.js'
import type { DecisionService } from '../decisions/service.js'
import type { AppContext } from '../http/context.js'
import { HttpError, badRequest, conflict, notFound } from '../http/errors.js'
import { visibleProject } from '../http/routes/projects.js'
import type { TaskScheduler } from '../scheduler/task-scheduler.js'
import { writableTask } from '../scheduler/tasks.js'
import { resolveConversationCwd } from '../workspace.js'
import type { Notifications } from './dispatcher.js'

/**
 * Runs a notification's buttons. Each kind maps to an operation Sillage already exposes, through
 * the same rights check as its own route: a button is a shortcut, never a wider door. A button
 * acts once; its result then stands in for the buttons on every device.
 */
export class NotificationActions {
  constructor(
    private readonly ctx: AppContext,
    private readonly notifications: Pick<Notifications, 'get' | 'acted'>,
    private readonly decisions: Pick<DecisionService, 'answer'>,
    private readonly tasks: Pick<TaskScheduler, 'runNow'>,
    /** Absent in tests that run no project action. */
    private readonly actions?: Pick<ActionRunner, 'run'>,
  ) {}

  async run(userId: string, id: string, actionId: string): Promise<NotificationDto> {
    const notification = this.notifications.get(userId, id)
    if (!notification) throw notFound('notification_not_found', 'Notification not found.')
    const action = notification.actions.find((entry) => entry.id === actionId)
    if (!action) throw notFound('notification_action_not_found', 'This notification has no such button.')
    // A second press (another tab, a double click) reads the first one's result.
    if (notification.actionResult) return notification
    if (action.kind === 'open') throw badRequest('notification_action_opens', 'This button opens a page; nothing runs on the server.')
    const outcome = await this.execute(userId, notification, action)
    const result: NotificationActionResult = { actionId, outcome, at: Date.now() }
    this.notifications.acted(userId, id, result)
    return this.notifications.get(userId, id) ?? { ...notification, actionResult: result }
  }

  private async execute(userId: string, notification: NotificationDto, action: Exclude<NotificationAction, { kind: 'open' }>): Promise<NotificationActionResult['outcome']> {
    if (action.kind === 'reply') {
      if (notification.source.type !== 'decision') throw badRequest('notification_action_invalid', 'Only a decision can be answered from its notification.')
      try {
        await this.decisions.answer(userId, notification.source.id, { option: action.option, text: '' })
        return 'done'
      } catch (err) {
        // Answered on another device, withdrawn by the agent or past its deadline.
        if (err instanceof HttpError && err.code === 'decision_closed') return 'already'
        throw err
      }
    }
    // A settled source has nothing left to run for: the task already succeeded since.
    if (notification.resolvedAt !== null) throw conflict('notification_settled', 'This notification is already settled.')
    const { operation } = action
    if (operation.type === 'schedule.rerun') {
      writableTask(this.ctx.db, operation.taskId, userId)
      await this.tasks.runNow(operation.taskId)
      return 'done'
    }
    if (operation.type === 'action.run') {
      // The Actions menu's rule: a project the clicker sees, an action someone approved.
      const row = loadAction(this.ctx.db, operation.actionId)
      const project = visibleProject(this.ctx, row.projectId, userId)
      if (!project) throw notFound('project_not_found', 'Project not found.')
      if (!row.approvedAt) throw conflict('action_not_approved', 'Review this action before running it.')
      if (!this.actions) throw badRequest('notification_action_invalid', 'Actions are unavailable on this server.')
      // In the tree of the session that offered it, as a click in that conversation would.
      const session = operation.conversationId
        ? this.ctx.db.select().from(conversations).where(eq(conversations.id, operation.conversationId)).get()
        : undefined
      const inProject = session && session.projectId === row.projectId ? session : undefined
      await this.actions.run(row, inProject ? resolveConversationCwd(this.ctx.db, inProject) : project.workspacePath, inProject?.id ?? null)
      return 'done'
    }
    throw badRequest('notification_action_invalid', 'Unknown operation.')
  }
}
