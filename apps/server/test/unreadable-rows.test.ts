import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import Fastify, { type InjectOptions } from 'fastify'
import {
  apiIdempotency,
  apiTokens,
  automationDeliveries,
  benchmarkRuns,
  benchmarks,
  benchmarkShares,
  conversations,
  events,
  messageDeliveries,
  openDatabase,
  projects,
  runMigrations,
  scheduledRuns,
  scheduledTasks,
  users,
} from '@sillage/db'
import { DEFAULT_CLAUDE_CONFIG, type AgentConfig, type AgentKind, type ApiTokenDto, type ScheduleCadence } from '@sillage/protocol'
import { AgentRegistry } from '../src/agents/registry.js'
import { AttachmentStore } from '../src/attachments/store.js'
import { bearerSecret, createApiToken, resolveApiToken } from '../src/auth/api-tokens.js'
import { AutomationReceiver } from '../src/automations/receiver.js'
import { BenchmarkRunner } from '../src/benchmarks/runner.js'
import { registerBrowserRoutes } from '../src/browser/routes.js'
import type { Config } from '../src/config.js'
import { AppEvents } from '../src/events/app-events.js'
import { EventLog } from '../src/events/event-log.js'
import { ConversationExports } from '../src/exports/service.js'
import type { AppContext } from '../src/http/context.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerApiTokenRoutes } from '../src/http/routes/api-tokens.js'
import { registerAutomationRoutes } from '../src/http/routes/automations.js'
import { registerBenchmarkRoutes } from '../src/http/routes/benchmarks.js'
import { registerConversationRoutes } from '../src/http/routes/conversations.js'
import { registerFeatureProposalRoutes } from '../src/http/routes/feature-proposals.js'
import { registerGitAccessRoutes } from '../src/http/routes/git-credentials.js'
import { registerMcpRoutes } from '../src/http/routes/mcp.js'
import { registerScheduleRoutes } from '../src/http/routes/schedules.js'
import { registerSessionMessageRoutes } from '../src/http/routes/session-messages.js'
import { registerSkillInstallRoutes } from '../src/http/routes/skill-installs.js'
import { registerWelcomeRoutes } from '../src/http/routes/welcome.js'
import { registerV1Routes } from '../src/http/v1/index.js'
import { LifecycleRegistry } from '../src/lifecycle/registry.js'
import type { Notifications, OutgoingNotification } from '../src/notifications/dispatcher.js'
import { TaskScheduler } from '../src/scheduler/task-scheduler.js'
import type { SecretStore } from '../src/secrets/store.js'
import type { LaunchConfigs } from '../src/sessions/agent-requests-models.js'
import { ScheduleRequests } from '../src/sessions/agent-requests-schedules.js'
import { SessionOperations } from '../src/sessions/agent-requests-sessions.js'
import { LiveConfig } from '../src/sessions/live-config.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import { registerUserBrowserSettingsRoutes } from '../src/user-browser/routes.js'
import type { WebhookService } from '../src/webhooks/service.js'
import { until } from './opencode-support.js'
import { makeSessionManager } from './session-support.js'

/**
 * A database a newer Sillage wrote, opened by this one: each kind of row that stores a CLI
 * configuration exists once as this version writes it ('good') and once as it cannot read it ('bad').
 */

// `model` is no string on purpose: the row must stay unreadable whatever agents this version knows.
const NEWER_AGENT = 'acp-x' as AgentKind
const NEWER_CONFIG = JSON.stringify({ agent: NEWER_AGENT, model: 7 })
const NEWER_VARIANTS = JSON.stringify([{ id: 'v1', label: 'X', config: JSON.parse(NEWER_CONFIG) as unknown }])
const NEWER_POLICY = JSON.stringify({ agents: [{ agent: NEWER_AGENT, models: 7, efforts: null, maxBudgetUsd: null }] })
const CONFIG = JSON.stringify(DEFAULT_CLAUDE_CONFIG)
const VARIANTS = JSON.stringify([{ id: 'v1', label: 'Claude', config: DEFAULT_CLAUDE_CONFIG }])

