import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { conversations, openDatabase, projects, runMigrations, users, type UserRow } from '@sillage/db'
import type { AgentUsage, QuotasDto, SillageEvent } from '@sillage/protocol'
import { EventLog } from '../src/events/event-log.js'
import { registerQuotaRoutes } from '../src/http/routes/quotas.js'
import { AccountProviders, HomeAccountProvider } from '../src/agents/accounts.js'
import { ANTIGRAVITY_ACCOUNT_RULES, CODEX_ACCOUNT_RULES, COPILOT_ACCOUNT_RULES, GROK_ACCOUNT_RULES } from '../src/agents/account-kits.js'
import { ClaudeAccountProvider } from '../src/claude-accounts/provider.js'
import type { AppContext } from '../src/http/context.js'
import { QuotaBoard } from '../src/quotas/board.js'

async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-quota-board-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'Lou', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'Nimbus', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  const conversation = (id: string, agent: 'claude' | 'codex', account: string | null) => db.insert(conversations).values({
    id, projectId: 'project', userId: 'owner', title: id, agent, config: JSON.stringify({ agent, account }), status: 'idle', createdAt: 1, updatedAt: 1,
  }).run()
  conversation('on-login', 'claude', null)
  conversation('on-pro', 'claude', 'pro')
  conversation('on-codex', 'codex', null)
  const log = new EventLog(db)
  const board = new QuotaBoard(db, log)
  board.start()
  t.after(() => board.stop())
  const told = (conversationId: string, rateLimit: Extract<SillageEvent, { type: 'usage.updated' }>['rateLimit']) =>
    log.append(conversationId, { type: 'usage.updated', costUsd: 0, inputTokens: 0, outputTokens: 0, rateLimit })
  return { db, log, board, told }
}

const read = (agent: AgentUsage['agent'], fetchedAt: number, windows: AgentUsage['windows']): AgentUsage =>
  ({ agent, plan: 'max', limitsAvailable: true, windows, credits: null, fetchedAt })

test('a session tells the quota of the account it draws on', async (t) => {
  const { board, told } = await harness(t)
  told('on-pro', { type: 'five_hour', status: 'allowed', utilization: 0.62, resetsAt: 9_000_000_000_000 })
  told('on-login', { type: 'seven_day', status: 'allowed', utilization: 0.2, resetsAt: null })

  const pro = board.reading('claude', 'pro')
  assert.equal(pro.source, 'session')
  // One window is not a read: the band still reads a free account in full.
  assert.equal(pro.readAt, null)
  assert.deepEqual(pro.usage?.windows.map((window) => [window.id, window.utilization]), [['five_hour', 0.62]])
  assert.deepEqual(board.reading('claude', null).usage?.windows.map((window) => window.id), ['seven_day'])
  assert.equal(board.reading('codex', null).usage, null)
})

test('a read served from cache does not undo a fresher session figure', async (t) => {
  const { board, told } = await harness(t)
  const before = Date.now() - 60_000
  board.recordRead('claude', 'pro', read('claude', before, [
    { id: 'five_hour', label: '5 heures', utilization: 0.4, resetsAt: null },
    { id: 'seven_day', label: '7 jours', utilization: 0.1, resetsAt: null },
  ]))
  told('on-pro', { type: 'five_hour', status: 'allowed', utilization: 0.55, resetsAt: null })
  // The same cached read again, as the five-minute cache serves it.
  board.recordRead('claude', 'pro', read('claude', before, [
    { id: 'five_hour', label: '5 heures', utilization: 0.4, resetsAt: null },
    { id: 'seven_day', label: '7 jours', utilization: 0.1, resetsAt: null },
  ]))

  const reading = board.reading('claude', 'pro')
  assert.deepEqual(reading.usage?.windows.map((window) => [window.id, window.label, window.utilization]), [
    ['five_hour', '5 heures', 0.55],
    ['seven_day', '7 jours', 0.1],
  ])
  assert.equal(reading.source, 'session')
  assert.equal(reading.readAt, before)
  assert.equal(reading.usage?.plan, 'max')

  board.recordRead('claude', 'pro', read('claude', Date.now() + 1000, [{ id: 'five_hour', label: '5 heures', utilization: 0.58, resetsAt: null }]))
  assert.equal(board.reading('claude', 'pro').source, 'read')
  assert.equal(board.reading('claude', 'pro').usage?.windows[0]?.utilization, 0.58)
})

