import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { conversations, events, openDatabase, projects, runMigrations, users, type Db } from '@sillage/db'
import type { SillageEvent, StorageDto } from '@sillage/protocol'
import { EventLog } from '../src/events/event-log.js'
import { JournalMedia } from '../src/events/journal-media.js'
import { JournalMediaMaintenance } from '../src/events/journal-media-maintenance.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerStorageRoutes } from '../src/http/routes/storage.js'
import type { Notifications } from '../src/notifications/dispatcher.js'
import { compactionState, requestCompaction, runPendingCompaction, vacuumMode } from '../src/storage/compaction.js'
import { LIGHTENED_OUTPUT_CHARS, deleteArchived, estimates, lightenArchived, lightenOutput } from '../src/storage/retention.js'
import { StorageService } from '../src/storage/service.js'

const MIGRATIONS = fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url))
const DAY = 24 * 60 * 60 * 1000

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'sillage-storage-'))
  const database = join(dir, 'sillage.db')
  const { db, sqlite } = openDatabase(database)
  t.after(() => { if (sqlite.open) sqlite.close(); rmSync(dir, { recursive: true, force: true }) })
  runMigrations(db, MIGRATIONS)
  for (const id of ['admin', 'member']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', isAdmin: id === 'admin', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'Test', workspacePath: dir, ownerId: 'admin', visibility: 'private', createdAt: 1 }).run()
  const conversation = (id: string, archivedAt: number | null = null) => db.insert(conversations).values({
    id, projectId: 'p', userId: 'admin', title: id, agent: 'claude', config: '{}', status: 'idle', createdAt: Date.now(), updatedAt: Date.now(), archivedAt,
  }).run()
  return { dir, database, db, sqlite, conversation, log: new EventLog(db) }
}

const bigOutput = (toolCallId: string): SillageEvent => ({ type: 'tool.completed', toolCallId, isError: false, durationMs: 1, output: 'x'.repeat(50_000) })
const turnEnd: SillageEvent = { type: 'turn.completed', stopReason: 'end_turn', costUsd: 0, inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 }

test('lightened outputs keep their beginning and their shape', () => {
  assert.equal(lightenOutput('a'.repeat(9000)), 'a'.repeat(LIGHTENED_OUTPUT_CHARS))
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'sillage-media:sha256:' + '0'.repeat(64) } }
  assert.deepEqual(lightenOutput([{ type: 'text', text: 'b'.repeat(9000) }, image]), [{ type: 'text', text: 'b'.repeat(LIGHTENED_OUTPUT_CHARS) }, image])
  assert.equal(typeof lightenOutput({ results: 'c'.repeat(9000) }), 'string')
})

test('retention lightens archived sessions past the delay and nothing else', async (t) => {
  const { db, conversation, log } = setup(t)
  conversation('old', Date.now() - 40 * DAY)
  conversation('recent', Date.now() - 5 * DAY)
  conversation('active')
  for (const id of ['old', 'recent', 'active']) {
    log.append(id, { type: 'tool.started', toolCallId: 'a', name: 'Bash', input: { command: 'ls' }, parentToolCallId: null }, { native: 'start' })
    log.append(id, bigOutput('a'), { native: 'x'.repeat(20_000) })
    log.append(id, turnEnd, { usage: { input_tokens: 1 } })
  }
  const before = (id: string) => db.select({ bytes: conversations.journalBytes }).from(conversations).where(eq(conversations.id, id)).get()!.bytes
  const oldBefore = before('old')
  assert.deepEqual(estimates(db, [30], null, 'lighten').map((entry) => [entry.sessions, entry.bytes]), [[1, null]])

  const result = await lightenArchived(db, 30)
  assert.equal(result.sessions, 1)
  assert.ok(result.bytes > 60_000)
  const output = log.read('old', 0, 10)[1]!.event as { output: string; outputLightened?: number }
  assert.equal(output.output.length, LIGHTENED_OUTPUT_CHARS)
  assert.ok(output.outputLightened! > 50_000)
  assert.equal(log.rawOfTool('old', 'a').started, null, 'native lines are gone')
  assert.deepEqual(log.lastRawOfType('old', 'turn.completed', 10), { usage: { input_tokens: 1 } }, 'turn ends keep theirs')
  assert.ok(before('old') < oldBefore - 60_000)
  // The others are untouched; a second pass finds nothing left to do.
  assert.equal((log.read('recent', 0, 10)[1]!.event as { output: string }).output.length, 50_000)
  assert.equal((log.read('active', 0, 10)[1]!.event as { output: string }).output.length, 50_000)
  assert.equal((await lightenArchived(db, 30)).sessions, 0)
})

