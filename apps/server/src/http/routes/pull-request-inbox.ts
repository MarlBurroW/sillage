import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { commentPullRequestBodySchema, linkPullRequestCardBodySchema, mergePullRequestBodySchema, pullRequestRefSchema, reviewPullRequestBodySchema } from '@sillage/protocol'
import type { PullRequestInbox } from '../../pull-requests/inbox.js'
import type { PullRequestWork } from '../../pull-requests/work.js'
import { parseQuery } from '../query.js'
import { requireUser } from '../require-user.js'

const openFilter = z.object({ projectId: z.string().min(1).optional() })
const PULL = '/api/pull-requests/:owner/:name/:number'

/**
 * Each account reads and answers with its own GitHub token, so no project rule applies beyond
 * GitHub's. Cards and worktrees are the project's: any of its readers works with them.
 */
export function registerPullRequestInboxRoutes(app: FastifyInstance, inbox: PullRequestInbox, work: PullRequestWork) {
  app.get('/api/pull-requests', async (request) => inbox.inbox(requireUser(request).id))
  app.get('/api/pull-requests/open', async (request) => inbox.open(requireUser(request).id, parseQuery(openFilter, request).projectId))
  app.post('/api/pull-requests/refresh', async (request, reply) => {
    inbox.forget(requireUser(request).id)
    return reply.status(204).send()
  })
  app.get(PULL, async (request) => inbox.detail(requireUser(request).id, pullRequestRefSchema.parse(request.params)))
  app.get(`${PULL}/files`, async (request) => inbox.files(requireUser(request).id, pullRequestRefSchema.parse(request.params)))
  app.post(`${PULL}/comments`, async (request, reply) => {
    await inbox.comment(requireUser(request).id, pullRequestRefSchema.parse(request.params), commentPullRequestBodySchema.parse(request.body))
    return reply.status(204).send()
  })
  app.post(`${PULL}/reviews`, async (request, reply) => {
    await inbox.review(requireUser(request).id, pullRequestRefSchema.parse(request.params), reviewPullRequestBodySchema.parse(request.body))
    return reply.status(204).send()
  })
  app.post(`${PULL}/merge`, async (request) =>
    inbox.merge(requireUser(request).id, pullRequestRefSchema.parse(request.params), mergePullRequestBodySchema.parse(request.body).head))
  app.get(`${PULL}/links`, async (request) => work.links(requireUser(request).id, pullRequestRefSchema.parse(request.params)))
  app.post(`${PULL}/worktree`, async (request) => work.worktree(requireUser(request).id, pullRequestRefSchema.parse(request.params)))
  app.post(`${PULL}/cards`, async (request, reply) => {
    await work.linkCard(requireUser(request).id, pullRequestRefSchema.parse(request.params), linkPullRequestCardBodySchema.parse(request.body).cardId)
    return reply.status(204).send()
  })
  app.delete(`${PULL}/cards/:cardId`, async (request, reply) => {
    work.unlinkCard(requireUser(request).id, pullRequestRefSchema.parse(request.params), (request.params as { cardId: string }).cardId)
    return reply.status(204).send()
  })
}