const MINUTE = 60_000
const INTERVAL: ScheduleCadence = { kind: 'interval', minutes: 30 }
const HEADER = 'x-sillage-unreadable'

async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-unreadable-'))
  const database = join(dir, 'test.sqlite')
  const { db, sqlite } = openDatabase(database)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'Owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'Project', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()

  const conversation = (id: string, agent: AgentKind, config: string) => db.insert(conversations).values({
    id, projectId: 'project', userId: 'owner', title: id, agent, config, status: 'idle', createdAt: 1, updatedAt: 1,
  }).run()
  const schedule = (id: string, agent: AgentKind, config: string, cadence = INTERVAL, nextRunAt: number | null = null) => db.insert(scheduledTasks).values({
    id, projectId: 'project', userId: 'owner', name: id, agent, config, prompt: 'Look around.', cadence: JSON.stringify(cadence),
    maxDurationMinutes: 30, nextRunAt, createdAt: 1, updatedAt: 1,
  }).run()
  const benchmark = (id: string, variants: string, createdAt = 1) => db.insert(benchmarks).values({
    id, userId: 'owner', name: id, prompt: 'Write it.', variants, maxDurationMinutes: 20, createdAt, updatedAt: 1,
  }).run()

  const sent: string[] = []
  const sessions = {
    async sendMessage(id: string) {
      sent.push(id)
      db.update(conversations).set({ status: 'running' }).where(eq(conversations.id, id)).run()
    },
    assertCliEnabled() {}, async terminate() {}, async interrupt() {}, async dropCheckpoints() {},
    isWarm: () => false, backgroundCount: () => 0, loopCount: () => 0, appliedConfig: () => null,
  } as unknown as SessionManager
  const registry = {
    adapter: () => ({
      models: async () => ({ models: [] }),
      resolveDefaults: async (config: AgentConfig) => config,
      cli: { status: async () => ({ found: false, reason: 'not_on_path' }) },
    }),
    all: () => [],
  } as unknown as AgentRegistry
  const ctx: AppContext = { db, config: {
    server: { port: 7317, publicUrl: 'https://example.test' },
    paths: { data: dir, database, worktrees: join(dir, 'worktrees'), memory: join(dir, 'memory') },
  } as Config }
  const events = new AppEvents()
  const log = new EventLog(db)
  const attachments = new AttachmentStore(db, join(dir, 'uploads'))
  const announced: OutgoingNotification[] = []
  const notifications = {
    dispatch: async (_userId: string, notification: OutgoingNotification) => { announced.push(notification) }, resolve() {},
  } as unknown as Notifications
  const tasks = new TaskScheduler(ctx, sessions, events, registry, log, notifications)
  const runner = new BenchmarkRunner(ctx, sessions, events, registry, log, attachments)
  runner.kick = () => {}

  const token = (label: string) => createApiToken(db, {
    userId: 'owner', label, scopes: ['projects:read', 'tasks:read', 'tasks:write', 'mcp'], projectIds: [], agent: 'claude',
    config: DEFAULT_CLAUDE_CONFIG, executionPolicy: null, expiresAt: null, webhookUrl: null,
  })
  const client = token('Client')

  const app = Fastify({ logger: { level: 'error' } })
  app.addHook('onRequest', async (request) => {
    const identity = resolveApiToken(db, bearerSecret(request.headers.authorization) ?? '')
    if (identity) {
      request.user = identity.user
      request.apiToken = identity.token
    } else {
      request.user = db.select().from(users).get()
    }
  })
  registerErrorHandler(app)
  const services = { log, sessions, events, registry, attachments, webhooks: { trackMessage() {}, taskStopped() {} } as unknown as WebhookService }
  const automations = new AutomationReceiver(ctx, randomBytes(32), tasks, events, notifications)
  registerConversationRoutes(app, ctx, services)
  registerScheduleRoutes(app, ctx, { ...services, tasks, automations })
  registerAutomationRoutes(app, ctx, automations, events)
  registerBenchmarkRoutes(app, ctx, runner)
  registerApiTokenRoutes(app, ctx, registry)
  registerMcpRoutes(app, ctx, undefined, { log, secrets: {} as SecretStore, sessions })
  // The other cards someone answers, refused before anything behind them is asked.
  registerSkillInstallRoutes(app, ctx, {} as never)
  registerGitAccessRoutes(app, ctx, {} as never)
  registerFeatureProposalRoutes(app, ctx, {} as never)
  registerWelcomeRoutes(app, ctx, {} as never)
  registerSessionMessageRoutes(app, ctx, {} as never)
  registerBrowserRoutes(app, ctx, {} as never)
  registerUserBrowserSettingsRoutes(app, ctx, {} as never, {} as never)
  const lifecycle = new LifecycleRegistry(app.log)
  registerV1Routes(app, ctx, services, lifecycle)
  t.after(async () => {
    await app.close()
    await lifecycle.stop()
    sqlite.close()
    await rm(dir, { recursive: true, force: true })
  })

  const call = (method: InjectOptions['method'], url: string, payload?: object, secret = client.secret, headers = {}) =>
    app.inject({ method, url, payload, headers: url.startsWith('/api/v1/') ? { ...headers, authorization: `Bearer ${secret}` } : headers })
  const taskRow = (id: string) => db.select().from(scheduledTasks).where(eq(scheduledTasks.id, id)).get()!
  const benchmarkRun = (id: string) => db.select().from(benchmarkRuns).where(eq(benchmarkRuns.id, id)).get()!
  return { db, ctx, log, tasks, runner, sent, announced, conversation, schedule, benchmark, client, token, call, taskRow, benchmarkRun }
}

