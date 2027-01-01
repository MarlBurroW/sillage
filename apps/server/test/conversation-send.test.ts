import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { asc, eq } from 'drizzle-orm'
import Fastify from 'fastify'
import { conversations, openDatabase, projects, runMigrations, sessionMessages, users } from '@sillage/db'
import { DEFAULT_CONFIGS, type AgentConfig } from '@sillage/protocol'
import type { AgentRegistry } from '../src/agents/registry.js'
import { AttachmentStore } from '../src/attachments/store.js'
import { bearerSecret, createApiToken, resolveApiToken } from '../src/auth/api-tokens.js'
import type { Config } from '../src/config.js'
import { AppEvents } from '../src/events/app-events.js'
import { EventLog } from '../src/events/event-log.js'
import type { AppContext } from '../src/http/context.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerConversationRoutes } from '../src/http/routes/conversations.js'
import { registerV1Routes } from '../src/http/v1/index.js'
import { LifecycleRegistry } from '../src/lifecycle/registry.js'
import { SessionOperations } from '../src/sessions/agent-requests-sessions.js'
import { Refusal } from '../src/sessions/agent-requests-shared.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import { SessionRelay } from '../src/sessions/session-relay.js'
import type { WebhookService } from '../src/webhooks/service.js'

/**
 * Every entry that writes into an existing conversation applies one archive policy
 * (conversations/send.ts): the owner's writes, from the interface or their API key, bring an
 * archived conversation back to the top of its list; agents and the relay never revive one.
 */
