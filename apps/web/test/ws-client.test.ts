import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'
import { HEARTBEAT_INTERVAL_MS, MAX_WATCHED_PATHS, type ConversationStatus, type ServerMessage } from '@sillage/protocol'
import type { StatusWatcher, StreamListener } from '../src/lib/ws-client'
import { FakeSocket, installSockets } from './helpers/fake-socket'
import { installTab, type FakeTab } from './helpers/tab'

type Client = (typeof import('../src/lib/ws-client'))['wsClient']

beforeEach(() => {
  // A clock of its own for each test: timers an earlier client left would open sockets here.
  mock.timers.reset()
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
})

let loads = 0
/** A tab just loaded: a fresh copy of the client, whose sockets are `FakeSocket.all`. */
async function openTab(): Promise<{ client: Client; tab: FakeTab }> {
  installSockets()
  const tab = installTab()
  loads += 1
  const { wsClient } = await import(`../src/lib/ws-client.ts?load=${loads}`) as typeof import('../src/lib/ws-client')
  return { client: wsClient, tab }
}

const latest = () => FakeSocket.all.at(-1)!
type Told = { t: string; conversationId?: string; afterSeq?: number; paths?: string[] }
/** What the client told the server on this socket. */
const told = (socket = latest()) => socket.told as Told[]
/** Its subscriptions, as `conversation@cursor`, and releases. */
const threads = (socket = latest()) => told(socket).flatMap((message) =>
  message.t === 'subscribe' ? [`${message.conversationId}@${message.afterSeq}`] : message.t === 'unsubscribe' ? [`-${message.conversationId}`] : [])
const pings = (socket = latest()) => told(socket).filter((message) => message.t === 'ping').length

/** A view following one thread: what it heard, in order. */
function view() {
  const heard: string[] = []
  const listener: StreamListener = {
    onEvent: (seq) => heard.push(`event ${seq}`),
    onStatus: (status) => heard.push(`status ${status}`),
    onTitle: (title) => heard.push(`title ${title}`),
    onCatchupNeeded: () => heard.push('catchup'),
    onConnectionChange: (connected) => heard.push(connected ? 'connected' : 'disconnected'),
  }
  return { listener, heard }
}

function sidebar() {
  const heard: string[] = []
  const watcher: StatusWatcher = {
    onStatus: (update) => heard.push(`${update.conversationId} ${update.status}`),
    onDoing: (conversationId, doing) => heard.push(`${conversationId} ${doing?.kind ?? 'nothing'}`),
    onResync: () => heard.push('resync'),
    onListsChanged: (kinds) => heard.push(kinds ? `lists ${kinds.join(' ')}` : 'lists'),
  }
  return { watcher, heard }
}

const event = (conversationId: string, seq: number): ServerMessage =>
  ({ t: 'event', conversationId, seq, ts: seq, event: { type: 'message.delta', messageId: 'm', text: '.', parentToolCallId: null } })
const status = (conversationId: string, value: ConversationStatus): ServerMessage => ({
  t: 'status', conversationId, status: value, warm: true, background: 0, loops: 0, appliedConfig: null, lastNotableSeq: 0,
  metrics: { turnCount: 0, journalBytes: 0, context: null, model: null, costUsd: null, tokens: null, statusChangedAt: null, lastMessage: null },
})

/** Runs the timers until the client opens another socket, and says how long that took. */
function untilNextSocket(): number {
  const count = FakeSocket.all.length
  let waited = 0
  while (FakeSocket.all.length === count && waited < 60_000) {
    mock.timers.tick(100)
    waited += 100
  }
  return waited
}

test('a thread subscribes once the socket opens, from the cursor it was read through', async () => {
  const { client } = await openTab()
  const { listener, heard } = view()
  client.subscribe('c1', 40, listener)
  assert.equal(FakeSocket.all.length, 1)
  assert.deepEqual(told(), [], 'nothing can be sent before the socket opens')
  latest().accept()
  assert.deepEqual(threads(), ['c1@40'])
  assert.deepEqual(heard, ['disconnected', 'connected'])
})

test('a second view of a thread subscribes from the cursor already reached, never an older one', async () => {
  const { client } = await openTab()
  const first = view()
  const second = view()
  client.subscribe('c1', 40, first.listener)
  latest().accept()
  latest().say(event('c1', 41))
  client.subscribe('c1', 10, second.listener)
  assert.deepEqual(threads(), ['c1@40', 'c1@41'])
  latest().say(event('c1', 42))
  assert.deepEqual(first.heard, ['disconnected', 'connected', 'event 41', 'event 42'])
  assert.deepEqual(second.heard, ['connected', 'event 42'])
})

