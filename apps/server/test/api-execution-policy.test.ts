import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import cookie from '@fastify/cookie'
import { eq } from 'drizzle-orm'
import Fastify from 'fastify'
import { apiTokens, mcpClients, scheduledTasks, conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { DEFAULT_CLAUDE_CONFIG, DEFAULT_CONFIGS, MCP_PRESETS, apiExecutionPolicySchema, type AgentConfig, type AgentModelsDto, type ApiExecutionPolicy, type ApiScope } from '@sillage/protocol'
import { createApiToken, insertApiIdentity } from '../src/auth/api-tokens.js'
import { createSession, SESSION_COOKIE } from '../src/auth/sessions.js'
import { registerIdentityHook } from '../src/http/identity.js'
import { startGrant } from '../src/mcp-provider/grants.js'
import { TOOL_OPERATIONS } from '../src/http/v1/tool-operations.js'
import { registerV1Routes } from '../src/http/v1/index.js'
import { LifecycleRegistry } from '../src/lifecycle/registry.js'
import { registerApiTokenRoutes } from '../src/http/routes/api-tokens.js'
import { conversationToDto } from '../src/http/routes/conversations.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { EventLog } from '../src/events/event-log.js'
import { AgentRequests } from '../src/sessions/agent-requests.js'
import { externalPermission } from '../src/sessions/external-permissions.js'
import { writeUserAgentDefault } from '../src/settings/user-settings.js'
import type { AgentRegistry } from '../src/agents/registry.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import type { WebhookService } from '../src/webhooks/service.js'
import type { Config } from '../src/config.js'
import { AppEvents } from '../src/events/app-events.js'

const policy: ApiExecutionPolicy = { agents: [
  { agent: 'claude', models: ['alpha', 'beta'], efforts: ['low', 'medium'], maxBudgetUsd: 2 },
  { agent: 'codex', models: ['code'], efforts: ['high'], maxBudgetUsd: null },
] }
const scopes: ApiScope[] = ['projects:read', 'tasks:read', 'tasks:write', 'mcp']
const catalogs = (agent: string): AgentModelsDto => ({
  models: (agent === 'claude' ? ['alpha', 'beta', 'expensive'] : ['code']).map((value, index) => ({
    value, displayName: value.toUpperCase(), isDefault: index === 0, description: '', hint: null, supportsFastMode: false,
    defaultEffort: 'medium', efforts: ['low', 'medium', 'high'].map((value) => ({ value, label: value, hint: null })),
  })), outputStyles: [], modes: [], account: null, fastMode: null, agents: [], fetchedAt: 0,
})

async function harness(t: TestContext, options: { policy?: ApiExecutionPolicy | null; scopes?: ApiScope[] } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-api-policy-'))
  const database = join(dir, 'test.db')
  const { db, sqlite } = openDatabase(database)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'Owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'Project', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  const initial = { ...DEFAULT_CLAUDE_CONFIG, model: 'alpha', effort: 'medium' as const }
  const { row: token, secret } = createApiToken(db, { userId: 'owner', label: 'External client', scopes: options.scopes ?? scopes,
    projectIds: ['project'], agent: 'claude', config: initial, executionPolicy: options.policy === undefined ? policy : options.policy, expiresAt: null, webhookUrl: null })
  let offline = false
  const sent: string[] = []
  const sessions = {
    modelsFor: async (_user: string, config: AgentConfig) => { if (offline) throw new Error('Catalog offline'); return catalogs(config.agent) },
    sendMessage: async (id: string) => { sent.push(id) }, interrupt: async () => {}, steer: async () => true,
  } as unknown as SessionManager
  const adapter = (kind: string) => ({ kind, label: kind, models: async () => catalogs(kind), resolveDefaults: async (config: AgentConfig) => ({ ...config,
    model: config.model || (kind === 'claude' ? 'alpha' : 'code'),
    ...(kind === 'codex' && config.agent === 'codex' && !config.reasoningEffort ? { reasoningEffort: 'medium' } : {}),
  }) })
  const registry = { adapter, all: () => ['claude', 'codex', 'opencode'].map(adapter) } as unknown as AgentRegistry
  const ctx = { db, config: { retention: { autoArchiveDays: 0, autoArchiveSchedule: '0 3 * * *' }, limits: { maxConcurrentSessions: 4 }, server: { port: 7317, publicUrl: 'https://example.test' }, paths: { database, memory: join(dir, 'memory'), worktrees: join(dir, 'worktrees') } } as Config }
  const app = Fastify({ logger: { level: 'error' } })
  await app.register(cookie)
  registerIdentityHook(app, ctx)
  const owner = { cookie: `${SESSION_COOKIE}=${(await createSession(db, 'owner', undefined)).token}` }
  registerErrorHandler(app)
  const routes: string[] = []
  app.addHook('onRoute', (route) => { if (route.method === 'GET' || route.method === 'POST') routes.push(`${route.method} ${route.url}`) })
  const log = new EventLog(db)
  // The MCP bridge's children end with it, as the daemon stops it once the server has closed.
  const lifecycle = new LifecycleRegistry(app.log)
  registerV1Routes(app, ctx, { events: new AppEvents(), log, sessions, registry, webhooks: { trackMessage() {}, taskStopped() {} } as unknown as WebhookService }, lifecycle)
  registerApiTokenRoutes(app, ctx, registry)
  const requests = new AgentRequests(ctx, { events: new AppEvents(), sessions, registry, encryptionKey: Buffer.alloc(32, 1), log })
  requests.start()
  t.after(async () => { requests.stop(); await app.close(); await lifecycle.stop(); sqlite.close(); await rm(dir, { recursive: true, force: true }) })
  const headers = { authorization: `Bearer ${secret}` }
  const post = (url: string, payload: object) => app.inject({ method: 'POST', url, headers, payload })
  const initialize = async () => {
    const init = await post('/api/v1/mcp', { jsonrpc: '2.0', id: 'init', method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } })
    assert.equal(init.statusCode, 200, init.body)
    return init.headers['mcp-session-id'] as string
  }
  const rpc = (session: string, method: string, params?: object) => app.inject({ method: 'POST', url: '/api/v1/mcp', headers: { ...headers, 'mcp-session-id': session }, payload: { jsonrpc: '2.0', id: Math.random(), method, params } })
  const call = async (session: string, name: string, args: object) => (await rpc(session, 'tools/call', { name, arguments: args })).json().result
  return { app, db, headers, owner, token, post, initialize, rpc, call, sent, initial, routes, setOffline: () => { offline = true } }
}

