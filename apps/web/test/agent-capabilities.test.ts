import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AGENT_CAPABILITIES, builtinAgentSchema, type AgentAvailabilityDto, type AgentCapabilities, type AgentKind } from '@sillage/protocol'
import { isExtraAccountAgent } from '../src/lib/agent-accounts'
import './helpers/storage'

// `lib/agents` reaches modules that listen on `window` when loaded (unsaved editor documents).
Object.assign(globalThis, { window: globalThis, addEventListener: () => {}, removeEventListener: () => {} })
const { availabilityOf, capabilitiesOf, useAgentCapabilities } = await import('../src/lib/agents')

/** Capabilities on the web (card 330): what `/api/agents` serves, the static row otherwise. */

function renderHook<T>(client: QueryClient, use: () => T): T {
  let result: T | undefined
  function Probe() {
    result = use()
    return null
  }
  renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Probe)))
  return result as T
}

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

/** The rendering must not reach the network: a hook reads what the cache holds. */
function offline() {
  globalThis.fetch = (async () => { throw new Error('No network in this test.') }) as typeof fetch
}

function entry(agent: AgentKind, capabilities?: Partial<AgentCapabilities>): AgentAvailabilityDto {
  return {
    agent, binary: agent, enabled: true, installed: true, managed: false, installable: true, path: `/opt/${agent}`,
    version: '1.0.0', reason: null, preferredVersion: '1.0.0', install: { status: 'idle' },
    ...(capabilities ? { capabilities: capabilities as AgentCapabilities } : {}),
  } as AgentAvailabilityDto
}

test('served capabilities win over the static row: OpenCode 1.x offers no side question', () => {
  const opencode1 = { ...AGENT_CAPABILITIES.opencode, sideQuestion: false, cliSessions: false }
  assert.deepEqual(capabilitiesOf([entry('opencode', opencode1)], 'opencode'), opencode1)
})

test('a server older than the field, or not answered yet, leaves the static row', () => {
  assert.deepEqual(capabilitiesOf(undefined, 'opencode'), AGENT_CAPABILITIES.opencode)
  assert.deepEqual(capabilitiesOf([entry('opencode')], 'opencode'), AGENT_CAPABILITIES.opencode)
  // A CLI missing from the list keeps its row too.
  assert.deepEqual(capabilitiesOf([entry('claude')], 'copilot'), AGENT_CAPABILITIES.copilot)
})

test('a field the server does not send yet takes the static row value', () => {
  const { skillsAsCommands: _dropped, ...older } = AGENT_CAPABILITIES.copilot
  const read = capabilitiesOf([entry('copilot', { ...older, steer: false })], 'copilot')
  assert.equal(read.skillsAsCommands, AGENT_CAPABILITIES.copilot.skillsAsCommands)
  assert.equal(read.steer, false)
})

test('no CLI, or one this build does not know, offers nothing beyond the shared contract', () => {
  assert.ok(Object.values(capabilitiesOf(undefined, null)).every((value) => value === false))
  const unknown = 'newcli' as AgentKind
  assert.ok(Object.values(capabilitiesOf(undefined, unknown)).every((value) => value === false))
  // What a newer server says about it is still read.
  assert.equal(capabilitiesOf([entry(unknown, { steer: true })], unknown).steer, true)
})

test('useAgentCapabilities falls back on the static row until /api/agents answers, then reads it', () => {
  offline()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  assert.deepEqual(renderHook(client, () => useAgentCapabilities('opencode')), AGENT_CAPABILITIES.opencode)

  client.setQueryData(['agents', 'availability'], { agents: [entry('opencode', { ...AGENT_CAPABILITIES.opencode, sideQuestion: false })] })
  assert.equal(renderHook(client, () => useAgentCapabilities('opencode')).sideQuestion, false)

  // An older server's list, without the field.
  client.setQueryData(['agents', 'availability'], { agents: [entry('opencode')] })
  assert.deepEqual(renderHook(client, () => useAgentCapabilities('opencode')), AGENT_CAPABILITIES.opencode)
})

test('the CLIs with accounts are the ones ACCOUNT_SOURCES can show', () => {
  for (const kind of builtinAgentSchema.options) {
    assert.equal(AGENT_CAPABILITIES[kind].accounts, isExtraAccountAgent(kind), kind)
  }
})

test('availabilityOf finds a CLI in any availability list, and nothing while it loads', () => {
  const list = [entry('claude'), entry('copilot')]
  assert.equal(availabilityOf(list, 'copilot'), list[1])
  assert.equal(availabilityOf(list, 'opencode'), undefined)
  assert.equal(availabilityOf(undefined, 'claude'), undefined)
  assert.equal(availabilityOf(list, null), undefined)
  assert.equal(availabilityOf(list, undefined), undefined)
  // A list carrying part of the entry, as `capabilitiesOf` reads, keeps its own type.
  const partial = [{ agent: 'grok' as const, capabilities: { steer: false } }]
  assert.equal(availabilityOf(partial, 'grok')?.capabilities.steer, false)
})
