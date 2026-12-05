import type { FastifyInstance } from 'fastify'
import { markNotificationsReadBodySchema, type NotificationDto, type NotificationInboxDto } from '@sillage/protocol'
import type { NotificationActions } from '../../notifications/actions.js'
import type { Notifications } from '../../notifications/dispatcher.js'
import { notFound } from '../errors.js'
import { requireUser } from '../require-user.js'

/** The account's notification history, Activity's unread rows and the buttons. Personal: each account reads, marks and acts only on its own. */
export function registerNotificationRoutes(app: FastifyInstance, notifications: Notifications, actions: NotificationActions): void {
  app.get('/api/notifications', async (request) => {
    const user = requireUser(request)
    const { cursor } = request.query as { cursor?: string }
    return notifications.list(user.id, cursor || null)
  })

  app.get('/api/notifications/inbox', async (request): Promise<NotificationInboxDto> => {
    const user = requireUser(request)
    return { notifications: notifications.inbox(user.id) }
  })

  // A button pressed on a system notification opens Sillage on this one, wherever it sits in the history.
  app.get('/api/notifications/:id', async (request): Promise<NotificationDto> => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const notification = notifications.get(user.id, id)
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
}
