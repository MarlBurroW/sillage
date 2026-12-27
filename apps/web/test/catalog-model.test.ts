import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_CONFIGS,
  agentConfigSchema,
  builtinAgentSchema,
  claudeEffortSchema,
  type AgentModelDto,
  type BuiltinAgentConfig,
} from '@sillage/protocol'
import './helpers/storage'

// `lib/agents`, which the lineup imports, reaches modules that listen on `window` when loaded.
Object.assign(globalThis, { window: globalThis, addEventListener: () => {}, removeEventListener: () => {} })
const { withCatalogModel } = await import('../src/lib/benchmark-lineup')

/**
 * Switching a benchmark row to another catalog model (card 330): the effort now goes through the
 * protocol's `withEffort`. The legacy function is the code it replaced, as it stood at ca5664848f;
 * the new one must answer the same for every CLI.
 */
function legacyVariantEffort(config: BuiltinAgentConfig): string | null {
  switch (config.agent) {
    case 'claude':
      return config.effort
    case 'opencode':
      return config.variant || null
    default:
      return config.reasoningEffort || null
  }
}

function legacyWithCatalogModel(config: BuiltinAgentConfig, entry: AgentModelDto): BuiltinAgentConfig {
  const current = legacyVariantEffort(config)
  const offered = entry.efforts.map((effort) => effort.value)
  const effort = current && (offered.length === 0 || offered.includes(current)) ? current : (entry.defaultEffort ?? current ?? '')
  switch (config.agent) {
    case 'claude': {
      const parsed = claudeEffortSchema.safeParse(effort)
      return {
        ...config,
        model: entry.value,
        effort: parsed.success ? parsed.data : config.effort,
        fastMode: config.fastMode && entry.supportsFastMode,
        ultracode: config.ultracode && entry.value === config.model,
      }
    }
    case 'opencode':
      return { ...config, model: entry.value, variant: effort }
    default:
      return { ...config, model: entry.value, reasoningEffort: effort }
  }
}

function model(value: string, efforts: string[], defaultEffort: string | null, supportsFastMode = false): AgentModelDto {
  return {
    value, displayName: value, description: '', hint: null, isDefault: false, supportsFastMode, defaultEffort,
    efforts: efforts.map((effort) => ({ value: effort, label: effort, hint: null })),
  }
}

test('withCatalogModel keeps or replaces the effort as before, for every CLI', () => {
  const entries = [
    model('next', ['low', 'medium', 'high'], 'medium', true),
    model('next', ['low', 'xhigh'], 'xhigh'),
    model('next', ['minimal'], 'minimal'),
    model('next', [], null),
    model('next', ['low', 'high'], null),
  ]
  let compared = 0
  for (const agent of builtinAgentSchema.options) {
    for (const effort of ['', 'low', 'medium', 'high', 'max']) {
      for (const extra of [{}, { fastMode: true, ultracode: true }]) {
        const field = agent === 'claude' ? 'effort' : agent === 'opencode' ? 'variant' : 'reasoningEffort'
        const parsed = agentConfigSchema.safeParse({ ...DEFAULT_CONFIGS[agent], model: 'current', [field]: effort, ...(agent === 'claude' ? extra : {}) })
        if (!parsed.success) continue
        for (const entry of entries) {
          assert.deepEqual(withCatalogModel(parsed.data, entry), legacyWithCatalogModel(parsed.data as BuiltinAgentConfig, entry), `${agent} ${effort} → ${JSON.stringify(entry.efforts)}`)
          compared += 1
        }
      }
    }
  }
  assert.ok(compared > 200)
})
