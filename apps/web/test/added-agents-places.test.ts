import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { afterEach, test } from 'node:test'
import { createElement, type ComponentProps, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  defaultConfigFor, formatSessionMessage, parseSessionQuery, staticCapabilities,
  type AcpAgentConfig, type AcpAgentKey, type AcpAgentState, type AcpOption, type AcpUseErrorCode, type AgentAvailabilityDto, type AgentAvailabilityListDto, type AgentKind, type AgentModelsDto,
  type ApiTokenDto, type ConsumptionAmount, type ConsumptionReport,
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
const { AgentSelect } = await import('../src/components/AgentSelect')
const { ApiExecutionPolicyEditor } = await import('../src/components/ApiExecutionPolicyEditor')
const { ApiTokenPermissionsEditor } = await import('../src/components/ApiTokenPermissionsEditor')
const { LineupEditor } = await import('../src/components/benchmark/LineupEditor')
const { KeyRules } = await import('../src/components/settings/KeyRules')
const { unrestrictedAgent } = await import('../src/components/settings/api-key-form')
const { VariantFields } = await import('../src/components/benchmark/VariantEditor')
const { PhoneMaintenance } = await import('../src/components/board/BoardLinkDialog')
const { MaintenancePane } = await import('../src/components/board/BoardLinkWindow')
const { acpSettings } = await import('../src/components/chat/cli-settings/acp')
const { AgentFailure, isAgentFailure } = await import('../src/components/chat/AgentFailure')
const { MessageBubble } = await import('../src/components/chat/MessageBubble')
const { ConsumptionChart } = await import('../src/components/consumption/ConsumptionChart')
const { ConsumptionReading } = await import('../src/components/consumption/ConsumptionDesk')
const { TooltipProvider } = await import('../src/components/ui/Tooltip')
const { describeQuery } = await import('../src/components/wall/describe-query')
const { indicatorPieces } = await import('../src/components/wall/indicator-pieces')
const { keyValues, suggest } = await import('../src/components/wall/query-vocabulary')
const { rememberAgents } = await import('../src/lib/agent-identities')
const { TOKEN_AGENTS, impliedPolicyText } = await import('../src/lib/api-tokens')
const { arrangeRows } = await import('../src/lib/benchmark-lineup')
const { useConsumptionPage } = await import('../src/lib/consumption')
const { homeTimeZone } = await import('../src/lib/dates')
const { translate } = await import('../src/lib/i18n')
const { queryKeys } = await import('../src/lib/query-keys')

/** Agents an administrator adds (docs/ACP-AGENTS.md), in every other place that names or offers an agent. */

const entry = (agent: AgentKind, custom?: { label: string; state: AcpAgentState }): AgentAvailabilityDto => ({
  agent, binary: agent, enabled: custom?.state !== 'disabled', installed: custom?.state !== 'disabled', managed: false, installable: !custom, path: null, version: null, reason: null,
  preferredVersion: null, install: { status: 'idle' }, capabilities: staticCapabilities(agent),
  ...(custom && { custom: { ...custom, vendor: null, description: null, mark: null, source: 'command' as const, abilities: null } }),
})
/** The six, Goose that works, Vibe turned off, and Kimi that was removed. */
const LIST: AgentAvailabilityListDto = {
  agents: [...TOKEN_AGENTS.map((agent) => entry(agent)), entry('acp-goose', { label: 'Goose', state: 'ready' }), entry('acp-vibe', { label: 'Vibe', state: 'disabled' })],
  retired: [{ agent: 'acp-kimi', label: 'Kimi', vendor: null, mark: null }],
}
const MODE: AcpOption = {
  id: 'mode', role: 'mode', source: 'config', name: 'Mode', description: null, type: 'select', current: 'auto',
  choices: [{ value: 'auto', name: 'Auto', description: null, group: null }],
}

/** A client that knows the agents, as any page does once `/api/agents` answered. */
function knowing(): QueryClient {
  rememberAgents(LIST)
  const client = new QueryClient()
  client.setQueryData(queryKeys.agents.availability(), LIST)
  client.setQueryData(queryKeys.agents.models('acp-goose', null), { models: [], modes: [], account: null, outputStyles: [], fastMode: null, agents: [], options: [MODE], fetchedAt: 1 } satisfies AgentModelsDto)
  return client
}
afterEach(() => rememberAgents({ agents: [] }))

function html(children: ReactNode, client = knowing()): string {
  const app = createElement(MemoryRouter, null, createElement(TooltipProvider, null, children))
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, app))
}
const text = (markup: string) => markup.replaceAll(/<[^>]*>/g, ' ').replaceAll('&#x27;', "'").replaceAll(/\s+/g, ' ').trim()

