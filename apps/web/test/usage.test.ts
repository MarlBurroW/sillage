import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_CONFIGS, agentConfigSchema, type AgentUsage } from '@sillage/protocol'
import { busiestWindows, usageAccountOf } from '../src/lib/usage'

const usage = (utilizations: (number | null)[]): AgentUsage => ({
  agent: 'claude',
  plan: 'max',
  limitsAvailable: true,
  windows: utilizations.map((utilization, index) => ({ id: `w${index}`, label: `W${index}`, utilization, resetsAt: null })),
  credits: null,
  fetchedAt: 0,
})

test('the busiest windows come first and unreported ones are left out', () => {
  // CLIs add windows server-side, most still null: they must not take a gauge slot.
  assert.deepEqual(busiestWindows(usage([0.2, null, 0.9, 0.5])).map((window) => window.id), ['w2', 'w3'])
  assert.deepEqual(busiestWindows(usage([0.2, null, 0.9]), 5).map((window) => window.id), ['w2', 'w0'])
  assert.deepEqual(busiestWindows(usage([null])), [])
})

// card:312. A list of CLIs kept by hand missed Copilot when it gained accounts: its sessions on an
// extra account read the host's quota. Every CLI whose configuration has an account must carry it.
test('every CLI with extra accounts reads its usage on the chosen account', () => {
  for (const [agent, defaults] of Object.entries(DEFAULT_CONFIGS)) {
    const chosen = agentConfigSchema.parse({ ...defaults, account: 'work' })
    assert.equal(usageAccountOf(chosen), 'account' in defaults ? 'work' : null, agent)
    assert.equal(usageAccountOf(defaults), null, `${agent}, CLI login`)
  }
  assert.equal(usageAccountOf(agentConfigSchema.parse({ ...DEFAULT_CONFIGS.copilot, account: 'work' })), 'work')
  // OpenCode has no extra accounts: a stale value left by a previous CLI choice is dropped by the schema.
  assert.equal(usageAccountOf(agentConfigSchema.parse({ ...DEFAULT_CONFIGS.opencode, account: 'stale' })), null)
  assert.equal(usageAccountOf(null), null)
})
