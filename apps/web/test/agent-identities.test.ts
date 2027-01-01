import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient } from '@tanstack/react-query'
import { AGENT_MARKS, builtinAgentSchema, NO_CAPABILITIES, type AgentAvailabilityDto, type AgentKind, type AgentMark } from '@sillage/protocol'
import './helpers/storage'
import { AgentIcon } from '../src/components/AgentIcon'
import { agentLabel, agentMeta, rememberAgents, useAgentList } from '../src/lib/agent-identities'
import { locale, setLocale, translate } from '../src/lib/i18n'
import { TOKEN_AGENTS } from '../src/lib/api-tokens'
import { adoptQuery } from '../src/lib/local-store'
import { queryKeys } from '../src/lib/query-keys'

/** What a newer server, or a database a newer Sillage wrote, may name (docs/ACP-AGENTS.md). */
const UNKNOWN = 'acp-goose' as AgentKind

afterEach(() => rememberAgents({ agents: [] }))

/** An entry of `/api/agents` for an agent an administrator added. */
const added = (agent: AgentKind, custom: Partial<NonNullable<AgentAvailabilityDto['custom']>> = {}, enabled = true): AgentAvailabilityDto => ({
  agent, binary: '', enabled, installed: enabled, managed: false, installable: false, path: null, version: null, reason: null,
  preferredVersion: null, install: { status: 'idle' }, capabilities: NO_CAPABILITIES,
  custom: { label: agent, vendor: null, description: null, mark: null, source: 'command', state: 'ready', abilities: null, ...custom },
})

function agentList(): readonly AgentKind[] {
  let listed: readonly AgentKind[] = []
  renderToStaticMarkup(createElement(() => {
    listed = useAgentList()
    return null
  }))
  return listed
}

const icon = (agent: AgentKind, color?: string, size = 20) => renderToStaticMarkup(createElement(AgentIcon, { agent, size, color }))

test('each built-in CLI has its name, vendor, description and own mark', () => {
  assert.deepEqual(Object.fromEntries(builtinAgentSchema.options.map((agent) => [agent, agentLabel(agent)])), {
    claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', grok: 'Grok Build', antigravity: 'Google Antigravity', copilot: 'GitHub Copilot',
  })
  for (const agent of builtinAgentSchema.options) {
    const { vendor, blurb, mark } = agentMeta(agent)
    assert.ok(vendor && blurb, agent)
    assert.equal(mark, AGENT_MARKS[agent], agent)
    for (const { d } of AGENT_MARKS[agent].paths) assert.ok(icon(agent).includes(` d="${d}"`), agent)
  }
})

test("a mark keeps its vendor's colour unless the place tints every mark alike", () => {
  assert.match(icon('claude'), /<svg [^>]*fill="#D97757"/)
  assert.match(icon('codex'), /<svg [^>]*fill="currentColor"/)
  assert.match(icon('claude', 'currentColor'), /<svg [^>]*fill="currentColor"/)
})

test('an agent this build does not know shows its key and a neutral mark', () => {
  assert.equal(agentLabel(UNKNOWN), 'acp-goose')
  assert.deepEqual(agentMeta(UNKNOWN), { label: 'acp-goose' })
  const html = icon(UNKNOWN)
  assert.match(html, /^<span aria-label="acp-goose" class="[^"]*rounded-full[^"]*"/)
  assert.match(html, /^<span [^>]*role="img"/, 'the accessible name belongs to an image')
  assert.ok(!html.includes('<svg'))
})

test('a person can choose among the built-in CLIs, in the order of the protocol', () => {
  assert.deepEqual(agentList(), builtinAgentSchema.options)
})

const DRAWN: AgentMark = {
  viewBox: '0 0 24 24', color: null,
  paths: [{ d: 'M1 1h4z', opacity: 1, fillRule: 'evenodd' }, { d: 'M2 2h9', opacity: 0.5, strokeWidth: 2 }],
}

test('an added agent has the name and mark the server gives, outside React too, and comes after the six', () => {
  rememberAgents({ agents: [added('acp-goose', { label: 'Goose', vendor: 'Block', description: 'Open agent', mark: DRAWN }), added('acp-kimi', { label: 'kimi code' })] })
  assert.equal(agentLabel('acp-goose'), 'Goose')
  assert.deepEqual(agentMeta('acp-goose'), { label: 'Goose', vendor: 'Block', blurb: 'Open agent', mark: DRAWN, initials: 'G' })
  assert.deepEqual(agentList(), [...builtinAgentSchema.options, 'acp-goose', 'acp-kimi'])
  // Renamed by the administrator.
  rememberAgents({ agents: [added('acp-goose', { label: 'Goose 2' })] })
  assert.equal(agentLabel('acp-goose'), 'Goose 2')
  assert.deepEqual(agentList(), [...builtinAgentSchema.options, 'acp-goose'])
})

