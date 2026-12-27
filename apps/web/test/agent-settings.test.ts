import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, test } from 'node:test'
import { createElement, isValidElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  DEFAULT_CONFIGS,
  defaultConfigFor,
  type AcpAgentConfig,
  type AcpOption,
  type AgentConfig,
  type AgentEffortDto,
  type AgentModelDto,
  type AgentModelsDto,
  type AntigravityAccount,
  type BuiltinAgent,
  type BuiltinAgentConfig,
  type ClaudeAccount,
  type ClaudeSandboxSupportDto,
  type CodexAccount,
  type CopilotAccount,
  type GrokAccount,
  type McpServer,
  type McpServerStatus,
} from '@sillage/protocol'
import type { McpControlProps } from '../src/components/chat/McpControl'
import type { SettingGroup } from '../src/components/chat/ComposerSettings'
import './helpers/storage'

// `lib/agents` reaches modules that listen on `window` when loaded (unsaved editor documents).
Object.assign(globalThis, {
  window: globalThis, addEventListener: () => {}, removeEventListener: () => {},
  // Open layers count their entries in it.
  history: { state: null, pushState: () => {}, replaceState: () => {} },
})
// Components import their stylesheets, which Vite bundles and Node cannot load: they become empty modules.
registerHooks({
  load: (url, context, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context)),
})
const { useAgentSettings } = await import('../src/components/chat/agent-settings')
const { queryKeys } = await import('../src/lib/query-keys')

/**
 * What the CLI settings show, per CLI (card 330). `useAgentSettings` feeds the composer's settings
 * popover, the draft page, session and CLI defaults, schedules and benchmark variants; this test
 * records, for representative configurations of every CLI, the categories it builds in their
 * order, with labels, icons, options, disabled states, pending notices and summary, the MCP
 * control's state, and the configuration each choice writes. The snapshot was taken from the
 * code before its per-CLI branches were split into a table: any difference is a change of the UI
 * or of what a choice saves, to be made on purpose.
 *
 * An agent an administrator added (docs/ACP-AGENTS.md) has a snapshot of its own, so that a change
 * of theirs never touches the one of the six.
 *
 * `UPDATE_SNAPSHOTS=1 pnpm --filter @sillage/web test` rewrites the snapshot.
 */

const UPDATE = process.env.UPDATE_SNAPSHOTS === '1'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

const effort = (value: string, label = value): AgentEffortDto => ({ value, label, hint: null })
const model = (fields: Partial<AgentModelDto> & Pick<AgentModelDto, 'value' | 'displayName'>): AgentModelDto => ({
  description: '', hint: null, isDefault: false, efforts: [], defaultEffort: null, supportsFastMode: false, ...fields,
})
const catalogOf = (fields: Partial<AgentModelsDto> & Pick<AgentModelsDto, 'models'>): AgentModelsDto => ({
  modes: [], account: null, outputStyles: [], fastMode: null, agents: [], fetchedAt: 1, ...fields,
})

const CLAUDE_EFFORTS = [effort('low', 'Low'), effort('medium', 'Medium'), effort('high', 'High'), effort('xhigh', 'Extra high'), effort('max', 'Max')]

