import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { conversations, events, journalMedia, openDatabase, projects, runMigrations, users } from '@sillage/db'
import type { SillageEvent } from '@sillage/protocol'
import { EventLog } from '../src/events/event-log.js'
import { JournalMedia, MEDIA_MARKER } from '../src/events/journal-media.js'
import { JournalMediaMaintenance } from '../src/events/journal-media-maintenance.js'

/** A PNG header (640 × 480) followed by noise: large enough to leave the journal, unique per call. */
function png(): string {
  const header = Buffer.alloc(24)
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(header)
  header.writeUInt32BE(13, 8); header.write('IHDR', 12); header.writeUInt32BE(640, 16); header.writeUInt32BE(480, 20)
  return Buffer.concat([header, randomBytes(6000)]).toString('base64')
}

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'sillage-journal-media-'))
  const { db, sqlite } = openDatabase(':memory:')
  t.after(() => { sqlite.close(); rmSync(dir, { recursive: true, force: true }) })
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'u', username: 'u', displayName: 'u', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'Test', workspacePath: '/tmp', ownerId: 'u', visibility: 'private', createdAt: 1 }).run()
  const conversation = (id: string) => db.insert(conversations).values({
    id, projectId: 'p', userId: 'u', title: id, agent: 'claude', config: '{}', status: 'idle', createdAt: 1, updatedAt: 1,
  }).run()
  const media = new JournalMedia(join(dir, 'journal-media'))
  const files = () => existsSync(media.dir) ? readdirSync(media.dir).flatMap((shard) => readdirSync(join(media.dir, shard))) : []
  const stored = (id: string, seq: number) => db.select({ payload: events.payload, raw: events.raw }).from(events)
    .where(eq(events.conversationId, id)).all()[seq - 1]!
  return { db, media, conversation, files, stored }
}

const viewed = (data: string): SillageEvent => ({
  type: 'tool.completed', toolCallId: 'read', isError: false, durationMs: 1,
  output: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data } }],
})
const rawResult = (data: string) => ({ type: 'tool_result', content: [{ type: 'image', source: { type: 'base64', data, media_type: 'image/png' } }] })

test('images leave the journal and every reader gets them back unchanged', (t) => {
  const { db, media, conversation, files, stored } = setup(t)
  conversation('one')
  const log = new EventLog(db, media)
  const image = png()
  const event = viewed(image)
  const entry = log.append('one', { type: 'tool.started', toolCallId: 'read', name: 'Read', input: { file_path: '/a.png' }, parentToolCallId: null })
  log.append('one', event, rawResult(image))
  assert.equal(entry.seq, 1)

  // Stored once: Claude's normalized output and its native line carry the same bytes.
  const row = stored('one', 2)
  assert.ok(!row.payload.includes(image.slice(0, 100)) && !row.raw!.includes(image.slice(0, 100)))
  assert.ok(row.payload.includes(MEDIA_MARKER) && row.raw!.includes(MEDIA_MARKER))
  assert.equal(files().length, 1)
  assert.equal(db.select().from(journalMedia).all().length, 1)
  // The live entry keeps the bytes; the caller's object is not rewritten.
  assert.equal((event as { output: { source: { data: string } }[] }).output[0]!.source.data, image)

  assert.deepEqual(log.toolOutput('one', 'read')?.output, (viewed(image) as { output: unknown }).output)
  assert.deepEqual(log.rawOfTool('one', 'read').completed, rawResult(image))
  assert.deepEqual(log.read('one', 0, 10)[1]!.event, viewed(image))
  assert.ok(Number(db.select({ bytes: conversations.journalBytes }).from(conversations).get()!.bytes) < 2000)

  // A message image keeps its size for layout and its data URL for the image route.
  const url = `data:image/png;base64,${png()}`
  const message = log.append('one', { type: 'message.completed', messageId: 'm', role: 'assistant', blocks: [{ type: 'image', mimeType: 'image/png', url }], parentToolCallId: null } as SillageEvent)
  assert.equal(log.eventImage('one', message.seq, 0), url)
  const lazy = log.readWithBodies('one', message.seq - 1, 1)[0]!.event as { blocks: { url: string; width?: number; height?: number }[] }
  assert.deepEqual([lazy.blocks[0]!.width, lazy.blocks[0]!.height], [640, 480])
  assert.match(lazy.blocks[0]!.url, /\/events\/\d+\/images\/0$/)

  // Small images are cheaper inline.
  log.append('one', viewed('iVBORw0KGgo='))
  assert.ok(stored('one', 4).payload.includes('iVBORw0KGgo='))
})

test('socket replay never reads an external image just to send its reference or measure the gap', (t) => {
  const { db, media, conversation } = setup(t)
  conversation('one')
  const log = new EventLog(db, media)
  const url = `data:image/png;base64,${png()}`
  const { seq } = log.append('one', {
    type: 'message.completed', messageId: 'm', role: 'assistant', parentToolCallId: null,
    blocks: [{ type: 'image', mimeType: 'image/png', url }],
  })
  const read = t.mock.method(media, 'read')
  const limits = { rows: 10, bytes: 4096 }
  const projected = log.readForSocket('one', 0, seq, { ...limits, bodies: true })
  assert.equal(projected?.length, 1)
  assert.equal(read.mock.callCount(), 0)
  assert.equal(log.readForSocket('one', 0, seq, { ...limits, bodies: false }), null)
  assert.equal(read.mock.callCount(), 0)
  assert.equal(log.eventImage('one', seq, 0), url)
})

