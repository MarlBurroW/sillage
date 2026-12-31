import { z } from 'zod'
import { agentConfigSchema } from './agent-config.js'
import { staticCapabilities } from './capabilities.js'
import { agentKindSchema, builtinAgentSchema, type AgentKind } from './events.js'
import { mcpPermissionsSchema, type McpPermission } from './mcp-permissions.js'

/**
 * API tokens: what a machine client presents in `Authorization: Bearer`.
 *
 * Tokens unlock only `/api/v1`, while session cookies unlock only the rest. This clear boundary
 * lets UI DTOs evolve without becoming public contracts and prevents stolen tokens from
 * accessing account administration.
 */

/**
 * `tasks:autonomous` is the unrestricted-mode scope: only it permits configurations where the
 * CLI asks nothing (`bypassPermissions`, or Codex `never` + `danger-full-access`), and any of an
 * added agent, whose modes nobody can vouch for. A dedicated scope rather than an option makes
 * arbitrary-execution tokens visible and revocable as such.
 */
export const apiScopeSchema = z.enum([
  'projects:read',
  'projects:write',
  'tasks:read',
  'tasks:write',
  'tasks:autonomous',
  /**
   * Project tools, via REST or MCP, acting on behalf of an account: history, board,
   * sessions, memory, launches. Kept separate from tasks because instructions and memory
   * are writable. This is an action scope, not a transport gate.
   */
  'mcp',
])
export type ApiScope = z.infer<typeof apiScopeSchema>

/** Cleartext prefix to recognize a token found in a configuration file. */
export const API_TOKEN_PREFIX = 'sillage_pat_'

/** Null lists allow every value; empty lists never silently mean unrestricted. */
export const apiAgentPermissionSchema = z.object({
  agent: agentKindSchema,
  models: z.array(z.string().trim().min(1)).min(1).nullable().default(null),
  efforts: z.array(z.string().trim().min(1)).min(1).nullable().default(null),
  /** Per-session spending cap, for the CLIs that enforce one (`budgetCap`). */
  maxBudgetUsd: z.number().positive().nullable().default(null),
}).strict().refine((rule) => staticCapabilities(rule.agent).budgetCap || rule.maxBudgetUsd === null, {
  message: 'Dollar budgets are supported only by Claude.',
})
export const apiExecutionPolicySchema = z.object({
  agents: z.array(apiAgentPermissionSchema).min(1),
  /** Resolve only the default CLI's model from the target project at launch. Omitted on existing keys. */
  inheritProjectModel: z.boolean().optional(),
}).strict().refine((policy) => new Set(policy.agents.map((rule) => rule.agent)).size === policy.agents.length, {
  message: 'Each CLI must appear only once.',
})
export type ApiAgentPermission = z.infer<typeof apiAgentPermissionSchema>
export type ApiExecutionPolicy = z.infer<typeof apiExecutionPolicySchema>

export const unrestrictedAgent = (agent: AgentKind): ApiAgentPermission => ({ agent, models: null, efforts: null, maxBudgetUsd: null })

/**
 * What a token without a policy allows: the built-in CLIs and its own default agent, without limits.
 * Its author agreed to those programs, not to whatever an administrator adds later: an added agent
 * takes a rule.
 */
export function impliedExecutionPolicy(defaultAgent: AgentKind): ApiExecutionPolicy {
  const agents = new Set<AgentKind>([...builtinAgentSchema.options, defaultAgent])
  return { agents: [...agents].map(unrestrictedAgent) }
}

export interface ApiTokenDto {
  id: string
  label: string
  /** First characters of the secret, the only part that can be shown again after creation. */
  hint: string
  scopes: ApiScope[]
  /** Present on OAuth connections with per-family permissions. */
  mcpPermissions?: McpPermission[]
  /** Allowed projects; empty means “all projects its user can see”. */
  projectIds: string[]
  agent: AgentKind
  config: unknown
  /** Null for a token without a policy, which allows `impliedExecutionPolicy`, unless `unreadable`. */
  executionPolicy: ApiExecutionPolicy | null
  /**
   * Set when a newer version saved this token's policy or default configuration: `config` is then
   * the stored value, the policy is not told, and the token can only be revoked.
   */
  unreadable?: true
  /** URL called on task events; null if the token requests none. */
  webhookUrl: string | null
  createdAt: number
  lastUsedAt: number | null
  expiresAt: number | null
  revokedAt: number | null
}

