import type { FastifyInstance } from 'fastify'
import { markNotificationsReadBodySchema, type NotificationInboxDto } from '@sillage/protocol'
import type { Notifications } from '../../notifications/dispatcher.js'
import { requireUser } from '../require-user.js'

/** The account's notification history and Activity's unread rows. Personal: each account reads and marks only its own. */
export function registerNotificationRoutes(app: FastifyInstance, notifications: Notifications): void {
  app.get('/api/notifications', async (request) => {
    const user = requireUser(request)
    const { cursor } = request.query as { cursor?: string }
    return notifications.list(user.id, cursor || null)
  })

  app.get('/api/notifications/inbox', async (request): Promise<NotificationInboxDto> => {
    const user = requireUser(request)
    return { notifications: notifications.inbox(user.id) }
  })

  app.post('/api/notifications/read', async (request, reply) => {
    const user = requireUser(request)
    const body = markNotificationsReadBodySchema.parse(request.body)
    notifications.markRead(user.id, 'all' in body ? 'all' : body.ids)
    return reply.code(204).send()
  })
}