test('one unreadable row leaves its list readable, and the header counts it', async (t) => {
  const h = await harness(t)
  h.conversation('good', 'claude', CONFIG)
  h.schedule('good', 'claude', CONFIG)
  h.benchmark('good', VARIANTS)
  const lists = [
    '/api/conversations', '/api/projects/project/conversations', '/api/schedules', '/api/benchmarks',
    '/api/v1/tasks?scope=user', '/api/v1/projects/project/tasks?scope=user',
  ]
  const readAll = () => Promise.all(lists.map((url) => h.call('GET', url)))

  const before = await readAll()
  for (const [index, response] of before.entries()) {
    assert.deepEqual((response.json() as { id: string }[]).map((row) => row.id), ['good'], lists[index])
    assert.equal(HEADER in response.headers, false, `${lists[index]} has nothing to count`)
  }

  h.conversation('bad', NEWER_AGENT, NEWER_CONFIG)
  h.schedule('bad', NEWER_AGENT, NEWER_CONFIG)
  h.benchmark('bad', NEWER_VARIANTS)
  // Reading a list also brings old measures up to date, which looks the run's variant up.
  h.db.insert(benchmarkRuns).values({ id: 'old', benchmarkId: 'bad', variantId: 'v1', repetition: 1, status: 'succeeded', finishedAt: 2, metrics: '{}' }).run()
  for (const [index, response] of (await readAll()).entries()) {
    assert.equal(response.statusCode, 200, `${lists[index]}: ${response.body}`)
    assert.equal(response.body, before[index]!.body, lists[index])
    assert.equal(response.headers[HEADER], '1', lists[index])
  }
})

