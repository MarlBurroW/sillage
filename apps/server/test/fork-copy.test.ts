import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { and, eq, like, sql } from 'drizzle-orm'
import { appSettings, conversations, events, openDatabase, projects, runMigrations, users, type Db, type Tx } from '@sillage/db'
import type { SillageEvent } from '@sillage/protocol'
import { discardUnfinishedCopies, EventLog } from '../src/events/event-log.js'

/**
 * The fork's journal copy runs in slices, each its own transaction, with the event loop free in
 * between (card 331). These tests pin what one transaction used to guarantee: the same rows,
 * nothing past the cut, and nothing left behind by a copy that does not finish.
 */
const migrations = fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url))

async function database(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-fork-copy-'))
  const file = join(dir, 'test.db')
  let { db, sqlite } = openDatabase(file)
  runMigrations(db, migrations)
  t.after(async () => { if (sqlite.open) sqlite.close(); await rm(dir, { recursive: true, force: true }) })
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'Owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'Project', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  const row = (id: string) => ({ id, projectId: 'project', userId: 'owner', title: id, agent: 'claude' as const, config: '{}', status: 'idle' as const, createdAt: 1, updatedAt: 1 })
  const conversation = (id: string) => db.insert(conversations).values(row(id)).run()
  conversation('source')
  const log = new EventLog(db)
  log.thread.stop()
  const reopen = () => {
    ({ db, sqlite } = openDatabase(file))
    return db
  }
  return { db, log, row, conversation, close: () => sqlite.close(), reopen }
}

const said = (messageId: string, role: 'user' | 'assistant', text: string): SillageEvent =>
  ({ type: 'message.completed', messageId, role, blocks: [{ type: 'text', text }], parentToolCallId: null })
const turnEnd: SillageEvent = { type: 'turn.completed', stopReason: 'end_turn', costUsd: 0, inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 } as SillageEvent

/** Turns shaped like real ones: a user message, a tool call with a large output, an answer, a turn end. */
function journal(turns = 3): { ts: number; event: SillageEvent; raw?: unknown }[] {
  const out: { ts: number; event: SillageEvent; raw?: unknown }[] = []
  for (let turn = 1; turn <= turns; turn++) {
    out.push({ ts: out.length + 1, event: said(`u${turn}`, 'user', `Paint the office beige, take ${turn}`), raw: { uuid: `u${turn}` } })
    out.push({ ts: out.length + 1, event: { type: 'tool.started', toolCallId: `t${turn}`, name: 'Bash', input: { command: 'ls' }, parentToolCallId: null } })
    out.push({ ts: out.length + 1, event: { type: 'tool.completed', toolCallId: `t${turn}`, output: 'x'.repeat(2000), isError: false, durationMs: 5 }, raw: { stdout: 'é'.repeat(300) } })
    out.push({ ts: out.length + 1, event: said(`a${turn}`, 'assistant', `Beige it is, take ${turn}`) })
    out.push({ ts: out.length + 1, event: turnEnd })
  }
  return out
}

const until = async (ready: () => boolean) => {
  while (!ready()) await new Promise((resolve) => setImmediate(resolve))
}
const rows = (db: Db, id: string) => db.select({ seq: events.seq, ts: events.ts, type: events.type, payload: events.payload, raw: events.raw, rawFormat: events.rawFormat })
  .from(events).where(eq(events.conversationId, id)).orderBy(events.seq).all()
const counters = (db: Db, id: string) => db.select({
  lastSeq: conversations.lastSeq, journalBytes: conversations.journalBytes, turnCount: conversations.turnCount, lastNotableSeq: conversations.lastNotableSeq,
  lastExcerpt: conversations.lastExcerpt, lastExcerptRole: conversations.lastExcerptRole, journalMediaMoved: conversations.journalMediaMoved,
}).from(conversations).where(eq(conversations.id, id)).get()
const indexed = (db: Db, id: string) => db.all<{ seq: number; role: string; text: string }>(sql`SELECT seq, role, text FROM search_messages WHERE conversation_id = ${id} ORDER BY seq`)
/** What a copy that did not finish could have left: journal rows, search rows, its record, a row. */
const leftovers = (db: Db, id: string) => ({
  events: rows(db, id).length,
  search: indexed(db, id).length,
  records: db.select().from(appSettings).where(like(appSettings.key, 'forkCopy:%')).all().length,
  conversation: db.select().from(conversations).where(eq(conversations.id, id)).all().length,
})
const NOTHING = { events: 0, search: 0, records: 0, conversation: 0 }

test('a copy in many small slices writes the rows, counters and search entries of a copy in one', async (t) => {
  const { db, log, row } = await database(t)
  log.appendBatch('source', journal())
  // The retention deletes journals from their start: numbers run from 1 in the copy all the same.
  db.delete(events).where(and(eq(events.conversationId, 'source'), eq(events.seq, 1))).run()
  const through = 14
  const reveal = (id: string) => (tx: Tx) => { tx.insert(conversations).values(row(id)).run() }

  // Two rows at most per slice, and 500 bytes: the 2 KB tool outputs go one per slice.
  const copied = await log.copyThrough('source', 'sliced', through, { reveal: reveal('sliced'), slice: { rows: 2, bytes: 500 } })
  assert.equal(await log.copyThrough('source', 'whole', through, { reveal: reveal('whole'), slice: { rows: 1_000_000, bytes: 2 ** 40 } }), copied)

  const source = rows(db, 'source').filter((event) => event.seq <= through)
  assert.equal(copied, source.length)
  const sliced = rows(db, 'sliced')
  assert.deepEqual(sliced.map((event) => event.seq), source.map((_, index) => index + 1))
  assert.deepEqual(sliced.map(({ seq: _, ...event }) => event), source.map(({ seq: _, ...event }) => event))
  assert.deepEqual(sliced, rows(db, 'whole'))
  assert.deepEqual(counters(db, 'sliced'), counters(db, 'whole'))
  assert.deepEqual(counters(db, 'sliced'), {
    lastSeq: 13, journalBytes: source.reduce((sum, event) => sum + Buffer.byteLength(event.payload) + Buffer.byteLength(event.raw ?? ''), 0),
    turnCount: 2, lastNotableSeq: 9, lastExcerpt: 'Beige it is, take 3', lastExcerptRole: 'assistant', journalMediaMoved: false,
  })
  assert.deepEqual(indexed(db, 'sliced'), indexed(db, 'whole'))
  assert.equal(indexed(db, 'sliced').length, 5)
})