test('policies distinguish unrestricted lists from empty lists and reject invalid budgets', () => {
  assert.equal(apiExecutionPolicySchema.safeParse(policy).success, true)
  for (const invalid of [ { agents: [] }, { agents: [{ ...policy.agents[0], models: [] }] }, { agents: [{ ...policy.agents[0], efforts: [] }] },
    { agents: [policy.agents[0], policy.agents[0]] }, { agents: [{ ...policy.agents[1], maxBudgetUsd: 1 }] } ]) {
    assert.equal(apiExecutionPolicySchema.safeParse(invalid).success, false)
  }
})

test('REST accepts another authorized model and CLI, applies budgets, and checks effective defaults', async (t) => {
  const h = await harness(t)
  const response = await h.post('/api/v1/projects/project/tasks', { prompt: 'Test', model: 'BETA', effort: 'low' })
  assert.equal(response.statusCode, 201, response.body)
  const launched = h.db.select().from(conversations).get()!
  assert.equal(JSON.parse(launched.config).model, 'beta')
  assert.equal(JSON.parse(launched.config).effort, 'low')
  assert.equal(JSON.parse(launched.config).maxBudgetUsd, 2)
  assert.equal((await h.post('/api/v1/projects/project/tasks', { prompt: 'Test', agent: 'codex', effort: 'max' })).statusCode, 201)
  for (const [body, code] of [
    [{ agent: 'grok' }, 'token_agent_denied'], [{ model: 'expensive' }, 'token_model_denied'], [{ effort: 'high' }, 'token_effort_denied'],
    [{ config: { maxBudgetUsd: 3 } }, 'token_budget_denied'], [{ config: { maxBudgetUsd: null } }, 'token_budget_denied'],
    [{ config: { permissionMode: 'bypassPermissions' } }, 'config_field_locked'], [{ agent: 'codex' }, 'token_effort_denied'],
  ] as const) {
    const denied = await h.post('/api/v1/projects/project/tasks', { prompt: 'Denied', ...body })
    assert.equal(denied.json().error.code, code, denied.body)
  }
  assert.equal(h.sent.length, 2)
  const discovered = (await h.app.inject({ url: '/api/v1/agents', headers: h.headers })).json()
  assert.deepEqual(discovered.agents.map((entry: { agent: string }) => entry.agent), ['claude', 'codex'])
  assert.deepEqual(discovered.agents[0].models.map((entry: { value: string }) => entry.value), ['alpha', 'beta'])
  assert.deepEqual(discovered.agents[0].models[0].efforts, ['low', 'medium'])
})

