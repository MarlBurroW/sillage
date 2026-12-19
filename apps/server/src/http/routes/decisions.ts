import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { answerDecisionBodySchema, requestedDecisionSources } from '@sillage/protocol'
import type { DecisionService } from '../../decisions/service.js'
import { lenientQueryText, parseQuery } from '../query.js'
import { requireUser } from '../require-user.js'

/**
 * Both fall back rather than refuse: any `status` but `all` lists pending decisions, and
 * `requestedDecisionSources` keeps the known names of `sources`, the baseline when none is.
 */
const listQuerySchema = z.object({ status: lenientQueryText, sources: lenientQueryText })
const sourcesQuerySchema = listQuerySchema.pick({ sources: true })

/** Account decisions: pending items, history and responses. */
export function registerDecisionRoutes(app: FastifyInstance, decisions: DecisionService): void {
  app.get('/api/decisions', async (request) => {
    const user = requireUser(request)
    const { status, sources } = parseQuery(listQuerySchema, request)
    return { decisions: decisions.list(user.id, status === 'all' ? 'all' : 'pending', requestedDecisionSources(sources)) }
  })

  app.get('/api/decisions/:id', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const { sources } = parseQuery(sourcesQuerySchema, request)
    // Report not found rather than render invalid data: an old tab opened from a toast
    // says 'decision not found' instead of crashing.
    return decisions.get(user.id, id, requestedDecisionSources(sources))
  })

  app.post('/api/decisions/:id/answer', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    return decisions.answer(user.id, id, answerDecisionBodySchema.parse(request.body))
  })
}
