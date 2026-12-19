import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import Fastify from 'fastify'
import { conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { DEFAULT_CONFIGS } from '@sillage/protocol'
import { bearerSecret, createApiToken, resolveApiToken } from '../src/auth/api-tokens.js'
import { registerV1Routes } from '../src/http/v1/index.js'
import { LifecycleRegistry } from '../src/lifecycle/registry.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { EventLog } from '../src/events/event-log.js'
import type { AgentRegistry } from '../src/agents/registry.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import type { WebhookService } from '../src/webhooks/service.js'
import type { Config } from '../src/config.js'
import { AppEvents } from '../src/events/app-events.js'

test('the v1 task list follows the project read rule, like the task it links to', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-v1-task-list-'))
  const database = join(dir, 'test.db')
  const { db, sqlite } = openDatabase(database)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  for (const id of ['owner', 'member']) {
    db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
  }
  db.insert(projects).values({ id: 'project', name: 'Project', workspacePath: dir, ownerId: 'owner', visibility: 'shared', createdAt: 1 }).run()
  // No allowlist: the token reaches every project its account can read, and no more.
  const { row: token, secret } = createApiToken(db, { userId: 'member', label: 'Client', scopes: ['tasks:read'], projectIds: [],
    agent: 'claude', config: DEFAULT_CONFIGS.claude, executionPolicy: null, expiresAt: null, webhookUrl: null })
  db.insert(conversations).values({
    id: 'task', projectId: 'project', userId: 'member', agent: 'claude', title: 'Member task', status: 'idle',
    config: JSON.stringify(DEFAULT_CONFIGS.claude), createdByTokenId: token.id, createdAt: 1, updatedAt: 1,
  } as typeof conversations.$inferInsert).run()

  const ctx = { db, config: { server: { port: 7317, publicUrl: 'https://example.test' }, paths: { database } } as Config }
  const app = Fastify({ logger: { level: 'error' } })
  app.addHook('onRequest', async (request) => {
    const identity = resolveApiToken(db, bearerSecret(request.headers.authorization) ?? '')
    if (identity) { request.user = identity.user; request.apiToken = identity.token }
  })
  registerErrorHandler(app)
  const sessions = {} as unknown as SessionManager
  const lifecycle = new LifecycleRegistry(app.log)
  registerV1Routes(app, ctx, { events: new AppEvents(), log: new EventLog(db), sessions, registry: { all: () => [] } as unknown as AgentRegistry,
    webhooks: { trackMessage() {}, taskStopped() {} } as unknown as WebhookService }, lifecycle)
  t.after(async () => { await app.close(); await lifecycle.stop(); sqlite.close(); await rm(dir, { recursive: true, force: true }) })
  const get = (url: string) => app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${secret}` } })
  // Both scopes: the tasks this token launched, and every task of its account.
  const listed = async () => Promise.all(['token', 'user'].map(async (scope) =>
    ((await get(`/api/v1/tasks?scope=${scope}`)).json() as { id: string }[]).map((task) => task.id)))

  assert.deepEqual(await listed(), [['task'], ['task']], 'a member lists their task in a shared project')
  assert.equal((await get('/api/v1/tasks/task')).statusCode, 200)

  // The owner stops sharing: the member can no longer read the project, so neither the task nor
  // its listing may show it.
  db.update(projects).set({ visibility: 'private' }).where(eq(projects.id, 'project')).run()
  assert.equal((await get('/api/v1/tasks/task')).statusCode, 404)
  assert.deepEqual(await listed(), [[], []], 'the list leaves out a task whose project the member can no longer read')
})
