import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  createAcpAgentBodySchema,
  installAcpAgentBodySchema,
  testAcpAgentBodySchema,
  updateAcpAgentBodySchema,
  type AcpAgentDto,
  type AcpAgentKey,
  type AcpAgentListDto,
  type AcpCheckDto,
  type CliInstallStateDto,
} from '@sillage/protocol'
import type { AcpAgents } from '../../acp-agents/service.js'
import { requireAdmin } from '../require-user.js'

/**
 * The agents an administrator adds (docs/ACP-AGENTS.md).
 *
 * Administrators only, reads included: these are the only routes that give a command line, a path
 * of the machine or the cause of a failure. What members read is in `/api/agents`. No route returns
 * the value of a secret, only the names of those a definition refers to.
 */
export function registerAcpAgentRoutes(app: FastifyInstance, agents: AcpAgents): void {
  const keyOf = (request: FastifyRequest) => (request.params as { key: AcpAgentKey }).key
  /** A new agent, or the removed one `restored`. One of the registry is there before it is installed. */
  const add = async (request: FastifyRequest, reply: FastifyReply, restored?: AcpAgentKey): Promise<{ agent: AcpAgentDto }> => {
    const user = requireAdmin(request)
    const body = createAcpAgentBodySchema.parse(request.body)
    if (body.source === 'registry') {
      const agent = agents.addEntry(await agents.registry.entry(body.registryId, body.version), body, user.id, restored)
      reply.status(202)
      return { agent: agents.toDto(agent) }
    }
    const agent = restored ? agents.restore(restored, body.name, body.launch, body) : agents.create(body.name, body.launch, body.asNew, body)
    reply.status(201)
    return { agent: agents.toDto(agent) }
  }

  app.get('/api/acp-agents', async (request): Promise<AcpAgentListDto> => {
    requireAdmin(request)
    return { agents: agents.list().map((agent) => agents.toDto(agent)), removed: agents.removed() }
  })

  app.post('/api/acp-agents', (request, reply) => add(request, reply))

  app.patch('/api/acp-agents/:key', async (request): Promise<{ agent: AcpAgentDto }> => {
    requireAdmin(request)
    return { agent: agents.toDto(agents.update(keyOf(request), updateAcpAgentBodySchema.parse(request.body))) }
  })

  app.delete('/api/acp-agents/:key', async (request, reply) => {
    requireAdmin(request)
    await agents.remove(keyOf(request))
    return reply.status(204).send()
  })

  app.post('/api/acp-agents/:key/restore', (request, reply) => add(request, reply, keyOf(request)))

  /** Answers before it is over: `AcpAgentDto.installState` tells the rest. */
  app.post('/api/acp-agents/:key/install', async (request, reply): Promise<CliInstallStateDto> => {
    const user = requireAdmin(request)
    const state = await agents.install(keyOf(request), installAcpAgentBodySchema.parse(request.body), user.id)
    reply.status(202)
    return state
  })

  app.delete('/api/acp-agents/:key/install', async (request, reply) => {
    requireAdmin(request)
    await agents.cancelInstall(keyOf(request))
    return reply.status(204).send()
  })

  app.post('/api/acp-agents/:key/rollback', async (request): Promise<{ agent: AcpAgentDto }> => {
    requireAdmin(request)
    return { agent: agents.toDto(agents.rollback(keyOf(request))) }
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