test('a reconnection resubscribes each thread once, from the last event received', async () => {
  const { client } = await openTab()
  const [a, b, c] = [view(), view(), view()]
  client.subscribe('c1', 40, a.listener)
  client.subscribe('c1', 40, b.listener)
  client.subscribe('c2', 7, c.listener)
  latest().accept()
  assert.deepEqual(threads(), ['c1@40', 'c2@7'], 'one subscription per thread, whatever the number of views')
  for (const message of [event('c1', 41), event('c1', 42), event('c2', 8)]) latest().say(message)

  latest().drop()
  assert.deepEqual([a.heard.at(-1), c.heard.at(-1)], ['disconnected', 'disconnected'])
  untilNextSocket()
  latest().accept()
  assert.deepEqual(threads(), ['c1@42', 'c2@8'])
  assert.deepEqual([a.heard.at(-1), b.heard.at(-1), c.heard.at(-1)], ['connected', 'connected', 'connected'])
})

test('the last view to leave a thread unsubscribes it, and its events reach no one', async () => {
  const { client } = await openTab()
  const [a, b] = [view(), view()]
  const leaveA = client.subscribe('c1', 1, a.listener)
  const leaveB = client.subscribe('c1', 1, b.listener)
  latest().accept()
  leaveA()
  assert.deepEqual(threads(), ['c1@1'])
  latest().say(event('c1', 2))
  leaveB()
  assert.deepEqual(threads(), ['c1@1', '-c1'])
  latest().say(event('c1', 3))
  assert.deepEqual(b.heard, ['disconnected', 'connected', 'event 2'])

  // Nor is it subscribed again with the next socket.
  client.watchStatuses(sidebar().watcher)
  latest().drop()
  untilNextSocket()
  latest().accept()
  assert.deepEqual(threads(), [])
})

test('a view that leaves twice does not unsubscribe the next view of its thread', async () => {
  const { client } = await openTab()
  const leave = client.subscribe('c1', 1, view().listener)
  latest().accept()
  leave()
  const next = view()
  client.subscribe('c1', 5, next.listener)
  leave()
  latest().say(event('c1', 6))
  assert.deepEqual(threads(), ['c1@1', '-c1', 'c1@5'])
  assert.deepEqual(next.heard, ['connected', 'event 6'])
})

test('nothing is queued while disconnected: the next socket starts from what the tab follows then', async () => {
  const { client } = await openTab()
  const leaveC1 = client.subscribe('c1', 3, view().listener)
  client.subscribe('c2', 5, view().listener)
  const first = latest()
  first.accept()
  first.drop()
  const sent = first.sent.length

  leaveC1()
  client.subscribe('c3', 9, view().listener)
  assert.equal(first.sent.length, sent, 'a closed socket is told nothing')
  untilNextSocket()
  latest().accept()
  // No release for c1: the new connection never had it.
  assert.deepEqual(threads(), ['c2@5', 'c3@9'])
  assert.deepEqual(told().filter((message) => message.t === 'presence'), [{ t: 'presence', visible: true, endpoint: null }])
})

test('reconnection backs off from half a second to 15 s, and starts over once a socket opens', async () => {
  const { client } = await openTab()
  client.subscribe('c1', 0, view().listener)
  const delays: number[] = []
  for (let attempt = 0; attempt < 7; attempt++) {
    latest().drop()
    delays.push(untilNextSocket())
  }
  assert.deepEqual(delays, [500, 1_000, 2_000, 4_000, 8_000, 15_000, 15_000])
  latest().accept()
  latest().drop()
  assert.equal(untilNextSocket(), 500)
})

test('a tab without subscribers opens no socket and does not reconnect', async () => {
  const { client, tab } = await openTab()
  tab.fireWindow('online')
  assert.equal(FakeSocket.all.length, 0)
  const leave = client.subscribe('c1', 0, view().listener)
  latest().accept()
  leave()
  latest().drop()
  assert.equal(untilNextSocket(), 60_000)
  assert.equal(FakeSocket.all.length, 1)
})