test("Codex's live window lands on the one a read named", async (t) => {
  const { board, told } = await harness(t)
  board.recordRead('codex', null, read('codex', Date.now() - 1000, [
    { id: 'codex:primary', label: '5 heures', utilization: 0.34, resetsAt: null },
    { id: 'codex:secondary', label: '7 jours', utilization: 0.12, resetsAt: null },
  ]))
  told('on-codex', { type: '5 h', status: 'allowed', utilization: 0.36, resetsAt: null, window: 'codex:primary' })
  assert.deepEqual(board.reading('codex', null).usage?.windows.map((window) => [window.id, window.utilization]), [
    ['codex:primary', 0.36],
    ['codex:secondary', 0.12],
  ])
})

test('overage, figures without a share and failures', async (t) => {
  const { board, told } = await harness(t)
  told('on-pro', { type: 'overage', status: 'allowed', utilization: 0.9, resetsAt: null })
  told('on-pro', { type: 'five_hour', status: 'allowed', utilization: null, resetsAt: null })
  assert.equal(board.reading('claude', 'pro').usage, null)

  board.recordFailure('claude', 'pro', 1234)
  assert.equal(board.reading('claude', 'pro').failedAt, 1234)
  board.recordRead('claude', 'pro', read('claude', Date.now(), []))
  assert.equal(board.reading('claude', 'pro').failedAt, null)
})

test('the route lists the CLI logins and only the asker’s own subscriptions', async (t) => {
  const { db, board } = await harness(t)
  board.recordRead('codex', null, read('codex', 1, [{ id: 'codex:primary', label: '5 heures', utilization: 0.5, resetsAt: null }]))
  const owner = db.select().from(users).get() as UserRow
  const claude = [
    { id: 'pro', ownerId: 'owner', label: 'Pro', kind: 'oauth' },
    { id: 'key', ownerId: 'owner', label: 'Clé', kind: 'apiKey' },
    { id: 'theirs', ownerId: 'someone', label: 'À quelqu’un', kind: 'oauth' },
  ]
  const codex = [
    { id: 'work', ownerId: 'owner', label: 'Travail', status: 'ready' },
    { id: 'half', ownerId: 'owner', label: 'Pas fini', status: 'pending' },
  ]
  const none = { list: () => [] }
  const stores = {
    claude: { list: (ownerId: string) => claude.filter((account) => account.ownerId === ownerId) },
    codex: { list: (ownerId: string) => codex.filter((account) => account.ownerId === ownerId) },
    grok: none, copilot: none, antigravity: none,
  } as unknown as Record<'claude' | 'codex' | 'grok' | 'copilot' | 'antigravity', never>
  const kit = (store: never) => ({ store, homes: {} as never, login: null })
  const accounts = new AccountProviders({
    claude: new ClaudeAccountProvider(stores.claude, {} as never),
    codex: new HomeAccountProvider(CODEX_ACCOUNT_RULES, kit(stores.codex)),
    grok: new HomeAccountProvider(GROK_ACCOUNT_RULES, kit(stores.grok)),
    copilot: new HomeAccountProvider(COPILOT_ACCOUNT_RULES, kit(stores.copilot)),
    antigravity: new HomeAccountProvider(ANTIGRAVITY_ACCOUNT_RULES, kit(stores.antigravity)),
  })
  const agents = { claude: { enabled: true }, codex: { enabled: true }, copilot: { enabled: false }, grok: { enabled: false }, antigravity: { enabled: false }, opencode: { enabled: true } }
  const app = Fastify()
  app.addHook('onRequest', async (request) => { request.user = owner })
  registerQuotaRoutes(app, { db, config: { agents } } as unknown as AppContext, board, accounts)
  t.after(() => app.close())

  const { subjects } = (await app.inject({ method: 'GET', url: '/api/quotas' })).json<QuotasDto>()
  assert.deepEqual(subjects.map((subject) => [subject.agent, subject.account, subject.label, subject.readCost]), [
    ['claude', null, null, 'free'],
    ['claude', 'pro', 'Pro', 'turn'],
    ['codex', null, null, 'free'],
    ['codex', 'work', 'Travail', 'free'],
  ])
  assert.equal(subjects[2]?.usage?.windows[0]?.utilization, 0.5)
})

test('an imported transcript tells the board nothing: its rate limits are history', async (t) => {
  const { board, log } = await harness(t)
  log.appendBatch('on-pro', [{ ts: Date.now(), event: { type: 'usage.updated', costUsd: 0, inputTokens: 0, outputTokens: 0,
    rateLimit: { type: 'five_hour', status: 'rejected', utilization: 1, resetsAt: 9_000_000_000_000 } } }])
  assert.equal(board.reading('claude', 'pro').usage, null)
})