test('the wall offers the agents that exist, and a saved filter names the one that is gone', () => {
  rememberAgents(LIST)
  const offered = (written: string[] = []) => keyValues('cli', [], translate, written).map(({ value, label }) => [value, label]).slice(6)
  const goose = ['acp-goose', 'Goose']
  assert.deepEqual(offered(), [goose])
  assert.deepEqual(offered(['claude', 'acp-goose']), [goose])
  assert.deepEqual(offered(['acp-vibe', 'acp-kimi']), [goose, ['acp-vibe', 'Vibe'], ['acp-kimi', 'Kimi']])
  assert.deepEqual(suggest('cli:acp-g', 9, [], translate).map(({ insert, hint }) => [insert, hint]), [['cli:acp-goose ', 'Goose']])

  const described = (query: string) => describeQuery(parseSessionQuery(query), [], translate)
  assert.ok(described('cli:acp-kimi').includes('Kimi'))
  assert.doesNotMatch(described('cli:claude,acp-kimi -cli:acp-goose'), /acp-/)
  // Never known here: its key is all there is to say.
  assert.ok(described('cli:acp-ghost').includes('acp-ghost'))
})

test('a lineup sorted by CLI puts the added agents after the six, by name', () => {
  rememberAgents({ agents: [entry('acp-a', { label: 'Zebra', state: 'ready' }), entry('acp-z', { label: 'Aardvark', state: 'ready' })] })
  const rows = (['acp-a', 'copilot', 'acp-z', 'claude'] as const).map((agent) => ({ key: agent, agent, config: defaultConfigFor(agent), label: null }))
  const sorted = arrangeRows(rows, new Map(), 'cli', new Map())
  assert.deepEqual(sorted.map(({ agent }) => agent), ['claude', 'copilot', 'acp-z', 'acp-a'])
})

const MAINTENANCE = { settings: { repo: 'owner/name' }, set: () => {}, project: { id: 'project', defaultConfig: {} }, readOnly: false }
const board = (form: typeof PhoneMaintenance | typeof MaintenancePane, sessionAgent: AgentKind) => text(html(createElement(form, { ...MAINTENANCE, settings: { ...MAINTENANCE.settings, sessionAgent } } as unknown as ComponentProps<typeof PhoneMaintenance>)))

test('something saved with an agent that is off or gone names it, says so and asks it nothing', () => {
  const said = { 'acp-vibe': translate('error.agent_disabled', { agent: 'Vibe' }), 'acp-kimi': translate('error.agent_removed', { agent: 'Kimi' }) }
  for (const [agent, reason] of Object.entries(said) as [AcpAgentKey, string][]) {
    for (const form of [PhoneMaintenance, MaintenancePane]) {
      const shown = board(form, agent)
      assert.ok(shown.includes(reason), shown)
      assert.doesNotMatch(shown, /acp-/)
      assert.ok(!shown.includes(' Mode '))
    }
    // Its field is the one of a choice made, mark included, not the pale text of an empty one.
    const field = html(createElement(AgentSelect, { value: agent, onChange: () => {} }))
    assert.ok(field.includes(`<span aria-label="${agent === 'acp-vibe' ? 'Vibe' : 'Kimi'}"`) && !field.includes('data-placeholder'), field)
  }
  // Its mode is in view, not folded with the settings one looks for.
  for (const form of [PhoneMaintenance, MaintenancePane]) {
    const goose = board(form, 'acp-goose')
    assert.ok(goose.includes(' Mode ') && !goose.includes(translate('board.github.session.more')), goose)
  }
})