const CATALOGS: Record<BuiltinAgent, AgentModelsDto> = {
  claude: catalogOf({
    models: [
      model({ value: 'default', displayName: 'Default (recommended)', description: 'Use the default model', hint: 'claude-opus-5-5', isDefault: true, efforts: CLAUDE_EFFORTS, defaultEffort: 'high', supportsFastMode: true, contextWindow: 1_000_000 }),
      model({ value: 'opus', displayName: 'Opus', description: 'Opus 5.5 for complex work', hint: 'claude-opus-5-5', efforts: CLAUDE_EFFORTS, defaultEffort: 'high', supportsFastMode: true, contextWindow: 1_000_000 }),
      model({ value: 'sonnet', displayName: 'Sonnet', description: 'Sonnet for daily tasks', hint: 'claude-sonnet-5', efforts: CLAUDE_EFFORTS.slice(0, 3), defaultEffort: 'medium', contextWindow: 200_000 }),
      model({ value: 'haiku', displayName: 'Haiku', description: 'Fastest' }),
    ],
    fastMode: { available: true, reason: null },
    outputStyles: ['Explanatory', 'Learning'],
  }),
  codex: catalogOf({
    models: [
      model({ value: 'gpt-6', displayName: 'GPT-6', description: 'Flagship', isDefault: true, efforts: [effort('low'), effort('medium'), effort('high'), effort('xhigh')], defaultEffort: 'medium', serviceTiers: [{ id: 'priority', name: 'Fast', description: 'Twice the quota' }] }),
      model({ value: 'gpt-6-mini', displayName: 'GPT-6 mini', description: 'Cheaper', efforts: [effort('low'), effort('medium')], defaultEffort: 'low', serviceTiers: [] }),
    ],
    // `weird` is no Codex mode: the picker leaves it out.
    modes: [{ mode: 'default', label: 'Default' }, { mode: 'plan', label: 'Plan' }, { mode: 'weird', label: 'Weird' }],
  }),
  opencode: catalogOf({
    models: [
      model({ value: 'anthropic/claude-sonnet', displayName: 'Claude Sonnet', description: 'Anthropic', group: 'Anthropic', isDefault: true, efforts: [effort('high'), effort('max')], contextWindow: 200_000 }),
      model({ value: 'openai/gpt-6', displayName: 'GPT-6', description: 'OpenAI', group: 'OpenAI', contextWindow: 400_000 }),
    ],
    modes: [{ mode: 'build', label: 'Build', hint: 'Default agent' }, { mode: 'plan', label: 'Plan', hint: null }],
    recent: ['openai/gpt-6', 'gone/model'],
  }),
  grok: catalogOf({
    models: [
      model({ value: 'grok-5', displayName: 'Grok 5', description: 'Reasoning', isDefault: true, efforts: [effort('low'), effort('high')], defaultEffort: 'high' }),
      model({ value: 'grok-5-fast', displayName: 'Grok 5 Fast', description: 'Quick' }),
    ],
  }),
  antigravity: catalogOf({
    models: [
      model({ value: 'gemini-4-pro', displayName: 'Gemini 4 Pro', description: 'Pro', isDefault: true, efforts: [effort('low'), effort('high')], defaultEffort: 'low' }),
      model({ value: 'gemini-4-flash', displayName: 'Gemini 4 Flash', description: 'Flash' }),
    ],
  }),
  copilot: catalogOf({
    models: [
      model({ value: 'auto', displayName: 'Auto', description: 'Copilot picks', isDefault: true }),
      model({ value: 'gpt-6', displayName: 'GPT-6', description: 'OpenAI', efforts: [effort('low'), effort('medium'), effort('high')], defaultEffort: 'medium' }),
    ],
  }),
}

const stamp = { createdAt: 1, updatedAt: 2 }
const ACCOUNTS: Record<Exclude<BuiltinAgent, 'opencode'>, unknown[]> = {
  claude: [{ ...stamp, id: 'work', label: 'Work', kind: 'oauth' }, { ...stamp, id: 'key', label: 'Key', kind: 'apiKey' }] satisfies ClaudeAccount[],
  codex: [{ ...stamp, id: 'work', label: 'Work', status: 'ready', authMode: 'chatgpt', email: null, planType: null }, { ...stamp, id: 'pending', label: 'Pending', status: 'pending', authMode: null, email: null, planType: null }] satisfies CodexAccount[],
  grok: [{ ...stamp, id: 'work', label: 'Work', status: 'ready', authMode: 'grok', email: null, plan: null }] satisfies GrokAccount[],
  copilot: [{ ...stamp, id: 'work', label: 'Work', status: 'ready', login: null, host: null }] satisfies CopilotAccount[],
  antigravity: [{ ...stamp, id: 'work', label: 'Work', status: 'ready', authMode: 'oauth-personal', email: null, plan: null }] satisfies AntigravityAccount[],
}

