import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { asc, eq } from 'drizzle-orm'
import { apiTokens, conversations, events, openDatabase, projects, runMigrations, turnUsage, usageLimitResumes, users, userSettings, webhookDeliveries } from '@sillage/db'
import { defaultConfigFor, type AgentKind, type SillageEvent } from '@sillage/protocol'
import type { RunnerContext } from '../src/agents/types.js'
import { loadConfig } from '../src/config.js'
import { TurnUsageRecorder } from '../src/consumption/recorder.js'
import { EventLog } from '../src/events/event-log.js'
import type { OutgoingNotification } from '../src/notifications/dispatcher.js'
import { QuotaBoard } from '../src/quotas/board.js'
import { HistoryImport } from '../src/sessions/history-import.js'
import { UsageLimitResumeService } from '../src/usage-limits/resume-service.js'
import { WebhookService } from '../src/webhooks/service.js'
import { fakeAdapter, fakeRunner, makeSessionManager } from './session-support.js'

/**
 * Adopting a session begun outside Sillage journals its past without telling the subscribers that
 * react to the present (card 339): the webhooks, the usage-limit resume, the quota board and the
 * notifications. The runners are fakes replaying what each CLI's translator gives; the session
 * manager, the journal and the subscribers are the daemon's own.
 */

const ID = 'adopted'
const resetsAt = Date.now() + 3_600_000

