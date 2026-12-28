import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient } from '@tanstack/react-query'
import type { AgentConfig, SillageEvent } from '@sillage/protocol'
import { applyEvent, emptyChatState, type ChatState } from '../src/lib/chat-fold'
import type { OutgoingMessage } from '../src/lib/outbox'
import { FakeSocket, installSockets } from './helpers/fake-socket'
import { resetStorage } from './helpers/storage'
import { installTab } from './helpers/tab'

type Outbox = typeof import('../src/lib/outbox')

/** What the server was asked, and what it answers next: a refusal, an unreachable network, or nothing at all. */
const asked: { url: string; body: { clientMessageId: string; text: string } }[] = []
let answers: (Error | { status: number; code: string } | 'silence' | null)[] = []
globalThis.fetch = (async (url: string, init: RequestInit) => {
  asked.push({ url, body: JSON.parse(init.body as string) })
  const answer = answers.shift() ?? null
  if (answer instanceof Error) throw answer
  if (answer === 'silence') return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal!.reason)))
  return answer ? Response.json({ error: { code: answer.code, message: answer.code } }, { status: answer.status }) : Response.json({ ok: true }, { status: 202 })
}) as typeof fetch

installSockets()
installTab()
const { openAccount } = await import('../src/lib/persisted-map')
const { wsClient } = await import('../src/lib/ws-client')
const outbox: Outbox = await import('../src/lib/outbox')
const { ApiRequestError } = await import('../src/lib/api')
const { ConfigWriter } = await import('../src/lib/conversation-config')
const { forgetToasts, useToasts } = await import('../src/lib/toasts')

beforeEach(() => {
  mock.timers.reset()
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_700_000_000_000 })
  resetStorage()
  openAccount(`user-${Math.random()}`)
  asked.length = 0
  answers = []
  forgetToasts()
})

const settled = () => new Promise((resolve) => setImmediate(resolve))
let given = 0
const message = (text: string, change: Partial<OutgoingMessage> = {}) =>
  ({ id: `m${++given}`, kind: 'send', place: 'thread', text, attachments: [], mentions: [], skills: [], after: 10, ...change }) as OutgoingMessage

/** What the notifications of the app say. */
function announced(): string[] {
  const said: string[] = []
  renderToStaticMarkup(createElement(() => {
    for (const { notification } of useToasts()) if (notification.kind === 'unsent') said.push(notification.text)
    return null
  }))
  return said
}

/** A thread whose journal holds these events, from seq 1. */
function thread(...events: SillageEvent[]): ChatState {
  return events.reduce((state, event, index) => applyEvent(state, index + 1, index + 1, event), emptyChatState())
}
const said = (messageId: string, text: string): SillageEvent =>
  ({ type: 'message.completed', messageId, role: 'user', blocks: [{ type: 'text', text }], parentToolCallId: null })

/** The thread's texts as one reads them: rows, then what waits below. */
function read(state: ChatState): string[] {
  return [
    ...state.items.flatMap((item) => item.kind === 'message' ? item.blocks.flatMap((block) => block.type === 'text' ? [block.text] : []) : []),
    ...state.queued.map((entry) => `(${entry.text})`),
  ]
}
/** What the page of a conversation shows, and forgets once the journal holds it. */
function show(id: string, state: ChatState): string[] {
  const rows = outbox.outgoing(id)
  const found = outbox.landed(state, rows)
  const shown = read(outbox.withOutbox(state, rows, found))
  outbox.settle(id, found)
  return shown
}

test('a draft hands its first message to the thread without sending a second request', () => {
  const first = message('First', { after: 0 })
  const preview = outbox.outgoingRow(first)
  outbox.posted('created', first)
  const rows = outbox.outgoing('created')
  assert.deepEqual(outbox.withOutbox(thread(), rows, new Map()).items, [preview])
  assert.deepEqual(show('created', thread(said(first.id, first.text))), ['First'])
  assert.deepEqual(outbox.outgoing('created'), [])
  assert.deepEqual(asked, [])
})

test('a message is in the thread before the server answers, and stays one message as it lands', async () => {
  const sent = message('Hello')
  outbox.post('c1', sent)
  assert.deepEqual(show('c1', thread()), ['Hello'])
  // The journal's event may come before the answer to the request.
  assert.deepEqual(show('c1', thread(said(sent.id, 'Hello'))), ['Hello'])
  await settled()
  assert.deepEqual(outbox.outgoing('c1'), [])
  assert.deepEqual(asked.map((request) => request.body.clientMessageId), [sent.id])
})

