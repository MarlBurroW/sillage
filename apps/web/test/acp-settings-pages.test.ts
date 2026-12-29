import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { afterEach, test } from 'node:test'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  acpSecretName, staticCapabilities,
  type AcpAgentDto, type AcpAgentListDto, type AcpCheckStage, type AgentAvailabilityDto, type AgentAvailabilityListDto, type SecretListDto,
} from '@sillage/protocol'
import { installSockets } from './helpers/fake-socket'
import './helpers/storage'
import { installLayout, installTab } from './helpers/tab'

// These modules reach the socket client, which listens to the tab as it loads.
installSockets()
installTab()
installLayout()
// Components import stylesheets and a voice model, which Vite bundles and Node cannot load: they become empty modules.
registerHooks({
  load: (url, context, next) => (/\.(css|bin)(\?|$)/.test(url) ? { format: 'module', source: 'export default ""', shortCircuit: true } : next(url, context)),
})
const { CheckResult } = await import('../src/components/acp-agents/CheckResult')
const { EnvironmentFields } = await import('../src/components/acp-agents/EnvironmentFields')
const { TooltipProvider } = await import('../src/components/ui/Tooltip')
const { NEW_LAUNCH, awaitsCheck, isTypedSecret, lastRefusal, nextAgentKey, otherUsers, variableRow, variableRows, variablesOf } = await import('../src/lib/acp-agents')
const { rememberAgents } = await import('../src/lib/agent-identities')
const { translate } = await import('../src/lib/i18n')
const { queryKeys } = await import('../src/lib/query-keys')
const { CliSettingsPage } = await import('../src/routes/CliSettingsPage')
const { OtherAgentsPage } = await import('../src/routes/OtherAgentsPage')
const { visibleSections } = await import('../src/routes/SettingsPage')

/** The settings of the agents an administrator adds (docs/ACP-AGENTS.md). Their dialogs are walked in scripts/acp-agents-ui-check.mjs. */

const KEY = 'acp-goose'
const SECRET = acpSecretName(KEY, 'OPENAI_API_KEY')
const refer = (secret: string) => `{{secret.${secret}}}`

const agentOf = (part: Partial<AcpAgentDto> = {}): AcpAgentDto => ({
  key: KEY, name: 'Goose', source: 'command', enabled: true, state: 'ready',
  launch: { ...NEW_LAUNCH, command: 'goose-command', args: ['acp'], env: { OPENAI_API_KEY: refer(SECRET) } },
  withheldEnv: ['SERVER_TOKEN'], resolvedPath: null, missingSecrets: [], install: null, installState: { status: 'idle' }, update: null, handshake: null, failure: null,
  vendor: null, description: null, website: null, mark: null, runningTurns: 0, createdAt: 1, updatedAt: 1, ...part,
})
const refused = (code: 'acp_protocol_unsupported' | 'acp_start_failed', stage: AcpCheckStage = 'initialize') => ({ code, stage, message: 'spawn goose ENOENT', stderr: '', at: 1 })

/** What the pages of an account read, each from the route it may call. */
function clientOf({ isAdmin, agent = agentOf(), removed = [] }: { isAdmin: boolean; agent?: AcpAgentDto; removed?: AcpAgentListDto['removed'] }): QueryClient {
  const entry: AgentAvailabilityDto = {
    agent: agent.key, binary: agent.key, enabled: true, installed: true, managed: false, installable: false, path: null, version: '1.4.0', reason: null,
    preferredVersion: null, install: { status: 'idle' }, capabilities: staticCapabilities(agent.key),
    custom: { label: agent.name, state: agent.state, vendor: null, description: null, mark: null, source: 'command', abilities: null },
  }
  const list: AgentAvailabilityListDto = { agents: [entry], retired: [{ agent: 'acp-kimi', label: 'Kimi', vendor: null, mark: null }] }
  rememberAgents(list)
  const client = new QueryClient()
  client.setQueryData(queryKeys.auth.me(), { id: 'me', isAdmin })
  client.setQueryData(queryKeys.agents.availability(), list)
  if (isAdmin) {
    client.setQueryData(['acp-agents'], { agents: [agent], removed } satisfies AcpAgentListDto)
    client.setQueryData(queryKeys.secrets.root(), { secrets: [{ name: SECRET, updatedAt: 1, usedBy: ['Goose', 'tracker'] }] } as unknown as SecretListDto)
  }
  return client
}
afterEach(() => rememberAgents({ agents: [] }))