test('the mode of an added agent is among what a benchmark variant varies', () => {
  const config = defaultConfigFor('acp-goose') as AcpAgentConfig
  const other: AcpOption = { ...MODE, id: 'verbosity', role: 'other', name: 'Verbosity' }
  const { groups } = acpSettings({ config, change: () => {}, t: translate, catalog: undefined, agentOptions: [MODE, other] })
  const fields = text(html(createElement(VariantFields, { config, groups, catalogError: null, defaults: () => undefined, onChange: () => {} })))
  assert.ok(fields.includes('Mode') && !fields.includes('Verbosity'), fields)
})

test('a lineup says which of its agents is gone, and the six keep their own reason', () => {
  const editor = (agent: AgentKind, agents = LIST) => html(createElement(LineupEditor, {
    rows: [{ key: 'row', agent, config: defaultConfigFor(agent), label: null }], onRowsChange: () => {}, expandedKey: null, onExpandedKeyChange: () => {}, maxRows: 9, canAdd: true, remaining: 8,
    defaults: () => undefined, firstAgent: () => 'claude', availability: agents, undo: null, heading: null,
  } as ComponentProps<typeof LineupEditor>))
  assert.ok(editor('acp-kimi').includes(translate('error.agent_removed', { agent: 'Kimi' })), editor('acp-kimi'))
  assert.ok(editor('acp-vibe').includes(translate('error.agent_disabled', { agent: 'Vibe' })))
  const off = { ...LIST, agents: LIST.agents.map((agent) => (agent.agent === 'claude' ? { ...agent, installed: false, enabled: false, reason: 'disabled' as const } : agent)) }
  assert.ok(editor('claude', off).includes(translate('agent.unavailable.disabled')))
  assert.ok(!editor('claude').includes(translate('agent.unavailable.disabled')))
})

test('a token form keeps the added agents apart, off until ticked', () => {
  const form = (agents: AgentKind[]) => html(createElement(ApiExecutionPolicyEditor, { value: { agents: agents.map(unrestrictedAgent) }, onChange: () => {} }))
  const [six, others] = form(['claude']).split(`role="group" aria-label="${translate('acp.agents.others')}"`)
  assert.equal(six!.match(/type="checkbox"/g)!.length, 6)
  assert.deepEqual([others!.match(/type="checkbox"/g)!.length, others!.includes('checked=""')], [1, false])
  assert.ok(others!.includes('Goose') && !six!.includes('Goose'))
  // Allowed before it was removed: listed, so that it can be taken away.
  const removed = text(form(['acp-kimi']))
  assert.ok(removed.includes(translate('error.agent_removed', { agent: 'Kimi' })) && !removed.includes(translate('apiTokens.policy.loading')), removed)
  // No dollar budget: nothing says what an added agent spends.
  assert.ok(!text(form(['acp-goose'])).includes(translate('apiTokens.policy.budget')))
  assert.ok(text(form(['claude'])).includes(translate('apiTokens.policy.budget')))

  // A computer lists the same, a line each.
  const lines = html(createElement(KeyRules, { value: { agents: [unrestrictedAgent('claude')] }, onChange: () => {} })).split(`role="group" aria-label="${translate('acp.agents.others')}"`)
  assert.deepEqual(lines.map((part) => [part.match(/role="checkbox"/g)!.length, (part.match(/aria-checked="true"/g) ?? []).length]), [[6, 1], [1, 0]])

  // Without any added agent the form is what it was.
  rememberAgents({ agents: [] })
  assert.ok(!html(createElement(ApiExecutionPolicyEditor, { value: { agents: [] }, onChange: () => {} }), new QueryClient()).includes(translate('acp.agents.others')))
})

