import type {
  McpServerStatus as CodexMcpServerStatus,
  ThreadStartParams,
} from '@sillage/codex-bindings/v2'
import { CODEX_BUILTIN_MCP_SERVER_NAME, type McpServer, type McpServerState, type McpServerStatus } from '@sillage/protocol'
import { BUILTIN_MCP_SERVER_ID } from '../mcp-builtin.js'

/**
 * Translate Sillage registry to Codex configuration and back. Codex reads MCP only through
 * configuration without setMcpServers. Apply thread overrides rather than writing user config.toml,
 * preserving their file and supporting per-conversation activation.
 */

/** Built-in Codex MCP server present in every thread without explicit declaration. */
const BUILTIN_SERVERS = new Set(['codex_apps'])

type ThreadConfig = NonNullable<ThreadStartParams['config']>
type ConfigValue = NonNullable<ThreadConfig[string]>

function codexServerName(server: McpServer): string {
  return server.id === BUILTIN_MCP_SERVER_ID ? CODEX_BUILTIN_MCP_SERVER_NAME : server.name
}

/**
 * Overrides for config in thread/start and thread/resume. Always supply even when empty: missing
 * keys and empty tables are equivalent, while unconditional objects avoid call-site branching.
 */
export function toCodexThreadConfig(servers: McpServer[]): ThreadConfig {
  const entries = servers.map((server): [string, ConfigValue] => {
    const { transport } = server
    // Naming and filing the current conversation is platform metadata, with human titles protected by the daemon.
    const naming = server.id === BUILTIN_MCP_SERVER_ID
      ? { tools: { rename_session: { approval_mode: 'approve' }, set_topic: { approval_mode: 'approve' } } }
      : {}
    if (transport.type === 'stdio') {
      return [
        codexServerName(server),
        { command: transport.command, args: transport.args, env: transport.env, ...naming },
      ]
    }
    // Codex does not distinguish HTTP and SSE configuration; it infers transport
    // from URL presence.
    return [codexServerName(server), { url: transport.url, http_headers: transport.headers }]
  })

  return { mcp_servers: Object.fromEntries(entries) }
}

/**
 * Codex separates startup and authentication states that Claude combines. Missing authentication
 * takes precedence because users can directly fix it.
 */
const STARTUP_STATES: Record<string, McpServerState> = {
  starting: 'pending',
  ready: 'connected',
  failed: 'failed',
  /** Abandoned startup: the server is neither present nor still starting. */
  cancelled: 'failed',
}

/** Latest startup status per server from mcpServer/startupStatus/updated. */
export interface CodexMcpStartup {
  status: string
  error: string | null
}

export function fromCodexMcpStatus(
  statuses: CodexMcpServerStatus[],
  declared: McpServer[],
  startup: Map<string, CodexMcpStartup>,
): McpServerStatus[] {
  const ours = new Set(declared.map(codexServerName))

  return statuses.map((status) => {
    const latest = startup.get(status.name)
    // Inventory entries without startup announcements were already running
    // before Sillage subscribed. Use connected rather than pending, which would
    // leave functioning servers displayed as starting.
    const state = status.authStatus === 'notLoggedIn'
      ? 'needs-auth'
      : (latest ? (STARTUP_STATES[latest.status] ?? 'pending') : 'connected')

    return {
      name: status.name,
      state,
      tools: Object.keys(status.tools ?? {}),
      error: latest?.error ?? null,
      toolsError: status.toolsError ?? null,
      external: !ours.has(status.name) || BUILTIN_SERVERS.has(status.name),
    }
  })
}
