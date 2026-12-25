import type { FastifyInstance } from 'fastify'
import { DomainError } from '../errors.js'
import { requireAdmin } from '../require-user.js'

/** Neither an answer of the official ACP registry nor a stored copy. */
export const registryUnavailable = () =>
  new DomainError('agent_registry_unavailable', 'The agent registry cannot be reached. Check the server\'s connection, then try again.', { status: 502 })

/** The official ACP registry (docs/ACP-AGENTS.md), which this server does not read. */
export function registerAcpRegistryRoutes(app: FastifyInstance): void {
  app.get('/api/acp-registry', async (request) => {
    requireAdmin(request)
    throw registryUnavailable()
  })
}
