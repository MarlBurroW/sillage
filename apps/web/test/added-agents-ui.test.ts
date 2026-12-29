import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { afterEach, test } from 'node:test'
import { createElement, createRef, Fragment, type ComponentProps, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  builtinAgentSchema,
  defaultConfigFor,
  NO_CAPABILITIES,
  type AcpAgentConfig,
  type AcpOption,
  type AgentAvailabilityDto,
  type AgentKind,
  type AgentModelsDto,
  type ConversationDto,
  type McpServer,
  type McpServerState,
  type McpServerStatus,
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
const { AgentPills } = await import('../src/routes/draft/desk-parts')
const { ModelChoice, useAgentChoice } = await import('../src/components/chat/agent-choice')
const { acpSettings } = await import('../src/components/chat/cli-settings/acp')
const { Composer } = await import('../src/components/chat/Composer')
const { ComposerQuickSettings, ComposerSettingsButton, PinnedSettings } = await import('../src/components/chat/ComposerSettings')
const { McpControl } = await import('../src/components/chat/McpControl')
const { SettingsPanel } = await import('../src/components/chat/SettingsPanel')
const { TooltipProvider } = await import('../src/components/ui/Tooltip')
const { rememberAgents } = await import('../src/lib/agent-identities')
const { translate } = await import('../src/lib/i18n')
const { queryKeys } = await import('../src/lib/query-keys')

/** Agents an administrator adds (docs/ACP-AGENTS.md), on the screens that show the six. */

afterEach(() => rememberAgents({ agents: [] }))

function html(children: ReactNode, client = new QueryClient()): string {
  const app = createElement(MemoryRouter, null, createElement(TooltipProvider, null, children))
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, app))
}
const text = (markup: string) => markup.replaceAll(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()

const added = (agent: AgentKind, custom: Partial<NonNullable<AgentAvailabilityDto['custom']>>, installed = true): AgentAvailabilityDto => ({
  agent, binary: '', enabled: true, installed, managed: false, installable: false, path: null, version: null, reason: null,
  preferredVersion: null, install: { status: 'idle' }, capabilities: NO_CAPABILITIES,
  custom: { label: agent, vendor: null, description: null, mark: null, source: 'command', state: 'ready', abilities: null, ...custom },
})

const select = (role: AcpOption['role'], current: string, values: string[]): AcpOption => ({
  id: role, role, source: 'config', name: role, description: null, type: 'select', current,
  choices: values.map((value) => ({ value, name: value.toUpperCase(), description: null, group: null })),
})
const MODEL = select('model', 'k3', ['k3', 'k4'])
const EFFORT = select('effort', 'deep', ['deep', 'light'])
const MODE = select('mode', 'auto', ['auto', 'plan'])

test('a new conversation offers an added agent after the six, its name whole for whoever cannot see it cut', () => {
  const long = 'Agent of the platform team for reviews of very long branches'
  assert.equal(long.length, 60)
  const availability = [added('acp-long', { label: long, state: 'sign_in_required' }), added('acp-kimi', { label: 'Kimi', state: 'not_found' }, false)]
  rememberAgents({ agents: availability })
  const row = html(createElement(AgentPills, {
    draft: { agents: [...builtinAgentSchema.options, 'acp-long', 'acp-kimi'], agent: 'acp-long', setAgent: () => {}, availability: { agents: availability }, lastUsed: {} },
  }))
  const pills = row.split('<button').slice(1).map((pill) => pill.split('</button>')[0]!)
  assert.equal(pills.length, 8)
  const [longPill, kimiPill] = pills.slice(6)
  // Not signed in, as far as its last check knows: said, and still a choice.
  assert.ok(longPill!.includes(`aria-label="${long}, ${translate('start.agent.toSignIn')}"`))
  assert.match(longPill!, new RegExp(`class="truncate">${long}<`))
  assert.ok(longPill!.includes('aria-checked="true"') && longPill!.includes('tabindex="0"'))
  // One that is not there can be picked too: what repairs it takes the place of the choices it makes useless.
  assert.ok(kimiPill!.includes(`aria-label="Kimi, ${translate('start.agent.off')}"`))
  assert.ok(pills.every((pill) => !/ disabled/.test(pill)))
  assert.equal(pills.filter((pill) => pill.includes('tabindex="0"')).length, 1)
})

test('a handoff leaves the model of an added agent to it, and asks for none when it has none', () => {
  const choose = (agent: AgentKind, options: AcpOption[] | undefined) => {
    const client = new QueryClient()
    client.setQueryData(queryKeys.agents.availability(), { agents: [added(agent, { label: 'Goose', state: 'sign_in_required' })] })
    const models: AgentModelsDto['models'] = [{ value: 'k3', displayName: 'K3', description: '', hint: null, isDefault: true, efforts: [], defaultEffort: null, supportsFastMode: false }]
    client.setQueryData(queryKeys.agents.models(agent, null), { models, modes: [], account: null, outputStyles: [], fastMode: null, agents: [], fetchedAt: 1, options } satisfies AgentModelsDto)
    let choice: ReturnType<typeof useAgentChoice> | undefined
    function Probe() {
      choice = useAgentChoice({ agent: 'claude', projectId: null } as ConversationDto, [agent], true)
      return createElement(ModelChoice, { choice })
    }
    return { shown: html(createElement(Probe), client), choice: choice! }
  }
  const goose = choose('acp-goose', [MODEL, MODE])
  const { value, options } = goose.choice.modelGroup!
  assert.equal(options.find((option) => option.value === value)?.label, 'Agent’s choice: K3')
  assert.notEqual(goose.shown, '')
  assert.deepEqual(goose.choice.launchConfig, defaultConfigFor('acp-goose'))
  // Not signed in when last checked: said before it is chosen, and no refusal.
  assert.deepEqual([goose.choice.agentOptions[0]!.hint, goose.choice.blocked], [translate('error.acp_sign_in_required', { agent: 'Goose' }), null])

  const bare = choose('acp-goose', [MODE])
  assert.equal(bare.shown, '')
  assert.deepEqual(bare.choice.launchConfig, defaultConfigFor('acp-goose'))

  // A built-in CLI names its default, which is written out as before.
  assert.deepEqual(choose('codex', undefined).choice.launchConfig, { ...defaultConfigFor('codex'), model: 'k3' })
})

function toolbar(options: AcpOption[], narrow: boolean, { alone = false, pinned = [] as string[] } = {}) {
  const { groups, summary } = acpSettings({ config: defaultConfigFor('acp-goose') as AcpAgentConfig, change: () => {}, t: translate, catalog: undefined, agentOptions: options })
  const props = { groups, summary, pinned, narrow, alone, inputRef: createRef<HTMLTextAreaElement>() }
  const buttons = (markup: string) => [...markup.matchAll(/<button[^>]* aria-label="([^"]*)"/g)].map((match) => match[1]!)
  // A computer has the pinned settings beside the model, for as long as its line has the room.
  const quick = html(createElement(Fragment, null, createElement(ComposerQuickSettings, props), narrow ? null : createElement(PinnedSettings, props)))
  return { quick: buttons(quick), shown: text(quick), all: html(createElement(ComposerSettingsButton, props)) }
}
const quick = (setting: string, value: string) => translate('composer.settings.quick', { setting, value })

test('the mode of an added agent stays beside its model, unpinned and on a phone', () => {
  const chips = [quick(translate('composer.settings.modelEffort'), 'Agent’s choice: K3 · Agent’s choice: DEEP'), quick('Mode', 'Agent’s choice: AUTO')]
  for (const narrow of [false, true]) {
    const { quick, shown } = toolbar([MODEL, EFFORT, MODE], narrow)
    assert.deepEqual(quick, chips)
    // The values alone: what they are is in the names above.
    assert.equal(shown, 'K3 DEEP AUTO')
  }
  // Focus mode keeps one button, which says it.
  assert.equal(text(toolbar([MODEL, EFFORT, MODE], false, { alone: true }).all), 'AUTO')
  // Pinned by an older version, or by hand: once is enough.
  assert.deepEqual(toolbar([MODEL, EFFORT, MODE], false, { pinned: ['mode'] }).quick, chips)
})

test('a pinned switch says of what it is on or off', () => {
  const web: AcpOption = { ...select('other', '', []), id: 'web', name: 'Web search', type: 'boolean', current: true }
  const { quick: [, chip], shown } = toolbar([MODEL, web], false, { pinned: ['option:web'] })
  assert.equal(chip, quick('Web search', 'Agent’s choice: On'))
  assert.equal(shown, 'K3 Web search: On')
})

test('without a model each setting has its own chip, and a phone keeps a way to the others', () => {
  const chips = [quick('Thinking effort', 'Agent’s choice: DEEP'), quick('Mode', 'Agent’s choice: AUTO')]
  assert.deepEqual(toolbar([EFFORT, MODE], false).quick, chips)
  const [panel, ...rest] = toolbar([EFFORT, MODE], true).quick
  // Its chips say everything: the button has nothing to add.
  assert.equal(panel, translate('composer.settings.label', { summary: '' }))
  assert.deepEqual(rest, chips)
  // Nothing to set: no control at all.
  assert.deepEqual(toolbar([], true), { quick: [], shown: '', all: '' })
})

test('the servers given to an added agent say what is known of each, and none counts as loaded', () => {
  const server = (id: string): McpServer => ({ id, name: id, projectId: null, enabled: true, transport: { type: 'stdio', command: 'x', args: [], env: {} } }) as unknown as McpServer
  const status = (name: string, state: McpServerState, error: string | null = null): McpServerStatus => ({ name, state, tools: [], error, external: false })
  const control = (unconfirmed: boolean, presentation?: 'panel') => html(createElement(McpControl, {
    presentation, unconfirmed, servers: [server('docs'), server('search')], selected: ['docs', 'search'], sillage: true, strict: null,
    inventory: [status('sillage', 'configured'), status('docs', 'configured'), status('search', 'failed', 'HTTP is not supported')],
    onSelectedChange: () => {}, onSillageChange: () => {}, onStrictChange: () => {},
  }))
  const given = translate('panel.mcp.state.configured')
  const rows = text(control(true, 'panel'))
  assert.equal(rows.split(given).length - 1, 2)
  assert.ok(rows.includes(`docs ${given}`) && rows.includes('search HTTP is not supported'), rows)
  assert.match(control(true, 'panel'), /text-critical[^>]*>(?:(?!<\/span><\/span>).)*HTTP is not supported/)
  const button = (unconfirmed: boolean) => /aria-label="([^"]*)"/.exec(control(unconfirmed))![1]
  assert.equal(button(true), translate('composer.mcp.label', { summary: translate('composer.mcp.count.many', { count: 2 }) }))

  // The six keep the rows they had.
  assert.ok(!text(control(false, 'panel')).includes(given))
  assert.equal(button(false), translate('composer.mcp.label', { summary: translate('composer.mcp.loaded.many', { count: 3 }) }))
})

