import type { FastifyInstance } from 'fastify'
import type { AcpInstallPlanDto, AcpRegistryDto } from '@sillage/protocol'
import { z } from 'zod'
import { installHost, REGISTRY_MAX_AGE_MS, registryEntryDto, registryUnavailable } from '../../acp-agents/registry.js'
import type { AcpAgents } from '../../acp-agents/service.js'
import { parseQuery, queryFlag } from '../query.js'
import { requireAdmin } from '../require-user.js'

/** `?refresh=1` asks it again now. */
const querySchema = z.object({ refresh: queryFlag })

/** The official ACP registry (docs/ACP-AGENTS.md), as this machine could install from it. */
export function registerAcpRegistryRoutes(app: FastifyInstance, agents: AcpAgents): void {
  app.get('/api/acp-registry', async (request): Promise<AcpRegistryDto> => {
    requireAdmin(request)
    const copy = await agents.registry.read(parseQuery(querySchema, request).refresh ? 0 : REGISTRY_MAX_AGE_MS)
    if (!copy) throw registryUnavailable()
    const { fetchedAt, stale, entries } = copy
    const installed = new Map(agents.list().flatMap(({ key, install }) => install ? [[install.registryId, key] as const] : []))
    const host = installHost()
    return { fetchedAt, stale, entries: entries.map((entry) => registryEntryDto(entry, host, installed.get(entry.id) ?? null)) }
  })

  app.get('/api/acp-registry/:id/plan', async (request): Promise<AcpInstallPlanDto> => {
    requireAdmin(request)
    return agents.plan((request.params as { id: string }).id)
  })
}
