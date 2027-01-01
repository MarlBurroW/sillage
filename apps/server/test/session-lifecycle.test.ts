import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { attachments, conversations, messageDeliveries, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { defaultConfigFor, type ConversationStatus, type SillageEvent } from '@sillage/protocol'
import type { AgentRunner, RunnerContext } from '../src/agents/types.js'
import type { RunnerPool } from '../src/sessions/runner-pool.js'
import { RunnerExitTimeout } from '../src/agents/session-close.js'
import { createApiToken } from '../src/auth/api-tokens.js'
import { loadConfig } from '../src/config.js'
import { createPersonalWorkspace } from '../src/conversations/personal-workspaces.js'
import { EventLog } from '../src/events/event-log.js'
import { instanceCapabilities } from '../src/instance/profile.js'
import { RestartResumeService } from '../src/restart-resume/service.js'
import type { DeliveryDeadlines } from '../src/sessions/deadline.js'
import { MessageQueue } from '../src/sessions/message-queue.js'
import { fakeAdapter, fakeRunner, makeSessionManager } from './session-support.js'

/** A conversation's life on a real SessionManager: recovery, sends, queue, stops, reaping and eviction. */

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

async function until(predicate: () => boolean, message?: string) {
  for (let i = 0; i < 400 && !predicate(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.ok(predicate(), message)
}

interface Fake {
  ctx: RunnerContext
  sends: string[]
  interrupts: number
  stops: number
}

async function harness(t: TestContext, rows: Record<string, ConversationStatus>, options: { limit?: number; idleMin?: number; handOverMs?: number; steerMs?: number } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'sillage-lifecycle-'))
  const { db, sqlite } = openDatabase(join(root, 'test.db'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'user', username: 'user', displayName: 'User', passwordHash: '', createdAt: 1 }).run()
  const workspace = createPersonalWorkspace(db, root, 'user', 'Test')
  for (const [id, status] of Object.entries(rows)) {
    db.insert(conversations).values({ id, userId: 'user', workspaceId: workspace.id, title: id, status, agent: 'codex', config: JSON.stringify(defaultConfigFor('codex')), createdAt: 1, updatedAt: 1 }).run()
  }
  const config = loadConfig()
  config.paths = { ...config.paths, data: root, agents: join(root, 'agents'), memory: join(root, 'memory') }
  config.limits = { ...config.limits, maxConcurrentSessions: options.limit ?? 10, sessionIdleTimeoutMin: options.idleMin ?? 30 }
  const runners = new Map<string, Fake>()
  const received: Parameters<AgentRunner['send']>[] = []
  const steerReplies = new Map<string, () => Promise<boolean>>()
  /** Set per conversation to hold its CLI start, or make it fail. */
  const starts = new Map<string, () => Promise<void>>()
  /** Set per conversation to hold the acknowledgement of a message the CLI already has. */
  const sendGates = new Map<string, () => Promise<void>>()
  const interruptGates = new Map<string, () => Promise<void>>()
  /** Conversations whose CLI is gone: interrupting it rejects, like the Claude SDK after its process died. */
  const dead = new Set<string>()
  const adapter = fakeAdapter('codex', config.paths.agents, (ctx) => {
    const fake: Fake = { ctx, sends: [], interrupts: 0, stops: 0 }
    runners.set(ctx.conversationId, fake)
    return fakeRunner(ctx, {
      async start() { await starts.get(ctx.conversationId)?.() },
      async send(...input) {
        received.push(input)
        fake.sends.push(input[0])
        const gate = sendGates.get(ctx.conversationId)
        if (gate) await gate()
        ctx.setStatus('running')
      },
      async steer() { return await steerReplies.get(ctx.conversationId)?.() ?? false },
      async interrupt() {
        fake.interrupts++
        await interruptGates.get(ctx.conversationId)?.()
        if (dead.has(ctx.conversationId)) throw new Error('Query closed before response received')
      },
      async stop() { fake.stops++ },
    })
  })
  const log = new EventLog(db)
  const sessions = makeSessionManager({ db, log, config, adapters: [adapter] })
  const deadlines = (sessions as unknown as { deadlines?: DeliveryDeadlines }).deadlines
  if (deadlines && options.handOverMs) deadlines.handOverMs = options.handOverMs
  if (deadlines && options.steerMs) deadlines.steerMs = options.steerMs
  const closeRestarts: Array<() => Promise<void>> = []
  t.after(async () => {
    await sessions.stopAll()
    for (const close of closeRestarts) await close()
    sqlite.close()
    await rm(root, { recursive: true, force: true })
  })
  const deliveries = (sessions as unknown as { pendingDeliveries: Map<string, unknown> }).pendingDeliveries
  const row = (id: string) => db.select().from(conversations).where(eq(conversations.id, id)).get()!
  const events = (id: string): SillageEvent[] => log.read(id, 0, 10_000).map((entry) => entry.event)
  const recoveryToken = (conversationId: string, queueId: string) => {
    const held = events(conversationId).filter((e) => e.type === 'message.queued' && e.queueId === queueId && e.recoveryToken).at(-1)
    assert.ok(held?.type === 'message.queued' && held.recoveryToken)
    return held.recoveryToken
  }
  const types = (id: string) => events(id).map((event) => event.type)
  /** Sends and waits until the CLI has the message and runs its turn. */
  const run = async (id: string, clientMessageId: string, text = 'work') => {
    await sessions.sendMessage(id, clientMessageId, text)
    await until(() => !deliveries.has(id))
  }
  const restart = () => {
    const reopened = openDatabase(join(root, 'test.db'))
    const manager = makeSessionManager({ db: reopened.db, log: new EventLog(reopened.db), config, adapters: [adapter] })
    closeRestarts.push(async () => { await manager.stopAll(); reopened.sqlite.close() })
    manager.recoverInterrupted()
    return manager
  }
  const delivery = (id: string, clientMessageId: string) =>
    db.select().from(messageDeliveries).where(eq(messageDeliveries.clientMessageId, clientMessageId)).all().find((entry) => entry.conversationId === id)?.state
  return { db, log, sessions, runners, starts, sendGates, interruptGates, dead, deliveries, row, events, types, run, workspace, restart, received, steerReplies, recoveryToken, delivery }
}

test('only external launches get an automatic tool policy when a runner starts from stored state', async (t) => {
  const h = await harness(t, { manual: 'idle', remote: 'idle', stdio: 'idle' })
  h.db.insert(projects).values({ id: 'p', ownerId: 'user', name: 'Project', visibility: 'private', workspacePath: h.workspace.path, createdAt: 1 }).run()
  const { row } = createApiToken(h.db, { userId: 'user', label: 'API', scopes: ['tasks:write', 'tasks:autonomous'], projectIds: ['p'],
    agent: 'codex', config: defaultConfigFor('codex'), executionPolicy: null, expiresAt: null, webhookUrl: null })
  h.db.update(conversations).set({ projectId: 'p', workspaceId: null }).run()
  h.db.update(conversations).set({ createdByTokenId: row.id, originLabel: row.label }).where(eq(conversations.id, 'remote')).run()
  h.db.update(conversations).set({ originLabel: 'MCP (stdio)' }).where(eq(conversations.id, 'stdio')).run()
  for (const id of ['manual', 'remote', 'stdio']) {
    await h.run(id, `start-${id}`)
    const ctx = h.runners.get(id)!.ctx
    if (id === 'manual') {
      assert.equal(ctx.autoPermission, undefined)
      continue
    }
    assert.match(ctx.projectOverview(ctx.config) ?? '', /no pending approval card/)
    assert.equal(ctx.autoPermission?.('sillage_builtin/list_worktrees')?.decision, 'allowed')
    assert.equal(ctx.autoPermission?.('Edit')?.decision, id === 'remote' ? 'allowed' : 'denied')
  }
})

for (const orderly of [false, true]) for (const profile of ['server', 'desktop'] as const) {
  test(`Stop survives a ${orderly ? 'shutdown' : 'crash'} on ${profile} until new work starts`, async (t) => {
    const cases = ['running', 'pending', 'terminating', 'answered', 'next', 'implicit', 'waiting']
    const h = await harness(t, Object.fromEntries(cases.map(id => [id, 'idle' as const])))
    h.db.update(conversations).set({ agentSessionId: 'native' }).run()
    for (const id of cases) await h.run(id, `initial-${id}`)

    // The CLI has the Stop but has not replied when the server goes away.
    const gate = deferred()
    h.interruptGates.set('pending', () => gate.promise)
    h.interruptGates.set('terminating', () => gate.promise)
    const pending = h.sessions.interrupt('pending')
    const terminating = h.sessions.terminate('terminating')
    assert.equal(h.runners.get('pending')!.interrupts, 1)
    assert.equal(h.runners.get('terminating')!.interrupts, 1)
    // A reply is not a turn end. A late start marker for the announced turn, or
    // a prompt expiring, must not make it look like the user started new work.
    await h.sessions.interrupt('answered')
    h.runners.get('answered')!.ctx.emit({ type: 'turn.started' })
    h.runners.get('answered')!.ctx.setStatus('running')
    h.runners.get('waiting')!.ctx.setStatus('awaiting_input')
    await h.sessions.interrupt('waiting')
    h.runners.get('waiting')!.ctx.setStatus('running')
    await h.sessions.interrupt('waiting')

    // A queued message and a CLI waking up on its own both start fresh turns.
    await h.sessions.sendMessage('next', 'second', 'again')
    await h.sessions.interrupt('next')
    h.runners.get('next')!.ctx.setStatus('idle')
    await until(() => h.runners.get('next')!.sends.length === 2 && !h.deliveries.has('next'))
    await h.sessions.interrupt('implicit')
    h.runners.get('implicit')!.ctx.setStatus('idle')
    h.runners.get('implicit')!.ctx.setStatus('running')

    if (orderly) await h.sessions.stopAll()
    const restarted = h.restart()
    const service = new RestartResumeService(h.db, h.log, restarted, { listsChanged() {} }, instanceCapabilities(profile), { crashed: !orderly, crashLoop: false })
    t.after(() => service.stop())
    service.start()
    gate.resolve()
    await Promise.all([pending, terminating])
    const entries = service.list('user')
    assert.deepEqual(entries.map(row => row.conversationId).sort(), ['implicit', 'next', 'running'])
    assert.ok(entries.every(row => row.status === (profile === 'server' ? 'scheduled' : 'offered')))
  })
}

test('restart recovery interrupts open turns, closes what they left open, and spares idle conversations', async (t) => {
  const h = await harness(t, { run: 'running', wait: 'awaiting_input', bg: 'idle', calm: 'idle' })
  const task = { id: 'dev-server', kind: 'shell', description: 'npm run dev' }
  h.log.append('run', { type: 'message.queued', queueId: 'q1', text: 'later', attachmentCount: 0 })
  h.log.append('run', { type: 'background.updated', tasks: [task] })
  h.log.append('wait', { type: 'permission.requested', requestId: 'p1', toolName: 'Bash', input: { command: 'ls' }, suggestions: [] })
  h.log.append('bg', { type: 'background.updated', tasks: [task] })
  h.db.update(conversations).set({ backgroundCount: 1 }).where(eq(conversations.id, 'bg')).run()

  assert.deepEqual(h.sessions.recoverInterrupted().sort(), ['run', 'wait'])

  for (const id of ['run', 'wait']) {
    assert.equal(h.row(id).status, 'interrupted')
    assert.equal(h.types(id).at(-1), 'session.ended')
    assert.ok(h.events(id).some((event) => event.type === 'error' && event.code === 'daemon_restarted'))
  }
  assert.ok(h.events('run').some((event) => event.type === 'message.dequeued' && event.queueId === 'q1' && event.reason === 'expired'))
  assert.ok(h.events('run').some((event) => event.type === 'task.completed' && event.taskId === 'dev-server'))
  assert.ok(h.events('wait').some((event) => event.type === 'permission.resolved' && event.decision === 'expired'))

  // The dev server died with the daemon, but its conversation was not interrupted mid-turn.
  assert.equal(h.row('bg').status, 'idle')
  assert.ok(h.events('bg').some((event) => event.type === 'task.completed' && event.taskId === 'dev-server'))
  assert.equal(h.types('bg').includes('error'), false)
  assert.equal(h.row('bg').backgroundCount, 0)
  assert.deepEqual(h.types('calm'), [])

  // Run again, as the next start would: nothing is closed twice.
  const before = h.types('run').length
  assert.deepEqual(h.sessions.recoverInterrupted(), [])
  assert.equal(h.types('run').length, before)
})

test('an idle conversation can dismiss its own journal-only queue entry after an upgrade', async (t) => {
  const h = await harness(t, { source: 'idle', other: 'idle' })
  h.log.append('source', { type: 'message.queued', queueId: 'legacy', text: 'edit me', attachmentCount: 0 })
  const restarted = h.restart()

  assert.equal(restarted.cancelQueued('other', 'legacy'), false)
  assert.equal(restarted.cancelQueued('source', 'unknown'), false)
  assert.deepEqual(h.log.openQueuedMessages('source'), ['legacy'])

  assert.equal(restarted.cancelQueued('source', 'legacy'), true)
  assert.equal(restarted.cancelQueued('source', 'legacy'), false)
  assert.deepEqual(h.events('source'), [
    { type: 'message.queued', queueId: 'legacy', text: 'edit me', attachmentCount: 0 },
    { type: 'message.dequeued', queueId: 'legacy', reason: 'cancelled' },
  ])
  assert.deepEqual(h.events('other'), [])
  assert.equal(h.runners.size, 0)
})

test('a resent client message id is delivered once, and a failed cold start keeps the accepted message for explicit retry', async (t) => {
  const h = await harness(t, { c: 'idle', f: 'idle' })
  await h.sessions.sendMessage('c', 'm1', 'hello')
  await h.sessions.sendMessage('c', 'm1', 'hello')
  await until(() => !h.deliveries.has('c'))
  assert.deepEqual(h.runners.get('c')!.sends, ['hello'])
  assert.equal(h.events('c').filter((event) => event.type === 'message.completed' && event.role === 'user').length, 1)
  assert.equal(h.types('c').includes('message.queued'), false, 'a duplicate is dropped, not queued')

  // The user received an acceptance before the CLI failed. Retrying the POST returns its receipt.
  h.starts.set('f', async () => { throw new Error('spawn ENOENT') })
  await h.run('f', 'm1')
  assert.ok(h.events('f').some((event) => event.type === 'error' && event.code === 'send_failed'))
  assert.equal(h.events('f').at(-1)?.type, 'turn.completed', 'the turn opened for the message is closed, or the thread shows it running forever')
  assert.equal(h.row('f').status, 'idle')
  h.starts.delete('f')
  await h.run('f', 'm1')
  assert.deepEqual(h.runners.get('f')!.sends, [])
  const held = h.events('f').find((e) => e.type === 'message.queued' && e.recovery === 'held')
  assert.ok(held?.type === 'message.queued')
  assert.equal(h.sessions.resumeQueued('f', held.queueId, h.recoveryToken('f', held.queueId)), true)
  await until(() => !h.deliveries.has('f'))
  assert.deepEqual(h.runners.get('f')!.sends, ['work'])
  assert.equal(h.events('f').filter((e) => e.type === 'message.completed' && e.role === 'user').length, 1)
})

test('a restart preserves unsent input and its attachment, and an acknowledged message is never sent twice', async (t) => {
  const h = await harness(t, { c: 'idle' })
  await h.run('c', 'first', 'active turn')
  const file = { id: 'upload', filename: 'report.txt', path: join(h.workspace.path, 'report.txt'), mimeType: 'text/plain', sizeBytes: 15, inlineImage: false }
  h.db.insert(attachments).values({ ...file, userId: 'user', storagePath: file.path, createdAt: 1 }).run()
  await h.sessions.sendMessage('c', 'follow', 'check report', [file], ['.'], ['review'])
  await h.sessions.sendMessage('c', 'last', 'last message')
  await h.sessions.stopAll()
  const restarted = h.restart()
  const rows = h.db.select().from(messageDeliveries).orderBy(messageDeliveries.position).all()
  assert.deepEqual(rows.map((row) => row.state), ['done', 'held', 'held'])
  assert.equal(restarted.canWake('c'), false, 'a PR watch must leave held messages to their owner')
  assert.equal(rows[0]!.payload, null)
  assert.equal(h.db.select().from(attachments).get()!.conversationId, 'c')
  assert.deepEqual(h.events('c').filter(e => e.type === 'message.queued' && e.recovery === 'held').map(e => 'queueId' in e && e.queueId), rows.slice(1).map(row => row.queueId))

  await restarted.sendMessage('c', 'first', 'active turn')
  await restarted.sendMessage('c', 'follow', 'check report', [file], ['.'], ['review'])
  await assert.rejects(restarted.sendMessage('c', 'follow', 'different input'), /different message/)
  assert.equal(h.received.length, 1)
  assert.equal(restarted.resumeQueued('c', rows[1]!.queueId, h.recoveryToken('c', rows[1]!.queueId)), true)
  assert.equal(restarted.resumeQueued('c', rows[1]!.queueId, h.recoveryToken('c', rows[1]!.queueId)), true)
  await until(() => h.received.length === 2)
  assert.equal(h.received[1]![0], 'check report')
  assert.deepEqual(h.received[1]![1], [file])
  assert.equal(h.received[1]![2][0]?.relativePath, '.')
  assert.deepEqual(h.received[1]![3], ['review'])
  h.runners.get('c')!.ctx.setStatus('idle')
  assert.equal(restarted.cancelQueued('c', rows[2]!.queueId), true)
  assert.equal(restarted.resumeQueued('c', rows[2]!.queueId, h.recoveryToken('c', rows[2]!.queueId)), false)
  assert.deepEqual(h.received.map(([text]) => text), ['active turn', 'check report'])
  await until(() => restarted.canWake('c'), 'completed and discarded deliveries release the watch')
})

test('interruption at the CLI boundary stays uncertain until the user explicitly sends again', async (t) => {
  const h = await harness(t, { c: 'idle' })
  const store = new MessageQueue(h.db, h.log)
  const input = { clientMessageId: 'timeout', text: 'once', attachments: [], mentions: [], skills: [] }
  const queueId = store.accept('c', input, 'preparing')
  store.handing('c', queueId)
  const restarted = h.restart()
  await restarted.sendMessage('c', 'timeout', 'once')
  restarted.recoverInterrupted()
  assert.equal(h.received.length, 0)
  assert.equal(h.events('c').filter(e => e.type === 'message.queued' && e.recovery === 'uncertain').length, 1)
  assert.equal(restarted.canWake('c'), false, 'an uncertain delivery still needs a decision')
  assert.equal(restarted.resumeQueued('c', queueId, h.recoveryToken('c', queueId)), true)
  await until(() => h.received.length === 1)
  await restarted.sendMessage('c', 'timeout', 'once')
  assert.deepEqual(h.received.map(([text]) => text), ['once'])
})

test('only the message on its way to the CLI says whether it was spoken', async (t) => {
  const h = await harness(t, { c: 'idle' })
  const store = new MessageQueue(h.db, h.log)
  const message = (clientMessageId: string, voice?: boolean) => ({ clientMessageId, text: clientMessageId, attachments: [], mentions: [], skills: [], ...(voice ? { voice } : {}) })
  const aloud = store.accept('c', message('spoken', true), 'preparing')
  assert.equal(store.spoken('c'), false, 'not handed over yet')
  store.handing('c', aloud)
  assert.equal(store.spoken('c'), true)
  store.finish('c', aloud, 'sent')
  const typed = store.accept('c', message('typed'), 'preparing')
  store.handing('c', typed)
  assert.equal(store.spoken('c'), false)
  store.finish('c', typed, 'sent')
  store.accept('c', message('steered', true), 'steering')
  assert.equal(store.spoken('c'), true)
})

test('a stale confirmation cannot resend an attempt that returned to uncertain', async (t) => {
  const h = await harness(t, { c: 'idle' })
  const store = new MessageQueue(h.db, h.log)
  const queueId = store.accept('c', { clientMessageId: 'message', text: 'once', attachments: [], mentions: [], skills: [] }, 'preparing')
  store.handing('c', queueId)
  store.fail('c', queueId)
  const firstToken = h.recoveryToken('c', queueId)
  assert.equal(store.resume('c', queueId, firstToken), 'released')
  store.take(store.next('c')!, 'preparing')
  store.handing('c', queueId)
  store.fail('c', queueId)
  const nextToken = h.recoveryToken('c', queueId)
  assert.notEqual(nextToken, firstToken)
  assert.throws(() => store.resume('c', queueId, firstToken), /new delivery confirmation/)
  assert.equal(store.get('c', queueId)!.state, 'uncertain')
  assert.equal(store.resume('c', queueId, nextToken), 'released')
})

test('a CLI dying between its start and the hand-over fails the send instead of leaving a turn no process closes', async (t) => {
  const h = await harness(t, { c: 'idle' })
  const gate = deferred()
  const manager = h.sessions as unknown as { openCheckpoint: (conversation: unknown) => Promise<void>; startingRunners: Map<string, unknown> }
  manager.openCheckpoint = () => gate.promise
  await h.sessions.sendMessage('c', 'm1', 'never sent')
  // Started, not starting: a stop during the start is another, already handled, path.
  await until(() => h.sessions.isWarm('c') && !manager.startingRunners.has('c'))

  // What a runner does when its stream throws: `error` makes the manager stop it.
  h.runners.get('c')!.ctx.setStatus('error')
  await until(() => !h.sessions.isWarm('c'))
  gate.resolve()
  await until(() => !h.deliveries.has('c'))

  assert.deepEqual(h.runners.get('c')!.sends, [])
  assert.ok(h.events('c').some((event) => event.type === 'error' && event.code === 'send_failed'))
  assert.equal(h.row('c').status, 'idle')
  assert.equal(h.events('c').at(-1)?.type, 'turn.completed', 'the thread no longer shows the turn running')
})

test('a missing working directory fails the send with a clear error before any CLI starts', async (t) => {
  const h = await harness(t, { c: 'idle' })
  await rm(h.workspace.path, { recursive: true, force: true })
  await h.run('c', 'm1')

  assert.equal(h.runners.has('c'), false)
  const failure = h.events('c').find((event) => event.type === 'error' && event.code === 'send_failed')
  assert.ok(failure?.type === 'error' && failure.message.includes(`${h.workspace.path} does not exist`))
  assert.equal(h.row('c').status, 'idle')
  assert.equal(h.events('c').at(-1)?.type, 'turn.completed', 'the thread no longer shows the turn running')
})

test('a message sent during a turn waits for its end, then leaves alone', async (t) => {
  const h = await harness(t, { c: 'idle' })
  await h.run('c', 'a', 'first')
  await h.sessions.sendMessage('c', 'b', 'second')
  await h.sessions.sendMessage('c', 'c', 'third')
  assert.deepEqual(h.runners.get('c')!.sends, ['first'])
  assert.equal(h.types('c').filter((type) => type === 'message.queued').length, 2)

  h.runners.get('c')!.ctx.setStatus('idle')
  await until(() => h.runners.get('c')!.sends.length === 2)
  assert.deepEqual(h.runners.get('c')!.sends, ['first', 'second'], 'one queued message per turn')
  h.runners.get('c')!.ctx.setStatus('idle')
  await until(() => h.runners.get('c')!.sends.length === 3)
})

test('a queued steer refused after turn end resumes delivery in its original position', async (t) => {
  const h = await harness(t, { c: 'idle' })
  await h.run('c', 'first', 'active')
  await h.sessions.sendMessage('c', 'second', 'next')
  await h.sessions.sendMessage('c', 'third', 'last')
  const queued = h.events('c').find(e => e.type === 'message.queued')
  assert.ok(queued?.type === 'message.queued')
  const gate = deferred()
  h.steerReplies.set('c', async () => { await gate.promise; return false })
  const steering = h.sessions.steerQueued('c', queued.queueId)
  h.runners.get('c')!.ctx.setStatus('idle')
  assert.deepEqual(h.received.map(([text]) => text), ['active'])
  gate.resolve()
  assert.equal(await steering, 'unavailable')
  await until(() => !h.deliveries.has('c'))
  assert.deepEqual(h.received.map(([text]) => text), ['active', 'next'])
  h.runners.get('c')!.ctx.setStatus('idle')
  await until(() => !h.deliveries.has('c'))
  assert.deepEqual(h.received.map(([text]) => text), ['active', 'next', 'last'])
})

test('Stop during a cold start closes the turn at once and the message never reaches the CLI', async (t) => {
  const h = await harness(t, { c: 'idle' })
  const gate = deferred()
  h.starts.set('c', () => gate.promise)
  await h.sessions.sendMessage('c', 'm1', 'never sent')
  await until(() => h.runners.has('c'))

  await h.sessions.interrupt('c')
  assert.equal(h.row('c').status, 'idle', 'Stop takes effect before the CLI is up')
  assert.ok(h.events('c').some((event) => event.type === 'turn.completed' && event.stopReason === 'interrupted'))
  // Written after Stop while the start still runs: it waits, then goes once the start is over.
  await h.sessions.sendMessage('c', 'm2', 'after stop')
  assert.ok(h.types('c').includes('message.queued'))

  gate.resolve()
  await until(() => h.runners.get('c')!.sends.length === 1)
  assert.deepEqual(h.runners.get('c')!.sends, ['after stop'])
  assert.equal(h.runners.get('c')!.interrupts, 0, 'no turn existed to interrupt')
  assert.equal(h.sessions.activeCount(), 1, 'the CLI stays warm for the next message')
})

test('shutdown never reopens a stopped turn while a start or a steer is still pending', async (t) => {
  const h = await harness(t, { cold: 'idle', warm: 'idle' })
  h.db.update(conversations).set({ agentSessionId: 'native' }).run()
  const gate = deferred()
  h.starts.set('cold', () => gate.promise)
  await h.sessions.sendMessage('cold', 'c1', 'never sent')
  await until(() => h.runners.has('cold'))
  await h.sessions.interrupt('cold')

  await h.run('warm', 'w1')
  h.steerReplies.set('warm', async () => { await gate.promise; return false })
  const steer = h.sessions.steer('warm', 'w2', 'still waiting')
  await h.sessions.interrupt('warm')
  h.runners.get('warm')!.ctx.setStatus('idle')

  const stopping = h.sessions.stopAll()
  gate.resolve()
  await Promise.all([steer, stopping])
  await until(() => !h.deliveries.has('cold'))
  for (const id of ['cold', 'warm']) {
    assert.equal(h.row(id).status, 'idle', id)
    assert.ok(!h.events(id).some((event) => event.type === 'error' && event.code === 'daemon_restarted'), id)
  }
  assert.equal(h.sessions.activeCount(), 0)
})

test('shutdown during a cold start closes the turn and stops the CLI instead of handing it the message', async (t) => {
  const h = await harness(t, { c: 'idle' })
  const gate = deferred()
  h.starts.set('c', () => gate.promise)
  await h.sessions.sendMessage('c', 'm1', 'never sent')
  await until(() => h.runners.has('c'))

  const stopping = h.sessions.stopAll()
  gate.resolve()
  await stopping
  await until(() => !h.deliveries.has('c'))
  assert.equal(h.row('c').status, 'interrupted')
  assert.deepEqual(h.runners.get('c')!.sends, [])
  assert.equal(h.sessions.activeCount(), 0)
  assert.equal(h.types('c').filter((type) => type === 'session.ended').length, 1)
})

test('terminate stops a running turn and its CLI, and expires what was queued', async (t) => {
  const h = await harness(t, { c: 'idle' })
  await h.run('c', 'a')
  await h.sessions.sendMessage('c', 'b', 'queued')
  await h.sessions.terminate('c')
  const fake = h.runners.get('c')!
  assert.equal(fake.interrupts, 1)
  assert.equal(fake.stops, 1)
  assert.equal(h.sessions.activeCount(), 0)
  assert.equal(h.row('c').status, 'interrupted')
  assert.ok(h.events('c').some((event) => event.type === 'message.dequeued' && event.reason === 'expired'))
  // Like the fake, the real runners journal no end for the turn `stop()` cuts (checked on each
  // fixture for card 329): terminate closes it.
  assert.equal(h.log.turnShownOpen('c'), false, 'the thread no longer shows the turn running')
})

test('a cold start says running once: what its CLI reports before taking the message does not take it back', async (t) => {
  const h = await harness(t, { cold: 'idle' })
  const said: string[] = []
  const { events } = h.sessions as unknown as { events: { status: (update: { conversationId: string; status: string }) => void } }
  const status = events.status.bind(events)
  events.status = (update) => { said.push(update.status); status(update) }
  h.sendGates.set('cold', async () => {
    h.runners.get('cold')!.ctx.emit({ type: 'background.updated', tasks: [] })
    h.runners.get('cold')!.ctx.emit({ type: 'loops.updated', loops: [] })
  })
  await h.run('cold', 'a')
  assert.deepEqual([...new Set(said)], ['running'])
  h.runners.get('cold')!.ctx.setStatus('idle')
  assert.equal(said.at(-1), 'idle', 'the end of the turn is still said')
})

test('the idle reaper stops quiet CLIs and spares turns and background work', async (t) => {
  // 30 ms of inactivity.
  const h = await harness(t, { quiet: 'idle', busy: 'idle', bg: 'idle' }, { idleMin: 0.0005 })
  for (const id of ['quiet', 'busy', 'bg']) await h.run(id, `m-${id}`)
  h.runners.get('quiet')!.ctx.setStatus('idle')
  h.runners.get('bg')!.ctx.emit({ type: 'background.updated', tasks: [{ id: 'dev', kind: 'shell', description: 'npm run dev' }] })
  h.runners.get('bg')!.ctx.setStatus('idle')

  await until(() => !h.sessions.isWarm('quiet'), 'the quiet CLI is reaped')
  await new Promise((resolve) => setTimeout(resolve, 80))
  assert.equal(h.sessions.isWarm('busy'), true, 'a turn in progress keeps its CLI')
  assert.equal(h.sessions.isWarm('bg'), true, 'a dev server keeps its CLI')
})

test('at the session limit the oldest quiet CLI without detached work makes room, and busy ones never do', async (t) => {
  const h = await harness(t, { old: 'idle', recent: 'idle', next: 'idle', last: 'idle' }, { limit: 2 })
  await h.run('old', 'a')
  h.runners.get('old')!.ctx.emit({ type: 'background.updated', tasks: [{ id: 'dev', kind: 'shell', description: 'npm run dev' }] })
  h.runners.get('old')!.ctx.setStatus('idle')
  await new Promise((resolve) => setTimeout(resolve, 5))
  await h.run('recent', 'b')
  h.runners.get('recent')!.ctx.setStatus('idle')

  await h.run('next', 'c')
  assert.equal(h.sessions.isWarm('old'), true, 'the older CLI hosts a dev server: the other one goes first')
  assert.equal(h.sessions.isWarm('recent'), false)
  assert.equal(h.sessions.isWarm('next'), true)

  // Everyone is working now: refuse rather than cut a turn.
  await h.sessions.sendMessage('old', 'd', 'more')
  await until(() => !h.deliveries.has('old'))
  await h.run('last', 'e')
  assert.ok(h.events('last').some((event) => event.type === 'error' && event.code === 'send_failed'))
  assert.equal(h.sessions.isWarm('old') && h.sessions.isWarm('next'), true)
})

test('transcript resync never stops a quiet CLI that still hosts background work', async (t) => {
  const h = await harness(t, { build: 'idle' })
  await h.run('build', 'a')
  h.runners.get('build')!.ctx.emit({ type: 'background.updated', tasks: [{ id: 'stage', kind: 'local_bash', description: 'release build' }] })
  h.runners.get('build')!.ctx.setStatus('idle')

  // Between turns the CLI looks idle, but stopping it would kill the build it carries.
  assert.equal(await h.sessions.releaseRunner('build'), false)
  assert.equal(h.sessions.isWarm('build'), true)
  assert.equal(h.runners.get('build')!.stops, 0)

  h.runners.get('build')!.ctx.emit({ type: 'background.updated', tasks: [] })
  assert.equal(await h.sessions.releaseRunner('build'), true)
  assert.equal(h.sessions.isWarm('build'), false)
})

test('evicting a CLI with background work at the session limit says so in its thread', async (t) => {
  const h = await harness(t, { old: 'idle', next: 'idle' }, { limit: 1 })
  await h.run('old', 'a')
  h.runners.get('old')!.ctx.emit({ type: 'background.updated', tasks: [{ id: 'dev', kind: 'shell', description: 'npm run dev' }] })
  h.runners.get('old')!.ctx.setStatus('idle')

  await h.run('next', 'b')
  assert.equal(h.sessions.isWarm('old'), false)
  const tail = h.events('old').slice(-3)
  assert.equal(tail[0]?.type, 'task.completed')
  assert.deepEqual(tail.at(-1), {
    type: 'agent.notice',
    code: 'detached_work_evicted',
    message: 'The concurrent session limit (1) was reached: Sillage stopped this CLI and its background tasks.',
    level: 'warning',
    details: { limit: 1 },
  })
})

test('Stop closes a turn left open when no CLI can answer it', async (t) => {
  const h = await harness(t, { orphan: 'running', dying: 'idle' })
  // A turn whose CLI went away without closing it.
  h.log.append('orphan', { type: 'turn.started' })
  await h.sessions.interrupt('orphan')
  assert.equal(h.events('orphan').at(-1)?.type, 'turn.completed')
  assert.equal(h.row('orphan').status, 'idle')

  // A live runner whose CLI has died: its interrupt rejects, Stop still ends the turn.
  await h.run('dying', 'm1')
  h.dead.add('dying')
  await h.sessions.interrupt('dying')
  assert.equal(h.runners.get('dying')!.interrupts, 1)
  assert.ok(h.events('dying').some((event) => event.type === 'turn.completed' && event.stopReason === 'interrupted'))
  assert.equal(h.row('dying').status, 'idle')
  assert.equal(h.sessions.activeCount(), 0, 'the dead runner no longer holds a slot')
})

test('a shutdown right after a Stop its CLI had not confirmed leaves no turn in progress', async (t) => {
  const h = await harness(t, { c: 'idle' })
  await h.run('c', 'm1')
  // As a runner does when a Stop finds no turn of its own open (Claude did it on every Stop until
  // card 329): idle, while the turn `announce` journaled is still open.
  await h.sessions.interrupt('c')
  h.runners.get('c')!.ctx.setStatus('idle')
  assert.equal(h.events('c').some((event) => event.type === 'turn.completed'), false)

  await h.sessions.stopAll()
  // Stopped, the CLI journals nothing more, and the conversation is not among those the next
  // daemon reports as interrupted: it is idle.
  assert.deepEqual(h.restart().recoverInterrupted(), [])
  const last = h.events('c').findLast((event) => event.type === 'turn.started' || event.type === 'turn.completed' || event.type === 'session.ended')
  assert.ok(last?.type === 'turn.completed' && last.stopReason === 'interrupted')
  assert.equal(h.row('c').status, 'idle')
})

test('a daemon killed after a Stop its CLI had not confirmed leaves no turn in progress', async (t) => {
  const h = await harness(t, { c: 'idle' })
  await h.run('c', 'm1')
  // As a runner does when a Stop finds no turn of its own open (Claude did it on every Stop until
  // card 329): idle, while the turn `announce` journaled is still open.
  await h.sessions.interrupt('c')
  h.runners.get('c')!.ctx.setStatus('idle')
  assert.equal(h.events('c').some((event) => event.type === 'turn.completed'), false)

  // No shutdown: the next daemon finds an idle conversation whose journal still has its turn open.
  assert.deepEqual(h.restart().recoverInterrupted(), [])
  const last = h.events('c').findLast((event) => event.type === 'turn.started' || event.type === 'turn.completed' || event.type === 'session.ended')
  assert.ok(last?.type === 'turn.completed' && last.stopReason === 'interrupted')
  assert.equal(h.row('c').status, 'idle')
})

test('startup closes every turn a thread still shows in progress, whatever the conversation status, and only those', async (t) => {
  const h = await harness(t, { idle: 'idle', stopped: 'interrupted', failed: 'error', spoke: 'idle', calm: 'idle' })
  const usage = { costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }
  for (const id of ['idle', 'stopped', 'failed']) h.log.append(id, { type: 'turn.started' })
  // A resumed session's output opens a turn in the thread without any marker.
  h.log.append('spoke', { type: 'turn.started' })
  h.log.append('spoke', { type: 'turn.completed', stopReason: 'end_turn', ...usage })
  h.log.append('spoke', { type: 'message.delta', messageId: 'a1', text: 'still here', parentToolCallId: null })
  h.log.append('calm', { type: 'turn.started' })
  h.log.append('calm', { type: 'turn.completed', stopReason: 'end_turn', ...usage })

  assert.deepEqual(h.restart().recoverInterrupted(), [], 'none of them was running: nothing to report as interrupted')
  for (const id of ['idle', 'stopped', 'failed', 'spoke']) {
    const last = h.events(id).at(-1)
    assert.ok(last?.type === 'turn.completed' && last.stopReason === 'interrupted', `${id} still shows its turn in progress`)
  }
  assert.deepEqual(h.types('calm'), ['turn.started', 'turn.completed'])
  assert.deepEqual(['idle', 'stopped', 'failed', 'spoke', 'calm'].map((id) => h.row(id).status), ['idle', 'interrupted', 'error', 'idle', 'idle'])

  const written = ['idle', 'stopped', 'failed', 'spoke', 'calm'].map((id) => h.events(id).length)
  h.restart().recoverInterrupted()
  assert.deepEqual(['idle', 'stopped', 'failed', 'spoke', 'calm'].map((id) => h.events(id).length), written, 'a second startup has nothing left to close')
})

test('a configuration restart cannot replace a runner with an unconfirmed exit', async (t) => {
  const h = await harness(t, { c: 'idle' })
  const { pool } = h.sessions as unknown as { pool: RunnerPool }
  const original = await pool.ensure(h.row('c'))
  const gate = deferred()
  let allowExit = false
  Object.assign(original, {
    requiresConfirmedExit: true,
    async stop() {
      await gate.promise
      if (!allowExit) throw new RunnerExitTimeout('still closing')
    },
  })
  const restart = h.sessions.reloadConfig('c')
  await until(() => Boolean(pool.runners.get('c')?.closing))
  const concurrentSend = pool.ensure(h.row('c'))
  gate.resolve()
  await Promise.all([
    assert.rejects(restart, RunnerExitTimeout),
    assert.rejects(concurrentSend, RunnerExitTimeout),
  ])
  await assert.rejects(pool.ensure(h.row('c')), RunnerExitTimeout)
  await assert.rejects(h.sessions.prepareCliUpdate('codex'), RunnerExitTimeout)
  assert.equal(pool.runners.get('c')?.runner, original)
  allowExit = true
  assert.notEqual(await pool.ensure(h.row('c')), original)
})

// A CLI that never answers (card:250): its start, the acknowledgement of a message it has, or a
// steer never settle. Each used to keep the conversation delivering for good, every later message
// queued behind it. The deadline ends the wait; the answer that may still come later changes nothing.

test('a CLI start that never ends passes its deadline: the message is held, the CLI stopped, and the queue leaves on a fresh one', async (t) => {
  const h = await harness(t, { c: 'idle' }, { handOverMs: 150 })
  const late = deferred()
  h.starts.set('c', () => late.promise)
  await h.sessions.sendMessage('c', 'm1', 'first')
  await until(() => h.runners.has('c'))
  const stuck = h.runners.get('c')!
  h.starts.delete('c')
  await h.sessions.sendMessage('c', 'm2', 'second')
  assert.equal(h.delivery('c', 'm2'), 'queued', 'a message sent meanwhile waits behind the hand-over')

  await until(() => h.runners.get('c') !== stuck && h.runners.get('c')!.sends.length === 1, 'the deadline frees the conversation')
  assert.equal(h.delivery('c', 'm1'), 'held', 'the CLI never had it: resuming it is safe')
  assert.ok(h.events('c').some((event) => event.type === 'error' && event.code === 'delivery_timeout'))
  assert.equal(stuck.stops, 1, 'the silent CLI is stopped')
  assert.deepEqual(h.runners.get('c')!.sends, ['second'])

  // The start answers at last: its runner is stopped and nothing else moves.
  late.resolve()
  await until(() => stuck.stops === 2)
  assert.equal(h.delivery('c', 'm1'), 'held')
  assert.equal(h.delivery('c', 'm2'), 'done')
  assert.equal(h.sessions.isWarm('c'), true)
  assert.equal(h.row('c').status, 'running')
})

test('a hand-over the CLI never acknowledges passes its deadline: the message is uncertain, the CLI stopped, and a late answer changes nothing', async (t) => {
  const h = await harness(t, { c: 'idle' }, { handOverMs: 150 })
  const late = deferred()
  h.sendGates.set('c', () => late.promise)
  await h.sessions.sendMessage('c', 'm1', 'first')
  await until(() => h.runners.get('c')?.sends.length === 1)
  const stuck = h.runners.get('c')!
  h.sendGates.delete('c')
  // Stop reaches a CLI that says nothing: the hand-over still waits.
  await h.sessions.interrupt('c')
  await h.sessions.sendMessage('c', 'm2', 'second')
  assert.equal(h.delivery('c', 'm2'), 'queued')

  await until(() => h.runners.get('c') !== stuck && h.runners.get('c')!.sends.length === 1, 'the deadline frees the conversation')
  assert.equal(h.delivery('c', 'm1'), 'uncertain', 'the CLI may have it: resending asks first')
  assert.ok(h.events('c').some((event) => event.type === 'error' && event.code === 'delivery_timeout'))
  assert.equal(stuck.stops, 1)
  assert.deepEqual(h.runners.get('c')!.sends, ['second'])

  late.resolve()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(h.delivery('c', 'm1'), 'uncertain', 'the late acknowledgement does not make it delivered')
  assert.equal(h.delivery('c', 'm2'), 'done')
  assert.equal(h.row('c').status, 'running', 'the turn of the next message is not disturbed')
  assert.equal(h.events('c').filter((event) => event.type === 'turn.started').length, 2)
  assert.equal(h.events('c').filter((event) => event.type === 'turn.completed').length, 1)
})

test('a steer the CLI never acknowledges passes its deadline: the message is uncertain and the turn goes on', async (t) => {
  const h = await harness(t, { c: 'idle' }, { steerMs: 150 })
  await h.run('c', 'm1', 'first')
  const late = deferred()
  h.steerReplies.set('c', async () => { await late.promise; return true })
  const steering = h.sessions.steer('c', 's1', 'steer')
  await h.sessions.sendMessage('c', 'm2', 'next')
  assert.equal(h.delivery('c', 'm2'), 'queued')

  // Polled: the deadline's timer does not keep the process alive on its own.
  let failure: { code?: string } | undefined
  steering.catch((err: { code?: string }) => { failure = err })
  await until(() => failure !== undefined, 'the deadline ends the steer')
  assert.equal(failure!.code, 'steer_timeout')
  assert.equal(h.delivery('c', 's1'), 'uncertain')
  assert.equal(h.sessions.isWarm('c'), true, 'a turn may still run: the CLI is not stopped over a steer')
  assert.equal(h.runners.get('c')!.stops, 0)

  // The turn ends as usual and sends what waited behind the steer.
  h.runners.get('c')!.ctx.setStatus('idle')
  await until(() => h.runners.get('c')!.sends.length === 2)
  assert.deepEqual(h.runners.get('c')!.sends, ['first', 'next'])
  late.resolve()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(h.delivery('c', 's1'), 'uncertain', 'the late acknowledgement does not make it delivered')
})

test('a forced stop frees a conversation whose CLI never answers at once, without waiting for the deadline', async (t) => {
  for (const hang of ['start', 'send', 'steer'] as const) {
    await t.test(`${hang} never settles`, async (t) => {
      const h = await harness(t, { c: 'idle' })
      const never = () => new Promise<never>(() => {})
      if (hang === 'steer') {
        await h.run('c', 'm1', 'first')
        h.steerReplies.set('c', never)
        void h.sessions.steer('c', 's1', 'steer').catch(() => undefined)
      } else {
        if (hang === 'start') h.starts.set('c', never)
        else h.sendGates.set('c', never)
        await h.sessions.sendMessage('c', 'm1', 'first')
        await until(() => (hang === 'start' ? h.runners.has('c') : h.runners.get('c')?.sends.length === 1))
      }
      const stuck = h.runners.get('c')!
      h.starts.delete('c')
      h.sendGates.delete('c')

      await h.sessions.terminate('c')
      await until(() => !h.deliveries.has('c') && (h.sessions as unknown as { phase(id: string): string }).phase('c') === 'cold', 'the conversation is free')
      assert.equal(h.row('c').status, 'interrupted')
      if (hang === 'send') assert.equal(h.delivery('c', 'm1'), 'uncertain')
      if (hang === 'steer') assert.equal(h.delivery('c', 's1'), 'uncertain')

      await h.run('c', 'm2', 'second')
      assert.notEqual(h.runners.get('c'), stuck)
      assert.deepEqual(h.runners.get('c')!.sends, ['second'])
      assert.equal(h.delivery('c', 'm2'), 'done')
    })
  }
})

test('a runner\'s usage reaches the row once, through the journal write', async (t) => {
  const h = await harness(t, { c: 'idle' })
  await h.run('c', 'm-1')
  const { ctx } = h.runners.get('c')!
  ctx.emit({ type: 'session.started', agent: 'codex', agentSessionId: 's', model: 'gpt-6', cwd: '/', tools: [] })
  ctx.emit({ type: 'usage.updated', costUsd: 0, inputTokens: 0, outputTokens: 0, context: { usedTokens: 900, maxTokens: 400_000, ratio: 0.002 } })
  ctx.emit({ type: 'usage.consumed', model: 'gpt-6-mini', costUsd: 0.5, inputTokens: 4, outputTokens: 2, cacheCreationTokens: 0, cacheReadTokens: 0 })
  ctx.emit({ type: 'turn.completed', stopReason: 'completed', outcome: 'completed', costUsd: 1.5, inputTokens: 40, outputTokens: 20, cacheCreationTokens: 0, cacheReadTokens: 0 })
  const row = h.row('c')
  assert.deepEqual({ model: row.model, context: row.contextUsedTokens, cost: row.costUsd, input: row.inputTokens, output: row.outputTokens, turns: row.turnCount },
    { model: 'gpt-6', context: 900, cost: 2, input: 44, output: 22, turns: 1 })
})
