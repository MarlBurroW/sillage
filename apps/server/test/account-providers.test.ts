import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { openDatabase, runMigrations, users, type ConversationRow } from '@sillage/db'
import { AGENT_CAPABILITIES, builtinAgentSchema, defaultConfigFor, type AgentConfig, type AgentKind, type BuiltinAgent, type SillageEvent } from '@sillage/protocol'
import { createAccountKits } from '../src/agents/account-kits.js'
import { AccountProviders, NoAccountProvider, type AccountProvider } from '../src/agents/accounts.js'
import type { EventLog } from '../src/events/event-log.js'
import { DomainError } from '../src/http/errors.js'
import { HostLogins } from '../src/host-logins.js'
import { SessionAccounts } from '../src/sessions/session-accounts.js'

const OAUTH = 'sk-ant-oat01-' + 'a'.repeat(40)
const API_KEY = 'sk-ant-api03-' + 'b'.repeat(40)

async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-account-providers-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  for (const id of ['owner', 'other']) {
    db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
  }
  // Account homes link the user's own: point every CLI at empty ones, never the machine's.
  for (const variable of ['CODEX_HOME', 'GROK_HOME', 'COPILOT_HOME', 'GEMINI_HOME']) {
    const previous = process.env[variable]
    process.env[variable] = join(dir, 'user', variable)
    mkdirSync(process.env[variable], { recursive: true })
    t.after(() => { if (previous === undefined) delete process.env[variable]; else process.env[variable] = previous })
  }
  const paths = {
    codexAccounts: join(dir, 'codex-accounts'),
    grokAccounts: join(dir, 'grok-accounts'),
    copilotAccounts: join(dir, 'copilot-accounts'),
    antigravityAccounts: join(dir, 'antigravity-accounts'),
  }
  const kits = createAccountKits({
    db,
    key: randomBytes(32),
    paths,
    executable: async (agent) => { throw new Error(`No ${agent} CLI in this test.`) },
    stopAntigravityAccount: async () => {},
  })
  const providers = new AccountProviders(kits)
  const notices: { conversationId: string; event: SillageEvent }[] = []
  const log = { append: (conversationId: string, event: SillageEvent) => { notices.push({ conversationId, event }) } } as unknown as EventLog
  const accounts = new SessionAccounts(log, providers)
  const conversation = { id: 'conversation', userId: 'owner' } as ConversationRow
  const configOn = (agent: AgentKind, account: string | null): AgentConfig =>
    ({ ...defaultConfigFor(agent), ...(account === null ? {} : { account }) }) as AgentConfig
  return { dir, kits, providers, accounts, notices, conversation, configOn, paths }
}

/** Signs in one extra account per CLI, as its login service would leave it. */
function signIn(kits: ReturnType<typeof createAccountKits>) {
  const claudeOauth = kits.claude.store.create('owner', 'Pro', OAUTH)
  const claudeKey = kits.claude.store.create('owner', 'Console', API_KEY)
  const codex = kits.codex.store.create('owner', 'Work')
  kits.codex.store.setIdentity(codex.id, { authMode: 'chatgpt', email: 'me@example.com', planType: 'plus' })
  const grok = kits.grok.store.create('owner', 'Work')
  kits.grok.store.setIdentity(grok.id, { authMode: 'grok', email: 'me@example.com', plan: null })
  const copilot = kits.copilot.store.create('owner', 'Work')
  kits.copilot.store.setIdentity(copilot.id, { login: 'me', host: 'https://github.com' })
  // Copilot's sign-in lives in the home itself, which sessions check as well as the row.
  mkdirSync(kits.copilot.homes.path(copilot.id), { recursive: true })
  writeFileSync(join(kits.copilot.homes.path(copilot.id), 'config.json'), JSON.stringify({ lastLoggedInUser: { host: 'https://github.com', login: 'me' } }))
  const antigravity = kits.antigravity.store.create('owner', 'Work')
  kits.antigravity.store.setIdentity(antigravity.id, { authMode: 'oauth-personal', email: 'me@example.com', plan: null })
  return { claudeOauth, claudeKey, codex, grok, copilot, antigravity }
}