function html(children: ReactNode, client = new QueryClient(), at = '/'): string {
  const app = createElement(MemoryRouter, { initialEntries: [at] }, createElement(TooltipProvider, null, children))
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, app))
}
const text = (markup: string) => markup.replaceAll(/<[^>]*>/g, ' ').replaceAll('&#x27;', "'").replaceAll(/\s+/g, ' ').trim()

test('a member sees the settings that are theirs, and neither the list nor the command', () => {
  const paths = (isAdmin: boolean) => visibleSections(isAdmin, undefined, [KEY]).map(({ to }) => to)
  assert.deepEqual([paths(false).includes(KEY), paths(false).includes('other-agents')], [true, false])
  // After the six, then the page that adds others.
  assert.deepEqual(paths(true).slice(paths(true).indexOf('copilot')).slice(0, 3), ['copilot', KEY, 'other-agents'])

  const page = (isAdmin: boolean, at = '/') => html(createElement(CliSettingsPage, { agent: KEY }), clientOf({ isAdmin }), at)
  const admin = page(true)
  assert.ok(admin.includes('role="tab"') && admin.includes('goose-command acp'), admin)
  // Even from the address of the other tab.
  for (const at of ['/', '/?section=general']) {
    const member = page(false, at)
    assert.ok(text(member).includes('Goose') && member.includes('1.4.0'), member)
    assert.doesNotMatch(member, /role="tab"|goose-command|SERVER_TOKEN|OPENAI_API_KEY/)
  }

  const others = text(html(createElement(OtherAgentsPage), clientOf({ isAdmin: false })))
  assert.ok(others.includes(translate('acp.settings.adminOnly')) && !others.includes(translate('acp.list.add')), others)
})

test('the page of an agent that was removed, or never was, says so', () => {
  const page = (agent: 'acp-kimi' | 'acp-ghost') => text(html(createElement(CliSettingsPage, { agent }), clientOf({ isAdmin: true })))
  assert.ok(page('acp-kimi').includes(translate('error.agent_removed', { agent: 'Kimi' })))
  assert.ok(page('acp-ghost').includes(translate('error.agent_not_found', { agent: 'acp-ghost' })))
})

test('removed agents have a tab of their own, which says so while there is none', () => {
  const page = (removed: AcpAgentListDto['removed'], at = '/') => text(html(createElement(OtherAgentsPage), clientOf({ isAdmin: true, removed }), at))
  const kimi = { key: 'acp-kimi', name: 'Kimi', source: 'command', registryId: null, removedAt: 1, conversations: 3, tokens: 1, schedules: 2 } as const
  const none = page([], '/?section=removed')
  assert.ok(none.includes(translate('acp.list.removed.none')) && !none.includes('Goose'), none)
  const added = page([kimi])
  assert.ok(added.includes(translate('acp.list.removed')) && added.includes('Goose') && !added.includes('Kimi'), added)
  const removed = page([kimi], '/?section=removed')
  assert.ok(removed.includes('Kimi') && removed.includes(text(translate('acp.list.uses', { conversations: 3, tokens: 1, schedules: 2 }))) && !removed.includes('Goose'), removed)
})

