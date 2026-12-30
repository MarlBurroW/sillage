import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test, type TestContext } from 'node:test'
import { eq } from 'drizzle-orm'
import Fastify from 'fastify'
import type { WebSocket } from 'ws'
import { conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { CATCHUP_THRESHOLD, HEARTBEAT_INTERVAL_MS, type ServerMessage, type SillageEvent } from '@sillage/protocol'
import { EventLog } from '../src/events/event-log.js'
import { registerWebSocketHub } from '../src/ws/hub.js'
import { PresencePort } from '../src/notifications/presence.js'
import { LAG_HIGH_WATER, REPLAY_BYTES } from '../src/ws/backpressure.js'
import type { AppContext } from '../src/http/context.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import { AppEvents } from '../src/events/app-events.js'

/** A quarter-mebibyte message: a few of them fill the high water mark. */
const FRAME_TEXT_BYTES = 256 * 1024
const bigMessage = (id: string, bytes = FRAME_TEXT_BYTES): SillageEvent => ({
  type: 'message.completed', messageId: id, role: 'assistant', parentToolCallId: null,
  blocks: [{ type: 'text', text: 'x'.repeat(bytes) }],
})
/** Projected for `bodies: 1` subscribers: its output becomes a reference. */
const toolResult: SillageEvent = { type: 'tool.completed', toolCallId: 'tool', output: { text: 'é'.repeat(100_000) }, isError: false, durationMs: 1 }

async function server(t: TestContext, options: { mockHeartbeat?: boolean } = {}) {
  const { db, sqlite } = openDatabase(':memory:')
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', ownerId: 'owner', name: 'p', workspacePath: '/tmp', visibility: 'private', createdAt: 1 }).run()
  db.insert(conversations).values({ id: 'c', projectId: 'p', userId: 'owner', title: 'c', agent: 'claude', config: '{}', status: 'idle', createdAt: 1, updatedAt: 1 }).run()
  const log = new EventLog(db)
  const ctx = { db, config: { paths: { data: '/tmp' } } } as AppContext

  // Only the hub's heartbeat runs on an interval: the test moves it by hand.
  if (options.mockHeartbeat) t.mock.timers.enable({ apis: ['setInterval'] })
  const app = Fastify()
  app.addHook('onRequest', async (request) => {
    const id = request.headers['x-user']
    if (typeof id === 'string') request.user = db.select().from(users).where(eq(users.id, id)).get()
  })
  const sessions = { warmConversationIds: () => [], isWarm: () => false, backgroundCount: () => 0, loopCount: () => 0, appliedConfig: () => null } as unknown as SessionManager
  await registerWebSocketHub(app, ctx, { events: new AppEvents(), log, sessions, presence: new PresencePort() })
  await app.ready()
  t.after(async () => { for (const socket of app.websocketServer.clients) socket.terminate(); await app.close() })

  /** A tab following `c` from `afterSeq`, with the server end of its socket. */
  const follow = async (afterSeq: number, light = true) => {
    const received: ServerMessage[] = []
    const before = new Set(app.websocketServer.clients)
    const client = await app.injectWS('/api/ws', { headers: { 'x-user': 'owner' } }, {
      onInit: (ws) => ws.on('message', (raw) => received.push(JSON.parse(raw.toString()) as ServerMessage)),
    })
    t.after(() => client.terminate())
    const peer = [...app.websocketServer.clients].find((socket) => !before.has(socket))!
    client.send(JSON.stringify({ t: 'subscribe', conversationId: 'c', afterSeq, ...(light ? { bodies: 1 } : {}) }))
    await waitFor(() => received.some((message) => message.t === 'status'))
    return { client, peer, received }
  }

  return { log, follow }
}

async function waitFor(condition: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition not met in time')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50))
const events = (messages: ServerMessage[]) => messages.flatMap((message) => (message.t === 'event' ? [message.seq] : []))
const catchups = (messages: ServerMessage[]) => messages.filter((message) => message.t === 'catchup')

/** Pins what the server believes is queued on a socket, for cases a real stream cannot hold still. */
function fakeQueue(socket: WebSocket, bytes: number) {
  const queue = { bytes }
  Object.defineProperty(socket, 'bufferedAmount', { configurable: true, get: () => queue.bytes })
  return queue
}

test('a reader that stops reading gets a catchup instead of a growing send queue', async (t) => {
  const { log, follow } = await server(t)
  const { client, peer, received } = await follow(0)

  client.pause()
  const appended = Array.from({ length: 16 }, (_, index) => log.append('c', bigMessage(`m${index}`)).seq)
  // Sixteen quarter-mebibyte frames would queue 4 MiB; withheld events stop it one frame past
  // the mark. Read at once: the paused stream still takes in a little afterwards.
  assert.ok(peer.bufferedAmount < LAG_HIGH_WATER + 2 * FRAME_TEXT_BYTES, `queued ${peer.bufferedAmount} bytes`)

  client.resume()
  await waitFor(() => catchups(received).length > 0)
  const delivered = events(received)
  const last = appended.at(-1)!
  assert.ok(delivered.length > 0 && delivered.length < appended.length)
  assert.deepEqual(delivered, appended.slice(0, delivered.length), 'what was sent arrives in order, without holes')
  assert.deepEqual(catchups(received), [{ t: 'catchup', conversationId: 'c', fromSeq: delivered.at(-1), toSeq: last }])

  // Drained: live delivery resumes after the catchup.
  const next = log.append('c', toolResult).seq
  await waitFor(() => events(received).includes(next))
})

test('a long replay reads no bodies and reports the full gap, right up to the exact row limit', async (t) => {
  const { log, follow } = await server(t)
  const count = CATCHUP_THRESHOLD + 7
  log.appendBatch('c', Array.from({ length: count }, () => ({ ts: 1, event: { type: 'turn.started' } as const })))
  const project = t.mock.method(log, 'readWithBodies')
  const stored = t.mock.method(log, 'read')
  for (const light of [true, false]) {
    const { received } = await follow(1, light)
    assert.deepEqual(catchups(received), [{ t: 'catchup', conversationId: 'c', fromSeq: 1, toSeq: count }])
    assert.deepEqual(events(received), [])
  }
  assert.equal(project.mock.callCount(), 0)
  assert.equal(stored.mock.callCount(), 0)
  const { received } = await follow(count - CATCHUP_THRESHOLD)
  assert.equal(events(received).length, CATCHUP_THRESHOLD)
  assert.deepEqual(catchups(received), [])
})

test('a short but heavy replay skips decoding, even for one oversized message, and still follows live events', async (t) => {
  const { log, follow } = await server(t)
  for (let i = 0; i < 6; i++) log.append('c', bigMessage(String(i)))
  const read = t.mock.method(log, 'readWithBodies')
  const { received } = await follow(1)
  assert.equal(read.mock.callCount(), 0)
  assert.deepEqual(events(received), [])
  assert.deepEqual(catchups(received), [{ t: 'catchup', conversationId: 'c', fromSeq: 1, toSeq: 6 }])
  const next = log.append('c', { type: 'turn.started' }).seq
  await waitFor(() => events(received).includes(next))
  assert.deepEqual(events((await follow(4)).received), [5, 6, next])

  const huge = log.append('c', bigMessage('huge', 5 * FRAME_TEXT_BYTES)).seq
  const { received: single } = await follow(next)
  assert.deepEqual(catchups(single), [{ t: 'catchup', conversationId: 'c', fromSeq: next, toSeq: huge }])
  assert.deepEqual(events(single), [])
})

test('the replay estimate charges a tool reference on current tabs and the complete output on legacy tabs', async (t) => {
  const { log, follow } = await server(t)
  for (let i = 0; i < 8; i++) log.append('c', toolResult)
  const { received } = await follow(0)
  assert.equal(events(received).length, 8)
  assert.deepEqual(catchups(received), [])
  const { received: legacy } = await follow(0, false)
  assert.deepEqual(catchups(legacy), [{ t: 'catchup', conversationId: 'c', fromSeq: 0, toSeq: 8 }])
  assert.deepEqual(events(legacy), [])
})

test('the byte limit is inclusive and a later slowdown never repeats a gap handed to REST', async (t) => {
  const { log, follow } = await server(t)
  const overhead = Buffer.byteLength(JSON.stringify(bigMessage('a', 0)))
  log.append('c', bigMessage('a', REPLAY_BYTES - overhead))
  const { client, received: exact } = await follow(0)
  assert.deepEqual(events(exact), [1])
  client.terminate()
  log.append('c', bigMessage('b', REPLAY_BYTES - overhead + 1))
  const { peer, received } = await follow(1)
  assert.deepEqual(catchups(received), [{ t: 'catchup', conversationId: 'c', fromSeq: 1, toSeq: 2 }])
  const queue = fakeQueue(peer, LAG_HIGH_WATER + 1)
  log.append('c', toolResult)
  queue.bytes = 0
  await waitFor(() => catchups(received).length === 2)
  assert.deepEqual(catchups(received)[1], { t: 'catchup', conversationId: 'c', fromSeq: 2, toSeq: 3 })
})

test('a socket already above the high water mark skips replay and catches up when it drains', async (t) => {
  const { log, follow } = await server(t)
  for (let index = 0; index < 3; index++) log.append('c', toolResult)
  const { client, peer, received } = await follow(3)

  const read = t.mock.method(log, 'readWithBodies')
  const queue = fakeQueue(peer, LAG_HIGH_WATER + 1)
  client.send(JSON.stringify({ t: 'subscribe', conversationId: 'c', afterSeq: 0, bodies: 1 }))
  await waitFor(() => received.filter((message) => message.t === 'status').length === 2)
  assert.equal(read.mock.callCount(), 0)
  assert.deepEqual(events(received), [])

  queue.bytes = 0
  await waitFor(() => catchups(received).length > 0)
  assert.deepEqual(catchups(received), [{ t: 'catchup', conversationId: 'c', fromSeq: 0, toSeq: 3 }])
  assert.deepEqual(events(received), [])
})

test('live events are projected and serialized once for every subscriber', async (t) => {
  const { log, follow } = await server(t)
  const tabs = [await follow(0), await follow(0), await follow(0), await follow(0, false)]

  let projections = 0
  const project = log.readWithBodies.bind(log)
  log.readWithBodies = (...args) => {
    projections++
    return project(...args)
  }
  const stringify = t.mock.method(JSON, 'stringify')
  const seq = log.append('c', toolResult).seq
  await waitFor(() => tabs.every(({ received }) => events(received).includes(seq)))
  const frames = stringify.mock.calls.filter(({ arguments: [value] }) => (value as { t?: string } | null)?.t === 'event')
  stringify.mock.restore()

  assert.equal(projections, 1, 'one SQL body projection for the three light subscribers')
  assert.equal(frames.length, 2, 'one frame per representation, not one per tab')
  for (const [index, { received }] of tabs.entries()) {
    const message = received.find((entry) => entry.t === 'event' && entry.seq === seq)
    assert.ok(message?.t === 'event' && message.event.type === 'tool.completed')
    assert.equal('outputRef' in message.event, index < 3, 'light tabs get a reference, the legacy one the full output')
  }
})

test('the heartbeat keeps a lagging socket whose queue looks stuck while one long write drains', async (t) => {
  const { log, follow } = await server(t, { mockHeartbeat: true })
  const slow = await follow(0)
  const silent = await follow(0)

  // Behind a slow link the queued frames leave as one write, and `bufferedAmount` holds still
  // until all of it is through: minutes on a bad phone network, while bytes do get across.
  const queue = fakeQueue(slow.peer, LAG_HIGH_WATER + 1)
  const seq = log.append('c', toolResult).seq
  silent.client.pause()

  const beat = async () => {
    slow.client.send(JSON.stringify({ t: 'ping' }))
    await settle()
    t.mock.timers.tick(HEARTBEAT_INTERVAL_MS * 2)
  }
  await beat()
  await beat()
  await beat()

  assert.equal(slow.peer.readyState, slow.peer.OPEN, 'a lagging socket whose pings arrive stays open')
  assert.notEqual(silent.peer.readyState, silent.peer.OPEN, 'the heartbeat did run: a silent socket is closed')

  queue.bytes = 0
  await waitFor(() => catchups(slow.received).length > 0)
  assert.deepEqual(catchups(slow.received), [{ t: 'catchup', conversationId: 'c', fromSeq: 0, toSeq: seq }])
})