test('the panel of every setting keeps the mode among those of the composer, with nothing to pin', () => {
  const { groups } = acpSettings({ config: defaultConfigFor('acp-goose') as AcpAgentConfig, change: () => {}, t: translate, catalog: undefined, agentOptions: [MODEL, MODE, select('other', 'short', ['short', 'long'])] })
  const servers = createElement(McpControl, { presentation: 'panel', servers: [], inventory: [], selected: [], onSelectedChange: () => {}, sillage: true, onSillageChange: () => {}, strict: null, onStrictChange: () => {} })
  const panel = (shown: typeof groups) => html(createElement(SettingsPanel, { groups: shown, pinned: [], onPinnedChange: () => {}, extra: servers, onDone: () => {}, onClose: () => {} }))
  assert.ok(text(panel(groups)).includes('Mode Agent’s choice: AUTO'), text(panel(groups)))
  const pin = (setting: string) => translate('composer.settings.pin', { setting })
  assert.ok(panel(groups).includes(pin('other')) && !panel(groups).includes(pin('Mode')))
  // Nothing is pinned: one list, under no heading. An agent without any option has its servers alone.
  for (const shown of [groups, []]) assert.ok(!panel(shown).includes(translate('composer.settings.pinnedSection')))
  // Its servers are counted on their line, Sillage among them.
  assert.ok(text(panel(groups)).includes(translate('composer.mcp.count.one', { count: 1 })), text(panel(groups)))
})

