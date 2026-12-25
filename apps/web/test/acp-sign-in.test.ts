import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { afterEach, test } from 'node:test'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AcpAgentDto, AcpAuthMethod, AcpHandshake, AcpSignInDto } from '@sillage/protocol'
import { installSockets } from './helpers/fake-socket'
import './helpers/storage'
import { installTab } from './helpers/tab'

// These modules reach the socket client, which listens to the tab as it loads.
installSockets()
installTab()
Object.assign(window, { location: { origin: 'https://sillage.test' } })
// Components import stylesheets and a voice model, which Vite bundles and Node cannot load: they become empty modules.
registerHooks({
  load: (url, context, next) => (/\.(css|bin)(\?|$)/.test(url) ? { format: 'module', source: 'export default ""', shortCircuit: true } : next(url, context)),
})
const { AgentGeneral } = await import('../src/components/acp-agents/AgentGeneral')
const { ScreenView } = await import('../src/components/acp-agents/SignInScreen')
const { fromValues, toEditedValues } = await import('../src/components/mcp/McpServerForm')
const { TooltipProvider } = await import('../src/components/ui/Tooltip')
const { NEW_LAUNCH } = await import('../src/lib/acp-agents')
const { offersSignIn, signInStanding } = await import('../src/lib/acp-sign-in')
const { rememberAgents } = await import('../src/lib/agent-identities')
const { translate } = await import('../src/lib/i18n')

/** The sign-in of an added agent (docs/ACP-AGENTS.md). Its window is walked, method by method, in scripts/acp-sign-in-ui-check.mjs. */

const KEY = 'acp-goose'
const methodOf = (kind: AcpAuthMethod['kind']): AcpAuthMethod => ({ id: kind, name: kind, description: null, kind, variables: [], link: null })
const handshake = (...kinds: AcpAuthMethod['kind'][]): AcpHandshake => ({
  revision: 1, at: 1, outcome: 'sign_in', agent: null, capabilities: null, authMethods: kinds.map(methodOf), options: [], commands: [],
})
const agentOf = (part: Partial<AcpAgentDto> = {}): AcpAgentDto => ({
  key: KEY, name: 'Goose', source: 'command', enabled: true, state: 'sign_in_required', launch: { ...NEW_LAUNCH, command: 'goose' },
  withheldEnv: [], resolvedPath: null, missingSecrets: [], install: null, installState: { status: 'idle' }, update: null, handshake: handshake('agent', 'terminal', 'env'), failure: null,
  vendor: null, description: null, website: null, mark: null, runningTurns: 0, createdAt: 1, updatedAt: 1, ...part,
})
const attemptOf = (part: Partial<AcpSignInDto> = {}): AcpSignInDto => ({
  methodId: 'terminal', phase: 'running', proven: false, screen: null, url: null, code: null, callback: false, error: null, startedAt: 1, expiresAt: 2, ...part,
})
afterEach(() => rememberAgents({ agents: [] }))

function html(children: ReactNode, client = new QueryClient()): string {
  const app = createElement(MemoryRouter, null, createElement(TooltipProvider, null, children))
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, app))
}

test('"signed in" is only said of what a session proved, and never of a key', () => {
  const said = (part: Partial<AcpSignInDto>) => signInStanding(agentOf(), attemptOf(part))
  assert.deepEqual([said({}), said({ phase: 'checking' }), said({ phase: 'failed' })], ['acp.signIn.running', 'acp.check.pending', 'acp.signIn.failed'])
  // The command of an administrator has no method.
  for (const methodId of ['agent', 'terminal', '']) {
    assert.deepEqual([true, false].map((proven) => said({ methodId, phase: 'done', proven })), ['acp.signIn.done', 'acp.signIn.saved'], methodId)
  }
  // Its definition may have changed since: what the method was is not known any more.
  assert.equal(said({ methodId: 'gone', phase: 'done', proven: true }), 'acp.signIn.saved')
  // Some agents open a session with any key: only a message tries it.
  assert.deepEqual([true, false].map((proven) => said({ methodId: 'env', phase: 'done', proven })), ['acp.signIn.saved', 'acp.signIn.saved'])
})

