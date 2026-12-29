import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { afterEach, test } from 'node:test'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AcpAgentDto, AcpAgentListDto, AcpInstalledVersion, AcpInstallPlanDto, AcpRegistryDto, CliInstallStateDto } from '@sillage/protocol'
import { installSockets } from './helpers/fake-socket'
import './helpers/storage'
import { installLayout, installTab } from './helpers/tab'

// These modules reach the socket client, which listens to the tab as it loads.
installSockets()
installTab()
installLayout()
registerHooks({
  resolve: (specifier, context, next) => next(specifier === '@radix-ui/react-dialog' ? new URL('./helpers/plain-dialog.ts', import.meta.url).href : specifier, context),
  // Components import stylesheets and a voice model, which Vite bundles and Node cannot load: they become empty modules.
  load: (url, context, next) => (/\.(css|bin)(\?|$)/.test(url) ? { format: 'module', source: 'export default ""', shortCircuit: true } : next(url, context)),
})
const { AgentGeneral } = await import('../src/components/acp-agents/AgentGeneral')
const { AgentList } = await import('../src/components/acp-agents/AgentList')
const { CommandDialog } = await import('../src/components/acp-agents/CommandDialog')
const { InstallDialog } = await import('../src/components/acp-agents/InstallDialog')
const { RegistryDialog } = await import('../src/components/acp-agents/RegistryDialog')
const { RemoveDialog } = await import('../src/components/acp-agents/RemoveDialog')
const { TooltipProvider } = await import('../src/components/ui/Tooltip')
const { NEW_LAUNCH } = await import('../src/lib/acp-agents')
const { consentsFor, searchRegistry } = await import('../src/lib/acp-registry')
const { rememberAgents } = await import('../src/lib/agent-identities')
const { translate } = await import('../src/lib/i18n')

/** The registry as an administrator installs from it (docs/ACP-AGENTS.md). It is walked in scripts/acp-registry-ui-check.mjs. */

type Entry = AcpRegistryDto['entries'][number]
const KEY = 'acp-goose'
const FORMER = 'a'.repeat(64)
const NOW = 'b'.repeat(64)
const ADDRESS = 'https://downloads.example/goose-1.2.0.tar.gz'

const entryOf = (part: Partial<Entry> = {}): Entry => ({
  id: 'goose', name: 'Goose', version: '1.2.0', description: 'An agent for engineers', authors: ['Block'], license: 'Apache-2.0',
  website: 'https://goose.example/', repository: null, mark: null, builtin: null, installed: null, distribution: { kind: 'binary', verified: false }, unavailable: null, ...part,
})
const planOf = (part: Partial<AcpInstallPlanDto> = {}): AcpInstallPlanDto => ({ version: '1.2.0', fingerprint: 'of what was read', kind: 'binary', verified: false, from: ADDRESS, authors: ['Block'], node: null, ...part })
const versionOf = (part: Partial<AcpInstalledVersion> = {}): AcpInstalledVersion => ({
  version: '1.1.0', distribution: 'npx', directory: 'acp-goose/one', command: 'node_modules/goose/cli.js', run: 'node', nodeArgs: [], args: ['--stdio'], env: { FROM: 'registry' },
  sha256: null, verified: true, consent: null, scripts: { packages: [], ran: false }, leftOut: [], ...part,
})
const agentOf = (part: Partial<AcpAgentDto> = {}, current: AcpInstalledVersion | null = versionOf(), previous: AcpInstalledVersion | null = null): AcpAgentDto => ({
  key: KEY, name: 'My goose', source: 'registry', enabled: true, state: 'ready', launch: { ...NEW_LAUNCH, args: ['--quiet'] },
  withheldEnv: [], resolvedPath: '/data/acp-agents/acp-goose/one/cli.js', missingSecrets: [], install: { registryId: 'goose', current, previous }, installState: { status: 'idle' }, update: null,
  handshake: null, failure: null, vendor: 'Block', description: null, website: null, mark: null, runningTurns: 0, createdAt: 1, updatedAt: 1, ...part,
})
const failedOf = (code: string | undefined, params?: Record<string, string>, version = '1.2.0'): CliInstallStateDto => ({ status: 'failed', version, error: 'In the words of npm', code, params })