const MCP_SERVERS = [
  { id: 'global', name: 'Global', projectId: null },
  { id: 'here', name: 'Here', projectId: 'project-a' },
  { id: 'elsewhere', name: 'Elsewhere', projectId: 'project-b' },
] as unknown as McpServer[]

interface Scenario<C extends AgentConfig = AgentConfig> {
  name: string
  config: C
  applied?: C | null
  /** Seeds the CLI's model list; false leaves it unanswered, as a draft whose CLI is not usable yet. */
  catalog?: boolean
  /** The instance delivers the skill library. */
  library?: boolean
  /** Additional accounts are listed for this CLI. */
  accounts?: boolean
  sandbox?: ClaudeSandboxSupportDto | null
  projectId?: string | null
  disabled?: boolean
  inventory?: McpServerStatus[]
}

const claude = (fields: Partial<Extract<BuiltinAgentConfig, { agent: 'claude' }>> = {}): BuiltinAgentConfig => ({ ...DEFAULT_CONFIGS.claude, ...fields } as BuiltinAgentConfig)
const codex = (fields: Partial<Extract<BuiltinAgentConfig, { agent: 'codex' }>> = {}): BuiltinAgentConfig => ({ ...DEFAULT_CONFIGS.codex, ...fields } as BuiltinAgentConfig)
const opencode = (fields: Partial<Extract<BuiltinAgentConfig, { agent: 'opencode' }>> = {}): BuiltinAgentConfig => ({ ...DEFAULT_CONFIGS.opencode, ...fields } as BuiltinAgentConfig)
const grok = (fields: Partial<Extract<BuiltinAgentConfig, { agent: 'grok' }>> = {}): BuiltinAgentConfig => ({ ...DEFAULT_CONFIGS.grok, ...fields } as BuiltinAgentConfig)
const antigravity = (fields: Partial<Extract<BuiltinAgentConfig, { agent: 'antigravity' }>> = {}): BuiltinAgentConfig => ({ ...DEFAULT_CONFIGS.antigravity, ...fields } as BuiltinAgentConfig)
const copilot = (fields: Partial<Extract<BuiltinAgentConfig, { agent: 'copilot' }>> = {}): BuiltinAgentConfig => ({ ...DEFAULT_CONFIGS.copilot, ...fields } as BuiltinAgentConfig)

