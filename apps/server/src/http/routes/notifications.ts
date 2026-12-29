import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  deleteNotificationsBodySchema,
  markNotificationsReadBodySchema,
  muteNotificationsBodySchema,
  notificationListFilterSchema,
  type DeleteNotificationsResult,
  type NotificationDetailDto,
  type NotificationDto,
  type NotificationInboxDto,
  type NotificationMutesDto,
  type NotificationSendersDto,
} from '@sillage/protocol'
import type { NotificationActions } from '../../notifications/actions.js'
import type { Notifications } from '../../notifications/dispatcher.js'
import { readableTask } from '../../scheduler/tasks.js'
import type { AppContext } from '../context.js'
import { notFound } from '../errors.js'
import { lenientQueryText, parseQuery } from '../query.js'
import { requireUser } from '../require-user.js'

/**
 * A cursor the list cannot read, a repeated one included, starts from the first page. A sender
 * with nothing left gives an empty list; a filter that does not exist is refused, since the answer
 * would otherwise pass for it.
 */
const listQuerySchema = z.object({ cursor: lenientQueryText, sender: lenientQueryText, filter: notificationListFilterSchema.optional() })

/** The account's messages, the rail's unread count and the buttons. Personal: each account reads, marks, deletes and acts only on its own. */
export function registerNotificationRoutes(app: FastifyInstance, ctx: AppContext, notifications: Notifications, actions: NotificationActions): void {
  app.get('/api/notifications', async (request) => {
    const user = requireUser(request)
    const { cursor, sender, filter } = parseQuery(listQuerySchema, request)
    return notifications.list(user.id, cursor || null, { sender: sender || undefined, filter })
  })

  // The lines of the Notifications column, with what is left to read from each.
  app.get('/api/notifications/senders', async (request): Promise<NotificationSendersDto> => {
    const user = requireUser(request)
    return { senders: notifications.senders(user.id) }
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
    readableTask(ctx.db, source.id, user.id)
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
    notifications.markRead(user.id, markNotificationsReadBodySchema.parse(request.body))
    return reply.code(204).send()
  })

  app.post('/api/notifications/delete', async (request): Promise<DeleteNotificationsResult> => {
    const user = requireUser(request)
    return { deleted: await notifications.delete(user.id, deleteNotificationsBodySchema.parse(request.body)) }
  })
}
