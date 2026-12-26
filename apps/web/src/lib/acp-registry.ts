import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { foldForMatch, type AcpAgentDto, type AcpAgentKey, type AcpInstallPlanDto, type AcpRegistryDto, type InstallAcpAgentBody } from '@sillage/protocol'
import { ACP_AGENTS_KEY, ACP_REGISTRY_KEY, acpAgentPath, agentsChanged, type AcpAgentTarget } from './acp-agents'
import { api } from './api'

/** The official ACP registry, and what an administrator installs from it (docs/ACP-AGENTS.md). */

export type AcpRegistryEntry = AcpRegistryDto['entries'][number]

export function useAcpRegistry() {
  return useQuery({ queryKey: ACP_REGISTRY_KEY, queryFn: () => api.get<AcpRegistryDto>('/api/acp-registry') })
}

/** Asks the registry itself, where a page reads the server's copy, up to an hour old. Its answer may bring updates. */
export function useRefreshAcpRegistry() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.get<AcpRegistryDto>('/api/acp-registry?refresh=1'),
    onSuccess: (registry) => {
      client.setQueryData(ACP_REGISTRY_KEY, registry)
      return client.invalidateQueries({ queryKey: ACP_AGENTS_KEY })
    },
  })
}

/** What installing an entry would do here, as of now: read again at each opening. */
export function useAcpInstallPlan(registryId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['acp-install-plan', registryId],
    queryFn: ({ signal }) => api.get<AcpInstallPlanDto>(`/api/acp-registry/${registryId}/plan`, signal),
    enabled,
    gcTime: 0,
  })
}

/** Starts an installation, whose progress `AcpAgentDto.installState` tells. Gives the key of its agent. */
export function useInstallAcpAgent() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ target, name, registryId, order }: { target: AcpAgentTarget; name?: string; registryId: string; order: Partial<InstallAcpAgentBody> & Pick<InstallAcpAgentBody, 'version' | 'fingerprint'> }): Promise<AcpAgentKey> => {
      if (target.to === 'edit') {
        await api.post(`${acpAgentPath(target.key)}/install`, order)
        return target.key
      }
      const body = { source: 'registry', registryId, name, version: order.version, fingerprint: order.fingerprint, unverified: order.unverified }
      const { agent } = target.to === 'restore'
        ? await api.post<{ agent: AcpAgentDto }>(`${acpAgentPath(target.key)}/restore`, body)
        : await api.post<{ agent: AcpAgentDto }>('/api/acp-agents', { ...body, asNew: target.asNew })
      return agent.key
    },
    // A refusal too: it tells of an entry that moved, or of an agent added or removed elsewhere.
    onSettled: () => agentsChanged(client),
  })
}

export function useCancelAcpInstall(key: AcpAgentKey) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.delete<void>(`${acpAgentPath(key)}/install`),
    onSettled: () => agentsChanged(client),
  })
}

/** Exchanges the version in use with the one before it. */
export function useRollBackAcpAgent(key: AcpAgentKey) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<{ agent: AcpAgentDto }>(`${acpAgentPath(key)}/rollback`),
    onSettled: () => agentsChanged(client),
  })
}

/** The entries a search finds, by name, and the built-in CLIs last: Sillage runs those already. */
export function searchRegistry(entries: readonly AcpRegistryEntry[], query: string): AcpRegistryEntry[] {
  const terms = foldForMatch(query).trim().split(/\s+/).filter(Boolean)
  return entries
    .filter(({ id, name, description, authors }) => {
      const text = foldForMatch([id, name, description, ...authors].join(' '))
      return terms.every((term) => text.includes(term))
    })
    .sort((a, b) => Number(a.builtin !== null) - Number(b.builtin !== null) || a.name.localeCompare(b.name))
}

/** What an installation only does once somebody ticked it: `order` is what the tick adds to it. */
export type InstallConsent = {
  /** All that its box says: once one of it changes, nobody has agreed to it yet. */
  id: string
  required: boolean
} & (
  | { kind: 'unverified'; order: { unverified: true } }
  | { kind: 'changed'; former: string; order: { acceptDigest: string } }
  | { kind: 'scripts'; order: { scripts: readonly string[] } }
)

/** What to ask before a plan is carried out, for `agent` when it exists, or to run the code of the packages `scripts`. */
export function consentsFor({ version, verified, from, authors }: AcpInstallPlanDto, agent?: AcpAgentDto, scripts?: readonly string[]): InstallConsent[] {
  const consents: InstallConsent[] = []
  // What the last try found holds for the version it tried.
  const last = agent?.installState
  const { code, params = {} } = last?.status === 'failed' && last.version === version ? last : {}
  if (!verified) consents.push({ kind: 'unverified', id: [version, from, ...authors].join('\n'), required: true, order: { unverified: true } })
  // A checksum the registry gives since then decides instead.
  if (!verified && code === 'agent_digest_changed') {
    const now = String(params.current)
    consents.push({ kind: 'changed', id: now, required: true, former: String(params.previous), order: { acceptDigest: now } })
  }
  const packages = scripts ?? (params.packages ? String(params.packages).split(', ') : [])
  // Refused for doing worse, a version may only need them, or not.
  if (packages.length > 0) consents.push({ kind: 'scripts', id: packages.join('\n'), required: code !== 'agent_update_refused', order: { scripts: packages } })
  return consents
}
