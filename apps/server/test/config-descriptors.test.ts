import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_CONFIGS,
  EFFORT_FIELD,
  LOWER_ONLY_CONFIG_FIELDS,
  OVERRIDABLE_CONFIG_FIELDS,
  PERMISSION_POSTURE,
  agentConfigSchema,
  builtinAgentSchema,
  defaultVariantLabel,
  effortOf,
  hasBudgetCap,
  isPermissiveConfig,
  mergeAgentConfig,
  permissionPosture,
  withEffort,
  type AgentConfig,
  type BuiltinAgent,
  type BuiltinAgentConfig,
} from '@sillage/protocol'
import { describePermissions } from '../src/sessions/agent-requests-models.js'

/**
 * Effort and permission posture read from one table per notion (card 330), where each reader had
 * its own chain of CLI names. The legacy functions below are the code these tables replaced, as
 * it stood at ca5664848f (comments left out): the new readers must answer as they did over every
 * CLI's representative configurations, except where a difference is listed and explained.
 */

const parsed = (config: unknown) => agentConfigSchema.parse(config) as BuiltinAgentConfig

// ---- Legacy readers ----------------------------------------------------------------------------

function legacyIsPermissiveConfig(config: BuiltinAgentConfig): boolean {
  if (config.agent === 'claude') return config.permissionMode === 'bypassPermissions'
  if (config.agent === 'opencode') {
    return config.permissions.edit !== 'ask' && config.permissions.edit !== 'deny' &&
      config.permissions.bash !== 'ask' && config.permissions.bash !== 'deny'
  }
  if (config.agent === 'antigravity') return config.permissionMode === 'yolo'
  if (config.agent === 'copilot') return config.allowAll !== 'off' || config.mode === 'autopilot'
  if (config.agent === 'grok') return config.permissionMode === 'bypassPermissions' || config.permissionMode === 'auto'
  return config.askForApproval === 'never' || config.sandbox === 'danger-full-access'
}

function legacyDescribePermissions(config: BuiltinAgentConfig): string | null {
  if (config.agent === 'claude' && config.permissionMode === 'manual') {
    return 'Permissions are manual, following project defaults: it will pause to ask the user before acting.'
  }
  if (config.agent === 'codex' && config.askForApproval !== 'never' && config.askForApproval !== '') {
    return 'It will ask for user approval outside its sandbox, following project defaults.'
  }
  if (config.agent === 'opencode' && (config.permissions.edit === 'ask' || config.permissions.bash === 'ask')) {
    return 'It will ask for user permission before writing or executing, following project defaults.'
  }
  if (config.agent === 'grok' && (config.permissionMode === 'default' || config.permissionMode === 'plan')) {
    return 'It will ask for user permission before writing or executing, following project defaults.'
  }
  if (config.agent === 'copilot' && config.allowAll === 'off' && config.mode !== 'autopilot') {
    return 'It will ask for user permission before using tools, paths or URLs, following project defaults.'
  }
  return null
}

function legacyWithEffort(config: BuiltinAgentConfig, effort: string): BuiltinAgentConfig {
  if (config.agent === 'claude') return { ...config, effort: effort as typeof config.effort }
  if (config.agent === 'codex' || config.agent === 'grok' || config.agent === 'antigravity' || config.agent === 'copilot') return { ...config, reasoningEffort: effort }
  return { ...config, variant: effort }
}

function legacyEffortOf(config: BuiltinAgentConfig): string {
  if (config.agent === 'claude') return config.effort
  if (config.agent === 'opencode') return config.variant
  return config.reasoningEffort
}

function legacyVariantEffort(config: BuiltinAgentConfig): string | null {
  switch (config.agent) {
    case 'claude':
      return config.effort
    case 'opencode':
      return config.variant || null
    case 'codex':
    case 'grok':
    case 'antigravity':
    case 'copilot':
      return config.reasoningEffort || null
  }
}

function legacyMergeAgentConfig(
  base: BuiltinAgentConfig,
  override: Record<string, unknown> | undefined,
): { config: BuiltinAgentConfig; rejected: string[] } {
  if (!override) return { config: parsed(base), rejected: [] }

  const allowed = OVERRIDABLE_CONFIG_FIELDS[base.agent]
  const rejected = Object.keys(override).filter((field) => !allowed.includes(field))
  if (rejected.length > 0) return { config: base, rejected }

  if (base.agent === 'claude') {
    for (const field of ['maxBudgetUsd', 'maxTurns'] as const) {
      if (base[field] !== null && field in override &&
        (typeof override[field] !== 'number' || (override[field] as number) > base[field])) {
        return { config: base, rejected: [field] }
      }
    }
  }

  const merged: Record<string, unknown> = { ...base }
  for (const field of allowed) {
    if (field in override) merged[field] = override[field]
  }
  return { config: parsed(merged), rejected: [] }
}

// ---- Representative configurations ------------------------------------------------------------

