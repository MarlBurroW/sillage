import type { FastifyInstance, FastifyRequest } from 'fastify'
import {
  createAcpAgentBodySchema,
  testAcpAgentBodySchema,
  updateAcpAgentBodySchema,
  type AcpAgentDto,
  type AcpAgentKey,
  type AcpAgentListDto,
  type AcpCheckDto,
} from '@sillage/protocol'
import type { AcpAgents } from '../../acp-agents/service.js'
import { requireAdmin } from '../require-user.js'
import { registryUnavailable } from './acp-registry.js'

/**
 * The agents an administrator adds (docs/ACP-AGENTS.md).
 *
 * Administrators only, reads included: these are the only routes that give a command line, a path
 * of the machine or the cause of a failure. What members read is in `/api/agents`. No route returns
 * the value of a secret, only the names of those a definition refers to.
 */
export function registerAcpAgentRoutes(app: FastifyInstance, agents: AcpAgents): void {
  const keyOf = (request: FastifyRequest) => (request.params as { key: AcpAgentKey }).key
  /** A command of the machine: this server lists what the registry holds, and installs nothing from it. */
  const commandOf = (request: FastifyRequest) => {
    const body = createAcpAgentBodySchema.parse(request.body)
    if (body.source === 'registry') throw registryUnavailable()
    return body
  }

  app.get('/api/acp-agents', async (request): Promise<AcpAgentListDto> => {
    requireAdmin(request)
    return { agents: agents.list().map((agent) => agents.toDto(agent)), removed: agents.removed() }
  })

  app.post('/api/acp-agents', async (request, reply): Promise<{ agent: AcpAgentDto }> => {
    requireAdmin(request)
    const body = commandOf(request)
    const agent = agents.create(body.name, body.launch, body.asNew, body)
    reply.status(201)
    return { agent: agents.toDto(agent) }
  })

  app.patch('/api/acp-agents/:key', async (request): Promise<{ agent: AcpAgentDto }> => {
    requireAdmin(request)
    return { agent: agents.toDto(agents.update(keyOf(request), updateAcpAgentBodySchema.parse(request.body))) }
  })

  app.delete('/api/acp-agents/:key', async (request, reply) => {
    requireAdmin(request)
    await agents.remove(keyOf(request))
    return reply.status(204).send()
  })

  app.post('/api/acp-agents/:key/restore', async (request, reply): Promise<{ agent: AcpAgentDto }> => {
    requireAdmin(request)
    const body = commandOf(request)
    const agent = agents.restore(keyOf(request), body.name, body.launch, body)
    reply.status(201)
    return { agent: agents.toDto(agent) }
  })

  /** A failed check answers 200 like the others: it did what was asked. */
  app.post('/api/acp-agents/test', async (request): Promise<AcpCheckDto> => {
    requireAdmin(request)
    const { launch, secrets } = testAcpAgentBodySchema.parse(request.body)
    return agents.test(launch, secrets)
  })

  app.post('/api/acp-agents/:key/check', async (request): Promise<AcpCheckDto> => {
    requireAdmin(request)
    return agents.check(keyOf(request))
  })
}
