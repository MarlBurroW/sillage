import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import Fastify from 'fastify'
import { SchemaNewerError, checkMigrations, openDatabase, runMigrations, withoutForeignKeys, writeTransaction } from '@sillage/db'
import { loadConfig } from '../src/config.js'
import { registerHealthRoutes } from '../src/http/routes/health.js'
import { LifecycleRegistry } from '../src/lifecycle/registry.js'
import { runPendingMigrations } from '../src/migrations.js'

/** Operability guards: migration order, a schema newer than the release, config keys that do nothing, health evidence. */

const migrations = fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url))

function captureWarnings(t: TestContext): string[] {
  const seen: string[] = []
  const original = console.warn
  console.warn = (...args: unknown[]) => { seen.push(args.map(String).join(' ')) }
  t.after(() => { console.warn = original })
  return seen
}

test('migration journal dates strictly increase, or Drizzle skips the out-of-order one forever', () => {
  const journal = JSON.parse(readFileSync(join(migrations, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string; when: number }[] }
  for (let i = 1; i < journal.entries.length; i++) {
    const [previous, current] = [journal.entries[i - 1]!, journal.entries[i]!]
    assert.ok(current.when > previous.when, `${current.tag} is dated before ${previous.tag}: regenerate it after rebasing`)
  }
})

async function migrationSteps(dir: string) {
  const folder = join(dir, 'migrations')
  await cp(migrations, folder, { recursive: true, filter: path => !path.endsWith('_snapshot.json') })
  const journalPath = join(folder, 'meta', '_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { idx: number }[] }
  const through = (idx: number) => writeFile(journalPath, JSON.stringify({
    ...journal, entries: journal.entries.filter(entry => entry.idx <= idx),
  }))
  return { folder, through }
}

test('0112 recognizes old MCP grants and local stdio without guessing from a personal key label', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-origin-upgrade-'))
  const { db, sqlite } = openDatabase(join(dir, 'test.db'))
  t.after(async () => {
    sqlite.close()
    await rm(dir, { recursive: true, force: true })
  })
  const { folder, through } = await migrationSteps(dir)
  await through(111)
  runPendingMigrations(db, folder)
  sqlite.exec(`
    INSERT INTO users (id, username, password_hash, display_name, created_at) VALUES ('u', 'alice', '', 'Alice', 1);
    INSERT INTO api_tokens (id, token_hash, hint, label, user_id, scopes, project_ids, agent, config, created_at) VALUES
      ('grant', 'oauth:grant', '', 'Renamed', 'u', '[]', '[]', 'codex', '{}', 1),
      ('key', 'ordinary', '', 'MCP (stdio)', 'u', '[]', '[]', 'codex', '{}', 1);
  `)
  const insert = sqlite.prepare(`INSERT INTO conversations (id, user_id, title, agent, config, status, created_at, updated_at, created_by_token_id, origin_label)
    VALUES (?, 'u', 'Test', 'codex', '{}', 'idle', 1, 1, ?, ?)`)
  insert.run('oauth', 'grant', 'Client')
  insert.run('stdio', null, 'MCP (stdio)')
  insert.run('key', 'key', 'MCP (stdio)')
  insert.run('deleted', 'gone', 'OAuth · chatgpt.com')
  insert.run('manual', null, null)
  await through(112)
  runPendingMigrations(db, folder)
  assert.deepEqual(sqlite.prepare("SELECT id FROM conversations WHERE origin_transport = 'mcp' ORDER BY id").pluck().all(), ['oauth', 'stdio'])
  assert.deepEqual(sqlite.prepare('SELECT id FROM conversations WHERE origin_transport IS NULL ORDER BY id').pluck().all(), ['deleted', 'key', 'manual'])
})

test('upgrading a populated 0083 database preserves legacy messages and keeps new receipts on restart', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-delivery-upgrade-'))
  const file = join(dir, 'test.db')
  let connection = openDatabase(file)
  t.after(async () => {
    if (connection.sqlite.open) connection.sqlite.close()
    await rm(dir, { recursive: true, force: true })
  })
  const { folder, through } = await migrationSteps(dir)
  const { db, sqlite } = connection
  await through(83)
  runPendingMigrations(db, folder)
  sqlite.exec(`
    INSERT INTO users (id, username, password_hash, display_name, created_at) VALUES ('u', 'alice', '', 'Alice', 1);
    INSERT INTO conversations (id, user_id, title, agent, config, status, last_seq, created_at, updated_at)
      VALUES ('c', 'u', 'Existing thread', 'codex', '{}', 'idle', 1, 1, 2);
    INSERT INTO events (conversation_id, seq, ts, type, payload) VALUES
      ('c', 1, 2, 'message.queued', '{"type":"message.queued","queueId":"old","text":"Follow up","attachmentCount":1}');
  `)
  const history = sqlite.prepare('SELECT * FROM events').all()
  const conversation = sqlite.prepare('SELECT * FROM conversations').get()

  // The delivery table arrives in 0086, after the browser device migrations 0084 and 0085.
  await through(86)
  runPendingMigrations(db, folder)
  assert.equal(sqlite.prepare('SELECT count(*) FROM message_deliveries').pluck().get(), 0)
  sqlite.exec(`INSERT INTO message_deliveries (conversation_id, client_message_id, queue_id, fingerprint, state, visible)
    VALUES ('c', 'client', 'new', 'digest', 'done', 0)`)
  sqlite.close()

  connection = openDatabase(file)
  runPendingMigrations(connection.db, folder)
  const reopened = connection.sqlite
  assert.deepEqual(reopened.prepare('SELECT queue_id FROM message_deliveries').pluck().all(), ['new'])
  assert.deepEqual(reopened.prepare('SELECT * FROM conversations').get(), conversation)
  assert.deepEqual(reopened.prepare('SELECT * FROM events').all(), history)
  assert.deepEqual(reopened.pragma('foreign_key_check'), [])
  assert.equal(reopened.pragma('integrity_check', { simple: true }), 'ok')
})