function composer(client: QueryClient, props: Partial<ComponentProps<typeof Composer>> = {}): string {
  return html(createElement(Composer, {
    config: defaultConfigFor('acp-goose'), status: 'idle', disabled: false, draftKey: 'test', mcpInventory: [], commands: [], skills: [], projectId: null,
    onSend: async () => {}, onInterrupt: () => {}, onConfigChange: () => {}, ...props,
  }), client)
}
const checked = (client: QueryClient, agent: AgentKind, options?: AcpOption[]) =>
  client.setQueryData(queryKeys.agents.models(agent, null), { models: [], modes: [], account: null, outputStyles: [], fastMode: null, agents: [], options, fetchedAt: 1 } satisfies AgentModelsDto)

test('a conversation offers what its own session reported, not what the last check read', () => {
  const client = new QueryClient()
  checked(client, 'acp-goose', [MODEL, MODE])
  assert.ok(composer(client).includes(quick('Mode', 'Agent’s choice: AUTO')))
  const shown = composer(client, { agentOptions: [select('mode', 'review', ['review'])] })
  assert.ok(shown.includes(quick('Mode', 'Agent’s choice: REVIEW')) && !shown.includes('K3'))
})

test('a composer that shows no setting still says the mode of an added agent, and nothing of the six', () => {
  const client = new QueryClient()
  checked(client, 'acp-goose', [MODEL, MODE, select('other', 'short', ['short', 'long'])])
  checked(client, 'claude')
  const buttons = (agent: AgentKind) => [...composer(client, { config: defaultConfigFor(agent), plain: true }).matchAll(/<button[^>]* aria-label="([^"]*)"/g)].map((match) => match[1]!)
  const six = buttons('claude')
  assert.ok(six.includes(translate('composer.attach.label')))
  const mode = quick('Mode', 'Agent’s choice: AUTO')
  assert.deepEqual(buttons('acp-goose').filter((label) => !six.includes(label)), [mode])
  assert.doesNotMatch(composer(client, { config: defaultConfigFor('claude'), plain: true }), /data-(?:model|settings)-key|composer-pin/, 'the settings stay away')
})

test('a list that cannot be read is only told where the composer needs it', () => {
  const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } })
  for (const agent of ['acp-goose', 'claude'] as const) {
    client.getQueryCache().build(client, { queryKey: queryKeys.agents.models(agent, null) }).setState({ status: 'error', error: new Error('refused') })
  }
  const told = (props: Partial<ComponentProps<typeof Composer>> = {}) => composer(client, props).includes(translate('composer.catalog.unavailable'))
  assert.equal(told(), true)
  assert.equal(told({ agentOptions: [MODE] }), false, 'the session offers its own')
  assert.equal(told({ probeModels: false }), false, 'off or gone, which is said elsewhere')
  assert.equal(told({ config: defaultConfigFor('claude'), probeModels: false }), true, 'the six keep the notice they had')
})
