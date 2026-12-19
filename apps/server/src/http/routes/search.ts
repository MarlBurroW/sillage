import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  SEARCH_MIN_QUERY,
  SEARCH_RESULT_LIMIT,
  type SearchMessageDto,
} from '@sillage/protocol'
import { searchMessages } from '../../search/search-messages.js'
import type { AppContext } from '../context.js'
import { parseQuery } from '../query.js'
import { requireUser } from '../require-user.js'

const searchQuerySchema = z.object({ q: z.string().optional(), projectId: z.string().optional() })

/**
 * Searches message content.
 *
 * Conversation titles are excluded: the full navigation list is already loaded
 * client-side, so in-memory filtering responds to typing without a network trip.
 */
export function registerSearchRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/search', async (request): Promise<SearchMessageDto[]> => {
    const user = requireUser(request)
    const { q, projectId } = parseQuery(searchQuerySchema, request)

    // Very short queries would return much of the journal in nearly random order.
    // Reject rather than serve them; the client applies the same threshold.
    const query = q?.trim() ?? ''
    if (query.length < SEARCH_MIN_QUERY) return []

    // Visibility stays enforced by the query: naming an invisible project returns nothing.
    return searchMessages(ctx.db, user.id, query, SEARCH_RESULT_LIMIT, projectId || undefined)
  })
}