test('every agent type has an account provider, and a missing account resolves to the code that CLI always gave', async (t) => {
  const { providers, accounts, notices, conversation, configOn } = await harness(t)

  // Codes `SessionAccounts.accountEnv` produced before providers (main 33df2244cd). Antigravity
  // refused the start with a 404 instead of a notice; OpenCode configurations carry no account,
  // and its usage, catalog and command routes answered an account with this same 404 code.
  const missing: Record<BuiltinAgent, { code: string; refused: boolean }> = {
    claude: { code: 'claude_account_missing', refused: false },
    codex: { code: 'codex_account_missing', refused: false },
    opencode: { code: 'agent_account_not_found', refused: true },
    grok: { code: 'grok_account_missing', refused: false },
    antigravity: { code: 'agent_account_not_found', refused: true },
    copilot: { code: 'copilot_account_missing', refused: false },
  }

  for (const agent of builtinAgentSchema.options) {
    const provider = providers.get(agent)
    assert.equal(provider.agent, agent)
    const resolved = provider.resolve('owner', 'no-such-account')
    assert.ok('missing' in resolved, agent)
    assert.equal(resolved.missing, missing[agent].code, agent)
    assert.equal(resolved.refuse === true, missing[agent].refused, agent)
    assert.equal(provider.credential('owner', 'no-such-account'), null, agent)

    // Through the session: a notice and the CLI's own sign-in, or no start at all.
    notices.length = 0
    const config = configOn(agent, agent === 'opencode' ? null : 'no-such-account')
    if (agent === 'opencode') {
      assert.deepEqual(accounts.accountEnv(conversation, config), {})
      assert.deepEqual(notices, [])
    } else if (missing[agent].refused) {
      assert.throws(() => accounts.accountEnv(conversation, config), (err: unknown) =>
        err instanceof DomainError && err.status === 404 && err.code === missing[agent].code)
      assert.deepEqual(notices, [])
    } else {
      const env = accounts.accountEnv(conversation, config)
      assert.deepEqual(Object.keys(env), [], agent)
      assert.deepEqual(notices.map((notice) => [notice.conversationId, notice.event.type, 'code' in notice.event ? notice.event.code : null]),
        [['conversation', 'error', missing[agent].code]], agent)
    }
  }

  // The kinds the protocol lists are all registered, and nothing else is.
  assert.deepEqual(providers.all().map((provider) => provider.agent).sort(), [...builtinAgentSchema.options].sort())

  // Screens offer accounts by the `accounts` capability: exactly the CLIs with a provider of their own.
  for (const agent of builtinAgentSchema.options) {
    assert.equal(!(providers.get(agent) instanceof NoAccountProvider), AGENT_CAPABILITIES[agent].accounts, agent)
  }
})

test('an account that exists but never signed in falls back with the "not connected" notice', async (t) => {
  const { kits, accounts, notices, conversation, configOn } = await harness(t)
  const codex = kits.codex.store.create('owner', 'Pending')
  const copilot = kits.copilot.store.create('owner', 'Signed out home')
  // A ready row whose home holds no sign-in: the GitHub CLI's login would answer in its place.
  kits.copilot.store.setIdentity(copilot.id, { login: 'me', host: 'https://github.com' })

  assert.deepEqual(accounts.accountEnv(conversation, configOn('codex', codex.id)), {})
  assert.deepEqual(accounts.accountEnv(conversation, configOn('copilot', copilot.id)), {})
  assert.deepEqual(notices.map(({ event }) => event.type === 'error' ? [event.code, event.message] : null), [
    ['codex_account_missing', "Le compte Codex choisi pour cette conversation n'est pas connecté : la session repart sur la connexion du CLI."],
    ['copilot_account_missing', "Le compte Copilot choisi pour cette conversation n'est pas connecté : la session repart sur la connexion de la machine."],
  ])
  // Reads only ask for a signed-in row, as `/api/agents/copilot/usage` always did (card 312).
  assert.equal(kits.copilot.credential('owner', copilot.id), kits.copilot.homes.path(copilot.id))
})

