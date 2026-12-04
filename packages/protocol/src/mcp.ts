import { z } from 'zod'
import { BROWSER_MCP_SERVER_NAME } from './browser.js'
import { USER_BROWSER_MCP_SERVER_NAME } from './user-browser.js'

/**
 * MCP servers registered in Sillage.
 *
 * One model for both CLIs because declarations are identical: transport, connection and
 * authentication details. Application differs, not description; those differences live in
 * runners.
 *
 * Follows Claude SDK `McpServerConfigForProcessTransport`, the only serializable part of its
 * union: `sdk` servers contain in-memory instances and cannot be stored or transported.
 */

/**
 * The name reaches the CLI, which prefixes exposed tools with it (`mcp__<name>__<tool>`).
 * Spaces or dots break model-side tool resolution, hence validation here rather than silent
 * cleanup on write.
 */
export const mcpServerNameSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9_-]+$/)

/**
 * Name of the MCP server Sillage mounts in every conversation.
 *
 * Reserved: a registry entry with this name would silently replace it in the name-keyed table
 * built by both CLIs.
 */
export const BUILTIN_MCP_SERVER_NAME = 'sillage'

/** Codex merges thread overrides into user tables, so its built-in transport needs its own name. */
export const CODEX_BUILTIN_MCP_SERVER_NAME = 'sillage_builtin'

/**
 * Checked on registry writes, not in `mcpServerNameSchema`: the schema also reads existing
 * rows. Entries predating the reservation must remain readable for renaming rather than making
 * the table unusable.
 *
 * `-` and `_` count as one: some CLIs turn one into the other in the names the model sees, and
 * the interface shows any of these spellings as Sillage's own tools.
 */
export function isReservedMcpServerName(name: string): boolean {
  const key = (value: string) => value.toLowerCase().replace(/_/g, '-')
  return [BUILTIN_MCP_SERVER_NAME, CODEX_BUILTIN_MCP_SERVER_NAME, BROWSER_MCP_SERVER_NAME, USER_BROWSER_MCP_SERVER_NAME].map(key).includes(key(name))
}

const stdioTransportSchema = z.object({
  type: z.literal('stdio'),
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  /**
   * Adds to, rather than replaces, the Sillage server environment: MCP servers retain `HOME`
   * and `PATH` without copying them here. Verified on both CLIs.
   */
  env: z.record(z.string()).default({}),
})

/**
 * OAuth sign-in for a remote server (MCP authorization spec). Present means each account signs
 * in from Sillage, which keeps the tokens and relays the CLI's requests with a fresh one: no CLI
 * can run the browser flow from a remote host, and a token pinned in a header at launch would
 * expire under a long session.
 *
 * Empty object for the common case: discovery and dynamic client registration need nothing
 * more. `clientId` (and `clientSecret`, a `{{secret.NOM}}` reference) serve providers that only
 * accept pre-registered applications.
 */
export const mcpOAuthSchema = z.object({
  clientId: z.string().min(1).optional(),
  clientSecret: z.string().min(1).optional(),
  /** Space-separated, as OAuth writes them; omitted lets the server's metadata decide. */
  scope: z.string().min(1).optional(),
})
export type McpOAuth = z.infer<typeof mcpOAuthSchema>

const httpTransportSchema = z.object({
  /** `sse` is the legacy transport, still used by existing servers. */
  type: z.enum(['http', 'sse']),
  url: z.string().url(),
  headers: z.record(z.string()).default({}),
  /** Streamable HTTP only: the relay cannot rewrite the endpoint an SSE server announces. */
  oauth: mcpOAuthSchema.optional(),
})

export const mcpTransportSchema = z.discriminatedUnion('type', [
  stdioTransportSchema,
  httpTransportSchema,
])
export type McpTransport = z.infer<typeof mcpTransportSchema>

export const mcpServerSchema = z.object({
  id: z.string(),
  name: mcpServerNameSchema,
  /**
   * Globally disabled: the server stays registered but is passed to no CLI. Avoids deleting and
   * re-entering it just to disable it during diagnostics.
   */
  enabled: z.boolean(),
  transport: mcpTransportSchema,
  /**
   * Null for instance-wide servers offered to every conversation. A project server applies to all
   * conversations of that project without selection, and is invisible elsewhere.
   */
  projectId: z.string().nullable().default(null),
  createdAt: z.number(),
  updatedAt: z.number(),
})
export type McpServer = z.infer<typeof mcpServerSchema>

/** Where an agent-proposed server lands: the instance registry or the current project only. */
export const mcpInstallScopeSchema = z.enum(['global', 'project'])
export type McpInstallScope = z.infer<typeof mcpInstallScopeSchema>

/**
 * Keys whose literal values are refused in agent proposals. The agent must reference a stored
 * secret instead, so the user types the value in the confirmation form and nothing sensitive
 * transits through the model or the journal.
 */
const SENSITIVE_KEY = /(token|secret|password|passwd|api[_-]?key|apikey|authorization|credential|private[_-]?key)/i

/** Transport entries that look like credentials written in clear. */
export function clearTextSecrets(transport: McpTransport): string[] {
  const pairs = transport.type === 'stdio'
    ? transport.env
    : { ...transport.headers, ...(transport.oauth?.clientSecret ? { clientSecret: transport.oauth.clientSecret } : {}) }
  return Object.entries(pairs)
    .filter(([key, value]) => SENSITIVE_KEY.test(key) && value.trim().length > 0 && !/\{\{\s*secret\./.test(value))
    .map(([key]) => key)
}

/**
 * Server state as reported by the CLI.
 *
 * Vocabulary unified from two protocols that describe different things: Claude publishes
 * per-server status; Codex publishes startup and authentication states separately. Runners
 * reduce both to this shape.
 */
export const mcpServerStateSchema = z.enum([
  'pending',
  /** Passed to a CLI that does not report server health; a successful call confirms connection. */
  'configured',
  'connected',
  'failed',
  /**
   * Server responds but requires authentication: an OAuth server the account has not signed in
   * to, or one whose authentication only the CLI could perform.
   */
  'needs-auth',
  'disabled',
])
export type McpServerState = z.infer<typeof mcpServerStateSchema>

export const mcpServerStatusSchema = z.object({
  name: z.string(),
  state: mcpServerStateSchema,
  /**
   * Tools actually advertised by the server, not those expected. The only way users can verify
   * that a server does what they think it does.
   */
  tools: z.array(z.string()).default([]),
  error: z.string().nullable().default(null),
  /** Discovery can fail after connection succeeds; keep both facts visible. */
  toolsError: z.string().nullable().optional(),
  /**
   * Server from CLI files (`~/.claude.json`, `config.toml`, claude.ai connectors), not Sillage.
   * The UI must show it without offering edits: Sillage does not own it.
   */
  external: z.boolean().default(false),
})
export type McpServerStatus = z.infer<typeof mcpServerStatusSchema>
