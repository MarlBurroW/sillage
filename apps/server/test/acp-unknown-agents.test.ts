import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import Fastify, { type InjectOptions } from 'fastify'
import {
  acpAgents, apiTokens, benchmarkPresets, benchmarks, boardLinks, conversations, events, messageDeliveries, openDatabase, personalWorkspaces, projects,
  runMigrations, scheduledTasks, users, userSettings,
} from '@sillage/db'
import { DEFAULT_BOARD_LINK_SETTINGS, DEFAULT_CLAUDE_CONFIG, defaultConfigFor, type AgentKind } from '@sillage/protocol'
import { AgentRegistry } from '../src/agents/registry.js'
import { AttachmentStore } from '../src/attachments/store.js'
import { createApiToken } from '../src/auth/api-tokens.js'
import { BenchmarkRunner } from '../src/benchmarks/runner.js'
import type { BoardSync } from '../src/board/board-sync.js'
import type { Config } from '../src/config.js'
import { AppEvents } from '../src/events/app-events.js'
import { EventLog } from '../src/events/event-log.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerApiTokenRoutes } from '../src/http/routes/api-tokens.js'
import { registerBenchmarkPresetRoutes } from '../src/http/routes/benchmark-presets.js'
import { registerBenchmarkRoutes } from '../src/http/routes/benchmarks.js'
import { registerBoardLinkRoutes } from '../src/http/routes/board-link.js'
import { registerConversationRoutes } from '../src/http/routes/conversations.js'
import { registerProjectRoutes } from '../src/http/routes/projects.js'
import { registerScheduleRoutes } from '../src/http/routes/schedules.js'
import { registerUserSettingsRoutes } from '../src/http/routes/user-settings.js'
import { makeSessionManager } from './session-support.js'

/**
 * The key of an added agent is valid by its form, so a request can name one nobody ever added:
 * nothing may start it, and no setting may keep it for the day an administrator adds that very key.
 */

const NEVER = 'acp-ghost'

function harness(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'sillage-acp-unknown-'))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'Owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'Project', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  const agent = { name: 'Added', source: 'command', launch: '{}', createdAt: 1, updatedAt: 1 } as const
  db.insert(acpAgents).values([{ ...agent, key: 'acp-goose' }, { ...agent, key: 'acp-gone', removedAt: 2 }]).run()

  const ctx = { db, config: { server: { publicUrl: 'https://example.test' }, paths: { data: dir } } as Config }
  const log = new EventLog(db)
  // Claude alone is registered, and resolves nothing: what a CLI answers is not the subject.
  const claude = { kind: 'claude', cli: { assertEnabled() {} }, resolveDefaults: async (config: unknown) => config }
  const registry = new AgentRegistry([claude as never])
  const sessions = makeSessionManager({ db, log, config: ctx.config, registry })
  const attachments = new AttachmentStore(db, join(dir, 'uploads'))
  const services = { log, sessions, events: new AppEvents(), registry, attachments, terminals: {} as never, webhooks: {} as never }
  const board = {
    link: (id: string) => db.select().from(boardLinks).where(eq(boardLinks.projectId, id)).get(),
    kick() {}, checkRepo: async () => {}, syncNow: async () => {}, isSyncing: () => false, hasCredential: () => false,
  } as unknown as BoardSync

  const app = Fastify()
  app.addHook('onRequest', async (request) => { request.user = db.select().from(users).get() })
  registerErrorHandler(app)
  registerProjectRoutes(app, ctx, { ...services, cloneJobs: {} as never })
  registerConversationRoutes(app, ctx, services)
  registerScheduleRoutes(app, ctx, { ...services, tasks: {} as never, automations: {} as never })
  registerBenchmarkRoutes(app, ctx, new BenchmarkRunner(ctx, sessions, services.events, registry, log, attachments))
  registerBenchmarkPresetRoutes(app, ctx)
  registerApiTokenRoutes(app, ctx, registry)
  registerUserSettingsRoutes(app, ctx)
  registerBoardLinkRoutes(app, ctx, board)
  t.after(async () => { await app.close(); await sessions.stopAll(); log.thread.stop(); sqlite.close(); rmSync(dir, { recursive: true, force: true }) })

  const call = (method: InjectOptions['method'], url: string, payload: object) => app.inject({ method, url, payload })
  const stored = () => [projects, userSettings, apiTokens, benchmarkPresets, boardLinks, conversations, personalWorkspaces, events, messageDeliveries, scheduledTasks, benchmarks]
    .map((table) => db.select().from(table).all())
  const refused = async (what: string, method: InjectOptions['method'], url: string, payload: object) => {
    const before = stored()
    const response = await call(method, url, payload)
    assert.deepEqual([response.statusCode, response.json().error?.code], [404, 'agent_not_found'], `${what}: ${response.body}`)
    assert.deepEqual(stored(), before, what)
  }
  return { db, log, registry, call, refused }
}

const preset = (name: string, agent: AgentKind) => ({
  name, variants: [{ config: DEFAULT_CLAUDE_CONFIG }, { config: defaultConfigFor(agent) }], repetitions: 1, concurrency: 1, maxDurationMinutes: 30, comparisons: [],
})
const rules = (agent: AgentKind) => ({ agent: 'claude', config: DEFAULT_CLAUDE_CONFIG, executionPolicy: { agents: [{ agent: 'claude' }, { agent }] } })
const token = (agent: AgentKind) => ({ label: 'x', scopes: ['tasks:write'], ...rules(agent) })

