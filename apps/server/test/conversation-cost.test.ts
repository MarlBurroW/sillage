import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import Fastify from 'fastify'
import { conversations, openDatabase, projects, runMigrations, turnUsage, users } from '@sillage/db'
import { DEFAULT_CONFIGS, type ConversationDto } from '@sillage/protocol'
import type { AgentRegistry } from '../src/agents/registry.js'
import { AttachmentStore } from '../src/attachments/store.js'
import type { Config } from '../src/config.js'
import { EventLog } from '../src/events/event-log.js'
import type { AppContext } from '../src/http/context.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerConversationRoutes } from '../src/http/routes/conversations.js'
import { PriceCatalog } from '../src/pricing/catalog.js'
import { usageSummary } from '../src/pricing/conversation-usage.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import type { WebhookService } from '../src/webhooks/service.js'
import { AppEvents } from '../src/events/app-events.js'

async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-conversation-cost-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const database = join(dir, 'test.sqlite')
  const { db, sqlite } = openDatabase(database)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'Owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'Project', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  // The row's sum of CLI-reported costs, deliberately unlike what the recorded turns are worth.
  db.insert(conversations).values({
    id: 'c', projectId: 'project', userId: 'owner', title: 'Session', agent: 'claude', config: JSON.stringify(DEFAULT_CONFIGS.claude),
    status: 'idle', costUsd: 99, createdAt: 1, updatedAt: 1,
  }).run()
  db.insert(turnUsage).values({ conversationId: 'c', seq: 1, model: 'claude-opus-5-5', ts: 1, userId: 'owner', projectId: 'project', agent: 'claude', inputTokens: 1_000, outputTokens: 200, cacheReadTokens: 5_000 }).run()
  const prices = new PriceCatalog(db, async () => { throw new Error('offline') })
  const log = new EventLog(db)
  log.thread.stop()

  const app = Fastify({ logger: { level: 'error' } })
  app.addHook('onRequest', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, 'owner')).get()
  })
  registerErrorHandler(app)
  const ctx = { db, config: { server: { port: 7317, publicUrl: 'https://example.test' }, paths: { data: dir, database, memory: join(dir, 'memory'), worktrees: join(dir, 'worktrees') } } as Config } as AppContext
  const sessions = {} as unknown as SessionManager
  registerConversationRoutes(app, ctx, { events: new AppEvents(), log, sessions, registry: {} as AgentRegistry, attachments: new AttachmentStore(db, join(dir, 'uploads')), webhooks: {} as WebhookService, prices })
  t.after(() => app.close())
  return { app, priced: usageSummary(db, prices, 'c')!.costUsd }
}

test('a conversation carries one cost, priced from its recorded turns, in lists and single reads alike', async (t) => {
  const { app, priced } = await harness(t)
  assert.ok(priced !== null && priced > 0 && priced !== 99)

  const single = (await app.inject({ url: '/api/conversations/c' })).json() as ConversationDto
  const [listed] = (await app.inject({ url: '/api/conversations' })).json() as ConversationDto[]
  const projectListed = ((await app.inject({ url: '/api/projects/project/conversations' })).json() as ConversationDto[])[0]
  for (const [name, dto] of Object.entries({ single, listed, projectListed })) {
    assert.equal('costUsd' in dto!, false, `${name}: no second cost beside the metrics`)
    assert.equal(dto!.metrics.costUsd, priced, name)
  }
})
