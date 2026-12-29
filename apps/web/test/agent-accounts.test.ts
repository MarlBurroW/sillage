import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider, type QueryKey } from '@tanstack/react-query'
import { DEFAULT_CONFIGS, effortOf, withEffort, type AgentKind, type AntigravityAccount, type ClaudeAccount, type CodexAccount, type CopilotAccount, type GrokAccount } from '@sillage/protocol'
import {
  ACCOUNT_SOURCES,
  accountListQuery,
  catalogAccount,
  isExtraAccountAgent,
  isHomeAccountAgent,
  summarize,
  useAgentAccounts,
  useStartAccountLogin,
  useStopAccountLogin,
  withAccount,
  type AccountConfig,
  type ExtraAccountAgent,
  type HomeAccountAgent,
  type StartLoginBody,
} from '../src/lib/agent-accounts'
import { queryKeys } from '../src/lib/query-keys'

const base = { createdAt: 1, updatedAt: 2 }
const codex = (id: string, status: CodexAccount['status'], authMode: CodexAccount['authMode']): CodexAccount =>
  ({ ...base, id, label: id, status, authMode, email: null, planType: null })
const grok = (id: string, status: GrokAccount['status'], authMode: GrokAccount['authMode']): GrokAccount =>
  ({ ...base, id, label: id, status, authMode, email: null, plan: null })
const copilot = (id: string, status: CopilotAccount['status']): CopilotAccount =>
  ({ ...base, id, label: id, status, login: null, host: null })
const antigravity = (id: string, status: AntigravityAccount['status'], authMode: AntigravityAccount['authMode']): AntigravityAccount =>
  ({ ...base, id, label: id, status, authMode, email: null, plan: null })
const claude = (id: string, kind: ClaudeAccount['kind']): ClaudeAccount => ({ ...base, id, label: id, kind })

test('every CLI summarizes its accounts the same way: ready once signed in, an API key has no plan', () => {
  assert.deepEqual(summarize('codex', [codex('a', 'ready', 'chatgpt'), codex('b', 'ready', 'apiKey'), codex('c', 'pending', null)]), [
    { id: 'a', label: 'a', ready: true, kind: 'plan' },
    { id: 'b', label: 'b', ready: true, kind: 'apiKey' },
    { id: 'c', label: 'c', ready: false, kind: 'plan' },
  ])
  assert.deepEqual(summarize('grok', [grok('a', 'ready', 'grok'), grok('b', 'ready', 'apiKey')]).map((account) => account.kind), ['plan', 'apiKey'])
  // Every Copilot account has a plan budget.
  assert.deepEqual(summarize('copilot', [copilot('a', 'ready'), copilot('b', 'pending')]).map(({ ready, kind }) => [ready, kind]), [[true, 'plan'], [false, 'plan']])
  // Only a Google sign-in has a quota to read; a key, the Agent Platform or no sign-in yet bill per use.
  assert.deepEqual(
    summarize('antigravity', [antigravity('a', 'ready', 'oauth-personal'), antigravity('b', 'ready', 'oauth-business'), antigravity('c', 'ready', 'gemini-api-key'), antigravity('d', 'ready', 'agent-platform'), antigravity('e', 'pending', null)])
      .map((account) => account.kind),
    ['plan', 'plan', 'apiKey', 'apiKey', 'apiKey'],
  )
  // Claude accounts are usable from creation: the token is the sign-in.
  assert.deepEqual(summarize('claude', [claude('a', 'oauth'), claude('b', 'apiKey')]), [
    { id: 'a', label: 'a', ready: true, kind: 'plan' },
    { id: 'b', label: 'b', ready: true, kind: 'apiKey' },
  ])
})

test('how each CLI signs in is data, as its routes expect it', () => {
  assert.deepEqual(ACCOUNT_SOURCES.codex.signIn, ['deviceCode', 'apiKey'])
  assert.deepEqual(ACCOUNT_SOURCES.grok.signIn, ['deviceCode', 'apiKey'])
  assert.deepEqual(ACCOUNT_SOURCES.copilot.signIn, ['deviceCode'])
  assert.deepEqual(ACCOUNT_SOURCES.antigravity.signIn, ['google', 'apiKey'])
  // Claude's form takes a token before the account exists.
  assert.deepEqual(ACCOUNT_SOURCES.claude.signIn, [])
  // Copilot's route reads no type; the others take `{ type: 'deviceCode' }`.
  assert.deepEqual(ACCOUNT_SOURCES.copilot.deviceCodeBody, {})
  assert.equal(ACCOUNT_SOURCES.codex.deviceCodeBody, undefined)
  assert.deepEqual(Object.entries(ACCOUNT_SOURCES).filter(([, source]) => source.modelsFollowSignIn).map(([agent]) => agent), ['antigravity'])
})