test('reading or acting on an unreadable row says why, and changes nothing', async (t) => {
  const h = await harness(t)
  h.conversation('bad', NEWER_AGENT, NEWER_CONFIG)
  h.schedule('bad', NEWER_AGENT, NEWER_CONFIG)
  h.benchmark('bad', NEWER_VARIANTS)
  h.db.insert(benchmarkRuns).values({ id: 'pending', benchmarkId: 'bad', variantId: 'v1', repetition: 1, status: 'pending' }).run()
  const stored = () => [conversations, events, scheduledTasks, benchmarks, benchmarkRuns].map((table) => h.db.select().from(table).all())
  const before = stored()

  const cases: [NonNullable<InjectOptions['method']>, string, object?][] = [
    ['GET', '/api/conversations/bad'],
    ['GET', '/api/conversations/bad/events'],
    ['PATCH', '/api/conversations/bad', { title: 'Renamed' }],
    ['PUT', '/api/conversations/bad/favorite'],
    ['POST', '/api/conversations/bad/messages', { clientMessageId: 'b0a1a0f2-5f0e-4a53-9c46-0f7a4f0a1a11', text: 'Hello' }],
    ['POST', '/api/conversations/bad/fork', { throughSeq: 1 }],
    ['POST', '/api/conversations/bad/interrupt'],
    ['POST', '/api/conversations/bad/mcp-installs/request', { decision: 'declined' }],
    ['POST', '/api/conversations/bad/skill-installs/request', { decision: 'declined' }],
    ['POST', '/api/conversations/bad/git-access/request', { outcome: 'dismissed' }],
    ['POST', '/api/conversations/bad/browser/signin/request', { outcome: 'dismissed' }],
    ['POST', '/api/conversations/bad/user-browser-offers/request/dismiss'],
    ['POST', '/api/conversations/bad/feature-proposals/request', { outcome: 'declined' }],
    ['POST', '/api/conversations/bad/welcome/request', { outcome: 'skipped' }],
    ['POST', '/api/conversations/bad/session-messages/message/release'],
    ['DELETE', '/api/conversations/bad/session-messages/message'],
    ['DELETE', '/api/conversations/bad'],
    ['GET', '/api/v1/tasks/bad'],
    ['GET', '/api/v1/tasks/bad/events'],
    ['POST', '/api/v1/tasks/bad/messages', { prompt: 'Hello' }],
    ['POST', '/api/v1/tasks/bad/interrupt'],
    ['PATCH', '/api/schedules/bad', { enabled: false }],
    ['PATCH', '/api/schedules/bad', { agent: 'claude', config: DEFAULT_CLAUDE_CONFIG }],
    ['POST', '/api/schedules/bad/run', {}],
    ['GET', '/api/schedules/bad/deliveries'],
    ['DELETE', '/api/schedules/bad'],
    ['GET', '/api/benchmarks/bad'],
    ['PUT', '/api/benchmarks/bad/settings', { repetitions: 2, concurrency: 1, maxDurationMinutes: 20 }],
    ['POST', '/api/benchmarks/bad/rerun'],
    ['POST', '/api/benchmarks/bad/cancel'],
    ['GET', '/api/benchmarks/bad/share'],
    ['DELETE', '/api/benchmarks/bad'],
  ]
  for (const [method, url, payload] of cases) {
    const response = await h.call(method, url, payload)
    const kind = url.includes('/schedules/') ? 'schedule' : url.includes('/benchmarks/') ? 'benchmark' : 'conversation'
    assert.equal(response.statusCode, 409, `${method} ${url}: ${response.body}`)
    assert.equal((response.json() as { error: { code: string } }).error.code, `${kind}_unreadable`, `${method} ${url}`)
  }
  // An API client asking again for the task it created.
  h.db.insert(apiIdempotency).values({ tokenId: h.client.row.id, key: 'key', conversationId: 'bad', createdAt: 1 }).run()
  const replayed = await h.call('POST', '/api/v1/projects/project/tasks', { prompt: 'Hello' }, h.client.secret, { 'idempotency-key': 'key' })
  assert.equal((replayed.json() as { error: { code: string } }).error?.code, 'conversation_unreadable', replayed.body)
  assert.deepEqual(stored(), before)
  assert.deepEqual(h.sent, [])
})

