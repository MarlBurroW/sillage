import {
  MCP_HTTP_PATH, mcpPublicOrigin, unrestrictedAgent,
  DEFAULT_ANTIGRAVITY_CONFIG, DEFAULT_CLAUDE_CONFIG, DEFAULT_GROK_CONFIG, agentConfigSchema, apiScopeSchema, configAccount, defaultConfigFor, effortOf, impliedExecutionPolicy, isPermissiveConfig, withEffort,
  type AgentConfig, type AgentKind, type AntigravityConfig, type ApiExecutionPolicy, type ApiScope, type ApiTokenDto, type CreatedApiTokenDto,
} from '@sillage/protocol'
import { useCatalogAccount } from '../../lib/agent-accounts'
import { effortsFor, useAgentModels, useConversationAgent } from '../../lib/agents'
import { keyModelEfforts, keyModelField, useUpdateApiTokenPermissions, type CreateApiTokenInput } from '../../lib/api-tokens'
import { useAppSettings } from '../../lib/app-settings'
import { useCapability } from '../../lib/instance'
import { useCarriedState } from '../../lib/carried-state'
import { useTranslate, type MessageKey } from '../../lib/i18n'

export { unrestrictedAgent }

export const SCOPES = apiScopeSchema.options

/** What each scope allows, in plain language: the name alone does not explain the limits of `tasks:write`. */
export const SCOPE_HINT_KEYS: Record<ApiScope, MessageKey> = {
  'projects:read': 'apiTokens.scope.projects:read',
  'projects:write': 'apiTokens.scope.projects:write',
  'tasks:read': 'apiTokens.scope.tasks:read',
  'tasks:write': 'apiTokens.scope.tasks:write',
  'tasks:autonomous': 'apiTokens.scope.tasks:autonomous',
  mcp: 'apiTokens.scope.mcp',
}

export const SCOPE_LABEL_KEYS: Record<ApiScope, MessageKey> = {
  'projects:read': 'apiTokens.scopeLabel.projectsRead',
  'projects:write': 'apiTokens.scopeLabel.projectsWrite',
  'tasks:read': 'apiTokens.scopeLabel.tasksRead',
  'tasks:write': 'apiTokens.scopeLabel.tasksWrite',
  'tasks:autonomous': 'apiTokens.scopeLabel.autonomous',
  mcp: 'apiTokens.scopeLabel.tools',
}

/**
 * Token permission modes that retain a CLI safeguard. `bypassPermissions` is deliberately
 * absent: it belongs to the phase-3 `tasks:autonomous` scope, not an ordinary form option.
 */
export const API_PERMISSION_MODES = ['manual', 'auto', 'acceptEdits', 'dontAsk', 'bypassPermissions'] as const
export type ApiPermissionMode = (typeof API_PERMISSION_MODES)[number]
export const PERMISSION_MODE_KEYS = {
  manual: 'composer.permission.manual',
  auto: 'composer.permission.auto',
  acceptEdits: 'composer.permission.acceptEdits',
  dontAsk: 'composer.permission.dontAsk',
  bypassPermissions: 'composer.permission.bypass',
} as const
/**
 * Grok modes configurable on a token: plan mode makes no sense for tasks nobody reviews before
 * execution. “Ask” reuses Claude's label.
 */
export const GROK_API_PERMISSION_MODES = ['default', 'auto', 'bypassPermissions'] as const
export type GrokApiPermissionMode = (typeof GROK_API_PERMISSION_MODES)[number]
export const GROK_PERMISSION_MODE_KEYS = {
  default: { label: 'composer.permission.manual', hint: 'composer.permission.manual.hint' },
  auto: { label: 'composer.permission.auto', hint: 'composer.grokPermission.auto.hint' },
  bypassPermissions: { label: 'composer.permission.bypass', hint: 'composer.permission.bypass.hint' },
} as const

/** Token purpose determines initially selected scopes and displayed fields. */
const DEFAULT_SCOPES: ApiScope[] = ['projects:read', 'tasks:read', 'tasks:write', 'mcp']

