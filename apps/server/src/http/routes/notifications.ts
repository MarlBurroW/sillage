import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { eq } from 'drizzle-orm'
import { scheduledTasks } from '@sillage/db'
import {
  deleteNotificationsBodySchema,
  markNotificationsReadBodySchema,
  muteNotificationsBodySchema,
  type DeleteNotificationsResult,
  type NotificationDetailDto,
  type NotificationDto,
  type NotificationInboxDto,
  type NotificationMutesDto,
} from '@sillage/protocol'
import type { NotificationActions } from '../../notifications/actions.js'
import type { Notifications } from '../../notifications/dispatcher.js'
import { requireReadableProject } from '../../projects/access.js'
import type { AppContext } from '../context.js'
import { notFound } from '../errors.js'
import { lenientQueryText, parseQuery } from '../query.js'
import { requireUser } from '../require-user.js'

/** A cursor the list cannot read, a repeated one included, starts from the first page. */
const listQuerySchema = z.object({ cursor: lenientQueryText })

/** The account's messages, the rail's unread count and the buttons. Personal: each account reads, marks, deletes and acts only on its own. */
export function registerNotificationRoutes(app: FastifyInstance, ctx: AppContext, notifications: Notifications, actions: NotificationActions): void {
  app.get('/api/notifications', async (request) => {
    const user = requireUser(request)
    const { cursor } = parseQuery(listQuerySchema, request)
    return notifications.list(user.id, cursor || null)
  })

  app.get('/api/notifications/inbox', async (request): Promise<NotificationInboxDto> => {
    const user = requireUser(request)
    return { notifications: notifications.inbox(user.id) }
  })

  app.get('/api/notifications/mutes', async (request): Promise<NotificationMutesDto> => {
    const user = requireUser(request)
    return { mutes: notifications.mutes(user.id) }
  })

  // Anyone who sees the task may silence it for themselves: a mute is personal, not a setting of the task.
  app.put('/api/notifications/mutes', async (request, reply) => {
    const user = requireUser(request)
    const { source, muted } = muteNotificationsBodySchema.parse(request.body)
    const task = ctx.db.select({ projectId: scheduledTasks.projectId }).from(scheduledTasks).where(eq(scheduledTasks.id, source.id)).get()
    if (!task) throw notFound('schedule_not_found', 'Scheduled task not found.')
    requireReadableProject(ctx.db, task.projectId, user.id, { archived: 'include' })
    notifications.setMute(user.id, source, muted)
    return reply.code(204).send()
  })

  // A message's page, and a button pressed on a system notification, wherever it sits in the list.
  app.get('/api/notifications/:id', async (request): Promise<NotificationDetailDto> => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const notification = notifications.detail(user.id, id)
    if (!notification) throw notFound('notification_not_found', 'Notification not found.')
    return notification
  })

  app.post('/api/notifications/:id/actions/:actionId', async (request): Promise<NotificationDto> => {
    const user = requireUser(request)
    const { id, actionId } = request.params as { id: string; actionId: string }
    return actions.run(user.id, id, actionId)
  })

  app.post('/api/notifications/read', async (request, reply) => {
    const user = requireUser(request)
    const body = markNotificationsReadBodySchema.parse(request.body)
    notifications.markRead(user.id, 'all' in body ? 'all' : body.ids)
    return reply.code(204).send()
  })

  app.post('/api/notifications/delete', async (request): Promise<DeleteNotificationsResult> => {
    const user = requireUser(request)
    return { deleted: await notifications.delete(user.id, deleteNotificationsBodySchema.parse(request.body)) }
  })
}