async function until(predicate: () => boolean, message?: string) {
  for (let i = 0; i < 400 && !predicate(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.ok(predicate(), message)
}

const said = (role: 'user' | 'assistant', messageId: string, text: string): SillageEvent =>
  ({ type: 'message.completed', messageId, role, blocks: [{ type: 'text', text }], parentToolCallId: null })
const limit = (status: 'allowed' | 'rejected', utilization: number): SillageEvent =>
  ({ type: 'usage.updated', costUsd: 0, inputTokens: 0, outputTokens: 0, context: null, rateLimit: { type: 'five_hour', status, utilization, resetsAt } })
const ended = (outcome: 'completed' | 'failed', costUsd: number, inputTokens: number, outputTokens: number): SillageEvent =>
  ({ type: 'turn.completed', stopReason: outcome, outcome, costUsd, inputTokens, outputTokens, cacheCreationTokens: 0, cacheReadTokens: 0 })

/** An old turn that ended, then one a usage limit stopped, as a runner's translator journals them. */
function history(agent: AgentKind, cwd: string): SillageEvent[] {
  return [
    { type: 'session.started', agent, agentSessionId: 'native', model: 'old-model', cwd, tools: [] },
    { type: 'turn.started' },
    said('user', 'u1', 'Earlier question'),
    said('assistant', 'a1', 'Earlier answer'),
    { type: 'usage.updated', costUsd: 0, inputTokens: 0, outputTokens: 0, context: { usedTokens: 1200, maxTokens: 200_000, ratio: 0.006 }, rateLimit: null },
    ended('completed', 0.25, 50, 12),
    { type: 'turn.started' },
    said('user', 'u2', 'Carry on'),
    said('assistant', 'a2', 'Working on it'),
    limit('rejected', 1),
    { type: 'error', code: 'turn_failed', message: "You've hit your limit", recoverable: true },
    ended('failed', 0.01, 5, 1),
  ]
}

async function harness(t: TestContext, agent: AgentKind) {
  const dir = await mkdtemp(join(tmpdir(), `sillage-adoption-${agent}-`))
  const workspace = join(dir, 'project')
  await mkdir(workspace)
  const { db, sqlite } = openDatabase(join(dir, 'test.db'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'Lou', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'Nimbus', workspacePath: workspace, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  // Everything the subscribers need to act: an API task with a webhook, resumes turned on.
  db.insert(apiTokens).values({
    id: 'token', tokenHash: 'hash', hint: 'sk', label: 'CI', userId: 'owner', scopes: '[]', projectIds: '[]', agent, config: '{}',
    webhookUrl: 'https://ci.example/hook', webhookSecret: 'secret', createdAt: 1,
  }).run()
  db.insert(userSettings).values({ userId: 'owner', data: JSON.stringify({ usageLimitResume: { enabled: true, maxHours: 12, message: '' } }) }).run()
  db.insert(conversations).values({
    id: ID, projectId: 'project', userId: 'owner', title: 'Native work', agent, agentSessionId: 'native', config: JSON.stringify(defaultConfigFor(agent)),
    status: 'idle', createdByTokenId: 'token', createdAt: 1, updatedAt: 1,
  }).run()
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }))

  const config = loadConfig()
  config.paths = { ...config.paths, data: dir, agents: join(dir, 'agents'), memory: join(dir, 'memory') }
  const log = new EventLog(db)
  const notified: OutgoingNotification[] = []
  const notifier = { dispatch: async (_userId: string, notification: OutgoingNotification) => { notified.push(notification) } }
  const replayed = history(agent, workspace)
  // OpenCode's runner names its raw format itself (1.x and 2.x differ); the others take the adapter's.
  const format = agent === 'opencode' ? 'opencode-server@v2' : undefined
  const replay = (ctx: RunnerContext) => {
    for (const event of replayed) ctx.emit(event, { native: event.type }, format)
    ctx.setStatus('idle')
    // Some runners still report state after their last status, which only the end of the import writes.
    ctx.emit({ type: 'background.updated', tasks: [] }, undefined, format)
  }
  const live = (ctx: RunnerContext) => {
    ctx.setStatus('running')
    ctx.emit(limit('allowed', 0.5))
    ctx.emit(said('assistant', 'a3', 'Done'))
    ctx.emit(ended('completed', 0.1, 4, 2))
    ctx.setStatus('idle')
  }
  const adapter = fakeAdapter(agent, config.paths.agents, (ctx) => fakeRunner(ctx, {
    importHistory: async () => replay(ctx),
    send: async () => live(ctx),
  }))
  const sessions = makeSessionManager({ db, log, config, adapters: [adapter], usage: new TurnUsageRecorder(db), notifier })

  const webhooks = new WebhookService(db, log, sessions, '')
  const resumes = new UsageLimitResumeService(db, log, sessions, notifier)
  const quotas = new QuotaBoard(db, log)
  webhooks.start()
  resumes.start()
  quotas.start()
  t.after(async () => {
    quotas.stop()
    await resumes.stop()
    await webhooks.stop()
    await sessions.stopAll()
    sqlite.close()
    await rm(dir, { recursive: true, force: true })
  })
  const row = () => db.select().from(conversations).where(eq(conversations.id, ID)).get()!
  const journal = () => db.select({ seq: events.seq, type: events.type, rawFormat: events.rawFormat }).from(events).where(eq(events.conversationId, ID)).orderBy(asc(events.seq)).all()
  return { db, log, sessions, quotas, notified, replayed, format, row, journal }
}

for (const agent of ['opencode', 'copilot', 'antigravity'] as const) {
  test(`adopting a ${agent} session journals its history without webhooks, resumes, notifications or quotas`, async (t) => {
    const h = await harness(t, agent)
    await h.sessions.importNativeHistory(h.row())
    // What a subscriber or a notification would have done is synchronous or one tick away.
    await new Promise((resolve) => setTimeout(resolve, 20))

    assert.deepEqual(h.db.select().from(webhookDeliveries).all(), [], 'no webhook for old turns')
    assert.deepEqual(h.db.select().from(usageLimitResumes).all(), [], 'no resume for an old limit')
    assert.deepEqual(h.notified.map((notification) => notification.kind), [], 'no notification')
    assert.equal(h.quotas.reading(agent, null).usage, null, 'the quota board keeps what it knew')

    // The conversation reads as when each event was appended: same journal, same counters.
    const stored = h.log.read(ID, 0, 100)
    assert.deepEqual(stored.map((entry) => entry.event), [...h.replayed, { type: 'background.updated', tasks: [] }])
    assert.deepEqual(stored.map((entry) => entry.seq), stored.map((_, index) => index + 1))
    assert.ok(h.journal().every((entry) => entry.rawFormat === (entry.type === 'background.updated' ? null : h.format ?? 'test')))
    const row = h.row()
    assert.deepEqual(
      { lastSeq: row.lastSeq, lastNotableSeq: row.lastNotableSeq, turnCount: row.turnCount, model: row.model, contextUsedTokens: row.contextUsedTokens, contextMaxTokens: row.contextMaxTokens, inputTokens: row.inputTokens, outputTokens: row.outputTokens, lastExcerpt: row.lastExcerpt, lastExcerptRole: row.lastExcerptRole, status: row.status },
      { lastSeq: 13, lastNotableSeq: 12, turnCount: 2, model: 'old-model', contextUsedTokens: 1200, contextMaxTokens: 200_000, inputTokens: 55, outputTokens: 13, lastExcerpt: 'Working on it', lastExcerptRole: 'assistant', status: 'idle' },
    )
    assert.ok(Math.abs(row.costUsd - 0.26) < 1e-9)
    // Each turn's consumption is filed under its own turn end, as live turns are.
    const usage = h.db.select({ seq: turnUsage.seq, model: turnUsage.model, inputTokens: turnUsage.inputTokens }).from(turnUsage).where(eq(turnUsage.conversationId, ID)).orderBy(asc(turnUsage.seq)).all()
    assert.deepEqual(usage, [{ seq: 6, model: 'old-model', inputTokens: 50 }, { seq: 12, model: 'old-model', inputTokens: 5 }])

    // Live turns afterwards still reach every subscriber.
    await h.sessions.sendMessage(ID, 'next', 'Next')
    await until(() => h.row().status === 'idle' && h.notified.length > 0, 'the live turn ends')
    await until(() => h.db.select().from(webhookDeliveries).all().length > 0, 'a webhook for the live turn')
    assert.deepEqual(h.db.select().from(webhookDeliveries).all().map((delivery) => JSON.parse(delivery.payload).type), ['task.completed'])
    assert.deepEqual(h.notified.map((notification) => notification.kind), ['turnCompleted'])
    assert.deepEqual(h.quotas.reading(agent, null).usage?.windows.map((window) => [window.id, window.utilization]), [['five_hour', 0.5]])
  })
}

test('a long adopted history goes in bounded commits and still counts every turn', async (t) => {
  const h = await harness(t, 'copilot')
  const commits: number[] = []
  const appendBatch = h.log.appendBatch.bind(h.log)
  h.log.appendBatch = (...args) => { commits.push(args[1].length); return appendBatch(...args) }
  // Exactly two full commits and no status: the last one written must still recount the turns.
  const long: SillageEvent[] = [{ type: 'session.started', agent: 'copilot', agentSessionId: 'native', model: 'old-model', cwd: '/w', tools: [] }]
  for (let turn = 1; turn <= 85; turn++) long.push({ type: 'turn.started' }, said('user', `u${turn}`, `Question ${turn}`), ended('completed', 0, 1, 1))
  const history = new HistoryImport(h.log, ID, null)
  for (const event of long) history.add(event, undefined, 'test')
  history.finish()

  assert.deepEqual(commits, [128, 128])
  assert.equal(h.row().lastSeq, 256)
  assert.equal(h.row().turnCount, 85)
  assert.equal(h.row().inputTokens, 85)
  // Once finished, whatever a stopping runner still says is written as it comes.
  history.add({ type: 'background.updated', tasks: [] }, undefined, 'test')
  assert.deepEqual(commits, [128, 128, 1])
  assert.equal(h.row().lastSeq, 257)
})

test('an adoption cut short keeps the turn count of what it committed', async (t) => {
  const h = await harness(t, 'copilot')
  // The daemon killed mid-replay: no status, no end of import, only the commits already made.
  const history = new HistoryImport(h.log, ID, null)
  history.add({ type: 'session.started', agent: 'copilot', agentSessionId: 'native', model: 'old-model', cwd: '/w', tools: [] }, undefined, 'test')
  for (let turn = 1; turn <= 100; turn++) {
    for (const event of [{ type: 'turn.started' } as const, said('user', `u${turn}`, `Question ${turn}`), ended('completed', 0, 1, 1)]) history.add(event, undefined, 'test')
  }
  // Two full commits: the session's start and 85 turns.
  assert.equal(h.row().lastSeq, 256)
  assert.equal(h.row().inputTokens, 85)
  assert.equal(h.row().turnCount, 85, 'the row counts the turns its journal holds')
})

test('an adopted turn is filed under the model the session had when it ended', async (t) => {
  const h = await harness(t, 'copilot')
  h.db.update(conversations).set({ model: 'initial-model' }).where(eq(conversations.id, ID)).run()
  // A translator announcing the session after a turn: the turn ran on the model known until then.
  const replayed: SillageEvent[] = [
    { type: 'turn.started' },
    said('user', 'u1', 'Earlier question'),
    ended('completed', 0.25, 50, 12),
    { type: 'session.started', agent: 'copilot', agentSessionId: 'native', model: 'late-model', cwd: '/w', tools: [] },
    { type: 'turn.started' },
    said('user', 'u2', 'Carry on'),
    ended('completed', 0.1, 5, 1),
  ]
  const history = new HistoryImport(h.log, ID, new TurnUsageRecorder(h.db))
  for (const event of replayed) history.add(event, undefined, 'test')
  history.finish()
  const usage = h.db.select({ seq: turnUsage.seq, model: turnUsage.model }).from(turnUsage).where(eq(turnUsage.conversationId, ID)).orderBy(asc(turnUsage.seq)).all()
  assert.deepEqual(usage, [{ seq: 3, model: 'initial-model' }, { seq: 7, model: 'late-model' }])
  assert.equal(h.row().model, 'late-model')
})