/** Both task operations and project tools can launch sessions. */
export const launchesTasks = (scopes: ApiScope[]) => scopes.includes('mcp') || scopes.includes('tasks:write')

/** Public documentation readable without signing into the instance. */
export const DOCS = {
  api: 'https://github.com/MarlBurroW/sillage/blob/main/docs/api.md',
  mcp: 'https://github.com/MarlBurroW/sillage/blob/main/docs/mcp.md',
}

/**
 * Addresses users copy elsewhere: those used to view the UI, which their tools will also reach.
 */
export const apiEndpoint = () => `${window.location.origin}/api/v1`
export const mcpEndpoint = () => window.location.origin + MCP_HTTP_PATH

/**
 * MCP client configuration examples. Special cases of the guide's three inputs (transport,
 * address, header): MCP is a standard, and every streamable HTTP client configures the same
 * information under different field names. Probed formats: Codex 0.162.1 `http_headers` (`codex
 * mcp get --json`), and `claude mcp add --header`.
 */
export const mcpJsonExample = (token: string) =>
  JSON.stringify(
    { mcpServers: { sillage: { type: 'http', url: mcpEndpoint(), headers: { Authorization: `Bearer ${token}` } } } },
    null,
    2,
  )
export const codexTomlExample = (token: string) =>
  `[mcp_servers.sillage]\nurl = "${mcpEndpoint()}"\nhttp_headers = { "Authorization" = "Bearer ${token}" }`
export const claudeCommandExample = (token: string) =>
  `claude mcp add --transport http sillage ${mcpEndpoint()} --header "Authorization: Bearer ${token}"`

/** Suggested lifetimes in days. `none` keeps the token valid until revoked. */
export const LIFETIMES = { none: null, '30': 30, '90': 90, '365': 365 } as const
export type LifetimeChoice = keyof typeof LIFETIMES
const DAY_MS = 24 * 60 * 60 * 1000

/** The windows of the page, whichever layout opened them: the secret of `created` is shown only once. */
export function useKeyWindows() {
  const [adding, setAdding] = useCarriedState('key.adding', false)
  const [created, setCreated] = useCarriedState<CreatedApiTokenDto | null>('key.created', null)
  return { adding, setAdding, created, setCreated }
}

/** What is open about an existing key. */
export const useKeyWindow = (token: ApiTokenDto) => useCarriedState<'edit' | 'revoke' | 'delete' | null>(`key.open:${token.id}`, null)