/**
 * Authentication secret is returned only once, at creation: only its hash is stored. The
 * webhook secret signs server-side and remains readable in the database; it is shown only here
 * because the screen has no reason to expose it afterwards.
 */
export interface CreatedApiTokenDto {
  token: ApiTokenDto
  secret: string
  webhookSecret: string
}

/**
 * Defaults and permissions are separate: callers may override model and effort within the
 * execution policy. Omitting a policy allows `impliedExecutionPolicy`.
 */
export const createApiTokenBodySchema = z.object({
  label: z.string().min(1).max(120),
  scopes: z.array(apiScopeSchema).min(1),
  projectIds: z.array(z.string()).default([]),
  agent: agentKindSchema,
  config: agentConfigSchema,
  executionPolicy: apiExecutionPolicySchema.nullable().default(null),
  expiresAt: z.number().int().positive().nullable().default(null),
  /** Task webhook destination. Optional: polling remains complete without it. */
  webhookUrl: z.string().url().nullable().default(null),
})

const updateExecutionPolicySchema = z.object({
  executionPolicy: apiExecutionPolicySchema,
  agent: agentKindSchema,
  config: agentConfigSchema,
}).strict()

/** Cookie-authenticated owners may revise execution limits without redistributing a secret. */
export const updateApiTokenBodySchema = z.union([
  z.object({ revoked: z.literal(true) }).strict(),
  updateExecutionPolicySchema,
])

/** Enabling delegation requires choosing its execution limits in the same request. */
export const updateMcpGrantBodySchema = z.union([
  z.object({ mcpPermissions: mcpPermissionsSchema.refine((value) => !value.includes('mcp:delegate')) }).strict(),
  updateExecutionPolicySchema.extend({ mcpPermissions: mcpPermissionsSchema.refine((value) => value.includes('mcp:delegate')) }),
])
export type ApiTokenPermissionUpdate = z.infer<typeof updateExecutionPolicySchema> | z.infer<typeof updateMcpGrantBodySchema>

/** One OAuth scope delegates access to MCP. The owner chooses the underlying actions at consent. */
export const MCP_HTTP_PATH = '/api/v1/mcp'
export const MCP_CONSENT_PATH = '/connect/mcp'
export const MCP_GRANT_DAYS = 90

/** Settings and OAuth discovery must agree, even when opened through a different origin. */
export function mcpPublicOrigin(url: { href: string; origin: string; protocol: string; hostname: string }): string | null {
  const local = url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
  if (url.protocol !== 'https:' && !local) return null
  // Reject credentials, paths, query strings and fragments.
  return url.href === url.origin + '/' ? url.origin : null
}

export interface McpConsentDto {
  origin: string
  refresh: boolean
  account: string
}

export const mcpAccessSchema = z.enum(['read', 'tasks', 'tools'])
export type McpAccess = z.infer<typeof mcpAccessSchema>

export const mcpDecisionSchema = z.discriminatedUnion('allow', [
  z.object({ allow: z.literal(false) }).strict(),
  z.object({
    allow: z.literal(true),
    projectIds: z.array(z.string().min(1)).min(1).max(500),
    access: z.union([mcpAccessSchema, mcpPermissionsSchema]),
    agent: builtinAgentSchema,
    /** A cached single-CLI consent page sends only its default. */
    agents: z.array(builtinAgentSchema).min(1).max(builtinAgentSchema.options.length).optional(),
  }).strict(),
]).refine((choice) => {
  if (!choice.allow) return true
  const { access, agent, agents } = choice
  if (Array.isArray(access) && access.includes('mcp:delegate') !== !!agents) return false
  return !agents || (access !== 'read' && agents.includes(agent) && new Set(agents).size === agents.length)
}, { message: 'Select each allowed CLI once and include the default CLI.' })
export type McpDecision = z.infer<typeof mcpDecisionSchema>
