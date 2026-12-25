import type { FastifyInstance } from 'fastify'
import type { AcpRegistryDto } from '@sillage/protocol'
import { z } from 'zod'
import { installHost, registryEntryDto, type AcpRegistry } from '../../acp-agents/registry.js'
import type { AcpAgents } from '../../acp-agents/service.js'
import { DomainError } from '../errors.js'
import { parseQuery, queryFlag } from '../query.js'
import { requireAdmin } from '../require-user.js'

/** Neither an answer of the official ACP registry nor a stored copy. */
export const registryUnavailable = () =>
  new DomainError('agent_registry_unavailable', 'The agent registry cannot be reached. Check the server\'s connection, then try again.', { status: 502 })

/** Opening the page twice in an hour asks the registry once. */
const MAX_AGE_MS = 60 * 60 * 1000
/** `?refresh=1` asks it again now. */
const querySchema = z.object({ refresh: queryFlag })

/** The official ACP registry (docs/ACP-AGENTS.md), as this machine could install from it. */
export function registerAcpRegistryRoutes(app: FastifyInstance, registry: AcpRegistry, agents: AcpAgents): void {
  app.get('/api/acp-registry', async (request): Promise<AcpRegistryDto> => {
    requireAdmin(request)
    const copy = await registry.read(parseQuery(querySchema, request).refresh ? 0 : MAX_AGE_MS)
    if (!copy) throw registryUnavailable()
    const { fetchedAt, stale, entries } = copy
    const installed = new Map(agents.list().flatMap(({ key, install }) => install ? [[install.registryId, key] as const] : []))
    const host = installHost()
    return { fetchedAt, stale, entries: entries.map((entry) => registryEntryDto(entry, host, installed.get(entry.id) ?? null)) }
  })
}
