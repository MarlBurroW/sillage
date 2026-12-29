import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { NO_CAPABILITIES, PREFERRED_CLI_RELEASES, sillageEventSchema, type AcpAgentState, type AcpOption, type AgentAvailabilityDto, type AgentAvailabilityListDto, type AgentKind } from '@sillage/protocol'
import { installSockets } from './helpers/fake-socket'
import './helpers/storage'
import { installTab } from './helpers/tab'
import { applyEvent, emptyChatState } from '../src/lib/chat-fold'
import { queryKeys } from '../src/lib/query-keys'
import { sessionVersionGap } from '../src/lib/session-version'

// These modules reach the socket client, which listens to the tab as it loads.
installSockets()
installTab()
const {
  agentModelsQuery, builtinEntries, capabilitiesOf, checkWarning, cliNeedsUpdate, startRefusal, unavailableReason, useConversationAgent, useRefreshAgentAvailability, useRefreshAgentModels, versionMismatch,
} = await import('../src/lib/agents')
const { agentLabel, rememberAgents } = await import('../src/lib/agent-identities')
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
/** As `/api/agents` describes it. */
const gooseIn = (state: AcpAgentState, installed = true): AgentAvailabilityDto => ({
  ...goose, installed, enabled: state !== 'disabled', custom: { label: 'Goose', vendor: null, description: null, mark: null, source: 'command', state, abilities: null },
})

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
  rememberAgents({ agents: [] })
})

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

test('reading the list names the added agents, and rereads what a check changed', async () => {
  const client = new QueryClient()
  const { mutateAsync } = renderHook(client, () => useRefreshAgentAvailability())
  const read = (list: AgentAvailabilityListDto) => {
    globalThis.fetch = (async () => new Response(JSON.stringify(list), { headers: { 'content-type': 'application/json' } })) as typeof fetch
    return mutateAsync()
  }
  const models = queryKeys.agents.models('acp-goose', null)

  await read({ agents: [entry('claude'), gooseIn('unchecked')] })
  assert.equal(agentLabel('acp-goose'), 'Goose')

  client.setQueryData(models, { models: [], options: [] })
  await read({ agents: [entry('claude'), gooseIn('unchecked')] })
  assert.equal(client.getQueryState(models)?.isInvalidated, false)
  // The check that made it ready also read the options the composer shows.
  await read({ agents: [entry('claude'), gooseIn('ready')] })
  assert.equal(client.getQueryState(models)?.isInvalidated, true)

  await read({ agents: [entry('claude')], retired: [{ agent: 'acp-goose', label: 'Goose', vendor: null, mark: null }] })
  assert.equal(agentLabel('acp-goose'), 'Goose')
})

test('its lists are as fresh as its state, since any check changes them', async () => {
  const client = new QueryClient()
  const asked: string[] = []
  globalThis.fetch = (async (url) => {
    asked.push(String(url))
    return new Response('{"models":[]}', { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  for (const agent of ['acp-goose', 'claude'] as const) {
    client.setQueryData(queryKeys.agents.models(agent, null), { models: [] }, { updatedAt: Date.now() - 61_000 })
    await client.fetchQuery(agentModelsQuery(agent))
  }
  assert.deepEqual(asked, ['/api/agents/acp-goose/models'], 'and no probe of a built-in CLI for an hour')
})

test('reading its lists again is a check: whatever it found, its state is asked for', async () => {
  for (const [agent, status, stale] of [['acp-goose', 200, true], ['acp-goose', 409, true], ['claude', 200, false]] as const) {
    const client = new QueryClient()
    client.setQueryData(queryKeys.agents.availability(), { agents: [] })
    globalThis.fetch = (async () => new Response('{"error":{"code":"x","message":"x"}}', { status, headers: { 'content-type': 'application/json' } })) as typeof fetch
    await renderHook(client, () => useRefreshAgentModels(agent))().catch(() => {})
    assert.equal(client.getQueryState(queryKeys.agents.availability())!.isInvalidated, stale, `${agent} ${status}`)
  }
})

test('a conversation whose agent is off or gone says so, and asks nothing of it', () => {
  const client = new QueryClient()
  const of = (agent: AgentKind | undefined) => renderHook(client, () => useConversationAgent(agent))
  // Nothing is known yet: neither a refusal, nor a question that could only be refused.
  assert.deepEqual(of('acp-goose'), { refusal: null, usable: false })
  const list: AgentAvailabilityListDto = { agents: [gooseIn('sign_in_required')], retired: [{ agent: 'acp-kimi', label: 'Kimi', vendor: null, mark: null }] }
  // A list restored from the device can still offer an agent that was switched off before reloading.
  client.setQueryData(queryKeys.agents.availability(), list, { updatedAt: 0 })
  assert.deepEqual(of('acp-goose'), { refusal: null, usable: false })
  client.setQueryData(queryKeys.agents.availability(), list)
  rememberAgents(list)
  assert.deepEqual(of('acp-goose'), { refusal: null, usable: true })
  assert.deepEqual(of('acp-kimi'), { refusal: startRefusal(list, 'acp-kimi'), usable: false })
  // A built-in CLI answers for itself, listed or not.
  assert.deepEqual([of('claude'), of(undefined)], [{ refusal: null, usable: true }, { refusal: null, usable: false }])
})

test('it is refused while off or missing, and what its last check found only warns', () => {
  const said = (state: AcpAgentState, installed = true) => [unavailableReason(gooseIn(state, installed)), checkWarning(gooseIn(state, installed))]
  assert.deepEqual(said('ready'), [null, null])
  assert.deepEqual(said('unchecked'), [null, null])
  assert.deepEqual(said('sign_in_required'), [null, 'Goose is not signed in. Ask an administrator.'])
  assert.deepEqual(said('check_failed'), [null, 'Goose could not start. Try again, or ask an administrator.'])
  assert.deepEqual(said('disabled', false), ['Goose is turned off on this server.', null])
  for (const state of ['not_found', 'not_installed', 'installing'] as const) assert.deepEqual(said(state, false), ['Goose is not installed on this server.', null], state)
  assert.equal(checkWarning(entry('claude')), null)
})

test('a conversation cannot start with an agent the list lacks: removed, or never there', () => {
  const list: AgentAvailabilityListDto = { agents: [entry('claude'), gooseIn('disabled', false)], retired: [{ agent: 'acp-kimi', label: 'Kimi', vendor: null, mark: null }] }
  rememberAgents(list)
  const said = (agent: AgentKind) => startRefusal(list, agent)
  assert.deepEqual([said('claude'), said('acp-goose')], [null, 'Goose is turned off on this server.'])
  assert.equal(said('acp-kimi'), 'Kimi was removed from this server. Continue with another agent, or ask an administrator to add it back.')
  assert.equal(said('acp-nobody'), 'This agent does not exist on this server.')
  // Nothing is refused before the server answered.
  assert.equal(startRefusal(undefined, 'acp-nobody'), null)
})
