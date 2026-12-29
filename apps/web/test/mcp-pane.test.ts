import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { afterEach, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { builtinAgentSchema, type AgentAvailabilityDto, type AgentCapabilities, type AgentKind, type McpServerStatus } from '@sillage/protocol'
import './helpers/storage'

// `lib/agents` reaches modules that listen on `window` when loaded (unsaved editor documents).
Object.assign(globalThis, {
  window: globalThis, addEventListener: () => {}, removeEventListener: () => {},
  // Open layers count their entries in it.
  history: { state: null, pushState: () => {}, replaceState: () => {} },
})
// Components import their stylesheets, which Vite bundles and Node cannot load: they become empty modules.
registerHooks({
  load: (url, context, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context)),
})
const { McpPane } = await import('../src/components/panel/McpPane')
const { TooltipProvider } = await import('../src/components/ui/Tooltip')
const { translate } = await import('../src/lib/i18n')

/**
 * The MCP panel's reconnect button follows the `mcpReconnect` capability (card 330), which replaced
 * a hand-written set of Claude and OpenCode: the same CLIs get it, and what the server serves wins.
 */

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

const failed: McpServerStatus = { name: 'docs', state: 'failed', tools: [], error: 'ECONNREFUSED', external: false }

function render(agent: AgentKind, conversationId: string | undefined, served?: Partial<AgentCapabilities>): boolean {
  globalThis.fetch = (async () => { throw new Error('No network in this test.') }) as typeof fetch
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (served) {
    const entry = { agent, binary: agent, enabled: true, installed: true, managed: false, installable: true, path: `/opt/${agent}`, version: '1.0.0', reason: null, preferredVersion: '1.0.0', install: { status: 'idle' }, capabilities: served }
    client.setQueryData(['agents', 'availability'], { agents: [entry as unknown as AgentAvailabilityDto] })
  }
  const pane = createElement(McpPane, { servers: [failed], conversationId, agent })
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(TooltipProvider, null, pane)))
  // The computer's button names its server after the verb.
  return html.includes(`aria-label="${translate('panel.mcp.reconnect')} : docs"`)
}

test('a failed server offers a reconnect button for Claude and OpenCode, as before', () => {
  const offered = builtinAgentSchema.options.filter((agent) => render(agent, 'conversation'))
  assert.deepEqual(offered, ['claude', 'opencode'])
})

test('without a conversation there is nothing to reconnect', () => {
  assert.equal(render('claude', undefined), false)
})

test('the capability the server serves decides', () => {
  assert.equal(render('claude', 'conversation', { mcpReconnect: false }), false)
  assert.equal(render('codex', 'conversation', { mcpReconnect: true }), true)
})