test('deleting archived sessions removes them through the given path, journal first', async (t) => {
  const { db, conversation, log } = setup(t)
  conversation('gone', Date.now() - 200 * DAY)
  conversation('kept', Date.now() - 10 * DAY)
  for (let i = 0; i < 1200; i++) log.append('gone', { type: 'turn.started' } as SillageEvent)
  log.append('kept', turnEnd)
  const removed: string[] = []
  const result = await deleteArchived(db, 180, async (id) => {
    removed.push(id)
    // Most of the journal is gone before the conversation itself: no single huge delete.
    assert.ok(db.select().from(events).where(eq(events.conversationId, id)).all().length <= 1000)
    db.delete(conversations).where(eq(conversations.id, id)).run()
  })
  assert.deepEqual(removed, ['gone'])
  assert.equal(result.sessions, 1)
  assert.ok(db.select().from(conversations).where(eq(conversations.id, 'kept')).get())
})

test('conversion copies the database into incremental mode, checks it and swaps it in', (t) => {
  const { dir, database, sqlite, conversation, log } = setup(t)
  // An instance created before incremental mode existed.
  sqlite.pragma('auto_vacuum = NONE')
  sqlite.exec('VACUUM')
  conversation('one')
  for (let i = 0; i < 300; i++) log.append('one', bigOutput(`t${i}`))
  sqlite.exec(`DELETE FROM events WHERE seq > 10`)
  assert.equal(vacuumMode(sqlite), 'none')
  sqlite.close()
  const sizeBefore = statSync(database).size

  requestCompaction(dir, { workDir: dir, when: 'now' })
  assert.equal(compactionState(dir).state, 'scheduled')
  const messages: string[] = []
  runPendingCompaction(database, dir, (message) => messages.push(message))
  const state = compactionState(dir)
  assert.equal(state.state, 'done', JSON.stringify(state))
  assert.ok(state.result!.after < sizeBefore / 2)
  const { db: after, sqlite: reopened } = openDatabase(database)
  assert.equal(vacuumMode(reopened), 'incremental')
  assert.equal(after.select().from(events).all().length, 10)
  reopened.close()
  // Nothing is left to run at the next start.
  runPendingCompaction(database, dir, (message) => messages.push(message))
  assert.equal(messages.filter((message) => message.includes('copying')).length, 1)
})

test('a conversion interrupted while swapping finishes at the next start, and never starts on an empty database', (t) => {
  const { dir, database, sqlite } = setup(t)
  sqlite.close()
  const target = join(dir, 'copy.db')
  writeFileSync(target, readFileSync(database))
  rmSync(database)
  writeFileSync(join(dir, 'storage-compaction-status.json'), JSON.stringify({ state: 'swapping', at: Date.now(), target, before: 1 }))
  runPendingCompaction(database, dir, () => undefined)
  assert.ok(existsSync(database) && !existsSync(target))
  assert.equal(compactionState(dir).state, 'done')

  rmSync(database)
  writeFileSync(join(dir, 'storage-compaction-status.json'), JSON.stringify({ state: 'swapping', at: Date.now(), target, before: 1 }))
  assert.throws(() => runPendingCompaction(database, dir, () => undefined), /Restore the latest backup/)
})

test('a conversion without enough room leaves the database as it was', (t) => {
  const { dir, database, sqlite } = setup(t)
  sqlite.close()
  requestCompaction(dir, { workDir: join(dir, 'missing'), when: 'now' })
  runPendingCompaction(database, dir, () => undefined)
  const state = compactionState(dir)
  assert.equal(state.state, 'failed')
  assert.ok(existsSync(database))
})