test('a message whose turn has come stands in the thread or below it, never in both', () => {
  const queued: SillageEvent = { type: 'message.queued', queueId: 'q1', text: 'And then?', attachmentCount: 0 }
  assert.deepEqual(show('c1', thread(said('m0', 'Hello'), queued)), ['Hello', '(And then?)'])
  // Its CLI has it a moment later: the queue says so only then.
  assert.deepEqual(show('c1', thread(said('m0', 'Hello'), queued, said('q1', 'And then?'))), ['Hello', 'And then?'])
  // Never handed over after all: its author decides, from the queue.
  const held: SillageEvent = { ...queued, recovery: 'uncertain', recoveryToken: '00000000-0000-4000-8000-000000000000' }
  assert.deepEqual(show('c1', thread(queued, said('q1', 'And then?'), held)), ['And then?', '(And then?)'])
})

test('messages leave one at a time, in order, and the same words twice are two messages', async () => {
  const [first, second] = [message('ok', { after: 0 }), message('ok', { after: 0, place: 'queue' })]
  outbox.post('c1', first)
  outbox.post('c1', second)
  assert.equal(asked.length, 0, 'the settings just changed go first')
  await settled()
  assert.deepEqual(asked.map((request) => request.body.clientMessageId), [first.id, second.id])
  const one = thread(said(first.id, 'ok'))
  assert.deepEqual(show('c1', one), ['ok', '(ok)'])
  assert.deepEqual(show('c1', one), ['ok', '(ok)'], 'the first copy is not taken for the second')
  assert.deepEqual(show('c1', thread(said(first.id, 'ok'), said(second.id, 'ok'))), ['ok', 'ok'])
  assert.deepEqual(outbox.outgoing('c1'), [])
})

test('without network a message waits, leaves again by itself, and nothing behind it overtakes', async () => {
  answers = [new TypeError('Failed to fetch')]
  const [first, second] = [message('first'), message('second')]
  outbox.post('c1', first)
  outbox.post('c1', second)
  await settled()
  assert.deepEqual(outbox.outgoing('c1').map((row) => row.state), ['waiting', 'sending'])
  assert.deepEqual(asked.map((request) => request.body.text), ['first'])
  // The connection is back before the next try is due.
  wsClient.watchStatuses({ onStatus() {}, onDoing() {}, onResync() {}, onListsChanged() {} })
  FakeSocket.all.at(-1)!.accept()
  await settled()
  assert.deepEqual(asked.map((request) => request.body.text), ['first', 'first', 'second'])
  assert.equal(asked[0]!.body.clientMessageId, asked[1]!.body.clientMessageId, 'the server accepts it once')
  assert.deepEqual(outbox.outgoing('c1').map((row) => row.state), ['sent', 'sent'])
})

test('a request the cut left without an answer does not hold the message once the server is back', async () => {
  const socket = () => FakeSocket.all.at(-1)!
  wsClient.watchStatuses({ onStatus() {}, onDoing() {}, onResync() {}, onListsChanged() {} })
  answers = ['silence']
  const held = message('Are you there?')
  outbox.post('c1', held)
  await settled()
  assert.deepEqual(outbox.outgoing('c1').map((row) => row.state), ['sending'])
  if (socket().readyState === 1) socket().drop()
  mock.timers.tick(5_000)
  socket().accept()
  await settled()
  assert.deepEqual(asked.map((request) => request.body.clientMessageId), [held.id, held.id])
  assert.deepEqual(outbox.outgoing('c1').map((row) => row.state), ['sent'])
})

test('a refused message says why, and goes again when asked', async () => {
  answers = [{ status: 400, code: 'attachment_unavailable' }]
  const refused = message('With a file')
  outbox.post('c1', refused)
  outbox.post('c1', message('Next'))
  await settled()
  assert.deepEqual(outbox.outgoing('c1').map((row) => row.state), ['failed', 'sent'], 'a refusal holds nothing back')
  assert.ok(outbox.outgoing('c1')[0]!.error)
  assert.deepEqual(show('c1', thread()), ['With a file', 'Next'])
  outbox.resend('c1', refused.id)
  await settled()
  assert.equal(asked.at(-1)!.body.clientMessageId, refused.id)
  assert.equal(outbox.withdraw('c1', refused.id)?.text, 'With a file')
})

test('a message that will not leave is announced where its author is, not while it may still pass', async () => {
  answers = [new TypeError('Failed to fetch')]
  outbox.post('c3', message('On the way'))
  await settled()
  assert.deepEqual(announced(), [])
  answers = [{ status: 400, code: 'invalid_request' }, { status: 400, code: 'invalid_request' }]
  outbox.post('c2', message('First'))
  outbox.post('c2', message('Second'))
  await settled()
  assert.deepEqual(announced(), ['Second'], 'one notification for a conversation')
})