test('the public link of an unreadable benchmark can still be revoked', async (t) => {
  const h = await harness(t)
  h.benchmark('bad', NEWER_VARIANTS)
  h.db.insert(benchmarkShares).values({ id: 'link', benchmarkId: 'bad', userId: 'owner', title: 'Shared', createdAt: 1 }).run()
  const revoked = await h.call('DELETE', '/api/benchmarks/bad/share/link')
  assert.equal(revoked.statusCode, 204, revoked.body)
  assert.ok(h.db.select().from(benchmarkShares).get()!.revokedAt)
})

test('no message enters an unreadable conversation, whoever sends it, and no copy of it is made', async (t) => {
  const h = await harness(t)
  h.conversation('bad', NEWER_AGENT, NEWER_CONFIG)
  const stored = () => [conversations, events, messageDeliveries].map((table) => h.db.select().from(table).all())
  const before = stored()
  const refused = { code: 'conversation_unreadable' }

  // Every sender goes through the manager: the interface, agents, watches, boards, decisions.
  const manager = makeSessionManager({ db: h.db, log: h.log, config: h.ctx.config, registry: new AgentRegistry([]) })
  t.after(() => manager.stopAll())
  await assert.rejects(manager.sendMessage('bad', 'message', 'Go on'), refused)
  // An API key's limits are checked against the target's configuration before the send.
  const operations = new SessionOperations(h.ctx, { sessions: manager, events: new AppEvents() }, h.log)
  await assert.rejects(operations.actOnSession('message_session', { id: '', userId: 'owner', projectId: 'project', apiToken: h.token('Other').row } as never, { session: 'bad', body: 'Go on' }), refused)
  assert.throws(() => new ConversationExports(h.ctx, h.log).create('bad', 'owner', 'en'), refused)
  assert.deepEqual(stored(), before)
})

test('a due unreadable schedule is passed over: its next date moves, and the others run', async (t) => {
  const h = await harness(t)
  const now = Date.now()
  h.schedule('bad', NEWER_AGENT, NEWER_CONFIG, INTERVAL, now - MINUTE)
  h.schedule('bad-once', NEWER_AGENT, NEWER_CONFIG, { kind: 'once', at: now - MINUTE }, now - MINUTE)
  // A run the newer version left open, whose session never answered.
  h.conversation('cut', NEWER_AGENT, NEWER_CONFIG)
  h.db.update(conversations).set({ status: 'error' }).where(eq(conversations.id, 'cut')).run()
  h.db.insert(scheduledRuns).values({ id: 'open', taskId: 'bad', conversationId: 'cut', trigger: 'schedule', status: 'running', scheduledFor: 1, startedAt: 1 }).run()
  h.schedule('good', 'claude', CONFIG, INTERVAL, now - MINUTE)

  await h.tasks.tick(now)

  assert.equal(h.sent.length, 1)
  assert.deepEqual(h.db.select({ id: scheduledRuns.id, taskId: scheduledRuns.taskId, status: scheduledRuns.status }).from(scheduledRuns).all()
    .map((run) => `${run.taskId} ${run.status}${run.id === 'open' ? ' (open)' : ''}`), ['bad running (open)', 'good running'])
  const bad = h.taskRow('bad')
  assert.deepEqual([bad.nextRunAt, bad.enabled, bad.lastRunAt], [now + 30 * MINUTE, true, null])
  // No later date to give it: it waits, still armed, for the version that can run it.
  const once = h.taskRow('bad-once')
  assert.deepEqual([once.nextRunAt, once.enabled, once.lastRunAt], [now - MINUTE, true, null])
  assert.deepEqual(h.announced, [])
})