test('only the CLIs with additional accounts have a source, whatever a newer server sends', () => {
  for (const agent of ['claude', 'codex', 'grok', 'copilot', 'antigravity'] as const) assert.ok(isExtraAccountAgent(agent))
  assert.equal(isExtraAccountAgent('opencode'), false)
  assert.equal(isExtraAccountAgent(null), false)
  assert.equal(isExtraAccountAgent('toString' as AgentKind), false)
})

test('every CLI but Claude creates an account first and signs it in within its home', () => {
  const homes = (Object.keys(ACCOUNT_SOURCES) as ExtraAccountAgent[]).filter(isHomeAccountAgent)
  // The screens used to test `agent === 'claude'`: the flag says the same, and its type follows HomeAccountAgent.
  assert.deepEqual(homes, ['codex', 'grok', 'copilot', 'antigravity'])
  assert.equal(isHomeAccountAgent('claude'), false)
})

test("only Copilot's quota waits for a first turn, so only its draft card says so", () => {
  // AccountChoice used to test `usage.agent === 'copilot'` for this note.
  assert.deepEqual(Object.entries(ACCOUNT_SOURCES).filter(([, source]) => source.quotaFromTurns).map(([agent]) => agent), ['copilot'])
})

test("Claude's own screens read the same cache entry as the shared hook", () => {
  assert.deepEqual(queryKeys.agentAccounts.ofAgent('codex'), ['agent-accounts', 'codex'])
  assert.deepEqual(accountListQuery('claude').queryKey, queryKeys.agentAccounts.ofAgent('claude'))
})

/** Runs `use` once inside a provider and hands back what it returned. */
function renderHook<T>(client: QueryClient, use: () => T): T {
  let result: T | undefined
  function Probe() {
    result = use()
    return null
  }
  renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Probe)))
  return result as T
}

const requests: { method: string; url: string; body: unknown }[] = []
const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
  requests.length = 0
})

function answer(payload: unknown) {
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    requests.push({ method: init?.method ?? 'GET', url, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) })
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}

/** A client that records every key it is asked to invalidate. */
function recordingClient() {
  const client = new QueryClient()
  const invalidated: QueryKey[] = []
  const invalidate = client.invalidateQueries.bind(client)
  client.invalidateQueries = ((filters?: { queryKey?: QueryKey }) => {
    if (filters?.queryKey) invalidated.push(filters.queryKey)
    return invalidate(filters)
  }) as typeof client.invalidateQueries
  return { client, invalidated }
}

test('useAgentAccounts reads the list of whichever CLI it is given, and nothing without one', () => {
  const client = new QueryClient()
  client.setQueryData(queryKeys.agentAccounts.ofAgent('codex'), { accounts: [codex('work', 'ready', 'chatgpt'), codex('new', 'pending', null)] })
  client.setQueryData(queryKeys.agentAccounts.ofAgent('copilot'), { accounts: [copilot('gh', 'ready')] })

  const read = (agent: ExtraAccountAgent | null) => renderHook(client, () => useAgentAccounts(agent))
  assert.deepEqual(read('codex').summaries?.map(({ id, ready }) => [id, ready]), [['work', true], ['new', false]])
  assert.deepEqual(read('codex').accounts?.map((account) => account.id), ['work', 'new'])
  // A draft switching CLI reads the other list through the same hook.
  assert.deepEqual(read('copilot').summaries, [{ id: 'gh', label: 'gh', ready: true, kind: 'plan' }])
  const none = read(null)
  assert.deepEqual([none.accounts, none.summaries], [undefined, undefined])
  client.clear()
})