test('a steer whose turn ended goes again as the next message', async () => {
  answers = [{ status: 409, code: 'steer_unavailable' }]
  const steer = message('Rather this', { kind: 'steer', place: 'thread' })
  outbox.post('c1', steer)
  await settled()
  outbox.resend('c1', steer.id)
  await settled()
  assert.deepEqual(asked.map((request) => request.url.split('/').at(-1)), ['steer', 'messages'])
  assert.notEqual(asked[1]!.body.clientMessageId, steer.id, 'the server ties an ID to how it was sent')
})

test('a steer is known by its words: its CLI announces it under another ID', async () => {
  const before = thread(said('old', 'stop'), said('older', 'x'))
  outbox.post('c1', message('stop', { kind: 'steer', place: 'thread', after: before.lastSeq }))
  assert.deepEqual(show('c1', before), ['stop', 'x', 'stop'], 'the same words said earlier are another message')
  await settled()
  const after = applyEvent({ ...before }, 3, 3, said('from-cli', 'stop'))
  assert.deepEqual(show('c1', after), ['stop', 'x', 'stop'])
  assert.deepEqual(outbox.outgoing('c1'), [])
})

test('a steer appears even if the same words are queued, and a timeout returns it to the queue once', async () => {
  const queued = { type: 'message.queued', queueId: 'earlier', text: 'stop', attachmentCount: 0 } as const
  const steer = message('stop', { kind: 'steer', after: 1 })
  answers = [{ status: 409, code: 'steer_timeout' }]
  outbox.post('c1', steer)
  assert.deepEqual(show('c1', thread(queued)), ['stop', '(stop)'])
  await settled()
  assert.deepEqual(show('c1', thread(queued, { ...queued, queueId: steer.id, recovery: 'uncertain', recoveryToken: '00000000-0000-4000-8000-000000000000' })), ['(stop)', '(stop)'])
  assert.deepEqual(outbox.outgoing('c1'), [])
})

test('a message kept from an earlier run is sent; one older than ten minutes asks its author', async () => {
  answers = [new TypeError('Load failed'), new TypeError('Load failed')]
  outbox.post('c1', message('In the lift'))
  await settled()
  mock.timers.tick(11 * 60_000)
  await settled()
  const [row] = outbox.outgoing('c1')
  assert.equal(row!.state, 'failed')
  assert.ok(row!.error)
})

test('a sent message the journal words otherwise leaves after a moment', async () => {
  outbox.post('c1', message('/compact now'))
  await settled()
  assert.deepEqual(show('c1', thread()), ['/compact now'])
  mock.timers.setTime(Date.now() + 11_000)
  show('c1', thread())
  assert.deepEqual(outbox.outgoing('c1'), [])
})

test('a message refused once its author has signed out tells the next account nothing', async () => {
  let refuse = () => {}
  const before = () => new Promise((_, reject) => { refuse = () => reject(new ApiRequestError(401, 'unauthorized', 'unauthorized')) })
  outbox.post('c1', message('Between us'), { before })
  await settled()
  openAccount('someone-else')
  refuse()
  await settled()
  assert.deepEqual(announced(), [])
  assert.deepEqual(outbox.outgoing('c1'), [])
})

test('a change of model lost by the network does not hold messages back once it is there again', async () => {
  const writer = new ConfigWriter(new QueryClient(), 'c1')
  answers = [new TypeError('Failed to fetch')]
  writer.change({ model: 'opus' } as AgentConfig)
  await assert.rejects(writer.flush(), TypeError)
  await writer.flush()
  assert.deepEqual(asked.map(({ url }) => url), ['/api/conversations/c1', '/api/conversations/c1'])
  assert.equal(writer.getSnapshot().error, null)

  // Refused, it says so and is not asked again: only another choice can settle it.
  answers = [{ status: 400, code: 'validation_failed' }]
  writer.change({ model: 'unknown' } as unknown as AgentConfig)
  await assert.rejects(writer.flush(), ApiRequestError)
  await assert.rejects(writer.flush(), ApiRequestError)
  assert.equal(asked.length, 3)
})

test('a server that fails says so at once, unlike one that is restarting', async () => {
  answers = [{ status: 500, code: 'internal_error' }]
  outbox.post('c1', message('Hello'))
  await settled()
  assert.equal(outbox.outgoing('c1')[0]?.state, 'failed')

  answers = [{ status: 502, code: 'bad_gateway' }]
  outbox.post('c2', message('Hello'))
  await settled()
  assert.equal(outbox.outgoing('c2')[0]?.state, 'waiting')
})