test('at a launch without the server, what the device kept of the last visit names it too', () => {
  const client = new QueryClient()
  const kept = { agents: [added('acp-goose', { label: 'Goose' })], retired: [] }
  adoptQuery(client, { shape: 'test', key: queryKeys.agents.availability(), data: kept })
  assert.equal(agentLabel('acp-goose'), 'Goose')
  assert.deepEqual(agentList(), [...builtinAgentSchema.options, 'acp-goose'])
  assert.deepEqual(client.getQueryData(queryKeys.agents.availability()), kept)
  client.clear()
})

test('what the device kept gives no name back once the server has answered', () => {
  const client = new QueryClient()
  const answer = { agents: [added('acp-goose', { label: 'Goose 2' })], retired: [] }
  client.setQueryData(queryKeys.agents.availability(), answer)
  rememberAgents(answer)
  adoptQuery(client, { shape: 'test', key: queryKeys.agents.availability(), data: { agents: [added('acp-goose', { label: 'Goose' })], retired: [] } })
  assert.equal(agentLabel('acp-goose'), 'Goose 2')
  assert.deepEqual(client.getQueryData(queryKeys.agents.availability()), answer)
  client.clear()
})

test('one turned off or removed keeps its name and mark, and nobody is offered it', () => {
  rememberAgents({ agents: [added('acp-goose', { label: 'Goose', state: 'disabled' }, false)], retired: [{ agent: 'acp-kimi', label: 'Kimi', vendor: null, mark: DRAWN }] })
  assert.deepEqual([agentLabel('acp-goose'), agentLabel('acp-kimi')], ['Goose', 'Kimi'])
  assert.ok(icon('acp-kimi').includes('<svg'))
  assert.deepEqual(agentList(), builtinAgentSchema.options)
})

test('a mark is drawn with its fill rules and lines, in the ink of the place', () => {
  rememberAgents({ agents: [added('acp-goose', { label: 'Goose', mark: DRAWN })] })
  const html = icon('acp-goose')
  assert.match(html, /<svg [^>]*fill="currentColor"/)
  assert.ok(html.includes('<path d="M1 1h4z" opacity="1" fill-rule="evenodd"></path>'), html)
  assert.ok(html.includes('<path d="M2 2h9" opacity="0.5" fill="none" stroke="currentColor" stroke-width="2"></path>'), html)
  assert.match(icon('acp-goose', 'red'), /stroke="red"/)
})

test('without a mark its initials stand in, two at most, and one where two would be unreadable', () => {
  const long = 'Agent of the platform team for reviews of very long branches'
  assert.equal(long.length, 60)
  rememberAgents({ agents: [added('acp-goose', { label: 'goose' }), added('acp-long', { label: long }), added('acp-emoji', { label: '🪿 Goose' })] })
  const drawn = (agent: AgentKind, size?: number) => /<text [^>]*>(.*)<\/text>/.exec(icon(agent, undefined, size))?.[1]
  assert.deepEqual([drawn('acp-goose'), drawn('acp-long'), drawn('acp-emoji')], ['G', 'AO', '🪿G'])
  assert.deepEqual([drawn('acp-long', 14), drawn('acp-emoji', 14)], ['A', '🪿'])
  assert.match(icon('acp-long'), new RegExp(`^<span aria-label="${long}"`))
  assert.match(icon('acp-long'), /^<span [^>]*role="img"/)
})

test('the forms of an API token list every built-in CLI', () => {
  assert.deepEqual([...TOKEN_AGENTS].sort(), [...builtinAgentSchema.options].sort())
})

test('built-in descriptions in both pickers follow the locale loaded after module import', async () => {
  const prior = locale()
  const previous = globalThis.document
  Object.assign(globalThis, { document: { documentElement: {} } })
  try {
    for (const language of ['fr', 'en'] as const) {
      await setLocale(language)
      for (const agent of builtinAgentSchema.options) {
        const blurb = translate(`agent.blurb.${agent}`)
        assert.equal(agentMeta(agent).blurb, blurb)
        assert.equal(agentMeta(agent, []).blurb, blurb)
      }
    }
  } finally {
    await setLocale(prior)
    if (previous) Object.assign(globalThis, { document: previous })
    else Reflect.deleteProperty(globalThis, 'document')
  }
})

test('linked agents never pick up the local name or mark of a matching custom key', () => {
  rememberAgents({ agents: [added(UNKNOWN, { label: 'Local agent', mark: AGENT_MARKS.claude })] })
  assert.equal(agentMeta(UNKNOWN).label, 'Local agent')
  assert.equal(agentMeta(UNKNOWN, []).label, UNKNOWN)
  const remote = agentMeta(UNKNOWN, [{ agent: UNKNOWN, label: 'Studio agent' }])
  assert.equal(remote.label, 'Studio agent')
  assert.equal(remote.mark, undefined)
  assert.equal(agentMeta('codex', []).label, agentLabel('codex'))
})