const SCENARIOS: Scenario<BuiltinAgentConfig>[] = [
  { name: 'claude defaults', config: claude(), accounts: true, projectId: 'project-a' },
  {
    name: 'claude everything set, waiting for a restart',
    config: claude({
      model: 'opus', effort: 'max', fastMode: true, ultracode: true, promptSuggestions: true, bashSandbox: true,
      account: 'deleted', permissionMode: 'bypassPermissions', maxBudgetUsd: 7, outputStyle: 'Old style',
      advisorModel: 'sonnet', webSearchModel: 'inherit', skillLibrary: false, strictMcp: true, mcpServers: ['global'], sillageMcp: false,
    }),
    applied: claude({ model: 'opus', permissionMode: 'manual', account: 'work', webSearchModel: '', skillLibrary: true }),
    accounts: true,
    sandbox: { state: 'unavailable', reason: 'bubblewrap is missing', checkedAt: 1 },
    disabled: true,
  },
  {
    name: 'claude saved values the catalog no longer lists',
    config: claude({ model: 'claude-opus-4[1m]', effort: 'low', advisorModel: 'retired', webSearchModel: 'retired', maxBudgetUsd: 25, account: 'work', permissionMode: 'acceptEdits' }),
    applied: codex(),
    accounts: true,
    sandbox: { state: 'unknown', reason: 'timed out', checkedAt: 1 },
  },
  { name: 'claude sonnet, no fast mode or ultracode', config: claude({ model: 'sonnet', effort: 'high', fastMode: true, ultracode: true }), sandbox: { state: 'unknown', reason: null, checkedAt: 1 } },
  { name: 'claude haiku, no effort levels', config: claude({ model: 'haiku', permissionMode: 'plan' }) },
  { name: 'claude before the catalog answers', config: claude({ model: 'sonnet' }), catalog: false, library: false, sandbox: null },

  { name: 'codex defaults', config: codex(), accounts: true },
  {
    name: 'codex full access, fast tier, chosen account',
    config: codex({ model: 'gpt-6', reasoningEffort: 'xhigh', askForApproval: 'never', sandbox: 'danger-full-access', serviceTier: 'priority', approvalsReviewer: 'auto_review', networkAccess: 'off', account: 'work', collaborationMode: 'plan' }),
    applied: codex({ account: null }),
    accounts: true,
  },
  // Never signed in: its turns run on the CLI's sign-in, whose models the picker lists.
  { name: 'codex on an account never signed in', config: codex({ model: 'gpt-6', account: 'pending' }), accounts: true },
  { name: 'codex never asks inside its sandbox', config: codex({ askForApproval: 'never', sandbox: 'workspace-write', networkAccess: 'on' }) },
  {
    name: 'codex granular approval, automatic review',
    config: codex({ model: 'gpt-6-mini', reasoningEffort: 'xhigh', askForApproval: { granular: { sandbox_approval: true, rules: false, skill_approval: true, request_permissions: false, mcp_elicitations: true } }, approvalsReviewer: 'auto_review', sandbox: 'read-only', serviceTier: 'priority' }),
  },
  { name: 'codex before the catalog answers', config: codex({ reasoningEffort: 'high' }), catalog: false, library: false },

  { name: 'opencode defaults', config: opencode(), projectId: 'project-b' },
  {
    name: 'opencode custom agent, variant, open permissions',
    config: opencode({ model: 'anthropic/claude-sonnet', variant: 'max', primaryAgent: 'reviewer', permissions: { edit: 'allow', bash: 'allow', webfetch: 'deny' } }),
    applied: opencode({ skillLibrary: false }),
  },
  { name: 'opencode model without variants', config: opencode({ model: 'openai/gpt-6', primaryAgent: 'plan', permissions: { edit: 'ask', bash: 'deny', webfetch: '' } }) },
  { name: 'opencode before the catalog answers', config: opencode({ model: 'openai/gpt-6', variant: 'high' }), catalog: false },

  { name: 'grok defaults', config: grok(), accounts: true },
  {
    name: 'grok fast model, no web search, waiting for a restart',
    config: grok({ model: 'grok-5-fast', permissionMode: 'bypassPermissions', webSearch: false, account: 'work', skillLibrary: false }),
    applied: grok({ webSearch: true, account: null }),
    accounts: true,
  },
  { name: 'grok saved effort the model dropped', config: grok({ model: 'grok-5', reasoningEffort: 'medium', permissionMode: 'auto' }) },

  { name: 'antigravity defaults', config: antigravity(), accounts: true },
  {
    name: 'antigravity yolo on another account',
    config: antigravity({ model: 'gemini-4-pro', reasoningEffort: 'high', permissionMode: 'yolo', account: 'work' }),
    applied: antigravity({ account: null, skillLibrary: false }),
    accounts: true,
  },
  // Antigravity refuses a turn on a deleted account: no catalog to offer for it.
  { name: 'antigravity on a deleted account', config: antigravity({ model: 'gemini-4-pro', account: 'deleted' }), accounts: true },
  { name: 'antigravity before the catalog answers', config: antigravity({ permissionMode: 'auto_edit' }), catalog: false },

  { name: 'copilot defaults (Auto model)', config: copilot(), accounts: true },
  {
    name: 'copilot fixed model in autopilot',
    config: copilot({ model: 'gpt-6', reasoningEffort: 'high', mode: 'autopilot', allowAll: 'on', account: 'work', autoTier: 'balance' }),
    applied: copilot({ account: null }),
    accounts: true,
  },
  {
    name: 'copilot Auto with a saved routing profile',
    config: copilot({ model: 'auto', autoTier: 'premium', mode: 'plan', allowAll: 'auto' }),
    applied: copilot({ autoTier: '', skillLibrary: false }),
  },
  { name: 'copilot before the catalog answers', config: copilot(), catalog: false, library: false },
]

