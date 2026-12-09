import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { conversations, events, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { JournalMedia } from '../../src/events/journal-media.js'
import { JournalMediaMaintenance } from '../../src/events/journal-media-maintenance.js'
import { lightenConversation } from '../../src/storage/retention.js'

const COUNT = 15
const dir = await mkdtemp(join(tmpdir(), 'sillage-journal-memory-'))
const { db, sqlite } = openDatabase(join(dir, 'test.db'))
try {
  runMigrations(db, fileURLToPath(new URL('../../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'u', username: 'u', displayName: 'u', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'p', workspacePath: dir, ownerId: 'u', visibility: 'private', createdAt: 1 }).run()
  db.insert(conversations).values({ id: 'c', projectId: 'p', userId: 'u', title: 'c', agent: 'codex', config: '{}', status: 'idle', createdAt: 1, updatedAt: 1 }).run()
  for (let seq = 1; seq <= COUNT; seq++) {
    // Text outside Latin-1 makes V8 hold the whole row on two bytes per character.
    const raw = JSON.stringify(Array.from({ length: 8 }, () => ({ text: '漢', url: `data:image/png;base64,${randomBytes(750_000).toString('base64')}` })))
    db.insert(events).values({ conversationId: 'c', seq, type: 'message.completed', payload: '{}', raw, ts: 1 }).run()
  }
  if (process.argv[2] === 'move') {
    const progress = await new JournalMediaMaintenance(db, new JournalMedia(join(dir, 'media')), async () => Infinity).moveAll()
    assert.deepEqual([progress.events, progress.paused], [COUNT, false])
  } else {
    assert.ok(await lightenConversation(db, 'c') > COUNT * 8_000_000)
  }
} finally {
  sqlite.close()
  await rm(dir, { recursive: true, force: true })
}
