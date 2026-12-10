import assert from 'node:assert/strict'
import { test } from 'node:test'
import fc from 'fast-check'
import type { JournalEntry, SillageEvent } from '@sillage/protocol'
import { deserializeChatState, emptyChatState, type ChatState } from '@sillage/protocol/chat-state'
import { coalesceDeltas } from '../src/events/coalesce.js'
import type { EventLog } from '../src/events/event-log.js'
import { ThreadProjection } from '../src/events/thread-projection.js'
import { anyJournal, cliJournal } from './property-journals.js'
import { fold, journalDatabase, runs, shown } from './property-support.js'

/**
 * One rule: however the journal is read back, the thread is the one its events fold to, one by
 * one. Read by pages of any size, with what later events supersede left out and text fragments
 * merged; resumed from any point by a client that followed the rest live; or served from the
 * stored projection, built in batches and paged.
 */

const shared = journalDatabase()
test.after(() => shared.sqlite.close())

/** Every event as the socket delivers it, in the same transport form as the pages. */
function everything(log: EventLog, id: string, bodies: boolean): JournalEntry[] {
  return log.readForReplay(id, 0, { rows: 100_000, bytes: 1_000_000_000, bodies, unfiltered: true }).entries
}

function reference(log: EventLog, id: string, bodies: boolean, throughSeq = Number.POSITIVE_INFINITY): ChatState {
  return fold(emptyChatState(), everything(log, id, bodies).filter((entry) => entry.seq <= throughSeq))
}

interface Limits { rows: number; bytes: number }
const limits: fc.Arbitrary<Limits> = fc.record({ rows: fc.integer({ min: 1, max: 40 }), bytes: fc.constantFrom(1, 200, 2_000, 8_000_000) })

/** The replay route followed by the client: pages concatenated until the cursor stops. `pages` stops early, for a reader that leaves midway. */
function replay(log: EventLog, id: string, start: { state: ChatState; cursor: number }, bodies: boolean, page: Limits, pages = Number.POSITIVE_INFINITY) {
  let { state, cursor } = start
  for (let read = 0; read < pages; read += 1) {
    const next = log.readForReplay(id, cursor, { ...page, bodies })
    for (const entry of coalesceDeltas(next.entries)) {
      // The client's guard: nothing at or before its cursor is folded twice.
      if (entry.seq > cursor) state = fold(state, [entry])
    }
    if (next.nextAfter <= cursor) break
    cursor = next.nextAfter
  }
  return { state, cursor }
}

function write(log: EventLog, id: string, events: SillageEvent[]): void {
  for (const event of events) log.append(id, event)
}

/**
 * Journals as the runners write them. A free order of events is not a valid domain for these
 * rules: merging fragments assumes a message's text is not interleaved with its own completion in
 * another thread or with the end of its turn, and the generator found each such order at once.
 */
const journal = cliJournal()

test('property: paged, filtered and merged replay folds to the whole journal\'s thread', () => {
  fc.assert(fc.property(journal, limits, fc.boolean(), (events, page, bodies) => {
    const id = shared.conversation()
    write(shared.log, id, events)
    assert.deepEqual(shown(replay(shared.log, id, { state: emptyChatState(), cursor: 0 }, bodies, page).state), shown(reference(shared.log, id, bodies)))
  }), runs(100))
})

test('property: a client resumed at any point catches up to the same thread', () => {
  fc.assert(fc.property(journal, limits, fc.nat(), fc.boolean(), (events, page, at, bodies) => {
    const id = shared.conversation()
    write(shared.log, id, events)
    const seq = at % (events.length + 1)
    // Followed live through `seq`, then disconnected.
    const resumed = replay(shared.log, id, { state: reference(shared.log, id, bodies, seq), cursor: seq }, bodies, page)
    assert.deepEqual(shown(resumed.state), shown(reference(shared.log, id, bodies)), `resumed after ${seq}`)
  }), runs(150))
})

test('property: replay follows a journal that grows between two pages', () => {
  fc.assert(fc.property(journal, fc.nat(), limits, fc.integer({ min: 0, max: 4 }), fc.boolean(), (events, at, page, pages, bodies) => {
    const id = shared.conversation()
    const cut = at % (events.length + 1)
    write(shared.log, id, events.slice(0, cut))
    const halfway = replay(shared.log, id, { state: emptyChatState(), cursor: 0 }, bodies, page, pages)
    // What was final becomes intermediate: the index has to move with the journal.
    write(shared.log, id, events.slice(cut))
    assert.deepEqual(shown(replay(shared.log, id, halfway, bodies, page).state), shown(reference(shared.log, id, bodies)))
  }), runs(80))
})

test('property: the stored projection, built in batches and paged, is the folded thread', () => {
  // Long enough for several pages: one holds six requests.
  fc.assert(fc.property(cliJournal(16), fc.array(fc.nat(), { maxLength: 3 }), (events, cuts) => {
    const id = shared.conversation()
    const bounds = [...cuts.map((at) => at % (events.length + 1)).sort((a, b) => a - b), events.length]
    let written = 0
    for (const bound of bounds) {
      write(shared.log, id, events.slice(written, bound))
      written = bound
      // Each batch starts from what is stored, as after a restart.
      let rounds = 0
      while (!new ThreadProjection(shared.db, shared.log).advance(id)) assert.ok((rounds += 1) < 100)
    }
    const whole = reference(shared.log, id, true)
    assert.deepEqual(unordered(projected(new ThreadProjection(shared.db, shared.log), id)), unordered(whole))

    // The latest page alone already shows what is still going on, however far back it began: a
    // request awaiting its answer, a tool or a message still running, a task not finished.
    const latest = new ThreadProjection(shared.db, shared.log).page(id)
    if (latest.building) throw new Error('the projection is not built')
    const page = deserializeChatState(latest.state)
    const onPage = new Set(page.items.map((item) => `${item.kind} ${item.id}`))
    for (const item of whole.items) {
      const ongoing = ('status' in item && (item.status === 'pending' || item.status === 'running'))
        || (item.kind === 'message' && (item.streamingText !== '' || item.streamingThinking !== ''))
      if (ongoing) assert.ok(onPage.has(`${item.kind} ${item.id}`), `the latest page lacks ${item.kind} ${item.id}, still going on`)
    }
    for (const [key, task] of whole.tasks) if (!task.done) assert.ok(page.tasks.has(key), `the latest page lacks the unfinished task ${key}`)
  }), runs(80))
})

