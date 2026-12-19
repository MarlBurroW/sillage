import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { isNotNull } from 'drizzle-orm'
import { apiTokens, conversations, openDatabase, projects, runMigrations, users, webhookDeliveries } from '@sillage/db'
import type { SillageEvent, TurnOutcome, WebhookPayload } from '@sillage/protocol'
import { EventLog } from '../src/events/event-log.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import { WebhookService } from '../src/webhooks/service.js'

/** An API caller learns how its task's turn ended without knowing which CLI ran it. */
test('webhook: task.completed carries the outcome next to the CLI\'s own word', async (t) => {
  const { db, sqlite } = openDatabase(':memory:')
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'Test', workspacePath: '/tmp', ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  db.insert(apiTokens).values({
    id: 'token', tokenHash: 'hash', hint: 'sk', label: 'CI', userId: 'owner', scopes: '[]', projectIds: '[]', agent: 'claude', config: '{}',
    webhookUrl: 'https://ci.example/hook', webhookSecret: 'secret', createdAt: 1,
  }).run()
  db.insert(conversations).values({
    id: 'task', projectId: 'project', userId: 'owner', title: 'Task', agent: 'claude', config: '{}', status: 'idle', createdByTokenId: 'token', createdAt: 1, updatedAt: 1,
  }).run()
  // The consumer's endpoint: delivery itself is not under test, the persisted payload is.
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }))

  const log = new EventLog(db)
  const service = new WebhookService(db, log, {} as SessionManager, '')
  service.start()
  const end = (stopReason: string, outcome?: TurnOutcome): SillageEvent =>
    ({ type: 'turn.completed', stopReason, ...(outcome ? { outcome } : {}), costUsd: 0, inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 })
  // Journals from before the field carry the word alone.
  log.append('task', end('error_max_turns'))
  log.append('task', end('completed', 'completed'))
  log.append('task', end('cancelled'))

  const payloads = db.select().from(webhookDeliveries).all()
    .map((row) => JSON.parse(row.payload) as WebhookPayload)
    .sort((a, b) => a.seq - b.seq)
  // The first delivery pass is under way: let it finish before the database closes.
  const delivered = () => db.select().from(webhookDeliveries).where(isNotNull(webhookDeliveries.deliveredAt)).all().length
  for (let i = 0; i < 100 && delivered() === 0; i++) await new Promise((resolve) => setTimeout(resolve, 10))
  service.stop()
  sqlite.close()

  assert.deepEqual(
    payloads.map((payload) => [payload.type, payload.stopReason, payload.outcome]),
    [['task.completed', 'error_max_turns', 'failed'], ['task.completed', 'completed', 'completed'], ['task.completed', 'cancelled', 'interrupted']],
  )
})