/** A new key as it is being filled, whatever form it is drawn in. `send` receives the whole of it. */
export function useKeyForm(send: (input: CreateApiTokenInput) => void) {
  const t = useTranslate()
  const [policy, setPolicy] = useCarriedState<ApiExecutionPolicy>('key.policy', { agents: [unrestrictedAgent('claude')] })
  const [label, setLabel] = useCarriedState('key.label', '')
  const [agent, setAgent] = useCarriedState<AgentKind>('key.agent', 'claude')
  const [model, setModel] = useCarriedState('key.model', '')
  const [effort, setEffort] = useCarriedState('key.effort', '')
  const [scopes, setScopes] = useCarriedState<ApiScope[]>('key.scopes', DEFAULT_SCOPES)
  const [projectIds, setProjectIds] = useCarriedState<string[]>('key.projectIds', [])
  const [projectMode, setProjectMode] = useCarriedState<'all' | 'selected'>('key.projectMode', 'all')
  const [lifetime, setLifetime] = useCarriedState<LifetimeChoice>('key.lifetime', 'none')
  const [webhookUrl, setWebhookUrl] = useCarriedState('key.webhookUrl', '')
  const [permissionMode, setPermissionMode] = useCarriedState<ApiPermissionMode>('key.permissionMode', 'manual')
  const [grokPermissionMode, setGrokPermissionMode] = useCarriedState<GrokApiPermissionMode>('key.grokPermissionMode', 'default')

  const [google, setGoogle] = useCarriedState<AntigravityConfig>('key.google', DEFAULT_ANTIGRAVITY_CONFIG)
  const { usable } = useConversationAgent(agent)
  const { data: catalog } = useAgentModels(agent, usable, agent === 'antigravity' ? google.account : null)
  const rules = policy.agents.map((entry) => entry.agent)
  const rule = policy.agents.find((entry) => entry.agent === agent)
  const models = (catalog?.models ?? []).filter((entry) => !rule?.models || rule.models.includes(entry.value))
  const efforts = (policy.inheritProjectModel ? keyModelEfforts(models) : effortsFor(models, model))
    .filter((entry) => !rule?.efforts || rule.efforts.includes(entry.value))
  const validPolicy = policy.agents.length > 0 && policy.agents.every((entry) => entry.models?.length !== 0 && entry.efforts?.length !== 0)
  const changePolicy = (next: ApiExecutionPolicy) => {
    setPolicy({ ...policy, agents: next.agents })
    const nextAgent = next.agents.find((entry) => entry.agent === agent) ?? next.agents[0]
    if (!nextAgent) return
    if (nextAgent.agent !== agent) chooseAgent(nextAgent.agent)
    if (!policy.inheritProjectModel && nextAgent.models && !nextAgent.models.includes(model)) setModel(nextAgent.models[0] ?? '')
    if (nextAgent.efforts && !nextAgent.efforts.includes(effort)) setEffort(nextAgent.efforts[0] ?? '')
  }

  const toggle = <T,>(list: T[], value: T): T[] =>
    list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value]

  /**
   * Allowing everything requires the dedicated scope: selecting it by hand would be easy to forget,
   * and the server would reject the whole form. The rule is the server's own (`isPermissiveConfig`).
   */
  const grantAutonomyIfNeeded = (next: AgentConfig) => {
    if (isPermissiveConfig(next) && !scopes.includes('tasks:autonomous')) setScopes([...scopes, 'tasks:autonomous'])
  }

  /** A CLI whose defaults already ask nothing brings the scope with it, as a mode chosen by hand does. */
  const chooseAgent = (next: AgentKind) => {
    setAgent(next)
    grantAutonomyIfNeeded(defaultConfigFor(next))
  }

  // A complete configuration built from CLI defaults: the form exposes only what a caller might
  // change; everything else retains its known value.
  let config: AgentConfig = { ...(agent === 'antigravity' ? google : defaultConfigFor(agent)), model }
  if (effort) config = withEffort(config, effort)
  if (config.agent === 'claude') config = { ...config, permissionMode }
  if (config.agent === 'grok') config = { ...config, permissionMode: grokPermissionMode }

  const pickAgent = (value: AgentKind) => {
    chooseAgent(value)
    const next = policy.agents.find((entry) => entry.agent === value)
    setModel(policy.inheritProjectModel ? '' : next?.models?.[0] ?? '')
    setEffort(next?.efforts?.[0] ?? '')
  }
  const modelField = keyModelField(t, policy, config, models, (value, next) => {
    setPolicy(next)
    setModel(value)
    if (!next.inheritProjectModel) setEffort(rule?.efforts?.[0] ?? '')
  })
  const pickPermission = (mode: ApiPermissionMode) => {
    setPermissionMode(mode)
    grantAutonomyIfNeeded({ ...DEFAULT_CLAUDE_CONFIG, permissionMode: mode })
  }
  const pickGrokPermission = (mode: GrokApiPermissionMode) => {
    setGrokPermissionMode(mode)
    // `auto` and `bypassPermissions` retain no human in the loop.
    grantAutonomyIfNeeded({ ...DEFAULT_GROK_CONFIG, permissionMode: mode })
  }
  const pickGooglePermission = (mode: AntigravityConfig['permissionMode']) => {
    const next = { ...google, permissionMode: mode }
    setGoogle(next)
    grantAutonomyIfNeeded(next)
  }

  const submit = () => {
    const days = LIFETIMES[lifetime]
    send({
      label: label.trim(),
      scopes,
      projectIds: projectMode === 'all' ? [] : projectIds,
      executionPolicy: policy,
      agent,
      config,
      expiresAt: days === null ? null : Date.now() + days * DAY_MS,
      // Hidden without task scopes: values entered before deselection must not be sent.
      webhookUrl: (launchesTasks(scopes) && webhookUrl.trim()) || null,
    })
  }

  return {
    policy, changePolicy, label, setLabel, agent, pickAgent, modelField, effort, setEffort, scopes, toggleScope: (scope: ApiScope) => setScopes(toggle(scopes, scope)),
    projectIds, setProjectIds, projectMode, setProjectMode, lifetime, setLifetime, webhookUrl, setWebhookUrl, permissionMode, pickPermission, grokPermissionMode, pickGrokPermission,
    google, setGoogle, pickGooglePermission, rule, rules, efforts, config, validPolicy, submit,
  }
}