function html(children: ReactNode, { entries = [entryOf()], plan, agents = [], stale = false }: { entries?: Entry[]; plan?: AcpInstallPlanDto; agents?: AcpAgentDto[]; stale?: boolean } = {}): string {
  const client = new QueryClient()
  client.setQueryData(['acp-registry'], { fetchedAt: 1, stale, entries } satisfies AcpRegistryDto)
  client.setQueryData(['acp-agents'], { agents, removed: [] } satisfies AcpAgentListDto)
  if (plan) client.setQueryData(['acp-install-plan', 'goose'], plan)
  const app = createElement(MemoryRouter, null, createElement(TooltipProvider, null, children))
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, app))
}
const text = (markup: string) => markup.replaceAll(/<[^>]*>/g, ' ').replaceAll('&#x27;', "'").replaceAll('&gt;', '>').replaceAll(/\s+/g, ' ').trim()
const onClose = () => {}
const confirmation = (plan: AcpInstallPlanDto, agent?: AcpAgentDto, scripts?: string[]) => html(createElement(InstallDialog, { registryId: 'goose', agent, scripts, onClose }), { plan })
const page = (agent: AcpAgentDto) => html(createElement(AgentGeneral, { agentKey: KEY }), { agents: [agent] })
/** Whether each box of the window is ticked: a computer draws its own. */
const boxes = (markup: string) => (markup.match(/<button[^>]*role="checkbox"[^>]*>/g) ?? []).map((box) => box.includes('aria-checked="true"'))
/** Whether the window waits for a tick, and says so beside a button that does nothing yet. */
const waits = (markup: string) => markup.includes(translate('acp.install.missing')) && /<button type="submit"[^>]*disabled=""/.test(markup)
afterEach(() => rememberAgents({ agents: [] }))

test('an entry leads to its installation, to its page, or says why it cannot be installed here', () => {
  const reasons = ['platform', 'uv_missing', 'bzip2_missing', 'command_unsupported'] as const
  const entries = [
    entryOf({ id: 'claude-acp', name: 'Claude', builtin: 'claude', installed: null }), entryOf(), entryOf({ id: 'kimi', name: 'Kimi', installed: 'acp-kimi' }),
    ...reasons.map((unavailable) => entryOf({ id: `no-${unavailable}`, name: `No ${unavailable}`, distribution: null, unavailable })),
  ]
  const list = html(createElement(RegistryDialog, { onClose }), { entries })
  const row = (name: string) => list.split('<li').find((item) => text(`<li${item}`).includes(name))!
  assert.match(row('Goose'), /<button type="button"/)
  assert.ok(text(row('Goose')).includes('1.2.0') && row('Goose').includes('An agent for engineers'))
  assert.ok(row('Kimi').includes('href="/settings/acp-kimi"') && row('Kimi').includes(translate('acp.registry.added')))
  assert.ok(row('Claude').includes('href="/settings/claude"') && row('Claude').includes(translate('acp.registry.builtin')) && !row('Claude').includes('1.2.0'))
  for (const reason of reasons) {
    assert.ok(row(`No ${reason}`).includes(translate(`acp.registry.unavailable.${reason}`)), reason)
    assert.doesNotMatch(row(`No ${reason}`), /<button|href=/)
  }
  assert.ok(!text(list).includes(translate('acp.registry.stale', { date: '' }).slice(0, 20)))
  assert.ok(text(html(createElement(RegistryDialog, { onClose }), { stale: true })).includes(translate('acp.registry.stale', { date: '' }).slice(0, 20)))
})

