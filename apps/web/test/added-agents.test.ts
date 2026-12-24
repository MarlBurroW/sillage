import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { NO_CAPABILITIES, PREFERRED_CLI_RELEASES, sillageEventSchema, type AcpOption, type AgentAvailabilityDto, type AgentKind } from '@sillage/protocol'
import { installSockets } from './helpers/fake-socket'
import './helpers/storage'
import { installTab } from './helpers/tab'
import { applyEvent, emptyChatState } from '../src/lib/chat-fold'
import { queryKeys } from '../src/lib/query-keys'
import { sessionVersionGap } from '../src/lib/session-version'

// These modules reach the socket client, which listens to the tab as it loads.
installSockets()
installTab()
const { builtinEntries, capabilitiesOf, cliNeedsUpdate, versionMismatch } = await import('../src/lib/agents')
const { useWelcomeAgents } = await import('../src/lib/welcome')

/** Agents an administrator adds (docs/ACP-AGENTS.md), where the web reads what it knows of the six. */

function renderHook<T>(client: QueryClient, use: () => T): T {
  let result: T | undefined
  function Probe() {
    result = use()
    return null
  }
  renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Probe)))
  return result as T
}

const entry = (agent: AgentKind, fields: Partial<AgentAvailabilityDto> = {}): AgentAvailabilityDto => ({
  agent, binary: agent, enabled: true, installed: true, managed: false, installable: true, path: null, version: '1.0.0', reason: null,
  preferredVersion: '1.0.0', install: { status: 'idle' }, capabilities: NO_CAPABILITIES, ...fields,
})
const goose = entry('acp-goose', { binary: '', installable: false, version: '0.0.1', preferredVersion: null })

test('it can do what the server says, and nothing before it said so', () => {
  assert.deepEqual(capabilitiesOf(undefined, 'acp-goose'), NO_CAPABILITIES)
  assert.deepEqual(capabilitiesOf([{ agent: 'acp-goose', capabilities: { steer: true } }], 'acp-goose'), { ...NO_CAPABILITIES, steer: true })
})

test('its version is compared with nothing: Sillage targets none', () => {
  assert.equal(cliNeedsUpdate(entry('claude', { version: '0.0.1', preferredVersion: PREFERRED_CLI_RELEASES.claude.version })), true)
  assert.equal(cliNeedsUpdate(goose), false)
  assert.equal(versionMismatch(goose), null)
  assert.equal(sessionVersionGap('acp-goose', '0.0.1'), null)
})

test('installing, hiding and the welcome conversation concern the six, even when it was used last', () => {
  assert.deepEqual(builtinEntries([goose, entry('codex')]).map(({ agent }) => agent), ['codex'])
  assert.deepEqual(builtinEntries(undefined), [])

  const client = new QueryClient()
  client.setQueryData(queryKeys.agents.availability(), { agents: [entry('claude'), entry('codex'), goose] })
  client.setQueryData(queryKeys.auth.me(), { id: 'me' })
  client.setQueryData(queryKeys.conversations.visible(), [
    { agent: 'claude', userId: 'me', updatedAt: 1 }, { agent: 'codex', userId: 'me', updatedAt: 2 }, { agent: 'acp-goose', userId: 'me', updatedAt: 3 },
  ])
  assert.deepEqual(renderHook(client, () => useWelcomeAgents()), ['codex', 'claude'])
})

test('the settings it offers in a session replace the former ones, and other threads carry none', () => {
  const state = emptyChatState()
  assert.equal('agentOptions' in state, false)
  const mode: AcpOption = {
    id: 'mode', role: 'mode', source: 'config', name: 'Mode', description: null, type: 'select', current: 'auto',
    choices: [{ value: 'auto', name: 'Auto', description: null, group: null }],
  }
  applyEvent(state, 1, 0, sillageEventSchema.parse({ type: 'agent_options.updated', options: [mode, { ...mode, id: 'model', role: 'model' }] }))
  applyEvent(state, 2, 0, sillageEventSchema.parse({ type: 'agent_options.updated', options: [mode] }))
  assert.deepEqual(state.agentOptions, [mode])
})
