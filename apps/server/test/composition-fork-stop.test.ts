import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sql } from 'drizzle-orm'
import { conversations, openDatabase, projects, type Db } from '@sillage/db'
import { defaultConfigFor, type SillageEvent } from '@sillage/protocol'
import { bootRealApp } from './composition-support.js'

/**
 * A fork still copying its journal when the daemon stops (card 331): the ordered stop ends the
 * copy between two slices while the server still answers, so the request is told, and nothing of
 * the fork is left in the database it closes.
 */

/** Journal rows without a conversation: a fork's copy in progress. */
const copying = (db: Db) => db.all<{ id: string }>(sql`SELECT DISTINCT conversation_id AS id FROM events WHERE conversation_id NOT IN (SELECT id FROM conversations)`)

test('a daemon stopped mid-fork answers the request with 503 and leaves nothing of the fork', async (t) => {
  const { services, port, stop } = await bootRealApp(t, 'server')
  const setup = await fetch(`http://127.0.0.1:${port}/api/auth/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'owner', displayName: 'Owner', password: 'fork-stop-test-password' }),
  })
  assert.equal(setup.status, 201, await setup.clone().text())
  const cookie = setup.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
  const { id: userId } = await (await fetch(`http://127.0.0.1:${port}/api/auth/me`, { headers: { cookie } })).json() as { id: string }

  // Copilot has no native fork: the fork gets portable context, and no CLI is involved.
  const { db, log } = services
  db.insert(projects).values({ id: 'project', name: 'Project', workspacePath: services.config.paths.data, ownerId: userId, visibility: 'private', createdAt: 1 }).run()
  db.insert(conversations).values({ id: 'source', projectId: 'project', userId, title: 'Paint', agent: 'copilot', config: JSON.stringify(defaultConfigFor('copilot')), status: 'idle', createdAt: 1, updatedAt: 1 }).run()
  // Several slices of 1,000 rows.
  log.appendBatch('source', Array.from({ length: 2500 }, (_, index) => ({
    ts: 10 + index,
    event: { type: 'message.completed', messageId: `step${index}`, role: 'assistant', parentToolCallId: null, blocks: [{ type: 'text', text: `Beige wall, coat ${index}` }] } as SillageEvent,
  })))

  const forking = fetch(`http://127.0.0.1:${port}/api/conversations/source/fork`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ throughSeq: 2500 }),
  })
  while (copying(db).length === 0) await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(await stop(), [], 'every shutdown step succeeds')

  const response = await forking
  assert.equal(response.status, 503)
  assert.equal((await response.json() as { error: { code: string } }).error.code, 'fork_interrupted')

  const reopened = openDatabase(services.config.paths.database)
  t.after(() => reopened.sqlite.close())
  assert.deepEqual(copying(reopened.db), [])
  assert.deepEqual(reopened.db.select({ id: conversations.id }).from(conversations).all(), [{ id: 'source' }])
  assert.deepEqual(reopened.db.all(sql`SELECT key FROM app_settings WHERE key LIKE 'forkCopy:%'`), [])
})