const choice = (value: string, name = value, fields: Partial<AcpOption['choices'][number]> = {}) => ({ value, name, description: null, group: null, ...fields })
const option = (fields: Partial<AcpOption> & Pick<AcpOption, 'id'>): AcpOption => ({
  role: 'other', source: 'config', name: fields.id, description: null, type: 'select', current: '', choices: [], ...fields,
})
/** Out of order on purpose: the composer has its own. */
const EVERY_KIND: AcpOption[] = [
  option({ id: 'web', name: 'Web search', type: 'boolean', current: true }),
  option({ id: 'mode', role: 'mode', source: 'legacy-mode', name: 'Mode', current: 'auto', choices: [choice('auto', 'Auto', { description: 'Edits without asking' }), choice('plan', 'Plan')] }),
  option({ id: 'verbosity', name: 'Verbosity', current: 'short', choices: [choice('short', 'Short'), choice('long', 'Long')] }),
  option({ id: 'thought', role: 'effort', name: 'Thinking', current: 'high', choices: [choice('low', 'low'), choice('high', 'high'), choice('turbo', 'Turbo')] }),
  option({ id: 'model', role: 'model', name: 'Model', current: 'kimi/k3', choices: [choice('kimi/k3', 'Kimi K3', { group: 'Moonshot', description: 'Long context' }), choice('zai/glm-6', 'GLM 6', { group: 'Z.ai' })] }),
]
/** What another folder's session offers: no effort, another mode in force, a list of its own. */
const IN_SESSION: AcpOption[] = [
  option({ id: 'model', role: 'model', name: 'Model', current: 'local/llama', choices: [choice('local/llama', 'Llama')] }),
  option({ id: 'mode', role: 'mode', name: 'Mode', current: 'review', choices: [choice('review', 'Review'), choice('plan', 'Plan')] }),
]
const goose = (fields: Partial<AcpAgentConfig> = {}): AcpAgentConfig => ({ ...(defaultConfigFor('acp-goose') as AcpAgentConfig), ...fields })

interface AddedScenario extends Scenario<AcpAgentConfig> {
  /** What the last check read; undefined leaves the question unanswered. */
  checked?: AcpOption[]
  /** What the conversation's session reported. */
  inSession?: AcpOption[]
  /** Only an administrator rereads the lists: it starts the agent. */
  admin?: boolean
}

const ADDED_SCENARIOS: AddedScenario[] = [
  { name: 'one option of each kind, all left to the agent', config: goose(), checked: EVERY_KIND, projectId: 'project-a', admin: true },
  {
    name: 'one option of each kind, all chosen',
    config: goose({ model: 'zai/glm-6', effort: 'low', mode: 'plan', options: { web: false, verbosity: 'long' }, mcpServers: ['global'] }),
    checked: EVERY_KIND,
  },
  {
    name: 'saved values the agent no longer lists',
    config: goose({ model: 'kimi/k2', effort: 'max', mode: 'yolo', options: { verbosity: 'verbose', gone: 'x' } }),
    checked: EVERY_KIND,
  },
  { name: 'an agent without any option', config: goose({ model: 'kimi/k2' }), checked: [] },
  { name: 'before the last check answers', config: goose() },
  { name: 'a conversation whose session offers other lists', config: goose(), checked: EVERY_KIND, inSession: IN_SESSION, admin: true },
  { name: 'the same conversation once a mode is chosen', config: goose({ mode: 'plan' }), checked: EVERY_KIND, inSession: IN_SESSION },
  { name: 'a session that offers nothing', config: goose(), checked: EVERY_KIND, inSession: [] },
]

function seedAdded({ config, checked, admin = false }: AddedScenario): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (checked) {
    const models = checked.find(({ role }) => role === 'model')?.choices.map(({ value, name }) => model({ value, displayName: name, contextWindow: value === 'kimi/k3' ? 256_000 : null })) ?? []
    client.setQueryData(queryKeys.agents.models(config.agent, null), catalogOf({ models, options: checked }))
  }
  client.setQueryData(['mcp', 'servers'], { servers: MCP_SERVERS, sillageServer: true, connections: {} })
  client.setQueryData(queryKeys.auth.me(), { id: 'me', isAdmin: admin })
  return client
}