test('an agent type nobody registered throws instead of falling back on Codex accounts', async (t) => {
  const { kits, configOn, conversation } = await harness(t)
  const providers = new AccountProviders({ claude: kits.claude })
  const notices: unknown[] = []
  const accounts = new SessionAccounts({ append: (...args: unknown[]) => { notices.push(args) } } as unknown as EventLog, providers)

  assert.throws(() => providers.get('codex'), /No account provider is registered for the CLI "codex"/)
  assert.throws(() => accounts.accountEnv(conversation, configOn('grok', 'some-account')), /No account provider is registered for the CLI "grok"/)
  assert.throws(() => accounts.accountEnv(conversation, configOn('codex', null)), /No account provider is registered for the CLI "codex"/)
  assert.throws(() => accounts.catalogCredential('owner', configOn('copilot', null)), /No account provider is registered for the CLI "copilot"/)
  assert.deepEqual(notices, [], 'No codex_account_missing notice')
  assert.deepEqual(accounts.accountEnv(conversation, configOn('claude', null)), {})
})

test('an added agent has no accounts of its own, whichever are registered', async (t) => {
  const { kits, configOn, conversation } = await harness(t)
  const accounts = new SessionAccounts({ append() {} } as unknown as EventLog, new AccountProviders({ claude: kits.claude }))
  assert.deepEqual(accounts.accountEnv(conversation, defaultConfigFor('acp-goose')), {})
  assert.deepEqual(accounts.accountEnv(conversation, configOn('claude', null)), {})
})

test('each CLI starts an extra account with the variables it always had', async (t) => {
  const { kits, accounts, notices, conversation, configOn, paths } = await harness(t)
  const signedIn = signIn(kits)
  const sessionRoot = join(paths.antigravityAccounts, '.sessions', 'owner')

  // Variable names `SessionAccounts.accountEnv` produced before providers (main 33df2244cd).
  const before: Record<string, { account: string | null; agent: AgentKind; names: string[] }> = {
    'claude subscription': { agent: 'claude', account: signedIn.claudeOauth.id, names: ['CLAUDE_CODE_OAUTH_TOKEN'] },
    'claude API key': { agent: 'claude', account: signedIn.claudeKey.id, names: ['ANTHROPIC_API_KEY'] },
    'claude host': { agent: 'claude', account: null, names: [] },
    'codex account': { agent: 'codex', account: signedIn.codex.id, names: ['CODEX_HOME'] },
    'codex host': { agent: 'codex', account: null, names: [] },
    'grok account': { agent: 'grok', account: signedIn.grok.id, names: ['GROK_HOME'] },
    'grok host': { agent: 'grok', account: null, names: [] },
    'copilot account': { agent: 'copilot', account: signedIn.copilot.id, names: ['COPILOT_HOME'] },
    'copilot host': { agent: 'copilot', account: null, names: [] },
    'antigravity account': { agent: 'antigravity', account: signedIn.antigravity.id, names: ['GEMINI_HOME', 'SILLAGE_ANTIGRAVITY_SESSION_ROOT'] },
    'antigravity host': { agent: 'antigravity', account: null, names: ['SILLAGE_ANTIGRAVITY_SESSION_ROOT'] },
    'opencode host': { agent: 'opencode', account: null, names: [] },
  }
  for (const [name, { agent, account, names }] of Object.entries(before)) {
    const env = accounts.accountEnv(conversation, configOn(agent, account))
    assert.deepEqual(Object.keys(env).sort(), [...names].sort(), name)
  }
  assert.deepEqual(notices, [])

  // And the values: the token itself, or the account's own home.
  const envOf = (agent: AgentKind, account: string) => accounts.accountEnv(conversation, configOn(agent, account))
  assert.equal(envOf('claude', signedIn.claudeOauth.id).CLAUDE_CODE_OAUTH_TOKEN, OAUTH)
  assert.equal(envOf('claude', signedIn.claudeKey.id).ANTHROPIC_API_KEY, API_KEY)
  assert.equal(envOf('codex', signedIn.codex.id).CODEX_HOME, kits.codex.homes.path(signedIn.codex.id))
  assert.equal(envOf('grok', signedIn.grok.id).GROK_HOME, kits.grok.homes.path(signedIn.grok.id))
  assert.equal(envOf('copilot', signedIn.copilot.id).COPILOT_HOME, kits.copilot.homes.path(signedIn.copilot.id))
  assert.deepEqual(envOf('antigravity', signedIn.antigravity.id), { GEMINI_HOME: kits.antigravity.homes.path(signedIn.antigravity.id), SILLAGE_ANTIGRAVITY_SESSION_ROOT: sessionRoot })

  // Catalogs read under the same credential a session gets; someone else's account is a 404.
  assert.equal(accounts.catalogCredential('owner', configOn('codex', signedIn.codex.id)), kits.codex.homes.path(signedIn.codex.id))
  assert.equal(accounts.catalogCredential('owner', configOn('claude', signedIn.claudeKey.id)), `apiKey:${API_KEY}`)
  assert.equal(accounts.catalogCredential('owner', configOn('opencode', null)), undefined)
  for (const agent of ['claude', 'codex', 'grok', 'copilot', 'antigravity'] as const) {
    const account = { claude: signedIn.claudeOauth, codex: signedIn.codex, grok: signedIn.grok, copilot: signedIn.copilot, antigravity: signedIn.antigravity }[agent]
    assert.throws(() => accounts.catalogCredential('other', configOn(agent, account.id)), (err: unknown) =>
      err instanceof DomainError && err.status === 404 && err.code === 'agent_account_not_found', agent)
  }
})

