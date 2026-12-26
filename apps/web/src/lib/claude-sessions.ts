import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isAcpAgent, type AgentKind, type ClaudeSessionsDto, type ClaudeSyncDto, type ConversationDto } from '@sillage/protocol'
import { api } from './api'
import { queryKeys } from './query-keys'

/** Added agents come and go while the server runs: they share one address, where a built-in CLI has its own. */
const sessionsPath = (projectId: string | undefined, agent: AgentKind) => `/api/projects/${projectId}/${isAcpAgent(agent) ? `agent-sessions/${agent}` : `${agent}-sessions`}`

/**
 * Claude Code disk sessions for the project directory not yet linked to conversations. CLI and
 * daemon share an account: importing adopts the native ID rather than copying anything.
 */
export function useCliSessions(projectId: string | undefined, enabled: boolean, agent: AgentKind = 'claude', account: string | null = null) {
  return useQuery({
    queryKey: ['cli-sessions', projectId, agent, account],
    queryFn: () => api.get<ClaudeSessionsDto>(`${sessionsPath(projectId, agent)}${account ? `?account=${encodeURIComponent(account)}` : ''}`),
    enabled: Boolean(projectId) && enabled,
    staleTime: 30_000,
  })
}

export function useImportCliSession(projectId: string, agent: AgentKind = 'claude', account: string | null = null) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (sessionId: string) =>
      api.post<ConversationDto>(`${sessionsPath(projectId, agent)}/${encodeURIComponent(sessionId)}/import${account ? `?account=${encodeURIComponent(account)}` : ''}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() })
      void queryClient.invalidateQueries({ queryKey: ['cli-sessions', projectId, agent, account] })
    },
  })
}

/**
 * Catch up the log with CLI turns since the last opening. Recovered events arrive over WebSocket
 * like live output.
 */
export function syncClaudeConversation(conversationId: string): Promise<ClaudeSyncDto> {
  return api.post<ClaudeSyncDto>(`/api/conversations/${conversationId}/claude-sync`)
}