test('a call received for an unreadable automation is logged, neither run nor kept for later', async (t) => {
  const h = await harness(t)
  h.schedule('bad', NEWER_AGENT, NEWER_CONFIG, { kind: 'webhook' })
  h.db.insert(automationDeliveries).values({ id: 'call', taskId: 'bad', receivedAt: 1, headers: '{}', body: '{}', bytes: 2, verdict: 'queued' }).run()

  await h.tasks.tick()

  const delivery = h.db.select().from(automationDeliveries).get()!
  assert.equal(delivery.verdict, 'launch_failed')
  assert.match(delivery.reason ?? '', /saved by a newer version of Sillage/)
  assert.equal(h.taskRow('bad').enabled, true)
  assert.deepEqual([h.db.select().from(scheduledRuns).all(), h.announced, h.sent], [[], [], []])
})

test('an unreadable benchmark keeps its runs for the newer version, and the queue goes on', async (t) => {
  const h = await harness(t)
  // Older than the valid one: first in the queue.
  h.benchmark('bad', NEWER_VARIANTS, 1)
  // Not even a lineup: the queue also orders runs by their place in it.
  h.benchmark('worse', '{"lineup":2}', 1)
  h.benchmark('good', VARIANTS, 2)
  h.conversation('cut', NEWER_AGENT, NEWER_CONFIG)
  h.db.update(conversations).set({ status: 'error' }).where(eq(conversations.id, 'cut')).run()
  h.db.insert(benchmarkRuns).values([
    { id: 'bad-open', benchmarkId: 'bad', variantId: 'v1', repetition: 1, status: 'running', conversationId: 'cut', startedAt: 1 },
    { id: 'worse-1', benchmarkId: 'worse', variantId: 'v1', repetition: 1, status: 'pending' },
    { id: 'worse-2', benchmarkId: 'worse', variantId: 'v2', repetition: 1, status: 'pending' },
    { id: 'good-1', benchmarkId: 'good', variantId: 'v1', repetition: 1, status: 'pending' },
  ]).run()

  await h.runner.tick()
  await until(() => h.benchmarkRun('good-1').status === 'running', 'the valid run starts')

  assert.equal(h.sent.length, 1)
  for (const [id, status] of [['bad-open', 'running'], ['worse-1', 'pending'], ['worse-2', 'pending']] as const) {
    const run = h.benchmarkRun(id)
    assert.deepEqual([run.status, run.error, run.finishedAt], [status, null, null], id)
  }

  // Its slot free, a pending run still stays for the version that knows the variant.
  h.db.update(benchmarkRuns).set({ status: 'pending' }).where(eq(benchmarkRuns.id, 'bad-open')).run()
  await h.runner.tick()
  assert.deepEqual([h.benchmarkRun('bad-open').status, h.sent.length], ['pending', 1])
})

test('agents read the schedules beside an unreadable one, and are told it cannot be changed or run', async (t) => {
  const h = await harness(t)
  h.schedule('good', 'claude', CONFIG)
  const launched = { ...DEFAULT_CLAUDE_CONFIG, model: 'opus' }
  const configs = { parseAgent: (value: unknown, fallback: AgentKind) => (value as AgentKind | undefined) ?? fallback, launchConfig: async () => launched } as unknown as LaunchConfigs
  const requests = new ScheduleRequests(h.ctx, new AppEvents(), configs, undefined, h.tasks)
  const requester = { id: '', userId: 'owner', agent: 'claude', scheduleId: null } as const
  const project = h.db.select().from(projects).get()!
  const before = requests.listSchedules(requester, project)
  assert.doesNotMatch(before, /newer version/)

  h.schedule('bad', NEWER_AGENT, NEWER_CONFIG)
  const listed = requests.listSchedules(requester, project).split('\n')
  assert.deepEqual(listed.filter((line) => !line.includes('newer version')), before.split('\n'))
  assert.match(listed.find((line) => line.includes('newer version')) ?? '', /^1 more/)

  const stored = h.taskRow('bad')
  const refused = { code: 'schedule_unreadable' }
  await assert.rejects(requests.updateSchedule(requester, project, { task: 'bad', name: 'Renamed' }), refused)
  // Another CLI would replace the whole configuration, erasing the one only the newer version reads.
  await assert.rejects(requests.updateSchedule(requester, project, { task: 'bad', agent: 'claude' }), refused)
  await assert.rejects(requests.runSchedule(requester, project, { task: 'bad' }), refused)
  assert.deepEqual(h.taskRow('bad'), stored)
  assert.deepEqual(h.sent, [])
})