test('REST and MCP publish the same complete tool catalog and execute both families', async (t) => {
  const h = await harness(t)
  const session = await h.initialize()
  const rest = await h.app.inject({ url: '/api/v1/tools', headers: h.headers })
  assert.deepEqual(rest.json(), (await h.rpc(session, 'tools/list')).json().result)
  const names = rest.json().tools.map((tool: { name: string }) => tool.name)
  for (const name of ['start_session', 'list_models', 'read_memory', 'list_cards', 'create_task', 'reply_task', 'read_task_events', 'inspect_access']) assert.ok(names.includes(name), name)
  // Keys get the session tool's cadences, time windows included, with only CLI choices rewritten.
  const schedule = rest.json().tools.find((tool: { name: string }) => tool.name === 'schedule_task')
  for (const field of ['every_minutes', 'cron', 'at', 'windows', 'timezone']) assert.ok(schedule.inputSchema.properties[field], field)
  assert.equal(new Set(names).size, names.length)
  const read = await h.post('/api/v1/tools/list_projects', {})
  assert.match(read.json().content[0].text, /Project/)
  const task = await h.call(session, 'create_task', { projectId: 'project', prompt: 'Native via MCP', model: 'beta' })
  assert.equal(task.isError, undefined, JSON.stringify(task))
  const legacy = await h.call(session, 'start_session', { project: 'project', prompt: 'Legacy via MCP', model: 'beta', effort: 'low' })
  assert.equal(legacy.isError, undefined, JSON.stringify(legacy))
  const throughRest = await h.post('/api/v1/tools/start_session', { project: 'project', prompt: 'Legacy via REST', agent: 'codex', model: 'code', effort: 'high' })
  assert.equal(throughRest.json().isError, undefined, throughRest.body)
  for (const row of h.db.select().from(conversations).all()) assert.equal(row.createdByTokenId, h.token.id)
  const denied = await h.call(session, 'start_session', { project: 'project', prompt: 'Denied', model: 'expensive', __apiTokenId: 'spoofed' })
  assert.equal(denied.isError, true)
  assert.match(denied.content[0].text, /not allowed/)
  const listing = await h.call(session, 'list_models', { project: 'project' })
  assert.doesNotMatch(listing.content[0].text, /expensive|## opencode/)
  assert.equal(h.sent.length, 3)
})

test('one key keeps the original transport of each launch, even after the key is gone', async (t) => {
  const h = await harness(t)
  // A label, a forwarded argument and an HTTP header are not evidence of an MCP launch.
  const label = 'OAuth · chatgpt.com'
  h.db.update(apiTokens).set({ label }).run()
  const session = await h.initialize()
  const task = { projectId: 'project', prompt: 'Check the catalog' }
  const start = { project: 'project', prompt: task.prompt }
  const direct = await h.app.inject({ method: 'POST', url: '/api/v1/projects/project/tasks',
    headers: { ...h.headers, 'mcp-session-id': session }, payload: { prompt: task.prompt } })
  assert.equal(direct.statusCode, 201, direct.body)
  const keyed = { ...task, idempotencyKey: 'same-launch' }
  assert.equal((await h.call(session, 'create_task', keyed)).isError, undefined)
  const replay = await h.post('/api/v1/tools/create_task', keyed)
  assert.equal(replay.json().structuredContent.data.id, h.sent[1], replay.body)
  assert.equal((await h.post('/api/v1/tools/create_task', task)).json().isError, undefined)
  assert.equal((await h.call(session, 'start_session', { ...start, __transport: 'rest' })).isError, undefined)
  assert.equal((await h.post('/api/v1/tools/start_session', { ...start, __transport: 'mcp' })).json().isError, undefined)

  h.db.delete(apiTokens).where(eq(apiTokens.id, h.token.id)).run()
  const origins = h.sent.map(id => {
    const row = h.db.select().from(conversations).where(eq(conversations.id, id)).get()!
    return conversationToDto(row, 'owner', 0, null, false).origin
  })
  assert.deepEqual(origins, ['rest', 'mcp', 'rest', 'mcp', 'rest'].map(transport => ({ tokenId: h.token.id, label, transport })))
})

test('an OAuth connection can follow the project model without importing its permissions, effort or budget', async (t) => {
  const h = await harness(t)
  const client = h.db.insert(mcpClients).values({ id: 'external', issuer: 'https://example.test', redirectUris: ['https://client.test/'],
    authMethod: 'none', refresh: true, createdAt: Date.now() }).returning().get()
  const grant = startGrant(h.db, client, {
    userId: 'owner', label: 'OAuth', scopes: ['projects:read'], mcpPermissions: MCP_PRESETS.manager,
    projectIds: ['project'], agent: 'claude', config: h.initial, executionPolicy: policy, webhookUrl: null,
  })
  h.headers.authorization = `Bearer ${grant.access_token}`
  const session = await h.initialize()
  const call = (name: string, args: object = {}) => h.call(session, name, args)
  const setModel = (model: string) => h.db.update(projects).set({ defaultConfig: JSON.stringify({
    claude: { ...h.initial, model, effort: 'high', permissionMode: 'bypassPermissions', maxBudgetUsd: 99, additionalDirectories: ['/not-inherited'] },
  }) }).run()
  setModel('beta')
  const list = async () => (await call('list_task_projects')).structuredContent.data[0].defaults.config
  assert.equal((await list()).model, 'alpha')
  const grantId = h.db.select().from(apiTokens).where(eq(apiTokens.label, 'OAuth')).get()!.id
  const edit = (inheritProjectModel: boolean, model: string) => h.app.inject({
    method: 'PATCH', url: `/api/tokens/${grantId}`, headers: h.owner, payload: {
      mcpPermissions: MCP_PRESETS.manager, agent: 'claude', config: { ...h.initial, model }, executionPolicy: { ...policy, inheritProjectModel },
    },
  })
  assert.equal((await edit(true, 'alpha')).json().error.code, 'config_model_conflict')
  const saved = await edit(true, '')
  assert.equal(saved.statusCode, 200, saved.body)
  assert.equal(saved.json().config.model, '')
  assert.equal((await call('inspect_access')).structuredContent.data.executionPolicy.inheritProjectModel, true)
  assert.deepEqual(await list(), { ...h.initial, model: 'beta' })
  const config = (id: string) => JSON.parse(h.db.select().from(conversations).where(eq(conversations.id, id)).get()!.config)
  const first = await call('start_session', { project: 'project', prompt: 'Follow the project' })
  assert.equal(first.isError, undefined, JSON.stringify(first))
  assert.deepEqual(config(h.sent[0]!), { ...h.initial, model: 'beta', maxBudgetUsd: 2 })
  setModel('expensive')
  assert.equal((await call('create_task', { projectId: 'project', prompt: 'No' })).isError, true)
  assert.equal((await call('start_session', { project: 'project', prompt: 'No' })).isError, true)
  assert.equal(h.sent.length, 1)
  const explicit = await call('create_task', { projectId: 'project', prompt: 'Allowed override', model: 'alpha' })
  assert.equal(explicit.isError, undefined, JSON.stringify(explicit))
  assert.equal(config(h.sent[1]!).model, 'alpha')
  assert.deepEqual(h.db.select().from(conversations).all().map(row => row.originTransport), ['mcp', 'mcp'])
  assert.equal((await edit(false, 'alpha')).statusCode, 200)
  assert.equal((await list()).model, 'alpha')
  assert.equal(config(h.sent[0]!).model, 'beta')
  const cli = await h.app.inject({ method: 'PATCH', url: `/api/tokens/${grantId}`, headers: h.owner, payload: {
    mcpPermissions: MCP_PRESETS.manager, agent: 'claude', config: DEFAULT_CLAUDE_CONFIG, executionPolicy: { agents: [{ agent: 'claude' }] },
  } })
  assert.equal(cli.statusCode, 200, cli.body)
  assert.equal((await list()).model, '')
  assert.equal((await call('start_session', { project: 'project', prompt: 'Use CLI' })).isError, undefined)
  assert.equal(config(h.sent[2]!).model, 'alpha')
})

test('a project model is resolved per launch, falling back to the key owner when the CLI has no project preset', async (t) => {
  const h = await harness(t)
  const created = await h.app.inject({ method: 'POST', url: '/api/tokens', headers: h.owner, payload: {
    label: 'Follow projects', scopes, agent: 'claude', config: DEFAULT_CONFIGS.claude, executionPolicy: { ...policy, inheritProjectModel: true },
  } })
  assert.equal(created.statusCode, 201, created.body)
  h.headers.authorization = `Bearer ${created.json().secret}`
  const run = async () => {
    const task = await h.post('/api/v1/projects/project/tasks', { prompt: 'Use defaults' })
    assert.equal(task.statusCode, 201, task.body)
    return JSON.parse(h.db.select().from(conversations).where(eq(conversations.id, task.json().id)).get()!.config)
  }
  assert.equal((await run()).model, 'alpha')
  writeUserAgentDefault(h.db, 'owner', { ...h.initial, model: 'beta', effort: 'high' })
  assert.deepEqual(await run(), { ...h.initial, model: 'beta', maxBudgetUsd: 2 })
  // An explicit CLI default in a project preset differs from the absence of a preset.
  h.db.update(projects).set({ defaultConfig: JSON.stringify({ claude: DEFAULT_CONFIGS.claude }) }).run()
  assert.equal((await run()).model, 'alpha')
  h.db.update(projects).set({ defaultConfig: JSON.stringify({ codex: DEFAULT_CONFIGS.codex }) }).run()
  assert.equal((await run()).model, 'beta')
})

test('only a live autonomous API key may approve an extra action in its own running session', async (t) => {
  const h = await harness(t, { scopes: [...scopes, 'tasks:autonomous'] })
  const created = await h.post('/api/v1/projects/project/tasks', { prompt: 'Launch from the API' })
  assert.equal(created.statusCode, 201, created.body)
  const row = h.db.select().from(conversations).where(eq(conversations.id, created.json().id)).get()!
  const decide = externalPermission(h.db, row)!
  assert.deepEqual(decide('Bash'), { decision: 'allowed', scope: 'once', decidedBy: 'external' })
  const manual = { ...row, createdByTokenId: null, originLabel: null }
  assert.equal(externalPermission(h.db, manual), undefined)
  const stdio = externalPermission(h.db, { ...manual, originLabel: 'MCP (stdio)' })!
  assert.equal(stdio('Bash')?.decision, 'denied')
  assert.equal(stdio('sillage/read_memory')?.decision, 'allowed')
  for (const change of [
    { scopes: JSON.stringify(scopes) }, { revokedAt: Date.now() }, { expiresAt: 1 }, { projectIds: '["other"]' },
    { executionPolicy: JSON.stringify({ agents: [policy.agents[1]] }) }, { executionPolicy: 'invalid' },
  ]) {
    h.db.update(apiTokens).set(change).where(eq(apiTokens.id, row.createdByTokenId!)).run()
    assert.equal(decide('Bash')?.decision, 'denied', JSON.stringify(change))
    h.db.update(apiTokens).set(h.token).where(eq(apiTokens.id, row.createdByTokenId!)).run()
  }
  h.db.delete(apiTokens).where(eq(apiTokens.id, h.token.id)).run()
  assert.equal(decide('Bash')?.decision, 'denied')
})

test('a second key cannot borrow automatic approvals by steering a session with ordinary CLI settings', async (t) => {
  const h = await harness(t, { scopes: [...scopes, 'tasks:autonomous'] })
  const task = await h.post('/api/v1/projects/project/tasks', { prompt: 'Start' })
  assert.equal(task.statusCode, 201, task.body)
  const { secret } = createApiToken(h.db, { userId: 'owner', label: 'Limited', scopes, projectIds: ['project'],
    agent: 'claude', config: h.initial, executionPolicy: policy, expiresAt: null, webhookUrl: null })
  h.headers.authorization = `Bearer ${secret}`
  const url = `/api/v1/tasks/${task.json().id}`
  for (const action of ['steer', 'messages']) {
    const limited = await h.post(`${url}/${action}`, { prompt: 'Change direction' })
    assert.equal(limited.statusCode, 403, limited.body)
    assert.equal(limited.json().error.code, 'config_requires_autonomous')
  }
  assert.equal(h.sent.length, 1)
  h.db.update(apiTokens).set({ scopes: JSON.stringify(scopes) }).where(eq(apiTokens.id, h.token.id)).run()
  assert.equal((await h.post(`${url}/steer`, { prompt: 'Continue' })).statusCode, 202)
})

test('OAuth can still read a session switched to full access but needs an explicit grant to steer it', async (t) => {
  const h = await harness(t)
  const client = h.db.insert(mcpClients).values({ id: 'external', issuer: 'https://example.test', redirectUris: ['https://client.test/'],
    authMethod: 'none', refresh: true, createdAt: Date.now() }).returning().get()
  const grant = startGrant(h.db, client, {
    userId: 'owner', label: 'OAuth', scopes: ['projects:read'], mcpPermissions: MCP_PRESETS.manager,
    projectIds: ['project'], agent: 'claude', config: h.initial, executionPolicy: policy, webhookUrl: null,
  })
  h.headers.authorization = `Bearer ${grant.access_token}`
  const session = await h.initialize()
  const launch = () => h.call(session, 'start_session', { project: 'project', prompt: 'Test', agent: 'codex', effort: 'high' })
  const start = await launch()
  assert.match(start.content[0].text, /decline extra tool permissions without waiting/)
  const row = h.db.select().from(conversations).where(eq(conversations.id, h.sent[0]!)).get()!
  const config = (askForApproval: string, sandbox: string) => h.db.update(conversations)
    .set({ config: JSON.stringify({ ...JSON.parse(row.config), askForApproval, sandbox }) }).where(eq(conversations.id, row.id)).run()
  const steer = () => h.call(session, 'steer_task', { taskId: row.id, prompt: 'Leave the upstream data intact' })
  const toggle = (enabled: boolean) => h.app.inject({
    method: 'PATCH', url: `/api/tokens/${row.createdByTokenId}`, headers: h.owner, payload: {
      mcpPermissions: enabled ? [...MCP_PRESETS.manager, 'mcp:autonomous'] : MCP_PRESETS.manager,
      executionPolicy: policy, agent: 'claude', config: h.initial,
    },
  })
  config('on-request', 'workspace-write')
  assert.equal((await steer()).structuredContent.data.applied, 'steer')
  for (const [approval, sandbox] of [['never', 'workspace-write'], ['on-request', 'danger-full-access'], ['never', 'danger-full-access']] as const) {
    config(approval, sandbox)
    assert.equal((await h.call(session, 'read_task', { taskId: row.id })).isError, undefined)
    const refused = await steer()
    assert.equal(refused.structuredContent.data.error.code, 'config_requires_autonomous')
    assert.match(refused.content[0].text, /on-request.*workspace-write/)
  }
  assert.equal((await toggle(true)).statusCode, 200)
  assert.equal((await steer()).structuredContent.data.applied, 'steer')
  assert.match((await launch()).content[0].text, /approve extra tool permissions/)
  assert.equal((await toggle(false)).statusCode, 200)
  assert.equal((await steer()).structuredContent.data.error.code, 'config_requires_autonomous')
  config('on-request', 'workspace-write')
  assert.equal((await steer()).structuredContent.data.applied, 'steer')
})

test('one OAuth connection delegates with either authorized CLI and loses both on a live downgrade', async (t) => {
  const h = await harness(t)
  const existing = (await h.post('/api/v1/projects/project/tasks', { prompt: 'A separate task' })).json().id
  assert.ok(existing)
  const client = h.db.insert(mcpClients).values({ id: 'external', issuer: 'https://example.test', redirectUris: ['https://client.test/'],
    authMethod: 'none', refresh: true, createdAt: Date.now() }).returning().get()
  const grant = startGrant(h.db, client, {
    userId: 'owner', label: 'OAuth', scopes: ['projects:read'], mcpPermissions: MCP_PRESETS.manager,
    projectIds: ['project'], agent: 'claude', config: h.initial, executionPolicy: policy, webhookUrl: null,
  })
  h.headers.authorization = `Bearer ${grant.access_token}`
  const session = await h.initialize()
  const call = (name: string, args: object) => h.call(session, name, args)
  const first = await call('create_task', { projectId: 'project', prompt: 'Default CLI' })
  assert.equal(first.isError, undefined, JSON.stringify(first))
  const second = await call('start_session', { project: 'project', prompt: 'Alternate CLI', agent: 'codex', effort: 'high' })
  assert.equal(second.isError, undefined, JSON.stringify(second))
  const [, firstId, secondId] = h.sent
  assert.ok(firstId && secondId)
  const find = (id: string) => h.db.select().from(conversations).where(eq(conversations.id, id)).get()!
  const grantId = find(firstId).createdByTokenId
  assert.ok(grantId && grantId !== h.token.id)
  assert.equal(find(secondId).createdByTokenId, grantId)
  assert.equal(find(firstId).agent, 'claude')
  assert.equal(find(secondId).agent, 'codex')
  for (const taskId of [firstId, secondId]) assert.equal((await call('read_task', { taskId })).isError, undefined)
  for (const name of ['read_task', 'read_task_events', 'interrupt_task']) assert.equal((await call(name, { taskId: existing })).isError, true)
  assert.equal((await call('create_task', { projectId: 'project', prompt: 'Denied', agent: 'opencode' })).isError, true)
  assert.equal((await call('start_session', { project: 'project', prompt: 'Denied', agent: 'opencode' })).isError, true)
  const edit = (payload: object) => h.app.inject({ method: 'PATCH', url: `/api/tokens/${grantId}`, headers: h.owner, payload })
  const approvals = [externalPermission(h.db, find(firstId))!, externalPermission(h.db, find(secondId))!]
  for (const decide of approvals) {
    for (const tool of ['sillage_builtin/read_instructions', 'mcp__sillage__read_memory', 'sillage/list_worktrees', 'sillage_read_card']) {
      assert.equal(decide(tool)?.decision, 'allowed', tool)
    }
    for (const tool of ['Bash', 'Permissions', 'sillage_builtin/write_memory', 'sillage/read_session_messages', 'other/read_card']) {
      assert.equal(decide(tool)?.decision, 'denied', tool)
    }
  }
  const limits = { executionPolicy: policy, agent: 'claude', config: h.initial }
  assert.equal((await edit({ ...limits, mcpPermissions: [...MCP_PRESETS.manager, 'mcp:approve'] })).statusCode, 200)
  for (const decide of approvals) assert.equal(decide('Bash')?.decision, 'denied')
  const autonomy = await edit({ ...limits, mcpPermissions: [...MCP_PRESETS.manager, 'mcp:autonomous'] })
  assert.equal(autonomy.statusCode, 200, autonomy.body)
  for (const decide of approvals) assert.equal(decide('Bash')?.decision, 'allowed')
  const downgrade = await edit({ mcpPermissions: MCP_PRESETS.observer })
  assert.equal(downgrade.statusCode, 200, downgrade.body)
  for (const decide of approvals) assert.equal(decide('Bash')?.decision, 'denied')
  assert.equal((await call('read_task', { taskId: firstId })).isError, true)
  assert.equal((await call('create_task', { projectId: 'project', prompt: 'Denied' })).isError, true)
  assert.equal((await call('start_session', { project: 'project', prompt: 'Denied', agent: 'codex' })).isError, true)
  assert.equal((await edit({ mcpPermissions: MCP_PRESETS.manager })).statusCode, 400)
  const restore = await edit({ mcpPermissions: MCP_PRESETS.manager, executionPolicy: { agents: [policy.agents[0]] }, agent: 'claude', config: h.initial })
  assert.equal(restore.statusCode, 200, restore.body)
  assert.equal((await call('start_session', { project: 'project', prompt: 'Denied', agent: 'codex', effort: 'high' })).isError, true)
  assert.equal((await call('create_task', { projectId: 'project', prompt: 'Allowed again' })).isError, undefined)
  assert.equal(h.sent.length, 4)
})

test('editing CLI limits preserves legacy OAuth scopes and cannot turn a personal key into a grant', async (t) => {
  const h = await harness(t)
  const legacy = insertApiIdentity(h.db, { userId: 'owner', label: 'Legacy', scopes, projectIds: ['project'],
    agent: 'claude', config: h.initial, executionPolicy: policy, webhookUrl: null, expiresAt: null })
  const edit = (id: string, payload: object) => h.app.inject({ method: 'PATCH', url: `/api/tokens/${id}`, headers: h.owner, payload })
  const limits = { executionPolicy: { agents: [policy.agents[0]] }, agent: 'claude', config: h.initial }
  const saved = await edit(legacy.id, limits)
  assert.equal(saved.statusCode, 200, saved.body)
  const { mcpPermissions } = saved.json()
  assert.ok(mcpPermissions.includes('mcp:approve'))
  assert.equal((await edit(legacy.id, { ...limits, mcpPermissions })).statusCode, 200)
  assert.equal(h.db.select().from(apiTokens).where(eq(apiTokens.id, legacy.id)).get()!.scopes, legacy.scopes)
  assert.equal((await edit(h.token.id, { mcpPermissions: MCP_PRESETS.observer })).json().error.code, 'not_mcp_grant')
})

test('scope-limited keys have identical transport access without gaining project tools', async (t) => {
  const h = await harness(t, { scopes: ['projects:read'] })
  const session = await h.initialize()
  const catalog = (await h.rpc(session, 'tools/list')).json().result
  assert.deepEqual(catalog, (await h.app.inject({ url: '/api/v1/tools', headers: h.headers })).json())
  assert.deepEqual(catalog.tools.map((tool: { name: string }) => tool.name), ['inspect_access', 'list_task_projects', 'list_agents'])
  assert.equal((await h.call(session, 'start_session', { project: 'project', prompt: 'Denied' })).isError, true)
  assert.equal((await h.call(session, 'create_task', { projectId: 'project', prompt: 'Denied' })).isError, true)
  assert.equal((await h.post('/api/v1/tools/write_memory', { project: 'project', file: 'bad.md', content: 'Denied' })).statusCode, 403)
  const notification = await h.app.inject({ method: 'POST', url: '/api/v1/mcp', headers: { ...h.headers, 'mcp-session-id': session }, payload: { jsonrpc: '2.0', method: 'tools/call', params: { name: 'write_instructions', arguments: { project: 'project', content: 'Denied' } } } })
  assert.equal(notification.statusCode, 400)
  assert.equal(h.sent.length, 0)
})

test('editing a key affects connected clients and resumption; revocation still rejects the secret', async (t) => {
  const h = await harness(t)
  const session = await h.initialize()
  const task = await h.post('/api/v1/projects/project/tasks', { prompt: 'First', model: 'beta' })
  const id = task.json().id
  const updatedPolicy = { agents: [{ ...policy.agents[0], models: ['alpha'] }] }
  const updated = await h.app.inject({ method: 'PATCH', url: `/api/tokens/${h.token.id}`, headers: h.owner, payload: { executionPolicy: updatedPolicy, agent: 'claude', config: h.initial } })
  assert.equal(updated.statusCode, 200, updated.body)
  const denied = await h.call(session, 'start_session', { project: 'project', prompt: 'Denied', model: 'beta' })
  assert.equal(denied.isError, true)
  assert.equal((await h.post(`/api/v1/tasks/${id}/messages`, { prompt: 'Resume' })).json().error.code, 'token_model_denied')
  assert.equal((await h.call(session, 'message_session', { project: 'project', session: id, body: 'Resume' })).isError, true)
  assert.equal((await h.call(session, 'interrupt_session', { project: 'project', session: id })).isError, undefined)
  assert.equal(h.sent.length, 1)
  h.db.update(apiTokens).set({ revokedAt: Date.now() }).where(eq(apiTokens.id, h.token.id)).run()
  assert.equal((await h.rpc(session, 'tools/list')).statusCode, 401)
  assert.equal((await h.app.inject({ url: '/api/v1/tools', headers: h.headers })).statusCode, 401)
})

test('legacy null policies preserve model freedom and configured budget caps cannot be raised', async (t) => {
  const h = await harness(t, { policy: null })
  const discovered = (await h.app.inject({ url: '/api/v1/agents', headers: h.headers })).json()
  assert.deepEqual([discovered.agents.map((entry: { agent: string }) => entry.agent), discovered.executionPolicy], [['claude', 'codex', 'opencode'], null])
  assert.equal((await h.post('/api/v1/projects/project/tasks', { prompt: 'Legacy', model: 'expensive', effort: 'high' })).statusCode, 201)
  h.db.update(apiTokens).set({ config: JSON.stringify({ ...h.initial, maxBudgetUsd: 1, maxTurns: 5 }) }).where(eq(apiTokens.id, h.token.id)).run()
  for (const config of [{ maxBudgetUsd: 2 }, { maxBudgetUsd: null }, { maxTurns: 6 }, { maxTurns: null }]) {
    const response = await h.post('/api/v1/projects/project/tasks', { prompt: 'Denied', config })
    assert.equal(response.json().error.code, 'config_field_locked', response.body)
  }
  assert.equal((await h.post('/api/v1/projects/project/tasks', { prompt: 'Lower', config: { maxBudgetUsd: 0.5, maxTurns: 3 } })).statusCode, 201)
})

test('a Claude config stored before maxBudgetUsd existed is held to the token budget cap', async (t) => {
  const h = await harness(t)
  const session = await h.initialize()
  const id = (await h.post('/api/v1/projects/project/tasks', { prompt: 'First', model: 'beta' })).json().id
  // Rows written before the setting existed lack the key: only the schema's default (null, no
  // budget) reveals that the session would run above the token's 2 USD.
  const strip = (stored: string) => {
    const { maxBudgetUsd: _dropped, ...older } = JSON.parse(stored) as Record<string, unknown>
    return JSON.stringify(older)
  }
  const row = h.db.select().from(conversations).where(eq(conversations.id, id)).get()!
  h.db.update(conversations).set({ config: strip(row.config) }).where(eq(conversations.id, id)).run()
  for (const [url, payload] of [
    [`/api/v1/tasks/${id}/messages`, { prompt: 'Resume' }],
    [`/api/v1/tasks/${id}/steer`, { prompt: 'Steer' }],
    [`/api/v1/tasks/${id}/replies/missing`, { kind: 'permission', decision: 'allowed' }],
  ] as const) {
    const denied = await h.post(url, payload)
    assert.equal(denied.json().error?.code, 'token_budget_denied', `${url}: ${denied.body}`)
  }
  const viaMcp = await h.call(session, 'message_session', { project: 'project', session: id, body: 'Resume' })
  assert.equal(viaMcp.isError, true)
  assert.match(viaMcp.content[0].text, /budget/)
  assert.equal(h.sent.length, 1)

  // The token's own defaults go through the same schema in every discovery answer.
  h.db.update(apiTokens).set({ config: strip(h.token.config) }).where(eq(apiTokens.id, h.token.id)).run()
  const defaults = [
    (await h.app.inject({ url: '/api/v1/projects', headers: h.headers })).json()[0].defaults,
    (await h.app.inject({ url: '/api/v1/agents', headers: h.headers })).json().defaults,
    (await h.app.inject({ url: '/api/v1/access', headers: h.headers })).json().defaults,
  ]
  for (const entry of defaults) assert.equal(entry.config.maxBudgetUsd, null, JSON.stringify(entry))
})

test('the owner still lists and revokes a key whose stored config the schema refuses', async (t) => {
  const h = await harness(t)
  const refused = JSON.stringify({ ...h.initial, effort: 'retired' })
  h.db.update(apiTokens).set({ config: refused }).where(eq(apiTokens.id, h.token.id)).run()
  const { owner } = h
  const listed = await h.app.inject({ url: '/api/tokens', headers: owner })
  assert.equal(listed.statusCode, 200, listed.body)
  assert.equal(listed.json()[0].config.effort, 'retired')
  const revoked = await h.app.inject({ method: 'PATCH', url: `/api/tokens/${h.token.id}`, headers: owner, payload: { revoked: true } })
  assert.equal(revoked.statusCode, 200, revoked.body)
  assert.ok(revoked.json().revokedAt)
})

test('every public REST operation has a tool counterpart', async (t) => {
  const h = await harness(t)
  const normalize = (route: string) => route.replace(/:[A-Za-z]+/g, ':id')
  const exposed = new Set(TOOL_OPERATIONS.map((op) => normalize(`${op.method} ${op.route}`)))
  for (const route of h.routes) {
    if (!route.includes('/api/v1/') || /\/(mcp|tools)(?:$|\/)/.test(route)) continue
    // The project-specific list is the cross-project list with its projectId filter.
    if (route === 'GET /api/v1/projects/:id/tasks') continue
    assert.ok(exposed.has(normalize(route)), `Missing shared tool for ${route}`)
  }
})

test('deferred launches and catalog outages cannot bypass execution limits', async (t) => {
  const h = await harness(t)
  const session = await h.initialize()
  for (const [name, args] of [
    ['schedule_task', { name: 'Denied schedule', prompt: 'No', every_minutes: 30, model: 'expensive' }],
    ['create_automation', { name: 'Denied automation', prompt: 'No', model: 'expensive' }],
  ] as const) {
    const result = await h.call(session, name, { project: 'project', ...args })
    assert.equal(result.isError, true)
    assert.match(result.content[0].text, /not allowed/)
  }
  assert.equal(h.db.select().from(scheduledTasks).all().length, 0)
  h.setOffline()
  const denied = await h.post('/api/v1/projects/project/tasks', { prompt: 'No', model: 'expensive' })
  assert.equal(denied.json().error.code, 'token_model_denied')
  assert.equal((await h.post('/api/v1/projects/project/tasks', { prompt: 'Allowed', model: 'beta' })).statusCode, 201)
})

test('REST tool calls do not evict connected MCP clients', async (t) => {
  const h = await harness(t)
  const sessions = []
  for (let i = 0; i < 4; i++) sessions.push(await h.initialize())
  for (let i = 0; i < 5; i++) assert.equal((await h.app.inject({ url: '/api/v1/tools', headers: h.headers })).statusCode, 200)
  for (const session of sessions) assert.equal((await h.rpc(session, 'ping')).statusCode, 200)
})