test('waking the tab reconnects a closed socket without waiting for the backoff', async () => {
  const { client, tab } = await openTab()
  client.subscribe('c1', 0, view().listener)
  for (let attempt = 0; attempt < 5; attempt++) {
    latest().drop()
    untilNextSocket()
  }
  latest().drop()
  for (const wake of [() => tab.fireWindow('online'), () => tab.fireDocument('resume'), () => tab.fireDocument('visibilitychange')]) {
    const count = FakeSocket.all.length
    wake()
    assert.equal(FakeSocket.all.length, count + 1)
    latest().drop()
  }
  // A hidden tab does not count as woken.
  tab.visibility = 'hidden'
  const count = FakeSocket.all.length
  tab.fireDocument('visibilitychange')
  assert.equal(FakeSocket.all.length, count)
})

test('an open socket that stays silent once the tab wakes is replaced; one that answers is kept', async () => {
  const { client, tab } = await openTab()
  const { listener, heard } = view()
  client.subscribe('c1', 10, listener)
  const first = latest()
  first.accept()

  tab.fireWindow('pageshow')
  assert.equal(pings(first), 1)
  mock.timers.tick(2_000)
  first.say({ t: 'pong' })
  mock.timers.tick(5_000)
  assert.equal(FakeSocket.all.length, 1)

  first.say(event('c1', 11))
  tab.fireDocument('resume')
  mock.timers.tick(2_999)
  assert.equal(FakeSocket.all.length, 1)
  mock.timers.tick(1)
  assert.equal(FakeSocket.all.length, 2)
  assert.equal(first.readyState, 3)
  // The old socket is detached: a frame it still delivers is dropped.
  first.say(event('c1', 12))
  latest().accept()
  assert.deepEqual(threads(), ['c1@11'])
  assert.deepEqual(heard, ['disconnected', 'connected', 'event 11', 'disconnected', 'connected'])
})

test('the heartbeat replaces a socket that stops answering, by the beat after its unanswered ping', async () => {
  const { client } = await openTab()
  client.subscribe('c1', 0, view().listener)
  latest().accept()
  mock.timers.tick(HEARTBEAT_INTERVAL_MS)
  assert.equal(pings(), 1)
  latest().say({ t: 'pong' })
  mock.timers.tick(HEARTBEAT_INTERVAL_MS)
  assert.equal(FakeSocket.all.length, 1, 'it answered the first ping')
  mock.timers.tick(HEARTBEAT_INTERVAL_MS - 1)
  assert.equal(FakeSocket.all.length, 1)
  mock.timers.tick(1)
  assert.equal(FakeSocket.all.length, 2)
})

test('a heartbeat that runs late (the machine slept) expects its answer within 3 s', async () => {
  const { client } = await openTab()
  client.subscribe('c1', 0, view().listener)
  latest().accept()
  // Timers stood still while the clock moved on: the beats due meanwhile run on waking.
  mock.timers.setTime(Date.now() + 60_000)
  mock.timers.tick(0)
  assert.ok(pings() > 0)
  mock.timers.tick(2_999)
  assert.equal(FakeSocket.all.length, 1)
  mock.timers.tick(1)
  assert.equal(FakeSocket.all.length, 2)
})

test('only a reconnection is a resync: statuses are reread and watched directories reported changed', async () => {
  const { client } = await openTab()
  const { watcher, heard } = sidebar()
  const changed: string[] = []
  client.watchStatuses(watcher)
  client.onTreeChanged((scope, path) => changed.push(`${scope} ${path}`))
  latest().accept()
  client.watchTree('project:p1', 'src')
  mock.timers.tick(50)
  assert.deepEqual([heard, changed], [[], []])
  assert.deepEqual(told().filter((message) => message.t === 'watch-tree'), [{ t: 'watch-tree', scope: 'project', id: 'p1', paths: ['src'] }])

  latest().drop()
  untilNextSocket()
  latest().accept()
  assert.deepEqual([heard, changed], [['resync'], ['project:p1 src']])
  assert.deepEqual(told().filter((message) => message.t === 'watch-tree'), [{ t: 'watch-tree', scope: 'project', id: 'p1', paths: ['src'] }])
})

test('resync replaces even an open socket, and settles once the new one opens or after 5 s', async () => {
  const { client } = await openTab()
  const { watcher, heard } = sidebar()
  client.watchStatuses(watcher)
  latest().accept()

  let settled = 0
  void client.resync().then(() => { settled += 1 })
  assert.equal(FakeSocket.all.length, 2)
  latest().accept()
  await null
  assert.deepEqual([settled, heard], [1, ['resync']])

  void client.resync().then(() => { settled += 1 })
  mock.timers.tick(4_999)
  await null
  assert.equal(settled, 1)
  mock.timers.tick(1)
  await null
  assert.equal(settled, 2, 'the server never answered')
})