/** What an existing key may do, being changed: its secret and the safeguards of its CLIs stay as they are. */
export function useKeyLimits(token: ApiTokenDto, onDone: () => void) {
  const t = useTranslate()
  const update = useUpdateApiTokenPermissions()
  const [permissions, setPermissions] = useCarriedState(`key.permissions:${token.id}`, token.mcpPermissions)
  const delegate = permissions?.includes('mcp:delegate') ?? true
  const [policy, setPolicy] = useCarriedState<ApiExecutionPolicy>(`key.limits:${token.id}`, () => token.executionPolicy
    ?? (token.mcpPermissions ? { agents: [unrestrictedAgent(token.agent)] } : impliedExecutionPolicy(token.agent)))
  const [config, setConfig] = useCarriedState(`key.config:${token.id}`, () => agentConfigSchema.parse(token.config))
  const { usable } = useConversationAgent(config.agent)
  const { data: catalog } = useAgentModels(config.agent, delegate && usable, useCatalogAccount(config.agent, configAccount(config)))
  const rule = policy.agents.find((entry) => entry.agent === config.agent)
  const models = catalog?.models ?? []
  const modelField = keyModelField(t, policy, config, models, (model, next) => {
    setPolicy(next)
    setConfig({ ...config, model })
  })
  const efforts = policy.inheritProjectModel ? keyModelEfforts(models, rule?.models) : effortsFor(models, config.model)
  const effortValues = rule?.efforts ?? efforts.map((entry) => entry.value)
  const effort = effortOf(config)
  const fit = (base: AgentConfig, next: ApiExecutionPolicy) => {
    const allowed = next.agents.find((entry) => entry.agent === base.agent) ?? next.agents[0]
    if (!allowed) return base
    let result = base.agent === allowed.agent ? { ...base } : { ...defaultConfigFor(allowed.agent) }
    if (policy.inheritProjectModel) result.model = ''
    else if (allowed.models && !allowed.models.includes(result.model)) result.model = allowed.models[0] ?? ''
    if (allowed.efforts && !allowed.efforts.includes(effortOf(result))) result = withEffort(result, allowed.efforts[0] ?? '')
    return result
  }
  return {
    update, permissions, setPermissions, delegate, policy, config, setConfig, rule, modelField, efforts, effortValues, effort,
    changePolicy: (next: ApiExecutionPolicy) => { setPolicy({ ...policy, agents: next.agents }); setConfig(fit(config, next)) },
    pickAgent: (agent: AgentKind) => setConfig(fit(agent === token.agent ? agentConfigSchema.parse(token.config) : defaultConfigFor(agent), policy)),
    valid: permissions?.length !== 0 && (!delegate || (policy.agents.length > 0 && policy.agents.every((entry) => entry.models?.length !== 0 && entry.efforts?.length !== 0))),
    submit: () => update.mutate(permissions && !delegate
      ? { id: token.id, mcpPermissions: permissions }
      : { id: token.id, ...(permissions && { mcpPermissions: permissions }), executionPolicy: policy, agent: config.agent, config }, { onSuccess: onDone }),
  }
}

/** OAuth clients must use the configured public origin even when Settings is open over a local link. */
export function useMcpOAuthEndpoint() {
  const server = useCapability('passwordAuth')
  const { data } = useAppSettings()
  if (!server || !data) return null
  const origin = URL.canParse(data.publicUrl) ? mcpPublicOrigin(new URL(data.publicUrl)) : null
  return { endpoint: origin?.startsWith('https://') ? origin + MCP_HTTP_PATH : null }
}