test('starting a sign-in sends what each route expects and refreshes what it changes', async () => {
  const pending = { state: 'pending', verificationUrl: 'https://example.test/device', userCode: 'ABCD-EFGH', error: null }

  const runStart = async <A extends HomeAccountAgent>(agent: A, body: StartLoginBody<A>) => {
    const { client, invalidated } = recordingClient()
    answer(pending)
    const start = renderHook(client, () => useStartAccountLogin(agent, 'acc 1'))
    await start.mutateAsync(body)
    const login = client.getQueryData(['agent-login', agent, 'acc 1'])
    client.clear()
    return { request: requests.splice(0), invalidated, login }
  }

  const codexStart = await runStart('codex', { type: 'deviceCode' })
  assert.deepEqual(codexStart.request, [{ method: 'POST', url: '/api/codex-accounts/acc%201/login', body: { type: 'deviceCode' } }])
  assert.deepEqual(codexStart.login, pending)
  // A key can sign in at once: the list and usage follow without waiting for the poll.
  assert.deepEqual(codexStart.invalidated, [['agent-accounts', 'codex'], ['usage']])

  // Copilot's route reads no type, and a device code alone changes nothing until confirmed.
  const copilotStart = await runStart('copilot', {})
  assert.deepEqual(copilotStart.request, [{ method: 'POST', url: '/api/copilot-accounts/acc%201/login', body: {} }])
  assert.deepEqual(copilotStart.invalidated, [])

  // Antigravity's models depend on its sign-in.
  const antigravityStart = await runStart('antigravity', { method: 'gemini-api-key', apiKey: 'key' })
  assert.deepEqual(antigravityStart.invalidated, [['agent-accounts', 'antigravity'], ['usage'], ['agents', 'antigravity']])
})

test('signing out rereads the sign-in, the list and usage', async () => {
  const { client, invalidated } = recordingClient()
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    requests.push({ method: init?.method ?? 'GET', url, body: undefined })
    return new Response(null, { status: 204 })
  }) as typeof fetch
  const stop = renderHook(client, () => useStopAccountLogin('grok', 'g1'))
  await stop.mutateAsync()
  assert.deepEqual(requests, [{ method: 'DELETE', url: '/api/grok-accounts/g1/login', body: undefined }])
  assert.deepEqual(invalidated, [['agent-login', 'grok', 'g1'], ['agent-accounts', 'grok'], ['usage']])
  client.clear()
})

test('an account change clears model and effort only where the model list follows the account', () => {
  for (const agent of Object.keys(ACCOUNT_SOURCES) as ExtraAccountAgent[]) {
    const config = { ...withEffort(DEFAULT_CONFIGS[agent], 'high'), model: 'chosen', account: 'old' } as AccountConfig
    const next = withAccount(config, 'new')
    assert.equal(next.account, 'new')
    const cleared = ACCOUNT_SOURCES[agent].modelsFollowSignIn
    assert.equal(next.model, cleared ? '' : 'chosen', agent)
    assert.equal(effortOf(next), cleared ? '' : 'high', agent)
    assert.equal(withAccount(config, null).account, null)
  }
  // Antigravity alone today: its catalog is the signed-in plan's (the screens used to test its name).
  assert.deepEqual(Object.entries(ACCOUNT_SOURCES).filter(([, source]) => source.modelsFollowSignIn).map(([agent]) => agent), ['antigravity'])
})

test("a configuration reads the models of the sign-in its turns run on", () => {
  const listed = summarize('codex', [codex('work', 'ready', 'chatgpt'), codex('pending', 'pending', null)])
  assert.equal(catalogAccount('codex', 'work', listed), 'work')
  assert.equal(catalogAccount('codex', null, listed), null)
  // Deleted or never signed in: the server answers 404 for the account, and turns fall back on the CLI's sign-in.
  assert.equal(catalogAccount('codex', 'gone', listed), null)
  assert.equal(catalogAccount('codex', 'pending', listed), null)
  assert.equal(catalogAccount('claude', 'gone', summarize('claude', [claude('work', 'oauth')])), null)
  // Until the list is known, the saved account: no probe of the CLI's sign-in for nothing.
  assert.equal(catalogAccount('codex', 'gone', undefined), 'gone')
  // Antigravity refuses the turn instead, so its catalog stays the saved account's, unavailable like the turn.
  assert.equal(catalogAccount('antigravity', 'gone', summarize('antigravity', [antigravity('work', 'ready', 'oauth-personal')])), 'gone')
  // The server's account rules: Antigravity alone has no fallback.
  assert.deepEqual((Object.keys(ACCOUNT_SOURCES) as ExtraAccountAgent[]).filter((agent) => !ACCOUNT_SOURCES[agent].fallsBackToSignIn), ['antigravity'])
})