test('forks share the files; the collector removes them once no conversation needs them', async (t) => {
  const { db, media, conversation, files } = setup(t)
  conversation('source')
  conversation('fork')
  const log = new EventLog(db, media)
  const image = png()
  log.append('source', viewed(image))
  log.append('source', viewed(image))
  assert.equal(files().length, 1, 'the same bytes are stored once')
  await log.copyThrough('source', 'fork', 2)
  db.delete(conversations).where(eq(conversations.id, 'source')).run()

  const maintenance = new JournalMediaMaintenance(db, media, async () => Infinity)
  const later = Date.now() + 2 * 24 * 60 * 60 * 1000
  assert.equal(await maintenance.collect(later), 0, 'the fork still shows the image')
  assert.deepEqual(log.toolOutput('fork', 'read')?.output, (viewed(image) as { output: unknown }).output)
  assert.equal(await maintenance.collect(), 0, 'recent files are left alone')

  db.delete(conversations).where(eq(conversations.id, 'fork')).run()
  assert.equal(await maintenance.collect(later), 1)
  assert.equal(files().length, 0)
})

test('journals written before the move are rewritten in place, and the move waits for disk space', async (t) => {
  const { db, media, conversation, files, stored } = setup(t)
  conversation('old')
  // Written as before this change: no media store, images inline.
  const before = new EventLog(db)
  const image = png()
  before.append('old', { type: 'tool.started', toolCallId: 'read', name: 'Read', input: {}, parentToolCallId: null })
  before.append('old', viewed(image), rawResult(image))
  before.append('old', { type: 'turn.completed', stopReason: 'end_turn', costUsd: 0, inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 })
  const bytesBefore = db.select({ bytes: conversations.journalBytes }).from(conversations).get()!.bytes

  const full = new JournalMediaMaintenance(db, media, async () => -1)
  assert.equal((await full.moveAll()).paused, true)
  assert.equal(files().length, 0, 'nothing written without free space')

  const maintenance = new JournalMediaMaintenance(db, media, async () => Infinity)
  const progress = await maintenance.moveAll()
  assert.deepEqual([progress.conversations, progress.events, progress.paused], [1, 1, false])
  assert.ok(stored('old', 2).payload.includes(MEDIA_MARKER))
  const row = db.select({ bytes: conversations.journalBytes, moved: conversations.journalMediaMoved }).from(conversations).get()!
  assert.equal(row.moved, true)
  assert.ok(row.bytes < bytesBefore - 2 * image.length + 1000)
  const log = new EventLog(db, media)
  assert.deepEqual(log.read('old', 0, 10)[1]!.event, viewed(image))
  assert.deepEqual(log.rawOfTool('old', 'read').completed, rawResult(image))
  // Moved journals are not read again.
  assert.equal((await maintenance.moveAll()).conversations, 0)
})

test('a stopping daemon ends the move between two batches, and the next move finishes the journal', async (t) => {
  const { db, media, conversation, stored } = setup(t)
  conversation('old')
  const before = new EventLog(db)
  // One batch of twenty rows, then five more.
  for (let i = 0; i < 25; i++) {
    const image = png()
    before.append('old', viewed(image), rawResult(image))
  }
  const stopping = new AbortController()
  let rooms = 0
  // The shutdown comes while the first batch is written: the check before the next one sees it.
  const stopped = new JournalMediaMaintenance(db, media, async () => {
    if (++rooms === 2) stopping.abort()
    return Infinity
  })
  const progress = await stopped.moveAll(stopping.signal)
  assert.deepEqual([progress.conversations, progress.events, progress.paused], [0, 20, false], 'stopped, not short of space')
  assert.equal(rooms, 2, 'no batch after the stop')
  assert.ok(stored('old', 20).payload.includes(MEDIA_MARKER))
  assert.ok(!stored('old', 21).payload.includes(MEDIA_MARKER), 'the second batch is left as it was')
  assert.equal(db.select({ moved: conversations.journalMediaMoved }).from(conversations).get()!.moved, false)

  const next = await new JournalMediaMaintenance(db, media, async () => Infinity).moveAll()
  assert.deepEqual([next.conversations, next.events], [1, 5], 'rows already moved are not rewritten')
  assert.ok(stored('old', 25).payload.includes(MEDIA_MARKER))
  assert.equal(db.select({ moved: conversations.journalMediaMoved }).from(conversations).get()!.moved, true)
})

test('journal rows of several megabytes are moved and lightened within a 128 MiB JS heap', { timeout: 90_000 }, async () => {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  for (const mode of ['move', 'lighten']) {
    await promisify(execFile)(process.execPath, ['--max-old-space-size=128', '--import', import.meta.resolve('tsx'), fileURLToPath(new URL('./fixtures/journal-media-memory.mts', import.meta.url)), mode], { timeout: 40_000 })
  }
})
