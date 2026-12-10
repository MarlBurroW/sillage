import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import type { SillageEvent } from '@sillage/protocol'
import { EventLog } from '../src/events/event-log.js'
import { backfillProgressUpdates } from '../src/events/progress-update-backfill.js'
import { ThreadProjection } from '../src/events/thread-projection.js'
import { searchMessages } from '../src/search/search-messages.js'

const REASONING = 'CAQSxw4KEAgUGAI4AUIIdGhpbmtpbmcSDIWhDVV5IVH9j1BusxoMm8e4Hlt+'
const NARRATION = 'CAQStwcKEQgUGAI4AUIJbmFycmF0aW9uEgwh2xqG50z7JhEwj9saDHSofICu'

test('old threads get back the messages hidden in reasoning, in the thread and in search, once', async (t) => {
  const { db, sqlite } = openDatabase(':memory:')
  t.after(() => sqlite.close())
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'u', username: 'u', displayName: 'u', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'Test', workspacePath: '/tmp', ownerId: 'u', visibility: 'private', createdAt: 1 }).run()
  db.insert(conversations).values({ id: 'c', projectId: 'p', userId: 'u', title: 'c', agent: 'claude', config: '{}', status: 'idle', createdAt: 1, updatedAt: 1 }).run()
  const log = new EventLog(db)
  const old = (text: string, signature: string) => log.append('c',
    { type: 'message.completed', messageId: 'm', role: 'assistant', blocks: [{ type: 'thinking', text }], parentToolCallId: null } satisfies SillageEvent,
    { type: 'assistant', message: { id: 'm', content: [{ type: 'thinking', thinking: text, signature }] } })
  old('Weighing the margin', REASONING)
  old('Je corrige les séparateurs.\n\n', NARRATION)
  const projection = new ThreadProjection(db, log)
  t.after(() => projection.stop())
  while (!projection.advance('c'));

  assert.equal(await backfillProgressUpdates(db), 1)
  assert.deepEqual(log.read('c', 0, 10).map(({ event }) => event.type === 'message.completed' && event.blocks), [
    [{ type: 'thinking', text: 'Weighing the margin' }],
    [{ type: 'text', text: 'Je corrige les séparateurs.', summarized: true }],
  ])
  assert.equal(searchMessages(db, 'u', 'séparateurs', 10).length, 1)
  assert.equal(searchMessages(db, 'u', 'margin', 10).length, 0, 'reasoning stays out of search')
  while (!projection.advance('c'));
  const rows = db.all<{ payload: string }>(sql`select payload from thread_projection_rows where conversation_id = 'c' and category = 'item'`)
  assert.equal(rows.length, 1)
  assert.match(rows[0]!.payload, /"summarized":true/)

  old('Une autre note.', NARRATION)
  assert.equal(await backfillProgressUpdates(db), 0, 'runs once')
})