test('no setting keeps an agent this server never had, and each keeps the ones it did', async (t) => {
  const h = harness(t)
  const { row } = createApiToken(h.db, {
    userId: 'owner', label: 'x', scopes: ['tasks:write'], projectIds: [], agent: 'claude', config: DEFAULT_CLAUDE_CONFIG, executionPolicy: null, expiresAt: null, webhookUrl: null,
  })
  const { id } = (await h.call('POST', '/api/benchmark-presets', preset('Lineup', 'claude'))).json<{ id: string }>()
  const account = (settings: object) => ['PATCH', '/api/me/settings', settings] as const
  const updates: Record<string, (agent: AgentKind) => readonly ['PATCH' | 'PUT', string, object]> = {
    'project preset': (agent) => ['PATCH', '/api/projects/p', { name: 'Renamed', defaultConfig: { agent, config: defaultConfigFor(agent) } }],
    'account default': (agent) => account({ collapsedTopics: [row.id], agentDefault: defaultConfigFor(agent) }),
    'defaults offered': (agent) => account({ collapsedTopics: [row.id], agentDefaultsOffered: ['claude', agent] }),
    'composer layout': (agent) => account({ collapsedTopics: [row.id], composerLayout: { claude: ['permission'], [agent]: ['mode'] } }),
    'token rules': (agent) => ['PATCH', `/api/tokens/${row.id}`, rules(agent)],
    'benchmark preset': (agent) => ['PUT', `/api/benchmark-presets/${id}`, preset('Lineup', agent)],
    'board maintenance': (agent) => ['PUT', '/api/projects/p/board-link', { repo: 'acme/app', ...DEFAULT_BOARD_LINK_SETTINGS, sessionAgent: agent, sessionConfig: defaultConfigFor(agent) }],
  }
  for (const [what, request] of Object.entries(updates)) {
    await h.refused(what, ...request(NEVER))
    for (const agent of ['acp-goose', 'acp-gone'] as const) {
      const saved = await h.call(...request(agent))
      assert.equal(saved.statusCode, 200, `${what}, ${agent}: ${saved.body}`)
    }
  }
  await h.refused('new token', 'POST', '/api/tokens', token(NEVER))
  assert.equal((await h.call('POST', '/api/tokens', token('acp-goose'))).statusCode, 201)
  await h.refused('new benchmark preset', 'POST', '/api/benchmark-presets', preset('Other', NEVER))
  assert.equal((await h.call('POST', '/api/benchmark-presets', preset('Other', 'acp-goose'))).statusCode, 201)

  // A database restored without the agents: what a form sends back unchanged does not block the rest.
  h.db.delete(acpAgents).run()
  for (const [what, request] of Object.entries(updates)) {
    const saved = await h.call(...request('acp-gone'))
    assert.equal(saved.statusCode, 200, `${what}, already there: ${saved.body}`)
    await h.refused(`${what}, after the restoration`, ...request(NEVER))
  }
})

test('nothing starts with an agent this server never had, and nothing is left of the attempt', async (t) => {
  const h = harness(t)
  const row = (id: string, agent: AgentKind) => ({ id, projectId: 'p', userId: 'owner', title: id, agent, config: JSON.stringify(defaultConfigFor(agent)), status: 'idle' as const, createdAt: 1, updatedAt: 1 })
  h.db.insert(conversations).values([row('claude', 'claude'), row('ghost', NEVER)]).run()
  h.log.append('claude', { type: 'message.completed', messageId: 'm', role: 'user', blocks: [{ type: 'text', text: 'Hello' }], parentToolCallId: null })

  const chosen = { agent: NEVER, config: defaultConfigFor(NEVER) }
  const message = { clientMessageId: 'b0a1a0f2-5f0e-4a53-9c46-0f7a4f0a1a11', text: 'Hello' }
  const schedule = { name: 'x', ...chosen, prompt: 'x', cadence: { kind: 'interval', minutes: 30 } }
  await h.refused('conversation', 'POST', '/api/projects/p/conversations', { ...chosen, firstMessage: message })
  await h.refused('discussion', 'POST', '/api/discussions', { ...chosen, firstMessage: message })
  await h.refused('handoff', 'POST', '/api/conversations/claude/handoff', chosen)
  await h.refused('project schedule', 'POST', '/api/projects/p/schedules', schedule)
  await h.refused('personal schedule', 'POST', '/api/schedules', schedule)
  await h.refused('benchmark', 'POST', '/api/benchmarks', { name: 'x', prompt: 'x', variants: [{ config: chosen.config }] })
  await h.refused('message', 'POST', '/api/conversations/ghost/messages', message)
  await h.refused('side question', 'POST', '/api/conversations/ghost/side-question', { question: 'x', history: [] })

  // A built-in CLI without its adapter stays a fault of the server, which its logs must show.
  assert.throws(() => h.registry.adapter('codex'), (err: Error) => !('code' in err) && err.message.includes('codex'))
})
