import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { conversations } from '@sillage/db'
import { readStoredConfig } from '../../conversations/stored-config.js'
import type { SessionRelay } from '../../sessions/session-relay.js'
import type { AppContext } from '../context.js'
import { badRequest, forbidden, notFound } from '../errors.js'
import { requireUser } from '../require-user.js'

/** Human actions on session messages withheld by Sillage: deliver despite safeguards or dismiss. Restricted to the recipient conversation's owner like sending messages: delivery restarts their agent and spends from their account. */
export function registerSessionMessageRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  relay: SessionRelay,
): void {
  const loadOwned = (conversationId: string, userId: string) => {
    const conversation = ctx.db
      .select({ userId: conversations.userId, config: conversations.config })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .get()
    if (!conversation) throw notFound('conversation_not_found', 'Conversation not found.')
    if (conversation.userId !== userId) {
      throw forbidden('conversation_write_forbidden', 'Only the conversation owner can write to it.')
    }
    readStoredConfig('conversation', conversation.config)
  }

  const gone = () =>
    badRequest('session_message_gone', 'This message has already been delivered or discarded.')

  app.post('/api/conversations/:id/session-messages/:messageId/release', async (request, reply) => {
    const user = requireUser(request)
    const { id, messageId } = request.params as { id: string; messageId: string }
    loadOwned(id, user.id)

    if (!(await relay.release(id, messageId))) throw gone()
    return reply.status(202).send({ accepted: true })
  })

  app.delete('/api/conversations/:id/session-messages/:messageId', async (request, reply) => {
    const user = requireUser(request)
    const { id, messageId } = request.params as { id: string; messageId: string }
    loadOwned(id, user.id)

    if (!relay.discard(id, messageId)) throw gone()
    return reply.status(204).send()
  })
}
