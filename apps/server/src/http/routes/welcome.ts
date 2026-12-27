import type { FastifyInstance } from 'fastify'
import { eq } from 'drizzle-orm'
import { conversations } from '@sillage/db'
import { resolveWelcomeCardBodySchema, startWelcomeBodySchema } from '@sillage/protocol'
import type { WelcomeConversations } from '../../welcome/cards.js'
import type { AppContext } from '../context.js'
import { forbidden, notFound } from '../errors.js'
import { requireUser } from '../require-user.js'
import { canReadConversation } from '../../conversations/access.js'
import { readStoredConfig } from '../../conversations/stored-config.js'
import { conversationToDto } from './conversations.js'

/**
 * The welcome conversation (card 285): opening one for the signed-in account, and answering its
 * cards. Only the conversation's owner answers: the cards set their own settings.
 */
export function registerWelcomeRoutes(app: FastifyInstance, ctx: AppContext, welcome: WelcomeConversations): void {
  app.post('/api/welcome', async (request, reply) => {
    const user = requireUser(request)
    const body = startWelcomeBodySchema.parse(request.body)
    const row = await welcome.start(user.id, body)
    return reply.status(201).send(conversationToDto(row, user.id, 0, null, false))
  })

  app.post<{ Params: { id: string; requestId: string } }>('/api/conversations/:id/welcome/:requestId', async (request, reply) => {
    const user = requireUser(request)
    const body = resolveWelcomeCardBodySchema.parse(request.body)
    if (!canReadConversation(ctx.db, request.params.id, user.id)) throw notFound('conversation_not_found', 'Conversation not found.')
    const conversation = ctx.db.select({ userId: conversations.userId, config: conversations.config }).from(conversations).where(eq(conversations.id, request.params.id)).get()
    if (!conversation || conversation.userId !== user.id) throw forbidden('conversation_write_forbidden', 'Only the conversation owner can write to it.')
    readStoredConfig('conversation', conversation.config)
    if (!(await welcome.resolve(request.params.id, request.params.requestId, body))) {
      throw notFound('welcome_card_not_found', 'This card is no longer open.')
    }
    return reply.status(204).send()
  })
}
