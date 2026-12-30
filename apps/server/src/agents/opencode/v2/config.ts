import { join } from 'node:path'
import type { McpServer as NativeMcpServer, PermissionRule } from '@sillage/opencode-bindings/v2'
import type { McpServer, McpServerState, McpServerStatus } from '@sillage/protocol'
import type { LaunchInputs } from '../config.js'

/**
 * OpenCode 2 launch configuration, in its native document format.
 *
 * 2.x still accepts the 1.x document in OPENCODE_CONFIG_CONTENT and translates it (probed 2.4.1:
 * `autoupdate` → `update`, `permission` → `permissions` rules, `bash` → `shell`, `mcp` →
 * `mcp.servers`). Writing the 2.x shape avoids depending on that compatibility layer, and is the
 * only way to set `codemode`.
 */
export interface Opencode2Config {
  update: 'disable'
  share: 'disabled'
  permissions: PermissionRule[]
  mcp: { servers: Record<string, Record<string, unknown>> }
  skills?: string[]
  /** Providers declared in Sillage (Settings › OpenCode › Endpoints), in OpenCode's own shape. */
  providers?: Record<string, unknown>
}

function toMcpEntry(server: McpServer): Record<string, unknown> {
  const { transport } = server
  // 2.x hides MCP tools behind a single `execute` tool running model-written JavaScript ("Code
  // Mode"). Direct calls keep Sillage's MCP tools readable in the thread and subject to their
  // own permissions (probed 2.4.1: `<server>_<tool>` instead of `execute`).
  const base = { disabled: false, codemode: false }
  if (transport.type === 'stdio') {
    return { type: 'local', command: [transport.command, ...transport.args], environment: transport.env, ...base }
  }
  return { type: 'remote', url: transport.url, headers: transport.headers, oauth: false, ...base }
}

/** The OpenCode API methods that change something; the API declares no other. */
const API_WRITES = ['POST', 'PUT', 'PATCH', 'DELETE']

/**
 * Since 2.7.0 an agent's script can call OpenCode's own API (`fetch("opencode:///api/…")`), which
 * OpenCode allows by default: with edits and commands on "ask", it set a project's setup command
 * and created a worktree, which ran it, without a single request (probed). Changing calls
 * therefore follow the stricter of the two settings. Earlier versions ignore the action.
 */
function apiWrites({ edit, bash }: LaunchInputs['config']['permissions']): PermissionRule[] {
  const effect = [edit, bash].includes('deny') ? 'deny' as const : [edit, bash].includes('ask') ? 'ask' as const : null
  return effect ? API_WRITES.map((method) => ({ action: 'opencode_api', resource: `${method} *`, effect })) : []
}

function toPermissions({ config, skillRoots, readableDirs }: LaunchInputs): PermissionRule[] {
  const { edit, bash, webfetch } = config.permissions
  const external = [...config.additionalDirectories, ...skillRoots, ...readableDirs]
  return [
    ...(edit ? [{ action: 'edit', resource: '*', effect: edit }] : []),
    ...(bash ? [{ action: 'shell', resource: '*', effect: bash }] : []),
    ...(webfetch ? [{ action: 'webfetch', resource: '*', effect: webfetch }] : []),
    ...apiWrites(config.permissions),
    ...external.map((dir) => ({ action: 'external_directory', resource: join(dir, '**'), effect: 'allow' as const })),
  ]
}

export function toOpencode2Config(inputs: LaunchInputs, providers: Record<string, unknown> = {}): Opencode2Config {
  return {
    // Per-conversation servers must neither self-update nor publish.
    update: 'disable',
    share: 'disabled',
    permissions: toPermissions(inputs),
    mcp: { servers: Object.fromEntries(inputs.mcpServers.map((server) => [server.name, toMcpEntry(server)])) },
    ...(inputs.skillRoots.length > 0 ? { skills: inputs.skillRoots.map((root) => join(root, 'skills')) } : {}),
    ...(Object.keys(providers).length > 0 ? { providers } : {}),
  }
}

const MCP_STATES: Record<NativeMcpServer['status']['status'], McpServerState> = {
  connected: 'connected',
  pending: 'pending',
  disabled: 'disabled',
  failed: 'failed',
  needs_auth: 'needs-auth',
}

/** GET /api/mcp inventory. Like 1.x, it omits individual tools. */
export function fromOpencode2McpStatus(servers: NativeMcpServer[], declared: McpServer[]): McpServerStatus[] {
  const ours = new Set(declared.map((server) => server.name))
  return servers.map(({ name, status }) => ({
    name,
    state: MCP_STATES[status.status] ?? 'pending',
    tools: [],
    error: 'error' in status ? status.error : null,
    external: !ours.has(name),
  }))
}
