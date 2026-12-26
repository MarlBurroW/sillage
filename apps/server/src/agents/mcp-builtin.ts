import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { BUILTIN_MCP_SERVER_NAME, isAcpAgent, type AgentConfig, type McpServer } from '@sillage/protocol'

/** Built-in Sillage MCP server mounted in conversations. Not a `mcp_servers` row: no user-declared command or secret, with reserved names preventing registry overrides. Still uses `McpServer` to pass adapters/inventory without special knowledge. Enabled by default; disable per conversation, default settings or instance `config.toml` for users wanting CLI interfaces only. */

/** ID distinct from registry UUIDs. */
export const BUILTIN_MCP_SERVER_ID = 'builtin:sillage'

/** Server file under source or bundle layouts. Development `src/agents/mcp-builtin.ts` finds neighboring `src/mcp/`; production bundles to `dist/main.js` and copies `.mjs` to `dist/mcp/`. Test both candidates rather than environment flags, which mislead when bundles run from repositories. */
export function resolveEntry(): string {
  const candidates = [
    join(import.meta.dirname, '../mcp/sillage-mcp.mjs'),
    join(import.meta.dirname, 'mcp/sillage-mcp.mjs'),
  ]
  const found = candidates.find((path) => existsSync(path))
  if (!found) {
    throw new Error(`Serveur MCP Sillage introuvable (cherché : ${candidates.join(', ')})`)
  }
  return found
}

export interface BuiltinMcpParams {
  /** Global config.toml switch. */
  enabled: boolean
  config: AgentConfig
  databasePath: string
  projectId: string | null
  conversationId: string
  /** Project memory directory where Codex `write_memory` writes. */
  /** Null in native mode, omitting memory tools. */
  memoryRoot?: string
  memoryDir: string | null
  /** Tools of the families switched off for this project (`disabledSillageTools`). */
  disabledTools?: string[]
  /** `familyTableForMcp()`: lets the server apply another project's switches to cross-project calls. */
  familyTable?: string
  /** The welcome conversation: the server offers its own tools (card 285). */
  welcome?: boolean
  /** A guided review's reading session: the server lists its two tools and nothing else (card 361). */
  review?: boolean
}

/** Marks the welcome conversation's server; Codex reads it to approve that server's tools in advance. */
export const WELCOME_MCP_ENV = 'SILLAGE_MCP_WELCOME'

/** Marks a guided review's reading session, whose tools Codex must not ask about either. */
export const REVIEW_MCP_ENV = 'SILLAGE_MCP_REVIEW'

/**
 * The configuration promises the CLI only the MCP servers it declares (Claude's `strictMcp`): no
 * server Sillage adds itself joins them, neither the built-in one nor the browsers'. The one test
 * every launch and the browser panel make, so none of them hands over a server another withholds.
 */
export function declaredMcpOnly(config: AgentConfig): boolean {
  return config.agent === 'claude' && config.strictMcp
}

/** Null when disabled according to the contract above. `strictMcp` overrides activation: promising only declared servers cannot retain platform exceptions. */
export function builtinMcpEnabled(enabled: boolean, config: AgentConfig): boolean {
  if (!enabled || !config.sillageMcp) return false
  return !declaredMcpOnly(config)
}

export function builtinMcpServer(params: BuiltinMcpParams): McpServer | null {
  const { enabled, config, databasePath, projectId, conversationId, memoryDir } = params
  if (!builtinMcpEnabled(enabled, config)) return null

  return {
    id: BUILTIN_MCP_SERVER_ID,
    name: BUILTIN_MCP_SERVER_NAME,
    enabled: true,
    projectId: null,
    transport: {
      type: 'stdio',
      // Use process.execPath rather than node: systemd has a minimal PATH and nothing
      // guarantees the CLI's Node matches the server runtime.
      command: process.execPath,
      args: [resolveEntry()],
      // Scope only, never secrets: direct database reads need no tokens,
      // and process environments remain readable
      // to anyone with machine shell access.
      env: {
        SILLAGE_MCP_DB: databasePath,
        ...(projectId ? { SILLAGE_MCP_PROJECT: projectId } : { SILLAGE_MCP_PERSONAL: '1', ...(params.memoryRoot ? { SILLAGE_MCP_MEMORY_ROOT: params.memoryRoot } : {}) }),
        SILLAGE_MCP_CONVERSATION: conversationId,
        ...(memoryDir ? { SILLAGE_MCP_MEMORY: memoryDir } : {}),
        ...(params.disabledTools?.length ? { SILLAGE_MCP_TOOLS_OFF: params.disabledTools.join(',') } : {}),
        ...(params.familyTable ? { SILLAGE_MCP_TOOL_FAMILIES: params.familyTable } : {}),
        ...(params.welcome ? { [WELCOME_MCP_ENV]: '1' } : {}),
        ...(params.review ? { [REVIEW_MCP_ENV]: '1' } : {}),
        // ACP does not say which servers an agent started: this one says it itself (`mcp_started`).
        ...(isAcpAgent(config.agent) ? { SILLAGE_MCP_ANNOUNCE: '1' } : {}),
      },
    },
    createdAt: 0,
    updatedAt: 0,
  }
}