test('each of the four outcomes has its sentence, and a failure the stage it stopped at', () => {
  const said = (check: Parameters<typeof CheckResult>[0]['check']) => text(html(createElement(CheckResult, { check })))
  assert.equal(said({ outcome: 'ready' }), translate('acp.check.ready'))
  assert.equal(said({ outcome: 'sign_in' }), translate('acp.check.signIn'))
  assert.equal(said({ outcome: 'protocol', offered: 2 }), translate('acp.check.protocol', { version: 2 }))
  const stages = { command: 'acp.check.failed.command', start: 'acp.check.failed.start', initialize: 'acp.check.failed.initialize', session: 'acp.check.failed.session' } as const
  for (const [stage, sentence] of Object.entries(stages) as [AcpCheckStage, (typeof stages)[AcpCheckStage]][]) {
    assert.equal(said({ outcome: 'failed', failure: refused('acp_start_failed', stage) }), `${translate(sentence)} spawn goose ENOENT`)
  }
  const printed = said({ outcome: 'failed', failure: { ...refused('acp_start_failed'), stderr: 'last line' } })
  // Its last lines are folded under it.
  assert.ok(printed.endsWith(translate('acp.check.output')), printed)
})

test('an agent keeps what refused it, and only one nobody asked is asked when its page opens', () => {
  const failure = refused('acp_start_failed')
  assert.equal(lastRefusal(agentOf()), null)
  assert.deepEqual(lastRefusal(agentOf({ state: 'check_failed', failure })), { outcome: 'failed', failure })
  // A session that needs a sign-in leaves a failure behind too: the way out is still to sign in.
  assert.deepEqual(lastRefusal(agentOf({ state: 'sign_in_required', failure })), { outcome: 'sign_in' })
  assert.deepEqual(lastRefusal(agentOf({ state: 'check_failed', failure: refused('acp_protocol_unsupported') })), { outcome: 'protocol', offered: null })

  assert.deepEqual([agentOf({ state: 'unchecked' }), agentOf({ state: 'not_found' }), agentOf({ state: 'not_found', failure }), agentOf(), agentOf({ state: 'disabled' })].map(awaitsCheck), [true, true, false, false, false])

  // Its page says it, and no longer once the agent is turned off.
  const page = (part: Partial<AcpAgentDto>) => text(html(createElement(CliSettingsPage, { agent: KEY }), clientOf({ isAdmin: true, agent: agentOf({ failure, ...part }) })))
  assert.ok(page({ state: 'check_failed' }).includes('spawn goose ENOENT'))
  assert.ok(!page({ state: 'disabled', enabled: false }).includes('spawn goose ENOENT'))

  // What everyone reads is older than that failure: the header says the same as the tab all the same.
  const late = (stage: AcpCheckStage) => {
    const client = clientOf({ isAdmin: true })
    client.setQueryData(['acp-agents'], { agents: [agentOf({ state: 'check_failed', failure: refused('acp_start_failed', stage) })], removed: [] } satisfies AcpAgentListDto)
    return text(html(createElement(CliSettingsPage, { agent: KEY }), client))
  }
  // The tab says how far it went: one that started is not said not to.
  for (const [stage, sentence] of [['start', 'acp.stands.failed'], ['initialize', 'acp.stands.silent'], ['session', 'acp.stands.mute']] as const) {
    const page = late(stage)
    assert.ok(page.includes(translate('acp.state.failed')) && page.includes(translate(sentence, { label: 'Goose' })), page)
  }
})

const fields = (env: Record<string, string>, client = clientOf({ isAdmin: true })) =>
  html(createElement(EnvironmentFields, { rows: variableRows(env), onChange: () => {}, agentKey: KEY, agent: agentOf() }), client)