test('a token without rules opens on what it allows: the six, and its own agent', () => {
  const allowed = (agent: AgentKind) => {
    const token = { id: 't', agent, config: defaultConfigFor(agent), executionPolicy: null } as unknown as ApiTokenDto
    return html(createElement(ApiTokenPermissionsEditor, { token, onDone: () => {} })).match(/type="checkbox"[^>]* checked=""/g)!.length
  }
  assert.deepEqual([allowed('claude'), allowed('acp-goose')], [6, 7])

  rememberAgents(LIST)
  assert.equal(impliedPolicyText('claude', translate), translate('acp.tokens.legacy'))
  assert.equal(impliedPolicyText('acp-goose', translate), translate('acp.tokens.legacyWith', { agent: 'Goose' }))
  // Nobody added an agent: the sentence is what it was.
  rememberAgents({ agents: [] })
  assert.equal(impliedPolicyText('claude', translate), translate('apiTokens.policy.legacy'))
})

test('a message from another session names an added agent, and a built-in CLI as it always did', () => {
  const sender = (agent: AgentKind) => html(createElement(MessageBubble, { message: {
    kind: 'message', id: 'm', seq: 1, ts: 1, role: 'user', streamingText: '', streamingThinking: '',
    blocks: [{ type: 'text', text: formatSessionMessage({ kind: 'message', from: 'c', title: 'Port', agent, messageId: 'm1', body: 'Done.' }) }],
  } as unknown as ComponentProps<typeof MessageBubble>['message'] }))
  assert.ok(sender('acp-goose').includes('<span class="min-w-0 truncate text-ink-faint">· Goose</span>'), sender('acp-goose'))
  assert.ok(sender('claude').includes('<span class="shrink-0 text-ink-faint">· claude</span>'))
})

const amount = (tokens: number): ConsumptionAmount => ({ inputTokens: tokens, outputTokens: tokens, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: tokens / 1000 })
const report = (fields: Partial<ConsumptionReport>): ConsumptionReport => ({
  from: 0, to: 1, bucket: 'day', total: amount(0), sessions: 0, series: [], agents: [], models: [], projects: [], accounts: [], conversations: [],
  prices: { updatedAt: 0, checkedAt: null, origin: 'bundled', error: null }, historyReady: true, ...fields,
})
const consumption = (fields: Partial<ConsumptionReport>) => {
  const client = knowing()
  client.setQueryData(['consumption', '30d', homeTimeZone()], report(fields))
  // The page without its bar and its strip, which go to places of a document.
  const Reading = () => createElement(ConsumptionReading, { page: useConsumptionPage() })
  return html(createElement(Reading), client)
}

test('an agent that reports no tokens is named without a figure, and never as zero', () => {
  const page = consumption({ total: amount(5000), sessions: 1, agents: [{ agent: 'claude', ...amount(5000) }], unreported: ['acp-kimi'] })
  const row = page.split('role="row"').at(-1)!
  assert.match(text(row), new RegExp(` Kimi ${translate('acp.consumption.notReported')} `))
  assert.doesNotMatch(text(row).split(translate('acp.consumption.notReported'))[1]!.split('</')[0]!, /^[^A-Za-z]*0/)
  assert.ok(text(page).includes('Claude Code'))
  // Alone over the period: its name, and none of the totals that would read as zero.
  const alone = text(consumption({ unreported: ['acp-goose'] }))
  assert.ok(alone.includes('Goose') && !alone.includes(translate('consumption.empty')) && !alone.includes(translate('consumption.tile.cost')), alone)
  // Nobody worked, or an older server that does not say who did.
  for (const nothing of [{ unreported: [] }, {}]) assert.ok(text(consumption(nothing)).includes(translate('consumption.empty')))
})