test('a search reads all that an entry says, and the built-in CLIs come last', () => {
  const entries = [
    entryOf({ id: 'claude-acp', name: 'Claude', authors: ['Anthropic'], builtin: 'claude' }), entryOf(), entryOf({ id: 'echo', name: 'Écho', description: 'Speaks back', authors: [] }),
  ]
  const found = (query: string) => searchRegistry(entries, query).map(({ id }) => id)
  assert.deepEqual([found(''), found('echo'), found('ECHO back'), found('block'), found('claude-acp'), found('nobody')], [['echo', 'goose', 'claude-acp'], ['echo'], ['echo'], ['goose'], ['claude-acp'], []])
})

test('the confirmation of an unverified program names its publisher, its address and its version, and is never ticked', () => {
  const asked = confirmation(planOf())
  assert.ok(text(asked).includes(translate('acp.install.unverified.accept', { agent: 'Goose', version: '1.2.0', publisher: 'Block', address: ADDRESS })), asked)
  assert.deepEqual([boxes(asked), waits(asked)], [[false], true])
  assert.ok(text(confirmation(planOf({ authors: [] }))).includes(translate('acp.install.unverified.unnamed', { agent: 'Goose', version: '1.2.0', address: ADDRESS })))

  // Whatever changes in it is something nobody agreed to.
  const [id] = consentsFor(planOf()).map((consent) => consent.id)
  for (const other of [{ version: '1.2.1' }, { from: 'https://elsewhere.example/goose' }, { authors: ['Somebody'] }]) assert.notEqual(consentsFor(planOf(other))[0]!.id, id)

  for (const [plan, verifiedBy] of [[{ verified: true }, translate('acp.install.verified.checksum')], [{ kind: 'npx', verified: true, from: 'goose@1.2.0 (https://registry.npmjs.org)' }, 'npm'], [{ kind: 'uvx', verified: true }, 'uv']] as const) {
    const verified = confirmation(planOf(plan))
    assert.deepEqual([boxes(verified), waits(verified)], [[], false])
    assert.ok(text(verified).includes(`${translate('acp.install.verified')} ${verifiedBy}`), verified)
  }
})

test('the confirmation warns of a Node the package does not take, and installs nothing an entry does not allow', () => {
  const node = { required: '>=26', present: '22.23.2' }
  assert.ok(text(confirmation(planOf({ verified: true, node }))).includes(translate('acp.install.node', node)))
  const refused = (entries: Entry[]) => html(createElement(InstallDialog, { registryId: 'goose', onClose }), { entries, plan: planOf() })
  for (const [entries, said] of [[[], 'error.agent_registry_entry_unknown'], [[entryOf({ distribution: null, unavailable: 'uv_missing' })], 'acp.registry.unavailable.uv_missing']] as const) {
    const markup = refused([...entries])
    assert.ok(text(markup).includes(translate(said)), markup)
    assert.doesNotMatch(markup, /type="submit"/)
  }
  // Added since from another tab: its page, and not a second one. Its own update, or the return of another one, still installs.
  const here = [entryOf({ installed: KEY })]
  const added = refused(here)
  assert.ok(text(added).includes(translate('error.agent_already_added', { agent: 'Goose' })) && added.includes(`href="/settings/${KEY}"`), added)
  assert.doesNotMatch(added, /type="submit"|role="checkbox"/)
  const removed = { key: 'acp-goose-2', name: 'Former goose', source: 'registry', registryId: 'goose', removedAt: 1, conversations: 0, tokens: 0, schedules: 0 } as const
  for (const of of [{ agent: agentOf() }, { removed }]) assert.match(html(createElement(InstallDialog, { registryId: 'goose', onClose, ...of }), { entries: here, plan: planOf() }), /type="submit"/)
})