test('a secret once saved has no field, only its replacement', () => {
  const saved = fields({ OPENAI_API_KEY: refer(SECRET) })
  assert.ok(text(saved).includes(translate('acp.env.saved')) && text(saved).includes(translate('mcpInstall.secret.replace')), saved)
  assert.doesNotMatch(saved, /type="password"|\{\{secret/)
  // Deleted from the store since: it is typed again.
  const missing = fields({ OPENAI_API_KEY: refer('GONE') })
  assert.ok(text(missing).includes(translate('acp.env.missing')) && missing.includes('type="password"'), missing)
  // Before the store has answered, nothing is said missing.
  const waiting = clientOf({ isAdmin: true })
  waiting.removeQueries({ queryKey: queryKeys.secrets.root() })
  assert.ok(!text(fields({ OPENAI_API_KEY: refer(SECRET) }, waiting)).includes(translate('acp.env.missing')))
})

test('what looks like a secret is hidden as it is typed, unless someone says otherwise', () => {
  const typed = (row: Parameters<typeof variableRow>[0]) => isTypedSecret(variableRow(row))
  assert.deepEqual([
    typed({ name: 'OPENAI_API_KEY', value: '' }), typed({ name: 'MODE', value: 'sk-live-0123456789abcdef' }), typed({ name: 'MODE', value: 'auto' }),
    typed({ name: 'OPENAI_API_KEY', value: 'x', hidden: false }), typed({ name: 'MODE', value: 'auto', hidden: true }),
    // A reference, typed or chosen, names a secret and is none.
    typed({ name: 'OPENAI_API_KEY', value: refer(SECRET) }), typed({ name: 'OPENAI_API_KEY', value: 'x', secret: SECRET }),
  ], [true, true, false, false, true, false, false])

  const row = variableRow({ name: 'OPENAI_API_KEY', value: 'typed' })
  const field = html(createElement(EnvironmentFields, { rows: [row], onChange: () => {}, agentKey: KEY }), clientOf({ isAdmin: true }))
  assert.ok(field.includes('type="password"') && text(field).includes(translate('acp.env.savedAs', { name: SECRET })), field)
})

test('a definition holds references, and each value goes beside it, once', () => {
  const env = { MODE: 'auto', OPENAI_API_KEY: refer(SECRET) }
  assert.deepEqual(variablesOf(variableRows(env), KEY), { env, secrets: {}, replaceSecrets: [] })

  const rows = [
    variableRow({ name: ' MODE ', value: 'plan' }), variableRow({ name: 'NEW_TOKEN', value: 'first' }), variableRow(),
    // The secret of something else, whose value is replaced: the form says so to the server.
    variableRow({ name: 'OPENAI_API_KEY', value: 'second', secret: 'SHARED' }),
    variableRow({ name: 'TWICE', value: 'a' }), variableRow({ name: 'TWICE', value: 'b' }),
  ]
  assert.deepEqual(variablesOf(rows, KEY), {
    env: { MODE: 'plan', NEW_TOKEN: refer('ACP_GOOSE_NEW_TOKEN'), OPENAI_API_KEY: refer('SHARED'), TWICE: 'b' },
    secrets: { ACP_GOOSE_NEW_TOKEN: 'first', SHARED: 'second' },
    replaceSecrets: ['SHARED'],
  })
})

test('a secret says what else its new value reaches', () => {
  const goose = agentOf()
  assert.deepEqual(otherUsers(['Goose', 'tracker'], SECRET, goose), ['tracker'])
  assert.deepEqual(otherUsers(['Goose'], SECRET, goose), [])
  // An MCP server may have the same name, and the agent may not use this one yet.
  assert.deepEqual(otherUsers(['Goose', 'Goose'], SECRET, goose), ['Goose'])
  assert.deepEqual(otherUsers(['Goose'], 'SHARED', goose), ['Goose'])
  assert.deepEqual(otherUsers(['tracker'], SECRET, undefined), ['tracker'])
})

test('the secrets of a new agent are named after the key the server will give it', () => {
  const list = { agents: [agentOf(), agentOf({ key: 'acp-kimi-2' })], removed: [{ key: 'acp-kimi' }] } as unknown as AcpAgentListDto
  assert.deepEqual(['Vibe', 'Goose', ' KIMI ', '日本'].map((name) => nextAgentKey(name, list)), ['acp-vibe', 'acp-goose-2', 'acp-kimi-3', 'acp-agent'])
  assert.equal(nextAgentKey('Goose', undefined), 'acp-goose')
})
