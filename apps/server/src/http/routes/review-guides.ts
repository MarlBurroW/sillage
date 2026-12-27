import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { pullRequestRefSchema, readReviewStepsBodySchema, type CreatePullReviewGuideBody, type CreateReviewGuideBody } from '@sillage/protocol'
import type { ReviewGuideService } from '../../review-guides/service.js'
import { parseQuery } from '../query.js'
import { requireUser } from '../require-user.js'

const filePath = z.object({ path: z.string().min(1).max(1000) })
const PULL_GUIDES = '/api/pull-requests/:owner/:name/:number/review-guides'

/**
 * Guided reviews of a conversation's changes: its readers may follow them, only its owner starts
 * one. Those of a pull request belong to the account that asked.
 */
export function registerReviewGuideRoutes(app: FastifyInstance, guides: ReviewGuideService): void {
  app.get('/api/conversations/:id/review-guides', async (request) => {
    const { id } = request.params as { id: string }
    return guides.list(id, requireUser(request).id)
  })
  app.post('/api/conversations/:id/review-guides', async (request, reply) => {
    const { id } = request.params as { id: string }
    return reply.status(201).send(await guides.create(id, requireUser(request).id, request.body as CreateReviewGuideBody))
  })
  app.get(PULL_GUIDES, async (request) => guides.listPull(requireUser(request).id, pullRequestRefSchema.parse(request.params)))
  app.post(PULL_GUIDES, async (request, reply) =>
    reply.status(201).send(await guides.createPull(requireUser(request).id, pullRequestRefSchema.parse(request.params), request.body as CreatePullReviewGuideBody)))
  app.get('/api/review-guides/:id', async (request) => {
    const { id } = request.params as { id: string }
    return guides.detail(id, requireUser(request).id)
  })
  app.get('/api/review-guides/:id/file-diff', async (request) => {
    const { id } = request.params as { id: string }
    return guides.fileDiff(id, requireUser(request).id, parseQuery(filePath, request).path)
  })
  app.patch('/api/review-guides/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    guides.markRead(id, requireUser(request).id, readReviewStepsBodySchema.parse(request.body).read)
    return reply.status(204).send()
  })
}