test('a file that changed shows both checksums, and asks for a tick of its own', () => {
  const agent = agentOf({ installState: failedOf('agent_digest_changed', { current: NOW, previous: FORMER }) })
  const failure = text(page(agent))
  assert.ok(failure.includes(translate('error.agent_digest_changed', { current: NOW, previous: FORMER })), failure)

  const asked = confirmation(planOf(), agent)
  assert.ok(text(asked).includes(`${translate('acp.install.changed.former')} ${FORMER} ${translate('acp.install.changed.now')} ${NOW}`), asked)
  assert.deepEqual([boxes(asked), waits(asked)], [[false, false], true])
  assert.deepEqual(consentsFor(planOf(), agent).map(({ order }) => order), [{ unverified: true }, { acceptDigest: NOW }])
  // Of another version, or once the registry gives a checksum, there is nothing to accept.
  assert.deepEqual(consentsFor(planOf({ version: '1.3.0' }), agent).map(({ kind }) => kind), ['unverified'])
  assert.deepEqual(consentsFor(planOf({ verified: true }), agent), [])
})

test('install scripts are offered once, only to an installation that has some and ran none', () => {
  const packages = ['helper@2.0.0', 'native@1.0.0']
  const offered = (part: Partial<AcpInstalledVersion>, agent: Partial<AcpAgentDto> = {}) => text(page(agentOf(agent, versionOf(part)))).includes(translate('acp.version.scripts.action'))
  const held = { scripts: { packages, ran: false } }
  assert.deepEqual([
    offered(held), offered({}), offered({ scripts: { packages, ran: true } }),
    // The version that installs is the registry's.
    offered(held, { update: { version: '1.2.0' } }), offered(held, { enabled: false, state: 'disabled' }), offered(held, { installState: { status: 'queued', version: '1.1.0', reason: 'installation' } }),
  ], [true, false, false, false, false, false])
  assert.ok(!text(page(agentOf())).includes(translate('acp.version.scripts')))
  assert.ok(text(page(agentOf({}, versionOf({ scripts: { packages, ran: true } })))).includes(translate('acp.version.scripts.ran', { packages: packages.join(', ') })))

  const asked = confirmation(planOf({ verified: true }), agentOf(), packages)
  assert.ok(text(asked).includes(translate('acp.install.scripts.accept', { packages: packages.join(', ') })), asked)
  assert.deepEqual([boxes(asked), waits(asked)], [[false], true])
  // Without any the version cannot install; one that did worse may not even need them.
  const after = (code: string) => consentsFor(planOf({ verified: true }), agentOf({ installState: failedOf(code, { packages: packages.join(', ') }) }))
  assert.deepEqual(after('agent_build_required'), [{ kind: 'scripts', id: packages.join('\n'), required: true, order: { scripts: packages } }])
  assert.deepEqual(after('agent_update_refused').map(({ required }) => required), [false])
  assert.deepEqual(consentsFor(planOf({ verified: true }), agentOf({ installState: failedOf('agent_archive_refused', { reason: 'No' }) })), [])
})

test('the page of an agent follows its installation, and says why one failed', () => {
  const failed = (state: CliInstallStateDto) => text(page(agentOf({ state: 'not_installed', installState: state }, null)))
  // What the machine said of it is folded under the sentence.
  const output = translate('acp.check.output')
  assert.ok(failed(failedOf(undefined)).includes(`${translate('acp.install.failed')} ${output}`))
  assert.ok(failed(failedOf('agent_archive_refused', { reason: 'A link leads out.' })).includes(`${translate('error.agent_archive_refused')} ${output}`))
  const interrupted = failed(failedOf('agent_install_interrupted'))
  assert.ok(interrupted.includes(translate('error.agent_install_interrupted')) && !interrupted.includes(output) && interrupted.includes(translate('agent.install.retry')), interrupted)

  const running = (part: object) => page(agentOf({ state: 'installing', installState: { status: 'running', version: '1.2.0', startedAt: Date.now(), fetched: 3, current: null, ...part } }, null))
  for (const [part, said] of [
    [{}, translate('acp.install.starting')], [{ current: 'zod-3.tgz' }, 'zod-3.tgz'],
    [{ current: 'helper@2.0.0', stage: 'scripts' }, translate('acp.install.scripts.running', { packages: 'helper@2.0.0' })], [{ stage: 'check' }, translate('acp.install.checking')],
  ] as const) {
    const markup = running(part)
    const shown = text(markup)
    assert.ok(shown.includes(said) && shown.includes(translate('common.cancel')), shown)
    // What a CLI of several hundred megabytes says of npm.
    assert.ok(!shown.includes(translate('agent.install.progress.hint')) && !shown.includes(translate('agent.install.progress.resolving')))
    // Nothing is there to be checked.
    assert.ok(!markup.includes(`${translate('acp.check.action')}</button>`), markup)
  }
})