test('quota lists, homes and host sign-ins come from the providers', async (t) => {
  const { kits, providers, accounts } = await harness(t)
  const signedIn = signIn(kits)
  kits.codex.store.create('owner', 'Pending')

  const codexKey = kits.codex.store.create('owner', 'API')
  const grokKey = kits.grok.store.create('owner', 'API')
  const geminiKey = kits.antigravity.store.create('owner', 'API')
  kits.codex.store.setIdentity(codexKey.id, { authMode: 'apiKey', email: null, planType: null })
  kits.grok.store.setIdentity(grokKey.id, { authMode: 'apiKey', email: null, plan: null })
  kits.antigravity.store.setIdentity(geminiKey.id, { authMode: 'gemini-api-key', email: null, plan: null })

  // API keys have no plan to watch. Pending accounts are not offered.
  const watched = (agent: AgentKind) => providers.get(agent).list('owner').filter((account) => account.ready && account.quota).map((account) => [account.label, account.quota])
  assert.deepEqual(watched('claude'), [['Pro', 'turn']])
  for (const agent of ['codex', 'grok', 'antigravity'] as const) {
    assert.deepEqual(watched(agent), [['Work', 'free']])
    assert.equal(providers.get(agent).list('owner').find(row => row.label === 'API')?.quota, null)
  }
  assert.deepEqual(watched('opencode'), [])
  assert.deepEqual(providers.get('codex').list('other'), [])

  assert.equal(accounts.home('antigravity', 'owner', null), undefined)
  assert.equal(accounts.home('antigravity', 'owner', signedIn.antigravity.id), kits.antigravity.homes.path(signedIn.antigravity.id))
  assert.throws(() => accounts.home('antigravity', 'other', signedIn.antigravity.id), (err: unknown) =>
    err instanceof DomainError && err.status === 404 && err.code === 'agent_account_not_found')
  assert.throws(() => accounts.home('claude', 'owner', signedIn.claudeOauth.id), /keeps no home per account/)

  // A native `/logout` inside a conversation puts the row back to pending.
  accounts.signedOut('antigravity', signedIn.antigravity.id)
  assert.equal(kits.antigravity.store.find('owner', signedIn.antigravity.id)?.status, 'pending')
  assert.equal(providers.get('antigravity').list('owner').find(row => row.id === signedIn.antigravity.id)?.quota, null)

  // Host sign-ins renew through the same login services as the accounts.
  const hostLogins = HostLogins.of(providers)
  assert.deepEqual((await hostLogins.read('copilot')).login.state, 'idle')
  assert.throws(() => HostLogins.of(new AccountProviders({ codex: kits.codex, grok: kits.grok })), /No account provider is registered for the CLI "copilot"/)
})

test('closing the sign-ins at shutdown reaches every CLI even when one throws', async () => {
  const closed: string[] = []
  const login = (agent: AgentKind, fails = false) => ({
    agent,
    login: { closeAll: async () => { closed.push(agent); if (fails) throw new Error(`${agent} would not close`) } },
  }) as unknown as AccountProvider
  const providers = new AccountProviders({ claude: login('claude', true), codex: login('codex'), opencode: { agent: 'opencode', login: null } as unknown as AccountProvider, grok: login('grok') })
  await assert.rejects(providers.closeAll(), (err: unknown) => err instanceof AggregateError && err.errors.length === 1)
  assert.deepEqual(closed, ['claude', 'codex', 'grok'])
})