/** Every value of every field a posture reads, crossed, on each CLI's default configuration. */
function postureConfigs(): BuiltinAgentConfig[] {
  const configs: BuiltinAgentConfig[] = []
  const add = (agent: BuiltinAgent, fields: Record<string, unknown>) =>
    configs.push(parsed({ ...DEFAULT_CONFIGS[agent], ...fields }))
  for (const permissionMode of ['manual', 'auto', 'acceptEdits', 'plan', 'dontAsk', 'bypassPermissions']) {
    add('claude', { permissionMode })
  }
  const granular = (on: boolean) => ({
    granular: { sandbox_approval: on, rules: on, skill_approval: on, request_permissions: on, mcp_elicitations: on },
  })
  for (const askForApproval of ['', 'untrusted', 'on-request', 'never', granular(true), granular(false)]) {
    for (const sandbox of ['read-only', 'workspace-write', 'danger-full-access']) add('codex', { askForApproval, sandbox })
  }
  const rules = ['', 'ask', 'allow', 'deny']
  for (const edit of rules) {
    for (const bash of rules) {
      for (const webfetch of ['', 'ask']) add('opencode', { permissions: { edit, bash, webfetch } })
    }
  }
  for (const permissionMode of ['default', 'auto', 'plan', 'bypassPermissions']) add('grok', { permissionMode })
  for (const permissionMode of ['default', 'auto_edit', 'yolo']) add('antigravity', { permissionMode })
  for (const mode of ['agent', 'plan', 'autopilot']) {
    for (const allowAll of ['off', 'auto', 'on']) add('copilot', { mode, allowAll })
  }
  return configs
}

/**
 * Where the launching agent's description changed on purpose, the one gap card 330 names:
 * Antigravity had no sentence, though its `default` mode asks before tools; it is now said as
 * Grok's is.
 */
function expectedDescriptionChange(config: BuiltinAgentConfig): { from: string | null; to: string | null } | null {
  if (config.agent === 'antigravity' && config.permissionMode === 'default') {
    return { from: null, to: 'It will ask for user permission before writing or executing, following project defaults.' }
  }
  return null
}

const label = (config: BuiltinAgentConfig) => JSON.stringify(config)

// ---- Permission posture ----------------------------------------------------------------------

test('isPermissiveConfig answers as before for every CLI', () => {
  const configs = postureConfigs()
  assert.ok(configs.length > 70)
  for (const config of configs) assert.equal(isPermissiveConfig(config), legacyIsPermissiveConfig(config), label(config))
})

test('describePermissions says what it said before, except for the listed change', () => {
  let changed = 0
  for (const config of postureConfigs()) {
    const legacy = legacyDescribePermissions(config)
    const change = expectedDescriptionChange(config)
    if (change) {
      changed += 1
      assert.equal(legacy, change.from, label(config))
      assert.equal(describePermissions(config), change.to, label(config))
    } else {
      assert.equal(describePermissions(config), legacy, label(config))
    }
  }
  // One Antigravity mode.
  assert.equal(changed, 1)
})

test('both readings come from the posture, so they cannot disagree', () => {
  for (const config of postureConfigs()) {
    const posture = permissionPosture(config)
    assert.equal(isPermissiveConfig(config), posture === 'autonomous' || posture === 'unsandboxed', label(config))
    assert.equal(describePermissions(config) !== null, posture === 'asks' || posture === 'unsandboxed', label(config))
  }
})

test('Codex: an asking policy without the sandbox still asks, yet needs tasks:autonomous', () => {
  const codex = (askForApproval: unknown, sandbox: string) =>
    parsed({ ...DEFAULT_CONFIGS.codex, askForApproval, sandbox })
  const granular = { granular: { sandbox_approval: true, rules: true, skill_approval: true, request_permissions: true, mcp_elicitations: true } }
  // `untrusted` lets only commands it knows to be safe through, sandbox or not: the session stops
  // for the others, and the launching agent must hear it.
  for (const policy of ['untrusted', 'on-request', granular]) {
    const config = codex(policy, 'danger-full-access')
    assert.equal(permissionPosture(config), 'unsandboxed', label(config))
    assert.equal(isPermissiveConfig(config), true, label(config))
    assert.equal(describePermissions(config), 'It will ask for user approval outside its sandbox, following project defaults.', label(config))
    assert.equal(permissionPosture(codex(policy, 'workspace-write')), 'asks', label(config))
  }
  assert.equal(permissionPosture(codex('never', 'workspace-write')), 'autonomous')
  // The CLI's own policy, unknown here: nothing to promise, and without a sandbox nothing confines it.
  assert.equal(permissionPosture(codex('', 'workspace-write')), 'mixed')
  assert.equal(permissionPosture(codex('', 'danger-full-access')), 'autonomous')
  assert.equal(describePermissions(codex('', 'danger-full-access')), null)
})

test('every CLI has a posture row, and its default configuration asks', () => {
  assert.deepEqual(Object.keys(PERMISSION_POSTURE).sort(), [...builtinAgentSchema.options].sort())
  // Sillage starts every CLI on the mode that asks before writing or executing.
  for (const agent of builtinAgentSchema.options) assert.equal(permissionPosture(DEFAULT_CONFIGS[agent]), 'asks', agent)
})

