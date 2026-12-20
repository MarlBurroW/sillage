import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { changePullRequestWatchSchema, watchPullRequestSchema } from '@sillage/protocol'
import type { PullRequestWatchService } from '../../pull-requests/service.js'
import { listWatches } from '../../pull-requests/store.js'
import type { AppContext } from '../context.js'
import { parseQuery } from '../query.js'
import { requireUser } from '../require-user.js'
import { assertScopeWriter } from '../scope-access.js'

const filter = z.object({ conversationId: z.string().min(1).optional(), projectId: z.string().min(1).optional() })
const attach = watchPullRequestSchema.extend({ projectId: z.string().min(1), conversationId: z.string().min(1) })

export function registerPullRequestRoutes(app: FastifyInstance, ctx: AppContext, service: PullRequestWatchService) {
  app.get('/api/projects/:id/pull-requests', (request) => {
    const { id } = request.params as { id: string }
    return service.project(id, requireUser(request).id)
  })
  app.patch('/api/projects/:id/pull-requests', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    assertScopeWriter(ctx, user, id)
    return service.updateSettings(id, user.id, request.body)
  })
  app.get('/api/pull-request-watches', async (request) => listWatches(ctx.db, requireUser(request).id, parseQuery(filter, request)))
  app.post('/api/pull-request-watches', async (request) => {
    const user = requireUser(request)
    const { url, conversationId, projectId } = attach.parse(request.body)
    return { id: await service.watch(projectId, conversationId, user.id, url) }
  })
  app.patch('/api/pull-request-watches/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    service.change(id, requireUser(request).id, changePullRequestWatchSchema.parse(request.body).action)
    return reply.status(204).send()
  })
}