function service(db: Db, sqlite: ReturnType<typeof openDatabase>['sqlite'], dir: string, database: string, dispatched: unknown[] = []) {
  const media = new JournalMedia(join(dir, 'journal-media'))
  return new StorageService({
    db, sqlite, databasePath: database, dataDir: dir, mediaDir: media.dir,
    media: new JournalMediaMaintenance(db, media, async () => Infinity),
    notifications: { dispatch: async (_user: string, notification: unknown) => { dispatched.push(notification) }, resolve: () => {} } as unknown as Notifications,
    deleteConversation: async (id) => { db.delete(conversations).where(eq(conversations.id, id)).run() },
    canRestart: false,
  })
}

test('measure, reclaim and alerts on a fresh (incremental) database', async (t) => {
  const { dir, database, db, sqlite, conversation, log } = setup(t)
  assert.equal(vacuumMode(sqlite), 'incremental', 'new databases are created incremental')
  conversation('one', Date.now() - 100 * DAY)
  for (let i = 0; i < 200; i++) log.append('one', bigOutput(`t${i}`), { native: 'y'.repeat(5000) })
  const dispatched: unknown[] = []
  const storage = service(db, sqlite, dir, database, dispatched)

  const measured = await storage.measure.measure()
  assert.ok(measured.parts.tools > 200 * 50_000 && measured.parts.raw > 200 * 5000)
  assert.ok(measured.conversations.one![1] > 200 * 40_000)
  const status = storage.status()
  assert.equal(status.measure.state, 'ready')
  assert.ok(status.retention.find((entry) => entry.days === 90)!.bytes! > 0)

  storage.updateSettings({ retentionDays: 30, alertDatabaseBytes: 1024 })
  const sizeBefore = statSync(database).size
  await storage.nightly()
  sqlite.pragma('wal_checkpoint(TRUNCATE)')
  assert.ok(statSync(database).size < sizeBefore, 'lightened pages went back to the disk')
  assert.equal(storage.status().database.freeBytes, 0)
  // One administrator: the database alert reaches them (the disk one depends on the test machine).
  assert.ok(dispatched.some((entry) => (entry as { toast?: { reason: string } }).toast?.reason === 'database'))
})

test('routes are for administrators', async (t) => {
  const { dir, database, db, sqlite } = setup(t)
  const app = Fastify()
  app.addHook('preHandler', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-test-user']))).get()
  })
  registerErrorHandler(app)
  registerStorageRoutes(app, service(db, sqlite, dir, database))
  t.after(() => app.close())
  assert.equal((await app.inject({ method: 'GET', url: '/api/storage', headers: { 'x-test-user': 'member' } })).statusCode, 403)
  const ok = await app.inject({ method: 'GET', url: '/api/storage', headers: { 'x-test-user': 'admin' } })
  assert.equal(ok.statusCode, 200)
  assert.equal(ok.json<StorageDto>().database.mode, 'incremental')
  const patched = await app.inject({ method: 'PATCH', url: '/api/storage/settings', headers: { 'x-test-user': 'admin' }, payload: { deleteArchivedDays: 180 } })
  assert.equal(patched.json<{ deleteArchivedDays: number }>().deleteArchivedDays, 180)
  assert.equal((await app.inject({ method: 'PATCH', url: '/api/storage/settings', headers: { 'x-test-user': 'member' }, payload: { deleteArchivedDays: 90 } })).statusCode, 403)
  const scheduled = await app.inject({ method: 'POST', url: '/api/storage/compaction', headers: { 'x-test-user': 'admin' }, payload: { workDir: dir, when: 'idle' } })
  assert.equal(scheduled.statusCode, 202)
  assert.equal((await app.inject({ method: 'GET', url: '/api/storage', headers: { 'x-test-user': 'admin' } })).json<StorageDto>().compaction.state, 'scheduled')
  assert.equal((await app.inject({ method: 'POST', url: '/api/storage/compaction', headers: { 'x-test-user': 'admin' }, payload: { workDir: '/nonexistent', when: 'now' } })).statusCode, 400)
})

