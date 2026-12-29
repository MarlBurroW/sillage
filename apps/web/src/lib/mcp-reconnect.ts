import { useState } from 'react'
import type { AgentKind } from '@sillage/protocol'
import { useAgentCapabilities } from './agents'
import { reconnectMcpServer } from './conversations'

/**
 * Retries one failed MCP server of a running session, where the CLI can do that without a restart.
 * How it went comes back with the server's new state (`mcp.updated`): only the attempt under way and
 * a refused one are kept here.
 */
export function useMcpReconnect(conversationId: string | undefined, agent: AgentKind | undefined): {
  /** Null where a new session is the only retry. */
  reconnect: ((name: string) => void) | null
  pending: (name: string) => boolean
  errorFor: (name: string) => string | null
} {
  const [attempts, setAttempts] = useState<Record<string, { error: string | null }>>({})
  const able = useAgentCapabilities(agent).mcpReconnect && conversationId !== undefined
  const reconnect = (name: string) => {
    setAttempts((current) => ({ ...current, [name]: { error: null } }))
    reconnectMcpServer(conversationId!, name).then(
      () => setAttempts(({ [name]: _done, ...rest }) => rest),
      (err: unknown) => setAttempts((current) => ({ ...current, [name]: { error: err instanceof Error ? err.message : String(err) } })),
    )
  }
  return { reconnect: able ? reconnect : null, pending: (name) => attempts[name]?.error === null, errorFor: (name) => attempts[name]?.error ?? null }
}
