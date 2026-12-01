import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import type {
  AnswerMcpInstallBody,
  McpOAuthConnection,
  McpOAuthStartDto,
  McpServer,
  McpServerListDto,
  McpTransport,
} from '@sillage/protocol'
import { api } from './api'

/**
 * MCP server registry: global servers and each project's. Everyone reads what they can see so
 * composers can offer it. Writes follow the scope rule, enforced server-side: administrators for
 * global servers, the project owner for a project's.
 */

const MCP_KEY = ['mcp', 'servers']

export function useMcpServers() {
  return useQuery({
    queryKey: MCP_KEY,
    queryFn: () => api.get<McpServerListDto>('/api/mcp/servers'),
    staleTime: 60_000,
  })
}

export interface McpServerInput {
  name: string
  enabled: boolean
  transport: McpTransport
  /** Null or absent for a global server. Set at creation only: a server does not change scope. */
  projectId?: string | null
}

/**
 * Registry entries a conversation of `projectId` can receive: global ones and its own
 * project's. Mirrors the server-side resolution, so the composer never offers a server the CLI
 * would not get.
 */
export function serversForProject(servers: McpServer[], projectId: string | null | undefined): McpServer[] {
  return servers.filter((server) => server.projectId === null || server.projectId === projectId)
}

/** Answers an agent's installation proposal shown in a conversation. */
export function answerMcpInstall(
  conversationId: string,
  requestId: string,
  body: AnswerMcpInstallBody,
): Promise<{ server: McpServer | null }> {
  return api.post(`/api/conversations/${conversationId}/mcp-installs/${requestId}`, body)
}

export function useCreateMcpServer() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: McpServerInput) => api.post<McpServer>('/api/mcp/servers', input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MCP_KEY }),
  })
}

export function useUpdateMcpServer() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...patch }: { id: string } & Partial<McpServerInput>) =>
      api.patch<McpServer>(`/api/mcp/servers/${id}`, patch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MCP_KEY }),
  })
}

export function useDeleteMcpServer() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/api/mcp/servers/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MCP_KEY }),
  })
}

/** Lets a surface outside the hooks above (the installation prompt) refresh the registry. */
export function useInvalidateMcpServers() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: MCP_KEY })
}

/**
 * Readable transport summary for the server list. Commands and URLs distinguish servers at a glance
 * better than names. Omit environment variables because they contain secrets and do not belong in
 * list rows.
 */
export function describeTransport(transport: McpTransport): string {
  return transport.type === 'stdio'
    ? [transport.command, ...transport.args].join(' ')
    : transport.url
}

/** Whether a registry entry asks each account to sign in rather than carrying its own credentials. */
export function usesOAuth(server: McpServer): boolean {
  return server.transport.type === 'http' && server.transport.oauth !== undefined
}

/** How long a started sign-in keeps the registry polled: the provider page may take a while. */
const SIGN_IN_WATCH_MS = 5 * 60_000

/**
 * The calling account's sign-in to OAuth servers. The provider page opens in a new tab, opened
 * before the request resolves or popup blockers refuse it; the flow ends on the server, so the
 * registry is polled until the connection shows up.
 */
export function useMcpOAuth() {
  const queryClient = useQueryClient()
  const { data } = useMcpServers()
  const connections = data?.connections ?? {}
  /** `previous`: the sign-in date before this attempt, so a new one is told apart without comparing clocks. */
  const [waiting, setWaiting] = useState<{ serverId: string; previous: number; startedAt: number } | null>(null)
  const [error, setError] = useState<{ serverId: string; message: string } | null>(null)

  const connection = (serverId: string): McpOAuthConnection | null => connections[serverId] ?? null
  const done = waiting ? (connections[waiting.serverId]?.connectedAt ?? 0) > waiting.previous : false

  useEffect(() => {
    if (!waiting || done) return
    const timer = window.setInterval(() => {
      if (Date.now() - waiting.startedAt > SIGN_IN_WATCH_MS) setWaiting(null)
      else void queryClient.invalidateQueries({ queryKey: MCP_KEY })
    }, 2000)
    return () => window.clearInterval(timer)
  }, [waiting, done, queryClient])

  useEffect(() => {
    if (done) setWaiting(null)
  }, [done])

  const signIn = (serverId: string) => {
    setError(null)
    const previous = connections[serverId]?.connectedAt ?? 0
    const tab = window.open('about:blank', '_blank')
    api.post<McpOAuthStartDto>(`/api/mcp/servers/${serverId}/oauth`, {}).then(
      ({ authorizationUrl }) => {
        // Desktop hands every external page to the system browser, so no blank tab exists there.
        if (tab) tab.location.href = authorizationUrl
        else window.open(authorizationUrl, '_blank', 'noopener')
        setWaiting({ serverId, previous, startedAt: Date.now() })
      },
      (err: unknown) => {
        tab?.close()
        setError({ serverId, message: err instanceof Error ? err.message : String(err) })
      },
    )
  }

  const signOut = useMutation({
    mutationFn: (serverId: string) => api.delete<void>(`/api/mcp/servers/${serverId}/oauth`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MCP_KEY }),
  })

  return {
    connection,
    /** Signed in and usable: no refresh failure since. */
    connected: (serverId: string) => connection(serverId) !== null && connection(serverId)?.error === null,
    signIn,
    signOut: (serverId: string) => signOut.mutate(serverId),
    waitingFor: waiting?.serverId ?? null,
    errorFor: (serverId: string) => (error?.serverId === serverId ? error.message : null),
  }
}
