import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isAcpAgent, type McpConsentDto, type McpDecision, type ApiTokenPermissionUpdate, type ApiExecutionPolicy, type AgentKind, type AgentModelDto, type ApiScope, type ApiTokenDto, type BuiltinAgent, type CreatedApiTokenDto } from '@sillage/protocol'
import { agentLabel, agentList } from './agent-identities'
import { api } from './api'
import type { translate } from './i18n'

/**
 * API tokens for machine clients. Secrets travel once in creation responses: no hook can reread
 * them because no route returns them. Screens must display them immediately or lose them.
 */

const TOKENS_KEY = ['api-tokens']

/**
 * The CLIs a token without rules may use, in the order its forms list them. The built-in ones only:
 * its author agreed to these programs, not to whatever an administrator adds later.
 */
export const TOKEN_AGENTS: readonly BuiltinAgent[] = ['claude', 'codex', 'opencode', 'antigravity', 'copilot', 'grok']

/** For models and effort, the empty API value is a real choice. Select reserves it for its placeholder. */
export function keyDefaultField(value: string, onChange: (value: string) => void, options: { value: string; label: string }[]) {
  const own = ' own'
  return {
    value: value || own,
    options: options.map((option) => option.value ? option : { ...option, value: own }),
    onChange: (choice: string) => onChange(choice === own ? '' : choice),
  }
}

/** The target project isn't known yet. Offer the same effort choices as the list of allowed models. */
export function keyModelEfforts(models: Pick<AgentModelDto, 'value' | 'efforts'>[], allowed?: string[] | null) {
  const entries = models.filter((model) => !allowed || allowed.includes(model.value)).flatMap((model) => model.efforts)
  return [...new Map(entries.map((effort) => [effort.value, effort])).values()]
}

/** Only the picker uses synthetic values. Both automatic choices send an empty model to the server. */
export function keyModelField(
  t: typeof translate,
  policy: ApiExecutionPolicy,
  config: { agent: AgentKind; model: string },
  models: Pick<AgentModelDto, 'value' | 'displayName'>[],
  onChange: (model: string, policy: ApiExecutionPolicy) => void,
) {
  const project = ' project'
  const allowed = policy.agents.find((entry) => entry.agent === config.agent)?.models
  const labels = new Map(models.map((entry) => [entry.value, entry.displayName]))
  const values = new Set(allowed ?? labels.keys())
  if (config.model && !allowed) values.add(config.model)
  return keyDefaultField(policy.inheritProjectModel ? project : config.model, (choice) => {
    const next = { ...policy }
    if (choice === project) next.inheritProjectModel = true
    else delete next.inheritProjectModel
    onChange(choice === project ? '' : choice, next)
  }, [
    ...(!allowed ? [{ value: '', label: t('apiTokens.model.default') }] : []),
    { value: project, label: t('apiTokens.model.project') },
    ...[...values].map((value) => ({ value, label: labels.get(value) ?? value })),
  ])
}

/** What a token without rules may start, in words. "All CLIs" is exact only where nobody added one. */
export function impliedPolicyText(defaultAgent: AgentKind, t: typeof translate): string {
  if (isAcpAgent(defaultAgent)) return t('acp.tokens.legacyWith', { agent: agentLabel(defaultAgent) })
  return t(agentList().some(isAcpAgent) ? 'acp.tokens.legacy' : 'apiTokens.policy.legacy')
}

export function useApiTokens() {
  return useQuery({
    queryKey: TOKENS_KEY,
    queryFn: () => api.get<ApiTokenDto[]>('/api/tokens'),
  })
}

export interface CreateApiTokenInput {
  label: string
  scopes: ApiScope[]
  projectIds: string[]
  agent: AgentKind
  config: unknown
  executionPolicy: ApiExecutionPolicy
  expiresAt: number | null
  webhookUrl: string | null
}

export function useCreateApiToken() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: CreateApiTokenInput) =>
      api.post<CreatedApiTokenDto>('/api/tokens', input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: TOKENS_KEY }),
  })
}

export function useRevokeApiToken() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.patch<ApiTokenDto>(`/api/tokens/${id}`, { revoked: true }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: TOKENS_KEY }),
  })
}

export function useDeleteApiToken() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/api/tokens/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: TOKENS_KEY }),
  })
}

export function useUpdateApiTokenPermissions() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & ApiTokenPermissionUpdate) =>
      api.patch<ApiTokenDto>(`/api/tokens/${id}`, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: TOKENS_KEY }),
  })
}

export function useMcpConsent(handle: string) {
  const review = useQuery({
    queryKey: ['mcp-consent', handle],
    queryFn: () => api.post<McpConsentDto>('/api/mcp-access/review', { handle }),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
  const decide = useMutation({
    mutationFn: (decision: McpDecision) => api.post<{ redirect: string }>('/api/mcp-access/decide', { handle, decision }),
    onSuccess: ({ redirect }) => window.location.replace(redirect),
  })
  return { review, decide }
}