test('the band names the agents that report no tokens, and shows no zero in their place', () => {
  rememberAgents(LIST)
  const today = (fields: Partial<ConsumptionReport>) => {
    const [piece] = indicatorPieces({ key: 'today', on: true, format: null, windows: 'busiest' }, { quotas: null, today: report(fields), resources: null }, { compact: false, t: translate, locale: 'en', now: 1 })
    return { node: text(html(piece!.node)), value: text(html(piece!.value)), detail: piece!.detail }
  }
  const notReported = translate('acp.consumption.notReported')
  const alone = today({ unreported: ['acp-goose', 'acp-kimi'] })
  assert.deepEqual(alone, { node: `${translate('wall.indicator.today.name')} ${notReported}`, value: notReported, detail: `Goose, Kimi · ${notReported}` })
  // Beside figures that are known, they stay out of the count and in its detail.
  const beside = today({ total: amount(5000), sessions: 1, unreported: ['acp-goose'] })
  const figures = today({ total: amount(5000), sessions: 1 })
  assert.deepEqual(beside, { ...figures, detail: `${figures.detail}\nGoose · ${notReported}` })
  // Nobody worked: zero is the figure.
  assert.match(today({ unreported: [] }).node, /0/)
})

test('the added agents share one neutral series, summed', () => {
  const chart = html(createElement(ConsumptionChart, {
    metric: 'tokens', series: [{ date: '2026-12-01', agents: [{ agent: 'claude', ...amount(1000) }, { agent: 'acp-goose', ...amount(200) }, { agent: 'acp-kimi', ...amount(300) }] }],
  }))
  assert.deepEqual([...chart.matchAll(/class="consumption-segment" style="flex-grow:(\d+);[^"]*var\(--series-(\w+)\)/g)].map(([, share, series]) => [series, share]), [['other', '1000'], ['claude', '2000']])
  assert.ok(text(chart).includes(`Claude Code ${translate('acp.agents.others')}`), text(chart))
})

test('the thread tells why an added agent did not answer, and leads an administrator to the cause', () => {
  const failure = (code: AcpUseErrorCode, message: string, isAdmin: boolean, agent: AgentKind = 'acp-goose') => {
    assert.ok(isAgentFailure(code))
    const client = knowing()
    client.setQueryData(queryKeys.conversation.detail('c'), { id: 'c', agent })
    client.setQueryData(queryKeys.auth.me(), { id: 'me', isAdmin })
    return html(createElement(AgentFailure, { conversationId: 'c', code, message }), client)
  }
  const link = (to: string, words: string) => ` href="${to}" data-discover="true">${words}</a>`
  const started = failure('acp_start_failed', 'The sentence of the journal.', true)
  assert.ok(started.endsWith(link('/settings/acp-goose', translate('acp.error.cause'))), started)
  assert.ok(started.includes(translate('error.acp_start_failed', { agent: 'Goose' })) && !started.includes('The sentence'))
  assert.ok(!failure('acp_start_failed', '', false).includes('href='), 'the cause may name a path: a member is not led to it')
  // Nothing to look for: the way out is to sign in, which only an administrator does.
  const locked = failure('acp_sign_in_required', '', true)
  assert.ok(locked.endsWith(link('/settings/acp-goose?sign-in=1', translate('acp.signIn.action'))), locked)
  assert.ok(!failure('acp_sign_in_required', '', false).includes('href='))
  // Nothing more is known of these: the link would lead to nothing.
  assert.ok(!failure('agent_disabled', '', true).includes('href='))
  const refused = failure('acp_turn_failed', 'Goose could not answer: Model k9 could not answer: 429 {agent}\nRetry later', true)
  assert.equal(text(refused), 'Goose could not answer: Model k9 could not answer: 429 {agent} Retry later')
  assert.ok(!refused.includes('href='))
  assert.equal(isAgentFailure('usage_limit'), false)
})