function seed(scenario: Scenario<BuiltinAgentConfig>): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const { agent } = scenario.config
  if (scenario.catalog !== false) {
    // The server answers for the CLI's own sign-in and for each signed-in account, nothing else.
    const ready = agent === 'opencode' ? [] : (ACCOUNTS[agent] as { id: string; status?: string }[]).filter((entry) => (entry.status ?? 'ready') === 'ready')
    for (const account of [null, ...ready.map((entry) => entry.id)]) client.setQueryData(['agents', agent, 'models', account], CATALOGS[agent])
  }
  client.setQueryData(['mcp', 'servers'], { servers: MCP_SERVERS, sillageServer: true, connections: {} })
  client.setQueryData(['skill-library', 'list', null], { skills: [], enabled: scenario.library !== false })
  if (scenario.accounts && agent !== 'opencode') client.setQueryData(queryKeys.agentAccounts.ofAgent(agent), { accounts: ACCOUNTS[agent] })
  const sandbox = scenario.sandbox === undefined ? { state: 'available', reason: null, checkedAt: 1 } : scenario.sandbox
  if (sandbox) client.setQueryData(['claude-sandbox-support'], sandbox)
  // An administrator sees the address the host CLI is signed into.
  client.setQueryData(['auth', 'me'], { id: 'admin', isAdmin: true })
  client.setQueryData(['claude-host-login', 'admin'], { state: 'connected', loginExpiresAt: null, email: 'host@example.com', checkedAt: 1 })
  return client
}

type Settings = ReturnType<typeof useAgentSettings>

function render(scenario: Scenario | AddedScenario, client: QueryClient): { settings: Settings; writes: AgentConfig[] } {
  const writes: AgentConfig[] = []
  let settings: Settings | undefined
  function Probe() {
    settings = useAgentSettings({
      config: scenario.config,
      onConfigChange: (next) => { writes.push(next) },
      appliedConfig: scenario.applied ?? null,
      agentOptions: 'inSession' in scenario ? scenario.inSession : undefined,
      mcpInventory: scenario.inventory,
      disabled: scenario.disabled,
      probeModels: scenario.catalog !== false,
      projectId: scenario.projectId ?? null,
    })
    return null
  }
  renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Probe)))
  return { settings: settings!, writes }
}

/** What a write changed, field by field: the snapshot stays readable and shows what each choice saves. */
function changes(before: AgentConfig, after: AgentConfig | undefined): Record<string, unknown> | 'nothing' {
  if (after === undefined) return 'nothing'
  const changed: Record<string, unknown> = {}
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const was = (before as Record<string, unknown>)[key]
    const is = (after as Record<string, unknown>)[key]
    if (JSON.stringify(was) !== JSON.stringify(is)) changed[key] = is ?? null
  }
  return changed
}

function iconName(icon: unknown): string | null {
  if (!isValidElement(icon)) return null
  const type = icon.type as { displayName?: string; name?: string } | string
  return typeof type === 'string' ? type : (type.displayName ?? type.name ?? '?')
}

/** Records what one call saves: a configuration, or nothing. */
function writeOf(scenario: Scenario, writes: AgentConfig[], call: () => void): Record<string, unknown> | 'nothing' {
  const before = writes.length
  call()
  assert.ok(writes.length - before <= 1, 'one choice saves at most once')
  return changes(scenario.config, writes[before])
}

/** Every option is tried, plus a value no option offers, which no group may save. */
function describeGroup(group: SettingGroup, scenario: Scenario, writes: AgentConfig[]) {
  const { onChange, refresh, icon, ...shown } = group
  const saved = Object.fromEntries(
    [...group.options.map((option) => option.value), '__not-offered__'].map((value) => [value, writeOf(scenario, writes, () => onChange(value))]),
  )
  return { ...shown, icon: iconName(icon), refresh: refresh ? { busy: refresh.busy } : null, writes: saved }
}