test('a sign-in is offered where it may help', () => {
  const failure = (code: 'acp_protocol_unsupported' | 'acp_start_failed') => ({ code, stage: 'initialize' as const, message: '', stderr: '', at: 1 })
  const command = { ...NEW_LAUNCH, command: 'goose', signInArgs: ['configure'] }
  const offered: [Partial<AcpAgentDto>, boolean][] = [
    [{ state: 'sign_in_required', handshake: null }, true],
    // A wrong key may be what stops it.
    [{ state: 'check_failed', failure: failure('acp_start_failed') }, true],
    [{ state: 'check_failed', failure: failure('acp_protocol_unsupported') }, false],
    // To change the account of one that works.
    [{ state: 'ready' }, true],
    [{ state: 'ready', handshake: handshake() }, false],
    [{ state: 'ready', handshake: handshake(), launch: command }, true],
    // Its command was just changed, and is being checked: the window stays.
    [{ state: 'unchecked' }, true],
    [{ state: 'unchecked', handshake: null, launch: command }, true],
    [{ state: 'unchecked', handshake: null }, false],
    [{ state: 'not_found' }, false],
    [{ state: 'disabled' }, false],
  ]
  for (const [part, expected] of offered) assert.equal(offersSignIn(agentOf(part)), expected, JSON.stringify(part))
})

test('the page of an agent resumes the attempt that goes on, and tells how the last one ended', () => {
  const page = (attempt: AcpSignInDto | null, part: Partial<AcpAgentDto> = {}) => {
    const client = new QueryClient()
    client.setQueryData(['acp-agents'], { agents: [agentOf(part)], removed: [] })
    client.setQueryData(['acp-sign-in', KEY], attempt)
    return html(createElement(AgentGeneral, { agentKey: KEY }), client)
  }
  const says = (markup: string) => (['acp.signIn.action', 'acp.signIn.resume', 'acp.signIn.running', 'acp.signIn.failed'] as const).filter((key) => markup.includes(`>${translate(key)}<`))
  assert.deepEqual(says(page(null)), ['acp.signIn.action'])
  assert.deepEqual(says(page(attemptOf())), ['acp.signIn.resume', 'acp.signIn.running'])
  assert.deepEqual(says(page(attemptOf({ phase: 'failed' }))), ['acp.signIn.action', 'acp.signIn.failed'])
  // Begun before the agent stopped offering one, it is still there to follow.
  const none = { state: 'ready', handshake: handshake() } as const
  assert.deepEqual([says(page(attemptOf(), none)), says(page(null, none))], [['acp.signIn.resume', 'acp.signIn.running'], []])
  assert.deepEqual(says(page(attemptOf(), { state: 'disabled', enabled: false })), [])
})

test('a screen shows every row that comes, however wide, and none of the blank ones at its end', () => {
  const rows = [`key: ${'•'.repeat(30)}`, '', '  <menu>', ...Array<string>(30).fill('row'), '', '']
  const view = html(createElement(ScreenView, { screen: { rows, columns: 20 } }))
  assert.equal(view.replace(/^<pre[^>]*>/, ''), `${rows.slice(0, -2).join('\n').replace('<menu>', '&lt;menu&gt;')}</pre>`)
})

test('an argument nobody touched goes back as it was, even empty', () => {
  const stored = fromValues(['--name', '', 'ends with a space '])
  assert.deepEqual(toEditedValues(stored, stored), ['--name', '', 'ends with a space '])
  const [name, empty, last] = stored
  assert.deepEqual(toEditedValues([name!, empty!, { ...last!, value: ' typed ' }, ...fromValues(['', 'added'])], stored), ['--name', '', 'typed', 'added'])
})