async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-conversation-send-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const database = join(dir, 'test.sqlite')
  const { db, sqlite } = openDatabase(database)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())

  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'Owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'Project', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  const config = DEFAULT_CONFIGS.claude
  const conversation = (id: string, position: number, archivedAt: number | null = null) =>
    db.insert(conversations).values({
      id, projectId: 'project', userId: 'owner', title: `Session ${id}`, agent: 'claude', config: JSON.stringify(config),
      status: 'idle', position, archivedAt, createdAt: 1, updatedAt: Date.now(),
    }).run()
  conversation('current', 0)
  conversation('other', 1)
  conversation('filed', 5, 1)

  const { secret } = createApiToken(db, {
    userId: 'owner', label: 'Client', scopes: ['tasks:read', 'tasks:write'], projectIds: ['project'], agent: 'claude',
    config, executionPolicy: null, expiresAt: null, webhookUrl: null,
  })

  // Fake manager: records what reached the CLI side and every list refresh asked of the clients.
  // `beforeSend` stands for what the real one does to the row before it delivers.
  const sent: { kind: 'send' | 'steer'; id: string; clientMessageId: string; text: string }[] = []
  let steerWorks = true
  let beforeSend: (id: string) => void = () => {}
  let lists = 0
  const events = new AppEvents()
  events.on('listsChanged', () => { lists++ })
  const sessions = {
    async sendMessage(id: string, clientMessageId: string, text: string) {
      beforeSend(id)
      sent.push({ kind: 'send', id, clientMessageId, text })
    },
    async steer(id: string, clientMessageId: string, text: string) {
      if (!steerWorks) return false
      sent.push({ kind: 'steer', id, clientMessageId, text })
      return true
    },
  } as unknown as SessionManager
  const registry = { adapter: () => ({ resolveDefaults: async (value: AgentConfig) => value }) } as unknown as AgentRegistry
  const ctx = { db, config: { server: { port: 7317, publicUrl: 'https://example.test' }, paths: { data: dir, database, memory: join(dir, 'memory'), worktrees: join(dir, 'worktrees') } } as Config } as AppContext
  const log = new EventLog(db)

  const app = Fastify({ logger: { level: 'error' } })
  app.addHook('onRequest', async (request) => {
    const supplied = bearerSecret(request.headers.authorization)
    const identity = supplied ? resolveApiToken(db, supplied) : null
    if (identity) { request.user = identity.user; request.apiToken = identity.token }
    else request.user = db.select().from(users).where(eq(users.id, 'owner')).get()
  })
  registerErrorHandler(app)
  const webhooks = { trackMessage() {}, taskStopped() {} } as unknown as WebhookService
  registerConversationRoutes(app, ctx, { log, sessions, events, registry, attachments: new AttachmentStore(db, join(dir, 'uploads')), webhooks })
  const lifecycle = new LifecycleRegistry(app.log)
  registerV1Routes(app, ctx, { log, sessions, events, registry, webhooks }, lifecycle)
  t.after(async () => { await app.close(); await lifecycle.stop() })

  const api = (url: string, payload: object) =>
    app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${secret}` }, payload })
  const web = (url: string, text: string) =>
    app.inject({ method: 'POST', url, payload: { clientMessageId: randomUUID(), text } })
  const row = (id: string) => db.select().from(conversations).where(eq(conversations.id, id)).get()!
  const order = () =>
    db.select({ id: conversations.id }).from(conversations).orderBy(asc(conversations.position)).all().map((entry) => entry.id)
  const file = (id: string, position: number) =>
    db.update(conversations).set({ archivedAt: Date.now(), position }).where(eq(conversations.id, id)).run()

  return {
    app, ctx, db, log, sessions, events, sent, api, web, row, order, file,
    lists: () => lists,
    setSteer: (value: boolean) => { steerWorks = value },
    setBeforeSend: (hook: (id: string) => void) => { beforeSend = hook },
  }
}

test('a message from the owner’s API key brings an archived task back to the top of its list', async (t) => {
  const h = await harness(t)

  const response = await h.api('/api/v1/tasks/filed/messages', { prompt: 'Pick this up again.' })
  assert.equal(response.statusCode, 202, response.body)
  assert.deepEqual(h.sent.map(({ kind, id, text }) => ({ kind, id, text })), [{ kind: 'send', id: 'filed', text: 'Pick this up again.' }])
  assert.equal(h.row('filed').archivedAt, null)
  assert.deepEqual(h.order(), ['filed', 'current', 'other'])
  assert.equal(h.lists(), 1, 'one refresh for the conversation coming back and moving')
})

test('a steer from the owner’s API key brings an archived task back, a refused one leaves it filed', async (t) => {
  const h = await harness(t)

  // A conversation archived mid-turn still runs: the steer lands and the task comes back.
  const steered = await h.api('/api/v1/tasks/filed/steer', { prompt: 'Stop the tests.', onMissedTurn: 'fail' })
  assert.equal(steered.statusCode, 202, steered.body)
  assert.equal(steered.json().applied, 'steer')
  assert.equal(h.row('filed').archivedAt, null)
  assert.deepEqual(h.order(), ['filed', 'current', 'other'])

  // No turn to steer and no fallback: nothing was written, so nothing comes back.
  h.file('filed', 10)
  h.setSteer(false)
  const refused = await h.api('/api/v1/tasks/filed/steer', { prompt: 'Stop the tests.', onMissedTurn: 'fail' })
  assert.equal(refused.json().error.code, 'steer_unavailable', refused.body)
  assert.notEqual(h.row('filed').archivedAt, null)
  assert.deepEqual(h.order(), ['current', 'other', 'filed'])

  // The fallback message is a write like any other.
  const queued = await h.api('/api/v1/tasks/filed/steer', { prompt: 'Then start over.' })
  assert.equal(queued.statusCode, 202, queued.body)
  assert.equal(queued.json().applied, 'message')
  assert.equal(h.row('filed').archivedAt, null)
  assert.deepEqual(h.order(), ['filed', 'current', 'other'])
  assert.deepEqual(h.sent.map((entry) => entry.kind), ['steer', 'send'])
})

test('a write in the interface refreshes lists when the conversation comes back without moving', async (t) => {
  const h = await harness(t)
  // Already first of its list: the bump changes nothing, the unarchive still has to reach every tab.
  h.file('filed', -10)

  const sent = await h.web('/api/conversations/filed/messages', 'Back to it.')
  assert.equal(sent.statusCode, 202, sent.body)
  assert.equal(h.row('filed').archivedAt, null)
  assert.equal(h.lists(), 1)

  // Steering a conversation archived mid-turn is a write too.
  h.file('filed', 10)
  const steered = await h.web('/api/conversations/filed/steer', 'Faster.')
  assert.equal(steered.statusCode, 202, steered.body)
  assert.equal(h.row('filed').archivedAt, null)
  assert.deepEqual(h.order(), ['filed', 'current', 'other'])
  assert.equal(h.lists(), 2)
})

test('agents and the relay still never revive an archived conversation nor reorder lists', async (t) => {
  const h = await harness(t)
  const operations = new SessionOperations(h.ctx, { sessions: h.sessions, events: h.events }, h.log)
  const requester = { id: '', userId: 'owner', agent: 'claude' as const, worktreeId: null, topicId: null, scheduleId: null, title: '', projectId: 'project' }

  for (const kind of ['message_session', 'steer_session'] as const) {
    await assert.rejects(
      operations.actOnSession(kind, requester, { session: 'filed', body: 'Wake up.' }),
      (err: unknown) => err instanceof Refusal && /No session “filed” belonging to you/.test(err.message),
    )
  }
  // A live session still takes the message, without moving above the others.
  assert.match(await operations.actOnSession('message_session', requester, { session: 'other', body: 'Carry on.' }), /Message delivered/)

  const relay = new SessionRelay(h.db, h.sessions, h.events, h.log)
  const mail = (id: string, to: string) => h.db.insert(sessionMessages).values({
    id, projectId: 'project', fromConversationId: 'current', toConversationId: to, kind: 'message', body: 'Done on my side.', createdAt: Date.now(),
  }).run()
  mail('to-filed', 'filed')
  mail('to-other', 'other')
  await relay.sweep()
  const via = (id: string) => h.db.select().from(sessionMessages).where(eq(sessionMessages.id, id)).get()!.deliveredVia
  assert.equal(via('to-filed'), 'failed')
  assert.equal(via('to-other'), 'wake')

  assert.deepEqual(h.sent.map((entry) => entry.id), ['other', 'other'])
  // The relay's message id doubles as the client id, so the manager absorbs a retried delivery.
  assert.equal(h.sent[1]!.clientMessageId, 'to-other')
  assert.notEqual(h.row('filed').archivedAt, null)
  assert.deepEqual(h.order(), ['current', 'other', 'filed'])
  assert.equal(h.lists(), 0)
})

test('an owner write ranks and unarchives the conversation as the send left it', async (t) => {
  const h = await harness(t)
  h.db.insert(projects).values({ id: 'elsewhere', name: 'Elsewhere', workspacePath: '/tmp/elsewhere', ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  h.db.insert(conversations).values({
    id: 'resident', projectId: 'elsewhere', userId: 'owner', title: 'Resident', agent: 'claude', config: JSON.stringify(DEFAULT_CONFIGS.claude),
    status: 'idle', position: -20, createdAt: 1, updatedAt: Date.now(),
  }).run()
  // A move requested during a turn waits for the CLI to stop: the next message applies it before
  // it reaches the CLI, which puts the conversation first in its new project (commitProjectMove).
  // The automatic pass may also have archived it while the move stopped the CLI.
  h.setBeforeSend((id) => {
    h.db.update(conversations).set({ projectId: 'elsewhere', position: -21, archivedAt: Date.now() }).where(eq(conversations.id, id)).run()
  })

  const response = await h.api('/api/v1/tasks/other/messages', { prompt: 'Continue over there.' })
  assert.equal(response.statusCode, 202, response.body)
  const elsewhere = h.db.select({ id: conversations.id }).from(conversations)
    .where(eq(conversations.projectId, 'elsewhere')).orderBy(asc(conversations.position)).all().map((entry) => entry.id)
  assert.deepEqual(elsewhere, ['other', 'resident'], 'still first of the project it moved to')
  assert.equal(h.row('other').archivedAt, null, 'a turn starting must not stay filed')
  assert.equal(h.lists(), 1)
})

test('goal controls are owner-only and activation cannot be smuggled into creation', async t => {
  const { sessions, db, app } = await harness(t)
  const calls: unknown[] = []
  sessions.threadGoal = async (id, body) => { calls.push([id, body]); return null }
  const goal = (payload: object) => app.inject({ method: 'POST', url: '/api/conversations/current/goal', payload })
  const create = { action: 'create', threadId: 'root', objective: ' Test this ', tokenBudget: 500 }
  for (const bad of [{ status: 'active' }, { origin: 'agent' }, { objective: '   ' }, { objective: 'a'.repeat(4001) },
    { tokenBudget: -10 }, { tokenBudget: 1.5 }, { tokenBudget: 2 ** 60 }, { action: 'resume' }]) {
    assert.equal((await goal({ ...create, ...bad })).statusCode, 400)
  }
  assert.equal((await goal(create)).statusCode, 200)
  db.insert(users).values({ id: 'other', username: 'other', displayName: 'Other', passwordHash: '', createdAt: 1 }).run()
  db.update(conversations).set({ userId: 'other' }).where(eq(conversations.id, 'current')).run()
  assert.equal((await goal({ action: 'get' })).statusCode, 403)
  assert.equal((await goal(create)).statusCode, 403)
  assert.deepEqual(calls, [['current', { ...create, objective: 'Test this' }]])
})
