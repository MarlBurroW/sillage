import type { FastifyInstance } from 'fastify'
import { eq } from 'drizzle-orm'
import { conversations } from '@sillage/db'
import { resolveFeatureProposalBodySchema, type UserSettingsDto } from '@sillage/protocol'
import type { FeatureProposals } from '../../features/proposals.js'
import type { AppContext } from '../context.js'
import { forbidden, notFound } from '../errors.js'
import { requireUser } from '../require-user.js'
import { canReadConversation } from '../../conversations/access.js'
import { readStoredConfig } from '../../conversations/stored-config.js'

/**
 * Answering an agent's offer to turn a feature on (card 285). Only the conversation's owner
 * answers: the switch is theirs. Returns their settings, with the switch set.
 */
export function registerFeatureProposalRoutes(app: FastifyInstance, ctx: AppContext, proposals: FeatureProposals): void {
  app.post<{ Params: { id: string; requestId: string } }>('/api/conversations/:id/feature-proposals/:requestId', async (request): Promise<UserSettingsDto> => {
    const user = requireUser(request)
    const { outcome } = resolveFeatureProposalBodySchema.parse(request.body)
    if (!canReadConversation(ctx.db, request.params.id, user.id)) throw notFound('conversation_not_found', 'Conversation not found.')
    const conversation = ctx.db.select({ userId: conversations.userId, config: conversations.config }).from(conversations).where(eq(conversations.id, request.params.id)).get()
    if (!conversation || conversation.userId !== user.id) throw forbidden('conversation_write_forbidden', 'Only the conversation owner can write to it.')
    readStoredConfig('conversation', conversation.config)
    const settings = proposals.resolve(request.params.id, user.id, request.params.requestId, outcome)
    if (!settings) throw notFound('feature_proposal_not_found', 'This offer is no longer open.')
    return settings
  })
}