test('the page of an agent says what is installed, what is new, and what is missing', () => {
  const previous = versionOf({ version: '1.0.0' })
  const full = text(page(agentOf({ update: { version: '1.2.0' } }, versionOf({ distribution: 'binary', sha256: NOW, verified: false, consent: { userId: 'me', at: 1 }, leftOut: ['hosted'] }), previous)))
  for (const said of [
    translate('cliUpdates.available'), translate('cliUpdates.update', { version: '1.2.0' }), NOW, translate('acp.version.checksum.accepted', { date: '' }).trimEnd(),
    `${translate('acp.version.leftOut')} hosted`, translate('acp.version.previous'), '1.0.0', translate('acp.version.previous.action'),
    // The command of the registry apart from what was added to it.
    '/data/acp-agents/acp-goose/one/cli.js --stdio FROM=registry', `${translate('acp.launch.added')} --quiet`,
  ]) assert.ok(full.includes(said), `${said} in ${full}`)
  const plain = text(page(agentOf()))
  for (const absent of ['cliUpdates.available', 'acp.version.checksum', 'acp.version.leftOut', 'acp.version.previous', 'agent.install.retry'] as const) assert.ok(!plain.includes(translate(absent)), absent)
  // The same number twice: one of the two ran its scripts.
  const scripts = { packages: ['helper@2.0.0'], ran: true }
  assert.ok(text(page(agentOf({}, versionOf({ scripts }), versionOf({ scripts: { ...scripts, ran: false } })))).includes(`${translate('acp.version.previous')} ${translate('acp.version.scripts.held', { packages: 'helper@2.0.0' })} 1.1.0`))
  // One started by a command has no version of the registry.
  assert.ok(!text(page(agentOf({ source: 'command', install: null }))).includes(translate('cliSettings.version.title')))
  assert.ok(text(html(createElement(AgentList, { agents: [agentOf({ update: { version: '1.2.0' } })] }))).includes(translate('cliUpdates.available')))
})

test('an agent of the registry is edited without a command, and removed with its installation', () => {
  const form = (agent: AcpAgentDto) => html(createElement(CommandDialog, { agent, onClose }))
  const registry = form(agentOf())
  assert.ok(text(registry).includes(`${translate('acp.form.registry.args')} --stdio ${translate('acp.launch.added')}`), registry)
  assert.ok(registry.includes('value="--quiet"') && !text(registry).includes(translate('mcp.command.label')) && !text(registry).includes(translate('acp.check.action')), registry)
  const command = text(form(agentOf({ source: 'command', install: null })))
  assert.ok(command.includes(translate('mcp.command.label')) && command.includes(translate('acp.check.action')) && !command.includes(translate('acp.form.registry.args')), command)

  const removal = (part: Partial<AcpAgentDto>) => html(createElement(RemoveDialog, { agent: agentOf(part), onClose }))
  assert.ok(text(removal({})).includes(translate('acp.remove.deleted.registry')) && text(removal({ source: 'command' })).includes(translate('acp.remove.deleted')))
  // The server refuses it until the installation is over.
  const during = removal({ installState: { status: 'queued', version: '1.2.0', reason: 'installation' } })
  assert.ok(text(during).includes(translate('acp.remove.inUse', { agent: 'My goose' })) && during.includes('disabled=""') && !removal({}).includes('disabled=""'), during)
})