test('property: any journal at all can be read back: replay ends at its last event, the projection builds', () => {
  fc.assert(fc.property(anyJournal(60), limits, fc.boolean(), (events, page, bodies) => {
    const id = shared.conversation()
    write(shared.log, id, events)
    const replayed = replay(shared.log, id, { state: emptyChatState(), cursor: 0 }, bodies, page)
    assert.equal(replayed.cursor, events.length, 'replay stopped before the end of the journal')
    let rounds = 0
    while (!new ThreadProjection(shared.db, shared.log).advance(id)) assert.ok((rounds += 1) < 100)
    const first = new ThreadProjection(shared.db, shared.log).page(id)
    assert.equal(first.building, false)
    // What is superseded is left out, never anything else: the replayed thread holds every item of the whole fold.
    const kept = new Set(replayed.state.items.map((item) => `${item.kind} ${item.id}`))
    for (const item of reference(shared.log, id, bodies).items) assert.ok(kept.has(`${item.kind} ${item.id}`), `replay lost ${item.kind} ${item.id}`)
  }), runs(150))
})

/**
 * The thread with its tasks in id order. Merging an older page appends its tasks after the newer
 * ones, so the table's order is not the fold's; readers look tasks up by id or by spawning call.
 */
function unordered(state: ChatState): unknown {
  return shown({ ...state, tasks: new Map([...state.tasks].sort(([a], [b]) => a.localeCompare(b))) })
}

/** Every page of the projection, merged as the web client merges older pages into its thread (`mergeThreadPage`). */
function projected(projection: ThreadProjection, id: string): ChatState {
  let page = projection.page(id)
  if (page.building) throw new Error('the projection is not built')
  let state = deserializeChatState(page.state)
  while (page.hasMore) {
    page = projection.page(id, page.before, page.cursor)
    if (page.building) throw new Error('the projection is not built')
    state = page.reset ? deserializeChatState(page.state) : merge(state, deserializeChatState(page.state))
  }
  return state
}

function merge(current: ChatState, page: ChatState): ChatState {
  const known = new Map(page.items.flatMap((item) => (item.kind === 'message' ? [[item.id, item.position]] : [])))
  const items = new Map(current.items
    .filter((item) => item.kind !== 'message' || known.get(item.id) === undefined || known.get(item.id) === item.position)
    .map((item) => [item.position, item]))
  for (const item of page.items) items.set(item.position, item)
  const checkpoints = new Map(current.checkpoints.map((item) => [item.key, item]))
  for (const item of page.checkpoints) checkpoints.set(item.key, item)
  const edits = new Map(current.editTurns.map((item) => [item.id, item]))
  for (const item of page.editTurns) edits.set(item.id, item)
  return { ...page, items: [...items.values()].sort((a, b) => a.position! - b.position!),
    tasks: new Map([...current.tasks, ...page.tasks]),
    checkpoints: [...checkpoints.values()].sort((a, b) => a.seq - b.seq),
    editTurns: [...edits.values()].sort((a, b) => (a.seq ?? a.ts) - (b.seq ?? b.ts)) }
}

// Reduced from the properties above. Claude completes one message in several parts under one ID
// (two reasoning blocks, then the calls). Merging put the fragments of a later part into the group
// before the first completion, which then erased them: a part still streaming, or cut short, came
// back empty after a reload, a reconnection or in the stored projection.
test('merging keeps the fragments streamed after a message\'s first completed part', () => {
  const parts: SillageEvent[][] = [
    [
      { type: 'message.delta', messageId: 'msg-1', text: 'first', parentToolCallId: null },
      { type: 'message.completed', messageId: 'msg-1', role: 'assistant', blocks: [{ type: 'text', text: 'first' }], parentToolCallId: null },
      { type: 'message.delta', messageId: 'msg-1', text: 'second', parentToolCallId: null },
    ],
    [
      { type: 'thinking.delta', messageId: 'msg-1', text: 'first', parentToolCallId: null },
      { type: 'message.completed', messageId: 'msg-1', role: 'assistant', blocks: [{ type: 'thinking', text: 'first' }], parentToolCallId: null },
      { type: 'thinking.delta', messageId: 'msg-1', text: 'second', parentToolCallId: null },
    ],
  ]
  for (const [index, events] of parts.entries()) {
    const id = shared.conversation()
    write(shared.log, id, events)
    const entries = everything(shared.log, id, false)
    const merged = fold(emptyChatState(), coalesceDeltas(entries))
    assert.deepEqual(shown(merged), shown(fold(emptyChatState(), entries)))
    const message = merged.items.find((item) => item.kind === 'message' && item.id === 'msg-1')
    assert.ok(message?.kind === 'message')
    assert.equal(index === 0 ? message.streamingText : message.streamingThinking, 'second')
  }
})