test('a database migrated by a newer release is reported, and refused in strict mode', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-ops-checks-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.db'))
  t.after(() => sqlite.close())
  runMigrations(db, migrations)
  assert.deepEqual(checkMigrations(db, migrations), { newerThanRelease: false, skipped: 0 })

  // A later release's migration, as after rolling back to this one.
  db.run(sql`INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('from-the-future', ${Date.now() + 86_400_000})`)
  const warnings = captureWarnings(t)
  assert.equal(checkMigrations(db, migrations).newerThanRelease, true)
  assert.match(warnings.join('\n'), /migrated by a newer Sillage release/)

  process.env.SILLAGE_STRICT_SCHEMA = '1'
  t.after(() => { delete process.env.SILLAGE_STRICT_SCHEMA })
  assert.throws(() => checkMigrations(db, migrations), SchemaNewerError)
})

test('a shipped migration that predates the last applied one is reported', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-ops-checks-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.db'))
  t.after(() => sqlite.close())
  runMigrations(db, migrations)
  // As if one migration had been merged with an older date than the last applied one.
  db.run(sql`DELETE FROM __drizzle_migrations WHERE rowid = (SELECT min(rowid) + 1 FROM __drizzle_migrations)`)
  const warnings = captureWarnings(t)
  assert.equal(checkMigrations(db, migrations).skipped, 1)
  assert.match(warnings.join('\n'), /will not run/)
})

test('foreign keys are switched off only outside a transaction, and always back on after', (t) => {
  const { db, sqlite } = openDatabase(':memory:')
  t.after(() => sqlite.close())
  const checked = () => db.all<{ foreign_keys: number }>(sql`PRAGMA foreign_keys`)[0]?.foreign_keys
  // Inside one, SQLite would ignore the switch and run the body checked after all.
  assert.throws(() => writeTransaction(db, () => withoutForeignKeys(db, () => 1)), /inside a transaction/)
  assert.equal(withoutForeignKeys(db, checked), 0)
  assert.equal(checked(), 1)
  assert.throws(() => withoutForeignKeys(db, () => { throw new Error('body failed') }), /body failed/)
  assert.equal(checked(), 1)
})

test('unknown and retired config keys are named instead of silently ignored', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-ops-config-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'config.toml')
  await writeFile(file, '[limits]\nmax_concurent_sessions = 3\nmax_attachment_bytes = 1000\n[retention]\narchived_events_days = 30\nauto_archive_days = 7\n[sever]\nport = 8000\n')
  const previous = process.env.SILLAGE_CONFIG
  process.env.SILLAGE_CONFIG = file
  t.after(() => { if (previous === undefined) delete process.env.SILLAGE_CONFIG; else process.env.SILLAGE_CONFIG = previous })
  const warnings = captureWarnings(t)

  const config = loadConfig()
  assert.equal(config.retention.autoArchiveDays, 7, 'known keys still apply')
  const text = warnings.join('\n')
  assert.match(text, /unknown setting limits\.maxConcurentSessions is ignored/)
  assert.match(text, /unknown setting sever is ignored/)
  assert.match(text, /retention\.archivedEventsDays has no effect and can be removed/)
  assert.match(text, /limits\.maxAttachmentBytes has no effect/)
  assert.doesNotMatch(text, /autoArchiveDays/)
})

test('health stays ok and reports the event loop and the schema state', async (t) => {
  const app = Fastify()
  const lifecycle = new LifecycleRegistry(app.log)
  registerHealthRoutes(app, lifecycle)
  lifecycle.start()
  t.after(async () => { await app.close(); await lifecycle.stop() })
  const body = (await app.inject({ url: '/api/health' })).json()
  assert.equal(body.status, 'ok')
  assert.deepEqual(Object.keys(body.loop).sort(), ['maxMs', 'p99Ms'])
  assert.equal(body.schema, 'current')
})