test('Antigravity: default asks, auto_edit is partial, yolo is autonomous', () => {
  const posture = (permissionMode: string) => permissionPosture(parsed({ ...DEFAULT_CONFIGS.antigravity, permissionMode }))
  assert.equal(posture('default'), 'asks')
  assert.equal(posture('auto_edit'), 'mixed')
  assert.equal(posture('yolo'), 'autonomous')
})

// ---- Effort ------------------------------------------------------------------------------------

/** Each CLI at the CLI's own effort (Claude has none: its levels are an enum) and at set levels. */
function effortConfigs(): BuiltinAgentConfig[] {
  return builtinAgentSchema.options.flatMap((agent) =>
    ['', 'low', 'high', 'max'].flatMap((effort) => {
      const result = agentConfigSchema.safeParse(legacyWithEffort(DEFAULT_CONFIGS[agent], effort))
      return result.success ? [result.data as BuiltinAgentConfig] : []
    }))
}

test('effortOf reads what every former reader read', () => {
  for (const config of effortConfigs()) {
    assert.equal(effortOf(config), legacyEffortOf(config), label(config))
    // Benchmarks, the session rows and the composer treated an empty effort as none.
    assert.equal(effortOf(config) || null, legacyVariantEffort(config), label(config))
  }
  for (const agent of builtinAgentSchema.options) {
    assert.equal(effortOf(DEFAULT_CONFIGS[agent]), legacyEffortOf(DEFAULT_CONFIGS[agent]), agent)
    assert.equal(defaultVariantLabel({ ...DEFAULT_CONFIGS[agent], model: 'm' }), legacyVariantEffort(DEFAULT_CONFIGS[agent]) ? `m · ${legacyVariantEffort(DEFAULT_CONFIGS[agent])}` : 'm')
  }
})

test('withEffort writes where the former writer wrote, and only there', () => {
  for (const config of effortConfigs()) {
    for (const effort of ['', 'medium', 'xhigh']) {
      assert.deepEqual(withEffort(config, effort), legacyWithEffort(config, effort), `${label(config)} ← ${effort}`)
      assert.equal(effortOf(withEffort(config, effort)), effort)
    }
  }
})

test('EFFORT_FIELD names a field each CLI configuration has', () => {
  for (const agent of builtinAgentSchema.options) {
    assert.ok(EFFORT_FIELD[agent] in DEFAULT_CONFIGS[agent], agent)
    assert.equal(typeof (DEFAULT_CONFIGS[agent] as Record<string, unknown>)[EFFORT_FIELD[agent]], 'string', agent)
    // Callers of the task API may choose the effort, under its native name.
    assert.ok(OVERRIDABLE_CONFIG_FIELDS[agent].includes(EFFORT_FIELD[agent]), agent)
  }
})

// ---- Caps a request may only lower -------------------------------------------------------------

test('LOWER_ONLY_CONFIG_FIELDS: overridable caps, the budget where the CLI has one', () => {
  for (const agent of builtinAgentSchema.options) {
    const fields: readonly string[] = LOWER_ONLY_CONFIG_FIELDS[agent]
    for (const field of fields) {
      assert.ok(OVERRIDABLE_CONFIG_FIELDS[agent].includes(field), `${agent}.${field}`)
      assert.equal((DEFAULT_CONFIGS[agent] as Record<string, unknown>)[field], null, `${agent}.${field}`)
    }
    assert.equal(fields.includes('maxBudgetUsd'), hasBudgetCap(DEFAULT_CONFIGS[agent]), agent)
  }
})

test('mergeAgentConfig answers as before for every CLI', () => {
  const overrides: Record<string, unknown>[] = [
    {},
    { model: 'other' },
    { maxBudgetUsd: 1 },
    { maxBudgetUsd: 50 },
    { maxBudgetUsd: null },
    { maxBudgetUsd: '1' },
    { maxTurns: 3 },
    { maxTurns: 30 },
    { maxTurns: null },
    { maxBudgetUsd: 1, maxTurns: 30 },
    { permissionMode: 'bypassPermissions' },
  ]
  const bases: BuiltinAgentConfig[] = builtinAgentSchema.options.map((agent) => DEFAULT_CONFIGS[agent])
  bases.push(
    parsed({ ...DEFAULT_CONFIGS.claude, maxBudgetUsd: 5, maxTurns: 10 }),
    parsed({ ...DEFAULT_CONFIGS.claude, maxBudgetUsd: 5 }),
    parsed({ ...DEFAULT_CONFIGS.claude, maxTurns: 10 }),
  )
  const outcome = (run: () => { config: AgentConfig; rejected: string[] }) => {
    try {
      return run()
    } catch (error) {
      return { threw: error instanceof Error ? error.name : String(error) }
    }
  }
  for (const base of bases) {
    for (const override of [undefined, ...overrides]) {
      assert.deepEqual(
        outcome(() => mergeAgentConfig(base, override)),
        outcome(() => legacyMergeAgentConfig(base, override)),
        `${label(base)} + ${JSON.stringify(override)}`,
      )
    }
  }
})