test('an edited MCP server reaches the open sessions that come after an unreadable one', async (t) => {
  const h = await harness(t)
  h.conversation('bad', NEWER_AGENT, NEWER_CONFIG)
  h.conversation('good', 'claude', JSON.stringify({ ...DEFAULT_CLAUDE_CONFIG, mcpServers: ['server'] }))
  const reloaded: string[] = []
  const managed = (id: string) => [id, { runner: { applyConfig: async () => { reloaded.push(id); return true } }, pendingRestart: null }] as const
  const live = new LiveConfig(h.db, h.log, { runners: new Map([managed('bad'), managed('good')]) } as never, {
    loadConversation: (id) => h.db.select().from(conversations).where(eq(conversations.id, id)).get()!,
    isBusy: () => false,
    setStatus() {},
  })

  live.reloadMcpServer('server')

  await until(() => reloaded.length > 0, 'the readable session is reconfigured')
  assert.deepEqual(reloaded, ['good'])
})

test('a token with an unreadable policy or default is listed, refused everywhere, and revocable', async (t) => {
  const h = await harness(t)
  const listed = async () => {
    const response = await h.call('GET', '/api/tokens')
    assert.equal(response.statusCode, 200, response.body)
    return response.json() as ApiTokenDto[]
  }
  assert.equal('unreadable' in (await listed())[0]!, false)

  for (const [label, broken] of [
    ['policy', { executionPolicy: NEWER_POLICY }],
    ['config', { agent: NEWER_AGENT, config: NEWER_CONFIG }],
  ] as const) {
    const { row, secret } = h.token(label)
    h.db.update(apiTokens).set(broken).where(eq(apiTokens.id, row.id)).run()

    const [client, dto] = await listed()
    assert.equal('unreadable' in client!, false, 'the other token is as before')
    // Null alone would read as “no policy”, which is every CLI and every model.
    assert.deepEqual([dto!.id, dto!.unreadable, dto!.executionPolicy], [row.id, true, null], label)

    const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }
    for (const [method, url, payload] of [
      ['GET', '/api/v1/access'],
      ['GET', '/api/v1/agents'],
      ['GET', '/api/v1/projects'],
      ['GET', '/api/v1/tasks'],
      ['POST', '/api/v1/projects/project/tasks', { prompt: 'Hello' }],
      ['GET', '/api/v1/tools'],
      ['POST', '/api/v1/tools/list_projects', {}],
      ['POST', '/api/v1/mcp', initialize],
      ['GET', '/api/v1/mcp'],
      ['DELETE', '/api/v1/mcp'],
    ] as const) {
      const refused = await h.call(method, url, payload, secret)
      assert.equal(refused.statusCode, 403, `${label}: ${method} ${url} ${refused.body}`)
      assert.equal((refused.json() as { error: { code: string } }).error.code, 'token_unreadable', `${label}: ${method} ${url}`)
    }

    const limits = { agent: 'claude', config: DEFAULT_CLAUDE_CONFIG, executionPolicy: { agents: [{ agent: 'claude', models: null, efforts: null, maxBudgetUsd: null }] } }
    const edited = await h.call('PATCH', `/api/tokens/${row.id}`, limits)
    assert.equal((edited.json() as { error: { code: string } }).error?.code, 'token_unreadable', edited.body)
    const revoked = await h.call('PATCH', `/api/tokens/${row.id}`, { revoked: true })
    assert.equal(revoked.statusCode, 200, revoked.body)
    assert.ok((revoked.json() as ApiTokenDto).revokedAt)
    assert.equal((await h.call('DELETE', `/api/tokens/${row.id}`)).statusCode, 204)
  }
  assert.deepEqual(h.sent, [])
})