test('the event loop runs between slices: a timer fires while the copy is half done', async (t) => {
  const { db, log, conversation } = await database(t)
  log.appendBatch('source', journal())
  conversation('fork')
  let done = false
  const seen: number[] = []
  const timer = setInterval(() => { if (!done) seen.push(rows(db, 'fork').length) }, 0)
  t.after(() => clearInterval(timer))

  const copying = log.copyThrough('source', 'fork', 15, { slice: { rows: 3, bytes: 2 ** 20 } }).then((count) => { done = true; return count })
  assert.equal(await copying, 15)
  // Several slices, the timer firing between them with part of the journal written.
  assert.ok(seen.some((count) => count > 0 && count < 15), `the timer saw ${seen.join(', ')}`)
})

test('what the source journals during the copy comes after the cut and is not copied', async (t) => {
  const { db, log, conversation } = await database(t)
  log.appendBatch('source', journal())
  conversation('fork')

  const copying = log.copyThrough('source', 'fork', 15, { slice: { rows: 2, bytes: 2 ** 20 } })
  await until(() => rows(db, 'fork').length > 0)
  log.append('source', said('late', 'user', 'Make it green after all'))
  log.append('source', turnEnd)
  assert.equal(await copying, 15)

  assert.deepEqual(rows(db, 'fork').map(({ seq: _, ...event }) => event), rows(db, 'source').slice(0, 15).map(({ seq: _, ...event }) => event))
  assert.equal(counters(db, 'fork')?.lastSeq, 15)
  assert.equal(counters(db, 'fork')?.turnCount, 3)
  assert.equal(counters(db, 'fork')?.lastExcerpt, 'Beige it is, take 3')
})

test('a copy that fails, is stopped, or loses its source mid-way leaves nothing behind', async (t) => {
  const { db, log, row } = await database(t)
  log.appendBatch('source', journal())
  const slice = { rows: 2, bytes: 2 ** 20 }

  // The row and what goes with it fail to be written: the copied rows go too.
  await assert.rejects(log.copyThrough('source', 'refused', 15, { slice, reveal: () => { throw new Error('refused') } }), /refused/)
  assert.deepEqual(leftovers(db, 'refused'), NOTHING)

  // A source deleted between two slices: its image references and the rest of its journal are gone.
  db.insert(conversations).values(row('doomed')).run()
  log.appendBatch('doomed', journal())
  const orphaned = log.copyThrough('doomed', 'orphan', 15, { slice, reveal: (tx) => { tx.insert(conversations).values(row('orphan')).run() } })
  await until(() => rows(db, 'orphan').length > 0)
  db.delete(conversations).where(eq(conversations.id, 'doomed')).run()
  await assert.rejects(orphaned, { status: 409, code: 'fork_source_changed' })
  assert.deepEqual(leftovers(db, 'orphan'), NOTHING)

  // Stopped at shutdown between two slices: the caller is told, and later copies are refused.
  const stopped = log.copyThrough('source', 'stopped', 15, { slice, reveal: (tx) => { tx.insert(conversations).values(row('stopped')).run() } })
  await until(() => rows(db, 'stopped').length > 0)
  await log.stopCopies()
  await assert.rejects(stopped, { status: 503, code: 'fork_interrupted' })
  assert.deepEqual(leftovers(db, 'stopped'), NOTHING)
  await assert.rejects(log.copyThrough('source', 'late', 15, { slice }), { status: 503, code: 'fork_interrupted' })
  assert.deepEqual(leftovers(db, 'late'), NOTHING)
  assert.equal(rows(db, 'source').length, 15, 'the source keeps its journal')
})

test('a copy the database closed on is removed at the next start', async (t) => {
  const h = await database(t)
  h.log.appendBatch('source', journal())
  const copying = h.log.copyThrough('source', 'cut', 15, { slice: { rows: 2, bytes: 2 ** 20 }, reveal: (tx) => { tx.insert(conversations).values(h.row('cut')).run() } })
  await until(() => rows(h.db, 'cut').length > 0)
  // A process killed between two slices, or stopped before the cleanup ended.
  h.close()
  await assert.rejects(copying)

  const db = h.reopen()
  assert.ok(leftovers(db, 'cut').events > 0 && leftovers(db, 'cut').records === 1, 'the rows wait for the next start')
  assert.equal(discardUnfinishedCopies(db), 1)
  assert.deepEqual(leftovers(db, 'cut'), NOTHING)
  assert.equal(rows(db, 'source').length, 15)
  assert.equal(discardUnfinishedCopies(db), 0)
})
