import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isAcpAgent, type McpConsentDto, type McpDecision, type AgentConfig, type ApiExecutionPolicy, type AgentKind, type ApiScope, type ApiTokenDto, type BuiltinAgent, type CreatedApiTokenDto } from '@sillage/protocol'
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
    mutationFn: ({ id, ...body }: { id: string; executionPolicy: ApiExecutionPolicy; agent: AgentKind; config: AgentConfig }) =>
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
