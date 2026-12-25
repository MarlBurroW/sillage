import type { FastifyInstance, FastifyRequest } from 'fastify'
import { acpSignInCallbackBodySchema, acpSignInInputBodySchema, endAcpSignInQuerySchema, startAcpSignInBodySchema, type AcpAgentKey, type AcpSignInDto } from '@sillage/protocol'
import type { AcpAgents } from '../../acp-agents/service.js'
import { requireAdmin } from '../require-user.js'

/**
 * The sign-in of an added agent, shared by the instance (docs/ACP-AGENTS.md). Asked again and again
 * rather than pushed: whoever leaves for a browser and comes back, from another device too, reads the
 * same attempt. Its screen and what is typed there are nowhere else, logs included.
 */
export function registerAcpSignInRoutes(app: FastifyInstance, agents: AcpAgents): void {
  const keyOf = (request: FastifyRequest) => (request.params as { key: AcpAgentKey }).key

  app.get('/api/acp-agents/:key/sign-in', async (request): Promise<AcpSignInDto | null> => {
    requireAdmin(request)
    const key = keyOf(request)
    return agents.signInsOf(key).get(key)
  })

  app.post('/api/acp-agents/:key/sign-in', async (request, reply): Promise<AcpSignInDto> => {
    requireAdmin(request)
    const attempt = agents.startSignIn(keyOf(request), startAcpSignInBodySchema.parse(request.body))
    reply.status(201)
    return attempt
  })

  app.post('/api/acp-agents/:key/sign-in/input', async (request, reply) => {
    requireAdmin(request)
    const key = keyOf(request)
    agents.signInsOf(key).input(key, acpSignInInputBodySchema.parse(request.body))
    return reply.status(204).send()
  })

  app.post('/api/acp-agents/:key/sign-in/callback', async (request, reply) => {
    requireAdmin(request)
    const key = keyOf(request)
    await agents.signInsOf(key).callback(key, acpSignInCallbackBodySchema.parse(request.body).url)
    return reply.status(204).send()
  })

  app.delete('/api/acp-agents/:key/sign-in', async (request, reply) => {
    requireAdmin(request)
    const key = keyOf(request)
    await agents.signInsOf(key).cancel(key, endAcpSignInQuerySchema.parse(request.query).startedAt)
    return reply.status(204).send()
  })
}
