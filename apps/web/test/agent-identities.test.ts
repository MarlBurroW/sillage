import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AGENT_MARKS, builtinAgentSchema, type AgentKind } from '@sillage/protocol'
import './helpers/storage'
import { AgentIcon } from '../src/components/AgentIcon'
import { agentLabel, agentMeta, useAgentList } from '../src/lib/agent-identities'
import { TOKEN_AGENTS } from '../src/lib/api-tokens'

/** What a newer server, or a database a newer Sillage wrote, may name (docs/ACP-AGENTS.md). */
const UNKNOWN = 'acp-goose' as AgentKind

const icon = (agent: AgentKind, color?: string) => renderToStaticMarkup(createElement(AgentIcon, { agent, size: 20, color }))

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
  assert.ok(!html.includes('<svg'))
})

test('a person can choose among the built-in CLIs, in the order of the protocol', () => {
  let listed: readonly AgentKind[] = []
  renderToStaticMarkup(createElement(() => {
    listed = useAgentList()
    return null
  }))
  assert.deepEqual(listed, builtinAgentSchema.options)
})

test('the forms of an API token list every built-in CLI', () => {
  assert.deepEqual([...TOKEN_AGENTS].sort(), [...builtinAgentSchema.options].sort())
})
