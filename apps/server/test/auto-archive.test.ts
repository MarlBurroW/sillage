import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { isNotNull } from 'drizzle-orm'
import { conversationReads, conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { archiveStaleConversations } from '../src/conversations/auto-archive.js'
import { AppEvents, type ListsChange } from '../src/events/app-events.js'

const DAY_MS = 24 * 60 * 60 * 1000

test('the archive pass tells whoever lists the sessions it archives', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-auto-archive-'))
  const { db, sqlite } = openDatabase(join(dir, 'test.db'))
  t.after(async () => { sqlite.close(); await rm(dir, { recursive: true, force: true }) })
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  for (const id of ['owner', 'other']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'p', workspacePath: join(dir, 'p'), ownerId: 'owner', visibility: 'shared', createdAt: 1 }).run()
  const old = Date.now() - 30 * DAY_MS
  const conversation = (id: string, userId: string, projectId: string | null, updatedAt = old) => {
    db.insert(conversations).values({ id, projectId, userId, title: id, agent: 'claude', config: '{}', status: 'idle', createdAt: 1, updatedAt }).run()
    // Read by its owner: the pass archives nothing its owner has not seen.
    db.insert(conversationReads).values({ conversationId: id, userId, lastReadSeq: 0, updatedAt: 1 }).run()
  }
  conversation('in-project', 'owner', 'p')
  conversation('also-in-project', 'other', 'p')
  conversation('owners-discussion', 'owner', null)
  conversation('others-discussion', 'other', null)
  conversation('recent', 'owner', 'p', Date.now())

  const events = new AppEvents()
  const changes: ListsChange[] = []
  events.on('listsChanged', (change) => changes.push(change))
  assert.equal(archiveStaleConversations(db, events, 7), 4)
  assert.deepEqual(db.select({ id: conversations.id }).from(conversations).where(isNotNull(conversations.archivedAt)).all().map((row) => row.id).sort(),
    ['also-in-project', 'in-project', 'others-discussion', 'owners-discussion'])
  // Once for the project sessions, whoever reads them, and once per account for its discussions.
  assert.deepEqual(changes, [
    { reach: 'shared', kinds: ['conversations'] },
    { reach: 'personal', userId: 'owner', kinds: ['conversations'] },
    { reach: 'personal', userId: 'other', kinds: ['conversations'] },
  ])

  changes.length = 0
  assert.equal(archiveStaleConversations(db, events, 7), 0)
  assert.deepEqual(changes, [], 'a pass that archives nothing announces nothing')
})