test('statuses reach the sidebar for every thread; thread messages only the views of that thread', async () => {
  const { client } = await openTab()
  const side = sidebar()
  const thread = view()
  client.watchStatuses(side.watcher)
  client.subscribe('c1', 0, thread.listener)
  latest().accept()
  for (const message of [
    status('c2', 'running'), event('c2', 4), { t: 'title', conversationId: 'c2', title: 'Other' },
    status('c1', 'running'), event('c1', 1), { t: 'title', conversationId: 'c1', title: 'Mine' },
    { t: 'catchup', conversationId: 'c1', fromSeq: 1, toSeq: 900 }, { t: 'lists-changed' },
    { t: 'lists-changed', kinds: ['cards', 'topics'] },
    { t: 'doing', conversationId: 'c2', doing: { kind: 'asks', what: 'question', since: 0 } }, { t: 'doing', conversationId: 'c1', doing: null },
  ] satisfies ServerMessage[]) latest().say(message)
  // What changed reaches the sidebar as the server named it; a server before kinds names nothing.
  assert.deepEqual(side.heard, ['c2 running', 'c1 running', 'lists', 'lists cards topics', 'c2 asks', 'c1 nothing'])
  assert.deepEqual(thread.heard, ['disconnected', 'connected', 'status running', 'event 1', 'title Mine', 'catchup'])
})

test('directory watches are counted per path, declared together and capped', async () => {
  const { client } = await openTab()
  const declared = () => told().filter((message) => message.t === 'watch-tree').map((message) => message.paths)
  client.watchStatuses(sidebar().watcher)
  latest().accept()
  // Panels mount level by level: their watches leave together.
  const leave = ['src', 'src', 'docs'].map((path) => client.watchTree('c1', path))
  mock.timers.tick(49)
  assert.deepEqual(declared(), [])
  mock.timers.tick(1)
  assert.deepEqual(declared(), [['src', 'docs']])

  leave[0]!()
  mock.timers.tick(50)
  assert.deepEqual(declared().at(-1), ['src', 'docs'], 'another panel still shows src')
  leave[1]!()
  leave[2]!()
  mock.timers.tick(50)
  assert.deepEqual(declared().at(-1), [], 'the release is sent')

  for (let index = 0; index < MAX_WATCHED_PATHS + 5; index++) client.watchTree('c2', `dir-${index}`)
  mock.timers.tick(50)
  assert.equal(declared().at(-1)!.length, MAX_WATCHED_PATHS)
})

test('a connection that comes back within 2.5 s in front of someone is never reported lost', async () => {
  const { client, tab } = await openTab()
  const told: boolean[] = []
  client.onReachable(() => told.push(client.reachable))
  client.watchStatuses(sidebar().watcher)
  assert.equal(client.reachable, true, 'nor is the first one, while it opens')
  latest().accept()

  // A phone cuts the socket of an app in the background, however long that lasts.
  tab.visibility = 'hidden'
  tab.fireDocument('visibilitychange')
  latest().drop()
  mock.timers.tick(60_000)
  tab.visibility = 'visible'
  tab.fireDocument('visibilitychange')
  mock.timers.tick(2_400)
  latest().accept()
  mock.timers.tick(5_000)
  assert.deepEqual(told, [])

  latest().drop()
  mock.timers.tick(2_400)
  assert.deepEqual(told, [])
  mock.timers.tick(100)
  assert.deepEqual(told, [false])
  latest().accept()
  assert.deepEqual(told, [false, true])

  // Someone waiting for their message to leave is told at once.
  latest().drop()
  client.reportUnreachable()
  assert.deepEqual(told, [false, true, false])
})

test('a phone back after 10 s replaces its socket unasked; a computer asks it first', async () => {
  for (const [phone, away, replaced] of [[true, 11_000, true], [true, 9_000, false], [false, 60_000, false]] as const) {
    const { client, tab } = await openTab()
    Object.assign(window, { matchMedia: () => ({ matches: phone }) })
    client.watchStatuses(sidebar().watcher)
    latest().accept()
    tab.visibility = 'hidden'
    tab.fireDocument('visibilitychange')
    // A suspended page runs no timer: only its clock has moved when it wakes.
    mock.timers.setTime(Date.now() + away)
    tab.visibility = 'visible'
    tab.fireDocument('visibilitychange')
    assert.equal(FakeSocket.all.length, replaced ? 2 : 1, `${phone ? 'phone' : 'computer'} away ${away} ms`)
    if (!replaced) assert.equal(pings() > 0, true)
  }
})