function describeMcp(control: ReactElement<McpControlProps> | null, scenario: Scenario, writes: AgentConfig[]) {
  if (!control) return null
  const { servers, inventory, selected, sillage, strict, unconfirmed, disabled, onSelectedChange, onSillageChange, onStrictChange } = control.props
  return {
    servers: servers.map((server) => server.id),
    inventory: inventory.length,
    selected,
    sillage,
    strict,
    disabled: disabled ?? false,
    ...(unconfirmed ? { unconfirmed } : {}),
    writes: {
      selected: writeOf(scenario, writes, () => onSelectedChange(['here'])),
      sillage: writeOf(scenario, writes, () => onSillageChange(false)),
      strict: writeOf(scenario, writes, () => onStrictChange(true)),
    },
  }
}

function describe<S extends Scenario>(scenario: S, client: QueryClient) {
  // A hook reads what the cache holds: nothing reaches the network.
  globalThis.fetch = (async () => { throw new Error('No network in this test.') }) as typeof fetch
  const { settings, writes } = render(scenario, client)
  assert.equal(writes.length, 0, 'rendering saves nothing')
  const panel = settings.mcpPanel as ReactElement<McpControlProps & { presentation?: string }> | null
  return {
    groups: settings.groups.map((group) => describeGroup(group, scenario, writes)),
    summary: settings.summary,
    mcp: describeMcp(settings.mcp, scenario, writes),
    mcpPanel: panel ? { presentation: panel.props.presentation, selected: panel.props.selected } : null,
    catalogError: settings.catalogError ? String(settings.catalogError) : null,
  }
}

/** JSON with one line per option or write, so a review reads a change at a glance. */
function readable(value: unknown, indent = ''): string {
  const inline = JSON.stringify(value)
  if (typeof value !== 'object' || value === null || inline.length <= 120) return inline
  const inner = `${indent}  `
  const entries = Array.isArray(value)
    ? value.map((item) => `${inner}${readable(item, inner)}`)
    : Object.entries(value).map(([key, item]) => `${inner}${JSON.stringify(key)}: ${readable(item, inner)}`)
  return Array.isArray(value) ? `[\n${entries.join(',\n')}\n${indent}]` : `{\n${entries.join(',\n')}\n${indent}}`
}

function matchSnapshot<S extends Scenario>(file: string, scenarios: S[], seeded: (scenario: S) => QueryClient) {
  const snapshot = new URL(file, import.meta.url)
  const actual = Object.fromEntries(scenarios.map((scenario) => [scenario.name, JSON.parse(JSON.stringify(describe(scenario, seeded(scenario))))]))
  if (UPDATE) {
    writeFileSync(snapshot, `${readable(actual)}\n`)
    return
  }
  const expected = JSON.parse(readFileSync(snapshot, 'utf8')) as Record<string, unknown>
  assert.deepEqual(Object.keys(actual), Object.keys(expected), 'scenarios changed: rerun with UPDATE_SNAPSHOTS=1')
  for (const name of Object.keys(expected)) assert.deepEqual(actual[name], expected[name], name)
}

test('every CLI shows the settings it showed, and each choice saves what it saved', () => {
  matchSnapshot('./agent-settings.snapshot.json', SCENARIOS, seed)
})

test('an added agent shows the options it reports and nothing else, and each choice saves its own', () => {
  matchSnapshot('./acp-settings.snapshot.json', ADDED_SCENARIOS, seedAdded)
})

test('an option left to an added agent again gives back its defaults', () => {
  for (const [key, config] of [['mode', goose({ mode: 'plan' })], ['option:verbosity', goose({ options: { verbosity: 'long' } })], ['option:web', goose({ options: { web: false } })]] as const) {
    const scenario: AddedScenario = { name: key, config, checked: EVERY_KIND }
    const { settings, writes } = render(scenario, seedAdded(scenario))
    settings.groups.find((group) => group.key === key)!.onChange('cli-default')
    assert.deepEqual(writes, [goose()], key)
  }
})

test('the scenarios cover every CLI', () => {
  const covered = new Set(SCENARIOS.map((scenario) => scenario.config.agent))
  assert.deepEqual([...covered].sort(), Object.keys(DEFAULT_CONFIGS).sort())
})
