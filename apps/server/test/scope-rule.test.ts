import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { agentRequests, browserProfiles, conversationBrowserProfiles, conversations, librarySkills, mcpServers, openDatabase, projects, runMigrations, skillSources, users, type ApiTokenRow } from '@sillage/db'
import { DEFAULT_CLAUDE_CONFIG, type McpServer, type McpServerListDto, type ScheduledTaskDto } from '@sillage/protocol'
import { proposeMcpInstall } from '../src/agents/mcp-install.js'
import { proposeSkillInstall } from '../src/skill-library/agent-install.js'
import { SkillSources } from '../src/skill-library/sources.js'
import { SkillLibrary } from '../src/skill-library/store.js'
import { registerSkillInstallRoutes } from '../src/http/routes/skill-installs.js'
import { liveSessionContext } from '../src/agents/overview.js'
import { transferTarget } from '../src/conversations/project-transfer.js'
import { readableProjectsFilter } from '../src/projects/access.js'
import type { Config } from '../src/config.js'
import { AppEvents } from '../src/events/app-events.js'
import { EventLog } from '../src/events/event-log.js'
import type { AppContext } from '../src/http/context.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerInstructionRoutes } from '../src/http/routes/instructions.js'
import { instructionsAppendix } from '../src/instructions/store.js'
import { registerMcpRoutes } from '../src/http/routes/mcp.js'
import { registerMemoryRoutes } from '../src/http/routes/memory.js'
import { registerFileRoutes } from '../src/http/routes/files.js'
import { PullRequestWatchService } from '../src/pull-requests/service.js'
import { registerPullRequestRoutes } from '../src/http/routes/pull-requests.js'
import { registerProjectRoutes } from '../src/http/routes/projects.js'
import { registerScheduleRoutes } from '../src/http/routes/schedules.js'
import type { AgentRegistry } from '../src/agents/registry.js'
import type { AutomationReceiver } from '../src/automations/receiver.js'
import { runCheck, type CheckContext } from '../src/scheduler/check.js'
import type { TaskScheduler } from '../src/scheduler/task-scheduler.js'
import { registerCardRoutes } from '../src/http/routes/cards.js'
import { registerWorktreeRoutes } from '../src/http/routes/worktrees.js'
import { registerTerminalRoutes } from '../src/http/routes/terminals.js'
import { loadProjectForToken } from '../src/http/v1/access.js'
import { WorktreeStatusService } from '../src/worktrees/status-service.js'
import { WorktreeCleanup } from '../src/worktrees/cleanup.js'
import type { AttachmentStore } from '../src/attachments/store.js'
import type { CloneJobs } from '../src/clone-jobs.js'
import type { TerminalManager } from '../src/terminals/terminal-manager.js'
import { registerSecretRoutes } from '../src/http/routes/secrets.js'
import { registerClaudeAccountRoutes } from '../src/http/routes/claude-accounts.js'
import { registerHostLoginRoutes } from '../src/http/routes/host-logins.js'
import { HostLogins } from '../src/host-logins.js'
import { registerOpencodeProviderRoutes } from '../src/http/routes/opencode-providers.js'
import { OpencodeCustomProviders } from '../src/agents/opencode/custom-providers.js'
import { OpencodeModelFilter } from '../src/agents/opencode/model-filter.js'
import { registerConsumptionRoutes } from '../src/http/routes/consumption.js'
import { TurnUsageRecorder } from '../src/consumption/recorder.js'
import { PriceCatalog } from '../src/pricing/catalog.js'
import type { ClaudeAccountStore } from '../src/claude-accounts/store.js'
import type { ClaudeLoginService } from '../src/claude-accounts/login.js'
import { SecretStore } from '../src/secrets/store.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import { registerTopicRoutes } from '../src/http/routes/topics.js'
import { BrowserManager } from '../src/browser/manager.js'
import { registerBrowserRoutes } from '../src/browser/routes.js'
import { writeSearchEngine } from '../src/settings/user-settings.js'
import { BrowserProfileRefusal, browserProfilesNote, listBrowserProfiles, useBrowserProfile } from '../src/browser/profile-agents.js'

/**
 * The scope rule (`src/http/scope-access.ts`): what is global belongs to administrators, what is
 * in a project to its owner, and members of a shared project only read its configuration. Checked
 * here across entities and across both doors, the HTTP routes and the agent tools, with three
 * accounts so that no right hides behind another: an administrator who owns nothing, an owner who
 * is not an administrator, and a member who is neither.
 */
async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-scope-rule-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'test.sqlite')
  const { db, sqlite } = openDatabase(dbPath)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())

  for (const [id, isAdmin] of [['admin', true], ['owner', false], ['member', false]] as const) {
    db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', isAdmin, createdAt: 1 }).run()
  }
  db.insert(projects).values({ id: 'shared', name: 'shared', workspacePath: dir, ownerId: 'owner', visibility: 'shared', instructionsMode: 'sillage', memoryMode: 'sillage', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'private', name: 'private', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  for (const userId of ['owner', 'member']) {
    db.insert(conversations).values({
      id: `c-${userId}`, projectId: 'shared', userId, agent: 'claude', title: userId, status: 'idle',
      config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), createdAt: 1, updatedAt: 1,
    } as typeof conversations.$inferInsert).run()
  }

  const log = new EventLog(db)
  const secrets = new SecretStore(db, randomBytes(32))
  const sessions = { async sendMessage() {}, async reloadConfig() {} } as unknown as SessionManager
  // Settings readers (the browser family's switch, for one) need these few instance defaults.
  const ctx = { db, config: { paths: { data: dir, memory: join(dir, 'memory'), database: dbPath }, mcp: { sillageServer: true }, skills: { library: true }, server: { publicUrl: 'http://localhost' }, retention: { autoArchiveSchedule: '0 4 * * *' }, limits: { maxConcurrentSessions: 4 } } as unknown as Config } as AppContext
  const skillSourceCache = new SkillSources(db, join(dir, 'skill-sources'))
  const library = new SkillLibrary(db, join(dir, 'skill-library'), () => {}, skillSourceCache)

  const app = Fastify()
  // The account comes from a header: each call says who is asking.
  app.addHook('preHandler', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user']))).get()
  })
  registerErrorHandler(app)
  registerMcpRoutes(app, ctx, () => {}, { log, secrets, sessions })
  registerSkillInstallRoutes(app, ctx, { log, library, sources: skillSourceCache, sessions })
  registerInstructionRoutes(app, ctx)
  registerPullRequestRoutes(app, ctx, new PullRequestWatchService(db, log, sessions, { resolve: () => undefined }, { async dispatch() {} }))
  registerTopicRoutes(app, ctx, { events: new AppEvents() })
  registerMemoryRoutes(app, ctx)
  registerFileRoutes(app, ctx)
  registerProjectRoutes(app, ctx, { attachments: {} as AttachmentStore, cloneJobs: {} as CloneJobs, terminals: { aliveCount: () => 0 } as unknown as TerminalManager, events: new AppEvents() })
  registerSecretRoutes(app, ctx, secrets)
  // The host sign-in never starts a CLI here: what is checked is who may renew it.
  const hostLogin = { startHost: async () => ({ loginId: 'l', kind: 'host', state: 'waiting_code', authUrl: null, errorCode: null, error: null, account: null }) }
  registerClaudeAccountRoutes(app, {} as ClaudeAccountStore, hostLogin as unknown as ClaudeLoginService, {
    read: async () => ({ state: 'connected', loginExpiresAt: '2026-12-11T20:53:03.641Z', email: null, checkedAt: 1 }),
    check: async () => {},
  })
  // Neither do the other CLIs' host sign-ins.
  const device = { state: 'idle', verificationUrl: null, userCode: null, error: null } as const
  const provider = { hostState: async () => ({ state: 'connected' as const, identity: null }), startHostLogin: async () => device, status: () => device, cancel: async () => {} }
  registerHostLoginRoutes(app, new HostLogins({ codex: provider, grok: provider, copilot: provider }))
  // OpenCode is never started: what is checked is who may reach it.
  const attempt = { id: 'con_1', url: null, instructions: null, notice: null, input: 'none' as const, expiresAt: 1 }
  registerOpencodeProviderRoutes(app, {
    list: async () => [{ id: 'anthropic', name: 'Anthropic', methods: [], connections: [], custom: false }],
    connect: async () => {}, begin: async () => attempt, status: async () => ({ status: 'pending' as const, message: null }),
    complete: async () => {}, cancel: async () => {}, disconnect: async () => {}, disconnectAll: async () => {}, activate: async () => {}, rename: async () => {},
  }, new OpencodeCustomProviders(db, () => {}), {
    list: async () => [{ id: 'nanogpt', name: 'NanoGPT', models: [{ value: 'nanogpt/tiny', name: 'Tiny' }], shown: null }],
    set: (provider, shown) => new OpencodeModelFilter(db).set(provider, shown),
  })
  // Prices never leave the test: what is checked is who may ask for them.
  registerConsumptionRoutes(app, ctx, new PriceCatalog(db, async () => { throw new Error('offline') }), new TurnUsageRecorder(db))
  // No browser is ever launched here: what is checked is who may reach each profile.
  const browsers = new BrowserManager(db, ctx.config)
  browsers.visitPage = async (_profileId: string, url: string) => ({ finalUrl: url, title: '', challenge: false })
  browsers.profileCookies = async () => []
  browsers.profileCookiesIfRunning = async () => null
  browsers.anonymousCookies = async () => []
  // The conversation routes too (they register the profile routes): the panel's profile choice.
  // No CLI runs: handing the browser tools to a session is checked for who may ask. The live view
  // is a WebSocket route: the plugin goes first.
  await app.register((await import('@fastify/websocket')).default)
  registerBrowserRoutes(app, ctx, { browsers, sessions: { isWarm: () => false, reloadConfig: async () => {} } })
  t.after(() => browsers.shutdown())
  t.after(() => app.close())

  const call = async (user: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) => {
    const response = await app.inject({ method, url, headers: { 'x-user': user }, ...(payload ? { payload } : {}) })
    const body = response.body ? (JSON.parse(response.body) as { error?: { code: string } }) : {}
    return { status: response.statusCode, code: body.error?.code ?? null, body: body as unknown }
  }
  /** `wait` bounds a request for the daemon, which no test here runs. */
  const tool = (conversationId: string, name: string, args: object = {}, wait?: number) => {
    const run = spawnSync(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
      env: { ...process.env, SILLAGE_MCP_DB: dbPath, SILLAGE_MCP_PROJECT: 'shared', SILLAGE_MCP_CONVERSATION: conversationId, ...(wait ? { SILLAGE_MCP_REQUEST_WAIT_MS: String(wait) } : {}) },
      encoding: 'utf8', timeout: 10000,
      input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) + '\n',
    })
    assert.equal(run.status, 0, run.stderr)
    return JSON.parse(run.stdout).result as { content: { text: string }[]; isError?: boolean }
  }
  const skills = { log, library, sources: skillSourceCache, paths: ctx.config.paths, enabled: true }
  return { app, db, dir, log, secrets, call, tool, skills, browsers }
}

test('PR policy belongs to the project owner. Members and non-owning administrators can read it', async (t) => {
  const { call, db, tool } = await harness(t)
  db.insert(conversations).values({ id: 'c-admin', projectId: 'shared', userId: 'admin', agent: 'claude',
    title: 'admin', status: 'idle', config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), createdAt: 1, updatedAt: 1 }).run()
  const url = '/api/projects/shared/pull-requests'
  const patch = { automatic: false, autonomy: 'merge', reactions: { failed: 'notify' } }
  assert.equal((await call('owner', 'PATCH', url, patch)).status, 200)
  assert.equal((await call('owner', 'PATCH', url, { reactions: { unknown: 'wake' } })).status, 400)
  for (const user of ['member', 'admin']) {
    assert.equal((await call(user, 'PATCH', url, { automatic: true })).code, 'project_edit_forbidden')
    assert.equal((await call(user, 'GET', '/api/projects/private/pull-requests')).status, 404)
    const result = await call(user, 'GET', url)
    assert.equal(result.status, 200)
    assert.equal((result.body as { settings: { automatic: boolean } }).settings.automatic, false)
    const answer = tool(`c-${user}`, 'update_pull_request_watch_settings', patch, 200)
    assert.equal(answer.isError, true)
    assert.match(answer.content[0]!.text, /Only the project owner/)
  }
  tool('c-owner', 'update_pull_request_watch_settings', patch, 200)
  assert.deepEqual(db.select({ from: agentRequests.conversationId }).from(agentRequests)
    .where(eq(agentRequests.kind, 'update_pull_request_watch_settings')).all(), [{ from: 'c-owner' }])
})

const stdio = { type: 'stdio', command: 'true', args: [], env: {} }

test('shared host sign-in status and renewal belong to administrators, not project owners or members', async (t) => {
  const { call } = await harness(t)
  assert.equal((await call('admin', 'GET', '/api/claude-accounts/host-login')).status, 200)
  for (const user of ['owner', 'member']) {
    assert.equal((await call(user, 'GET', '/api/claude-accounts/host-login')).code, 'admin_only')
    assert.equal((await call(user, 'GET', '/api/claude-accounts/host-login?refresh=1')).code, 'admin_only')
    assert.equal((await call(user, 'POST', '/api/claude-accounts/host-login', {})).code, 'admin_only')
  }
  assert.equal((await call('admin', 'POST', '/api/claude-accounts/host-login', {})).status, 201)
  for (const agent of ['codex', 'grok', 'copilot']) {
    for (const user of ['owner', 'member']) {
      for (const method of ['GET', 'POST', 'DELETE'] as const) {
        assert.equal((await call(user, method, `/api/host-logins/${agent}`, method === 'POST' ? {} : undefined)).code, 'admin_only')
      }
    }
    assert.equal((await call('admin', 'GET', `/api/host-logins/${agent}`)).status, 200)
    assert.equal((await call('admin', 'POST', `/api/host-logins/${agent}`, {})).status, 201)
    assert.equal((await call('admin', 'DELETE', `/api/host-logins/${agent}`)).status, 204)
  }
})

test('consumption is read by every account; the instance price list is refreshed by administrators', async (t) => {
  const { call } = await harness(t)
  for (const user of ['admin', 'owner', 'member']) assert.equal((await call(user, 'GET', '/api/consumption')).status, 200)
  assert.equal((await call('admin', 'POST', '/api/consumption/prices/refresh')).status, 200)
  for (const user of ['owner', 'member']) {
    assert.deepEqual(await call(user, 'POST', '/api/consumption/prices/refresh').then(({ status, code }) => [status, code]), [403, 'admin_only'])
  }
})

test('OpenCode providers serve the whole machine: administrators only, even to read', async (t) => {
  const { call } = await harness(t)
  const acme = { id: 'acme', name: 'Acme', kind: 'openai', baseUrl: 'http://127.0.0.1:9/v1', models: ['tiny'] }
  const routes = [
    ['GET', '/api/opencode/providers'],
    ['POST', '/api/opencode/providers/anthropic/connect', { method: 'key', key: 'sk-typed' }],
    ['POST', '/api/opencode/providers/openai/attempts', { method: 'oauth', methodId: 'device' }],
    ['GET', '/api/opencode/attempts/con_1'],
    ['POST', '/api/opencode/attempts/con_1/complete', { code: '1234' }],
    ['DELETE', '/api/opencode/attempts/con_1'],
    ['POST', '/api/opencode/credentials/cred_1/activate'],
    ['PATCH', '/api/opencode/credentials/cred_1', { label: 'Work' }],
    ['DELETE', '/api/opencode/credentials/cred_1'],
    // Endpoints declared for OpenCode are global configuration too.
    ['GET', '/api/opencode/custom-providers'],
    ['PUT', '/api/opencode/custom-providers/acme', { provider: acme }],
    ['DELETE', '/api/opencode/custom-providers/acme'],
    // So are the models offered: the pickers of every account follow them.
    ['GET', '/api/opencode/provider-models'],
    ['PUT', '/api/opencode/provider-models/nanogpt', { shown: ['nanogpt/tiny'] }],
  ] as const
  for (const [method, url, payload] of routes) {
    // Refused before anything is read, a body that would not validate included.
    for (const user of ['owner', 'member']) {
      assert.equal((await call(user, method, url, payload)).code, 'admin_only', `${user} ${url}`)
      if (payload) assert.equal((await call(user, method, url, {})).code, 'admin_only', `${user} ${url} without a body`)
    }
    assert.ok([200, 204].includes((await call('admin', method, url, payload)).status), url)
  }
  // The request to an endpoint leaves from the server: nobody else may aim it.
  for (const user of ['owner', 'member']) {
    assert.equal((await call(user, 'POST', '/api/opencode/endpoint-models', { kind: 'openai', baseUrl: 'http://127.0.0.1:9/v1' })).code, 'admin_only')
  }
})

test('an endpoint declared for OpenCode: its ID is its own, its key goes to OpenCode, its accounts leave with it', async (t) => {
  const { call, db } = await harness(t)
  const acme = { id: 'acme', name: 'Acme', kind: 'openai', baseUrl: 'http://127.0.0.1:9/v1/', models: ['tiny', 'tiny', 'qwen3-coder'] }
  const put = (provider: Record<string, unknown>, extra: Record<string, unknown> = {}) => call('admin', 'PUT', `/api/opencode/custom-providers/${String(provider.id)}`, { provider, ...extra })

  // OpenCode's catalog already has an `anthropic`: declaring one would be merged into it.
  assert.equal((await put({ ...acme, id: 'anthropic' })).code, 'opencode_provider_id_taken')
  // A runtime keeps OpenCode's ID, and nothing else may take it.
  assert.equal((await put({ ...acme, id: 'ollama' })).status, 400)
  assert.equal((await put({ id: 'remote', name: 'Ollama', kind: 'ollama', baseUrl: 'http://gpu:11434/v1', models: [] })).status, 400)
  assert.equal((await put({ ...acme, models: [] })).status, 400)
  assert.equal((await put({ ...acme, baseUrl: 'ftp://nope' })).status, 400)
  assert.equal((await call('admin', 'PUT', '/api/opencode/custom-providers/other', { provider: acme })).status, 400)

  assert.equal((await put(acme, { key: 'sk-acme' })).status, 204)
  assert.equal((await put({ id: 'ollama', name: 'Ollama', kind: 'ollama', baseUrl: 'http://gpu:11434/v1', models: ['ignored'] })).status, 204)
  const custom = new OpencodeCustomProviders(db, () => {})
  assert.deepEqual(custom.list(), [
    { ...acme, baseUrl: 'http://127.0.0.1:9/v1', models: ['tiny', 'qwen3-coder'] },
    { id: 'ollama', name: 'Ollama', kind: 'ollama', baseUrl: 'http://gpu:11434/v1', models: [] },
  ])
  // Saving again replaces the entry, whatever the catalog now says of its ID.
  assert.equal((await put({ ...acme, name: 'Acme 2' })).status, 204)
  assert.deepEqual(custom.list().map((provider) => provider.name), ['Acme 2', 'Ollama'])

  assert.equal((await call('admin', 'DELETE', '/api/opencode/custom-providers/acme')).status, 204)
  assert.equal((await call('admin', 'DELETE', '/api/opencode/custom-providers/acme')).status, 404)
  assert.deepEqual(Object.keys(custom.config()), ['ollama'])
})

test('models offered per OpenCode provider: a selection, all of them again, forgotten with a declared endpoint', async (t) => {
  const { call, db } = await harness(t)
  const filter = new OpencodeModelFilter(db)
  const put = (id: string, shown: unknown) => call('admin', 'PUT', `/api/opencode/provider-models/${id}`, { shown })
  assert.equal((await put('nanogpt', ['nanogpt/a', 'nanogpt/a', 'nanogpt/b'])).status, 204)
  assert.equal((await put('openrouter', [])).status, 204)
  assert.deepEqual(filter.read(), { nanogpt: ['nanogpt/a', 'nanogpt/b'], openrouter: [] })
  // A model of another provider is a mistake, not a selection.
  assert.equal((await put('nanogpt', ['openrouter/x'])).status, 400)
  assert.equal((await put('nanogpt', null)).status, 204)
  assert.deepEqual(filter.read(), { openrouter: [] })

  const acme = { id: 'acme', name: 'Acme', kind: 'openai', baseUrl: 'http://127.0.0.1:9/v1', models: ['tiny'] }
  assert.equal((await call('admin', 'PUT', '/api/opencode/custom-providers/acme', { provider: acme })).status, 204)
  assert.equal((await put('acme', ['acme/tiny'])).status, 204)
  assert.equal((await call('admin', 'DELETE', '/api/opencode/custom-providers/acme')).status, 204)
  assert.deepEqual(filter.read(), { openrouter: [] })
})

test('moving a session is work: its owner may choose a visible project, regardless of project ownership or admin role', async t => {
  const { db, dir } = await harness(t)
  db.insert(projects).values({ id: 'destination', name: 'Destination', ownerId: 'admin', visibility: 'shared', workspacePath: dir, createdAt: 1 }).run()
  assert.equal(transferTarget(db, 'c-member', 'member', 'destination').project.id, 'destination')
  assert.equal(transferTarget(db, 'c-owner', 'owner', 'destination').project.id, 'destination')
  assert.throws(() => transferTarget(db, 'c-member', 'admin', 'destination'), { code: 'conversation_write_forbidden' })
  assert.throws(() => transferTarget(db, 'c-member', 'owner', 'destination'), { code: 'conversation_write_forbidden' })
  assert.throws(() => transferTarget(db, 'c-member', 'member', 'private'), { code: 'project_not_found' })
})

test('topics are work, like card tags: every account that sees the project manages them and files its sessions', async (t) => {
  const { call } = await harness(t)
  for (const user of ['owner', 'member', 'admin']) {
    const made = await call(user, 'POST', '/api/projects/shared/topics', { name: `Topic ${user}` })
    assert.equal(made.status, 201, user)
    const id = (made.body as { id: string }).id
    assert.equal((await call(user, 'PATCH', `/api/topics/${id}`, { color: '#5B9DF9' })).status, 200, user)
    assert.equal((await call(user, 'PUT', '/api/conversations/c-owner/topic', { topicId: id })).status, 204, user)
  }
  // A private project is invisible to the others, administrators included: no topics there.
  for (const user of ['member', 'admin']) {
    assert.equal((await call(user, 'POST', '/api/projects/private/topics', { name: 'Intrus' })).code, 'project_not_found', user)
  }
  // Agents file their own session through the daemon (set_topic): see agent-requests.test.ts.
})

test('MCP servers: administrators write the global scope, owners their project, nobody else', async (t) => {
  const { call } = await harness(t)
  const create = (user: string, name: string, projectId: string | null) => call(user, 'POST', '/api/mcp/servers', { name, transport: stdio, projectId })

  // Global scope.
  assert.deepEqual([(await create('owner', 'g', null)).code, (await create('member', 'g', null)).code], ['admin_only', 'admin_only'])
  const global = await create('admin', 'g', null)
  assert.equal(global.status, 201)

  // Project scope: the owner, administrator or not; an administrator who owns nothing is a member.
  assert.equal((await create('member', 'p', 'shared')).code, 'project_edit_forbidden')
  assert.equal((await create('admin', 'p', 'shared')).code, 'project_edit_forbidden')
  // A project the caller cannot see is missing, not forbidden.
  assert.equal((await create('admin', 'p', 'private')).code, 'project_not_found')
  const scoped = await create('owner', 'p', 'shared')
  assert.equal(scoped.status, 201)
  const hidden = await create('owner', 'hidden', 'private')
  assert.equal(hidden.status, 201)

  const globalId = (global.body as McpServer).id
  const scopedId = (scoped.body as McpServer).id
  const hiddenId = (hidden.body as McpServer).id
  for (const user of ['member', 'admin']) {
    assert.equal((await call(user, 'PATCH', `/api/mcp/servers/${scopedId}`, { enabled: false })).code, 'project_edit_forbidden', user)
    assert.equal((await call(user, 'DELETE', `/api/mcp/servers/${scopedId}`)).code, 'project_edit_forbidden', user)
    assert.equal((await call(user, 'PATCH', `/api/mcp/servers/${hiddenId}`, { enabled: false })).code, 'mcp_server_not_found', user)
  }
  for (const user of ['owner', 'member']) {
    assert.equal((await call(user, 'PATCH', `/api/mcp/servers/${globalId}`, { enabled: false })).code, 'admin_only', user)
    assert.equal((await call(user, 'DELETE', `/api/mcp/servers/${globalId}`)).code, 'admin_only', user)
  }
  assert.equal((await call('owner', 'PATCH', `/api/mcp/servers/${scopedId}`, { name: 'renamed' })).status, 200)
  assert.equal((await call('admin', 'PATCH', `/api/mcp/servers/${globalId}`, { enabled: false })).status, 200)

  // Everyone reads what they can see: members the shared project's servers, never the private one.
  const names = async (user: string) => ((await call(user, 'GET', '/api/mcp/servers')).body as McpServerListDto).servers.map((server) => server.name).sort()
  assert.deepEqual(await names('member'), ['g', 'renamed'])
  assert.deepEqual(await names('owner'), ['g', 'hidden', 'renamed'])

  // Names: a global one is taken everywhere, a project one only where it is visible.
  assert.equal((await create('owner', 'g', 'shared')).code, 'mcp_server_name_taken')
  assert.equal((await create('admin', 'renamed', null)).code, 'mcp_server_name_taken')
  assert.equal((await create('owner', 'renamed', 'private')).status, 201)
  assert.equal((await call('owner', 'DELETE', `/api/mcp/servers/${scopedId}`)).status, 204)
})

test('an agent proposal is installed by whoever may write the chosen scope, and declined by anyone it was shown to', async (t) => {
  const { db, log, secrets, call } = await harness(t)
  const transport = { type: 'http', url: 'https://example.com/mcp', headers: { Authorization: 'Bearer {{secret.TOKEN}}' } }
  const propose = (conversationId: string, name: string) =>
    proposeMcpInstall(db, log, { id: conversationId, projectId: 'shared' }, { name, transport }).event.requestId
  const answer = (user: string, conversationId: string, requestId: string, body: object) =>
    call(user, 'POST', `/api/conversations/${conversationId}/mcp-installs/${requestId}`, body)
  const install = (scope: 'project' | 'global', secretValues: object = { TOKEN: 'typed' }) => ({ decision: 'installed', name: 'svc', transport, scope, secrets: secretValues })

  // A member's session: the proposal is theirs to decline, not to install in either scope.
  const theirs = propose('c-member', 'svc')
  assert.equal((await answer('member', 'c-member', theirs, install('project'))).code, 'project_edit_forbidden')
  assert.equal((await answer('member', 'c-member', theirs, install('global'))).code, 'admin_only')
  // Nobody answers in another account's conversation, owner of the project included.
  assert.equal((await answer('owner', 'c-member', theirs, install('project'))).code, 'conversation_not_found')
  assert.equal(secrets.has('TOKEN'), false)
  assert.equal((await answer('member', 'c-member', theirs, { decision: 'declined' })).status, 200)

  // The owner's session: project scope with a typed secret, but neither the global scope nor a
  // stored secret's replacement, which stay with administrators.
  const mine = propose('c-owner', 'svc')
  assert.equal((await answer('owner', 'c-owner', mine, install('global'))).code, 'admin_only')
  secrets.put('TOKEN', 'stored')
  assert.equal((await answer('owner', 'c-owner', mine, install('project', { TOKEN: 'other' }))).code, 'mcp_install_secret_exists')
  assert.deepEqual((await call('owner', 'POST', '/api/secrets/check', { names: ['TOKEN', 'ABSENT'] })).body, { stored: ['TOKEN'] })
  assert.equal((await call('owner', 'GET', '/api/secrets')).code, 'admin_only')
  const installed = await answer('owner', 'c-owner', mine, install('project', {}))
  assert.equal(installed.status, 200)
  assert.equal(secrets.resolve('TOKEN'), 'stored')
  assert.equal(db.select().from(mcpServers).where(eq(mcpServers.name, 'svc')).get()?.projectId, 'shared')
})

test('an agent skill proposal is installed by whoever may write the scope; a new repository takes an administrator', async (t) => {
  const { db, dir, call, skills } = await harness(t)
  db.delete(skillSources).run()
  const upstream = join(dir, 'upstream')
  await mkdir(join(upstream, 'notes'), { recursive: true })
  await writeFile(join(upstream, 'notes', 'SKILL.md'), '---\nname: notes\ndescription: Take notes.\n---\n\nBody.\n')
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: upstream, stdio: 'pipe' })
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-q', '-m', 'init')
  db.insert(skillSources).values({ id: 'team', name: 'team', url: upstream, ref: null, subpath: null, builtin: false, enabled: true, createdAt: 1, updatedAt: 1 }).run()

  const propose = async (conversationId: string, userId: string) =>
    (await proposeSkillInstall(skills, { id: conversationId, projectId: 'shared', userId }, { repository: 'team' })).event
  const answer = (user: string, conversationId: string, requestId: string, body: object) =>
    call(user, 'POST', `/api/conversations/${conversationId}/skill-installs/${requestId}`, body)
  const install = (scope: 'project' | 'global') => ({ decision: 'installed', name: 'notes', scope })

  // A member's session: theirs to decline, in neither scope to install; nobody answers for them.
  const theirs = await propose('c-member', 'member')
  assert.equal((await answer('member', 'c-member', theirs.requestId, install('project'))).code, 'project_edit_forbidden')
  assert.equal((await answer('member', 'c-member', theirs.requestId, install('global'))).code, 'admin_only')
  assert.equal((await answer('owner', 'c-member', theirs.requestId, install('project'))).code, 'conversation_not_found')
  assert.equal((await answer('member', 'c-member', theirs.requestId, { decision: 'declined' })).status, 200)

  // The owner installs in the project, not globally.
  const mine = await propose('c-owner', 'owner')
  assert.equal((await answer('owner', 'c-owner', mine.requestId, install('global'))).code, 'admin_only')
  assert.equal((await answer('owner', 'c-owner', mine.requestId, install('project'))).status, 200)
  assert.equal(db.select().from(librarySkills).where(eq(librarySkills.name, 'notes')).get()?.projectId, 'shared')

  // A repository that is not a source: adding it is instance configuration, even for a project skill.
  db.delete(librarySkills).run()
  const unknown = await propose('c-owner', 'owner')
  skills.log.append('c-owner', { ...unknown, requestId: 'fresh', sourceId: null, url: 'https://github.com/acme/notes.git', repository: 'acme/notes' })
  skills.log.append('c-owner', { type: 'skill_install.resolved', requestId: unknown.requestId, decision: 'expired', skillId: null, name: null, scope: null, decidedBy: null })
  assert.equal((await answer('owner', 'c-owner', 'fresh', install('project'))).code, 'skill_install_source_admin')
})

test('instructions and memory follow the same rule through the interface', async (t) => {
  const { call } = await harness(t)
  assert.equal((await call('owner', 'PUT', '/api/instructions', { content: 'x' })).code, 'admin_only')
  assert.equal((await call('admin', 'PUT', '/api/instructions', { content: 'x' })).status, 200)
  for (const user of ['member', 'admin']) {
    assert.equal((await call(user, 'PATCH', '/api/projects/shared/instructions', { content: 'x' })).code, 'project_edit_forbidden', user)
    assert.equal((await call(user, 'PUT', '/api/projects/shared/memory/note.md', { content: 'x' })).code, 'project_edit_forbidden', user)
    // Reading stays open to everyone who sees the project.
    assert.equal((await call(user, 'GET', '/api/projects/shared/instructions')).status, 200, user)
  }
  assert.equal((await call('owner', 'PATCH', '/api/projects/shared/instructions', { content: 'x' })).status, 200)
  assert.equal((await call('owner', 'PUT', '/api/projects/shared/memory/note.md', { content: 'x' })).status, 204)
  assert.equal((await call('admin', 'PATCH', '/api/projects/private/instructions', { content: 'x' })).code, 'project_not_found')

  // Personal instructions are the account's own: every account writes its section, and reads no other's.
  assert.equal((await call('member', 'PUT', '/api/instructions/personal', { content: '- Member rule.' })).status, 200)
  const personal = async (user: string) => ((await call(user, 'GET', '/api/instructions/personal')).body as { content: string }).content
  assert.equal(await personal('member'), '- Member rule.')
  for (const user of ['admin', 'owner']) assert.equal(await personal(user), '', user)
})

test('agent tools answer like the interface for the account their session runs for', async (t) => {
  const { db, dir, tool } = await harness(t)
  const out = (result: { content: { text: string }[] }) => result.content[0]!.text

  // Project instructions: the owner's session writes, a member's is told who can.
  const refused = tool('c-member', 'edit_instructions', { old_text: '', new_text: '- Rule.' })
  assert.equal(refused.isError, true)
  assert.match(out(refused), /belongs to the project owner/)
  assert.equal(tool('c-owner', 'edit_instructions', { old_text: '', new_text: '- Rule.' }).isError, undefined)
  assert.match(out(tool('c-member', 'read_instructions')), /- Rule\./)
  assert.equal(tool('c-member', 'write_instructions', { content: 'Replaced.' }).isError, true)
  // Global instructions: neither is an administrator.
  assert.match(out(tool('c-owner', 'edit_instructions', { scope: 'global', old_text: '', new_text: 'x' })), /Only administrators/)
  // Personal instructions: each session reaches its own account's section, which only that account's sessions receive.
  assert.equal(tool('c-member', 'edit_instructions', { scope: 'personal', old_text: '', new_text: '- Member rule.' }).isError, undefined)
  assert.match(out(tool('c-owner', 'read_instructions', { scope: 'personal' })), /empty/)
  const prompt = (userId: string) => instructionsAppendix(db, { projectId: 'shared', userId, mode: 'sillage', sillageMcp: true }) ?? ''
  assert.match(prompt('member'), /Member rule/)
  assert.doesNotMatch(prompt('owner'), /Member rule/)

  // Project image: same owner, and a member's session is not even asked to set one.
  const logo = join(dir, 'logo.svg')
  await writeFile(logo, '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8"/></svg>')
  assert.match(liveSessionContext(db, { projectId: 'shared', conversationId: 'c-owner', sillageMcp: true, activity: true }) ?? '', /set_project_image/)
  assert.doesNotMatch(liveSessionContext(db, { projectId: 'shared', conversationId: 'c-member', sillageMcp: true, activity: true }) ?? '', /set_project_image/)
  const image = tool('c-member', 'set_project_image', { path: logo })
  assert.equal(image.isError, true)
  assert.match(out(image), /belongs to its owner/)
  // The owner's session reaches the daemon, whose own check project-image.test.ts covers.
  tool('c-owner', 'set_project_image', { path: logo }, 200)
  assert.deepEqual(db.select({ from: agentRequests.conversationId }).from(agentRequests).where(eq(agentRequests.kind, 'set_project_image')).all(), [{ from: 'c-owner' }])
})

test('cleaning a worktree and keeping its files belong to the project owner, through the interface and the agent tools', async (t) => {
  const { app, db, dir, log, call, tool } = await harness(t)
  // The workspace is no repository: what is checked is who may clean a tree, not the cleaning.
  const status = new WorktreeStatusService(db, log)
  const terminals = { underCwd: () => [], close: () => undefined } as unknown as TerminalManager
  registerWorktreeRoutes(app, { db, config: {} as Config }, status, new WorktreeCleanup(db, new AppEvents(), dir, status, terminals, async () => {}))
  const path = '/nowhere'
  const query = `?path=${encodeURIComponent(path)}`
  const options = { deleteBranch: false, archiveSessions: false, stopServices: false }
  const doors = [
    ['GET', `/api/projects/shared/worktrees/cleanup${query}`, undefined, 'worktree_delete_forbidden'],
    ['POST', '/api/projects/shared/worktrees/cleanup', { path, ...options }, 'worktree_delete_forbidden'],
    ['POST', '/api/projects/shared/worktrees/cleanup/bulk', { paths: [path], ...options }, 'worktree_delete_forbidden'],
    ['POST', '/api/projects/shared/worktrees/keep', { path, fingerprint: 'seen' }, 'worktree_keep_forbidden'],
    ['DELETE', `/api/projects/shared/worktrees/keep${query}`, undefined, 'worktree_keep_forbidden'],
  ] as const
  for (const user of ['admin', 'member']) {
    for (const [method, url, body, code] of doors) assert.equal((await call(user, method, url, body)).code, code, `${user} ${method} ${url}`)
  }
  // A project the account cannot see stays missing rather than forbidden.
  assert.equal((await call('member', 'GET', `/api/projects/private/worktrees/cleanup${query}`)).code, 'project_not_found')
  // The owner passes the gate: there is simply no such tree.
  assert.equal((await call('owner', 'GET', `/api/projects/shared/worktrees/cleanup${query}`)).code, 'worktree_not_found')
  assert.equal((await call('owner', 'DELETE', `/api/projects/shared/worktrees/keep${query}`)).status, 204)

  // The agent tool answers the same for the account its session runs for, administrator included;
  // the owner's session reaches the daemon, whose own check worktree-mcp.test.ts covers.
  db.insert(conversations).values({
    id: 'c-admin', projectId: 'shared', userId: 'admin', agent: 'claude', title: 'admin', status: 'idle',
    config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), createdAt: 1, updatedAt: 1,
  } as typeof conversations.$inferInsert).run()
  for (const session of ['c-admin', 'c-member']) {
    const refused = tool(session, 'remove_worktree', { worktree: 'feat/x', force: true })
    assert.equal(refused.isError, true, session)
    assert.match(refused.content[0]!.text, /belongs to the project owner/)
  }
})

test('acting on other projects is project configuration, and reaches only what the session account sees', async (t) => {
  const { db, call, tool } = await harness(t)
  for (const user of ['admin', 'member']) {
    assert.equal((await call(user, 'PATCH', '/api/projects/shared', { crossProjects: true })).code, 'project_edit_forbidden', user)
  }
  assert.equal((await call('owner', 'PATCH', '/api/projects/shared', { crossProjects: true })).status, 200)
  assert.equal(db.select().from(projects).where(eq(projects.id, 'shared')).get()?.crossProjects, true)

  // Agent tool families: project configuration too, merged family by family.
  for (const user of ['admin', 'member']) {
    assert.equal((await call(user, 'PATCH', '/api/projects/shared', { agentTools: { browser: true } })).code, 'project_edit_forbidden', user)
  }
  assert.equal((await call('owner', 'PATCH', '/api/projects/shared', { agentTools: { browser: true } })).status, 200)
  assert.equal(db.select().from(projects).where(eq(projects.id, 'shared')).get()?.agentTools, '{"browser":true}')
  assert.equal((await call('owner', 'PATCH', '/api/projects/shared', { agentTools: { browser: null } })).status, 200)
  assert.equal(db.select().from(projects).where(eq(projects.id, 'shared')).get()?.agentTools, '{}')

  // Same setting, different accounts: the owner's private project stays out of a member's reach.
  assert.equal(tool('c-owner', 'list_sessions', { project: 'private' }).isError, undefined)
  const member = tool('c-member', 'list_sessions', { project: 'private' })
  assert.equal(member.isError, true)
  assert.match(member.content[0]!.text, /No project “private” accessible/)
})

test('reading projects: agent tools see what the interface shows the session account, and lose it with the interface', async (t) => {
  const { db, dir, call, tool } = await harness(t)
  db.insert(projects).values({ id: 'archived', name: 'archived', workspacePath: dir, ownerId: 'owner', visibility: 'shared', archivedAt: 1, createdAt: 1 }).run()
  db.insert(projects).values({ id: 'member-own', name: 'member-own', workspacePath: dir, ownerId: 'member', visibility: 'private', createdAt: 1 }).run()
  db.insert(conversations).values({
    id: 'c-admin', projectId: 'shared', userId: 'admin', agent: 'claude', title: 'admin', status: 'idle',
    config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), createdAt: 1, updatedAt: 1,
  } as typeof conversations.$inferInsert).run()

  // `sillage-mcp.mjs` keeps its own SQL copy of the read rule (`visibleProjects`). Its project list
  // must match the server's rule and the navigation list: owned or shared, archived left out, and
  // nothing more for an administrator.
  const expected = { admin: ['shared'], owner: ['private', 'shared'], member: ['member-own', 'shared'] }
  for (const [user, ids] of Object.entries(expected)) {
    const listed = [...tool(`c-${user}`, 'list_projects').content[0]!.text.matchAll(/\(id ([^)]+)\)/g)].map((match) => match[1]).sort()
    const navigation = ((await call(user, 'GET', '/api/projects')).body as { id: string }[]).map((project) => project.id).sort()
    const rule = db.select({ id: projects.id }).from(projects).where(readableProjectsFilter(user, { includeArchived: false })).all().map((row) => row.id).sort()
    assert.deepEqual(listed, ids, user)
    assert.deepEqual(navigation, ids, user)
    assert.deepEqual(rule, ids, user)
  }

  // A session already running in a project loses it when the owner stops sharing it, on both sides.
  for (const user of ['owner', 'member']) {
    assert.equal((await call(user, 'GET', '/api/projects/shared/folders')).status, 200, user)
    assert.equal(tool(`c-${user}`, 'list_project_folders').isError, undefined, user)
  }
  db.update(projects).set({ visibility: 'private' }).where(eq(projects.id, 'shared')).run()
  assert.equal((await call('member', 'GET', '/api/projects/shared/folders')).code, 'project_not_found')
  const refused = tool('c-member', 'list_project_folders')
  assert.equal(refused.isError, true)
  assert.match(refused.content[0]!.text, /unavailable to this session/)
  assert.equal((await call('owner', 'GET', '/api/projects/shared/folders')).status, 200)
  assert.equal(tool('c-owner', 'list_project_folders').isError, undefined)
})

test('reading a project through the interface: every loader follows the read rule, archived projects included; the v1 API leaves them out', async (t) => {
  const { app, db, dir, call } = await harness(t)
  db.insert(projects).values({ id: 'archived', name: 'archived', workspacePath: dir, ownerId: 'owner', visibility: 'shared', archivedAt: 1, createdAt: 1 }).run()
  db.insert(projects).values({ id: 'archived-private', name: 'archived-private', workspacePath: dir, ownerId: 'owner', visibility: 'private', archivedAt: 1, createdAt: 1 }).run()
  // Each route file wrote its project loader out by hand before `projects/access.ts`; one archived
  // policy slipping on one of them would go unseen. No stub below is reached for a project without
  // cards, trees or terminals.
  const ctx = { db, config: {} as Config }
  registerCardRoutes(app, ctx, {} as AttachmentStore)
  registerWorktreeRoutes(app, ctx, {} as WorktreeStatusService, {} as WorktreeCleanup)
  registerTerminalRoutes(app, ctx, {} as SessionManager, { list: () => [] } as unknown as TerminalManager)

  const reads = ['cards', 'card-tags', 'topics', 'worktrees', 'terminals', 'instructions', 'memory', 'folders']
  const token = { projectIds: '[]' } as ApiTokenRow
  for (const user of ['admin', 'owner', 'member']) {
    for (const project of ['shared', 'private', 'archived', 'archived-private']) {
      // Owned, or shared; an administrator who owns nothing reads only what is shared.
      const readable = user === 'owner' || !project.endsWith('private')
      for (const route of reads) {
        const { status, code } = await call(user, 'GET', `/api/projects/${project}/${route}`)
        assert.deepEqual([status, code], readable ? [200, null] : [404, 'project_not_found'], `${user}, ${route} of ${project}`)
      }
      // An API token borrows the account's reach, without the archived projects its discovery hides.
      const reach = () => loadProjectForToken(ctx, token, user, project).id
      if (readable && !project.startsWith('archived')) assert.equal(reach(), project, `${user}, v1 on ${project}`)
      else assert.throws(reach, { status: 404, code: 'project_not_found' }, `${user}, v1 on ${project}`)
    }
  }
})

test('only project owners manage attached folders, and every viewer may edit their files', async t => {
  const { dir, call, db } = await harness(t)
  const path = join(dir, 'experiment')
  await mkdir(path)
  await writeFile(join(path, 'notes.md'), 'First')
  const endpoint = '/api/projects/shared/folders'
  const add = (user: string, root = path) => call(user, 'POST', endpoint, { path: root })
  assert.equal((await add('owner', dir)).code, 'project_folder_primary')
  for (const user of ['admin', 'member']) {
    assert.equal((await add(user)).code, 'project_edit_forbidden')
    assert.equal((await call(user, 'GET', '/api/projects/private/folders')).status, 404)
  }
  const attached = await add('owner')
  assert.equal(attached.status, 200)
  const folder = attached.body as { id: string; path: string }
  assert.deepEqual((await add('owner')).body, folder)
  assert.equal((await call('owner', 'PATCH', '/api/projects/shared', { workspacePath: path })).code, 'project_folder_attached')
  assert.equal(db.select().from(projects).where(eq(projects.id, 'shared')).get()?.workspacePath, dir)
  const file = `/api/project-folders/${folder.id}/file`
  for (const user of ['owner', 'admin', 'member']) {
    assert.deepEqual((await call(user, 'GET', endpoint)).body, [folder])
    assert.equal((await call(user, 'GET', file + '?path=notes.md')).status, 200)
    assert.equal((await call(user, 'PUT', file, { path: 'notes.md', content: user, fingerprint: null })).status, 200)
    if (user !== 'owner') assert.equal((await call(user, 'DELETE', endpoint + '/' + folder.id)).status, 403)
  }
  db.update(projects).set({ visibility: 'private' }).where(eq(projects.id, 'shared')).run()
  assert.equal((await call('member', 'GET', file + '?path=notes.md')).status, 404)
  assert.equal((await call('owner', 'DELETE', endpoint + '/' + folder.id)).status, 204)
  assert.equal((await call('owner', 'GET', file + '?path=notes.md')).status, 404)
  assert.equal(await readFile(join(path, 'notes.md'), 'utf8'), 'member')
  assert.equal((await call('owner', 'PATCH', '/api/projects/shared', { workspacePath: path })).status, 200)
})

test('browser profiles: a personal one is its account\'s alone; a project\'s is edited by the owner and used by members', async (t) => {
  const { call, db, dir, browsers } = await harness(t)
  const idOf = (response: { body: unknown }) => (response.body as { id: string }).id

  // Personal: each account has its own, administrators included; names are unique per scope only.
  const created = await call('member', 'POST', '/api/browser-profiles', { name: 'Perso', description: 'GitHub' })
  assert.equal(created.status, 201)
  const personal = idOf(created)
  assert.equal((await call('member', 'POST', '/api/browser-profiles', { name: 'Perso' })).code, 'browser_profile_name_taken')
  assert.equal((await call('owner', 'POST', '/api/browser-profiles', { name: 'Perso' })).status, 201)
  // Its directory exists, set to keep session cookies across restarts.
  const preferences = JSON.parse(await readFile(join(dir, 'browser', 'persistent', personal, 'Default', 'Preferences'), 'utf8'))
  assert.equal(preferences.session.restore_on_startup, 1)
  for (const user of ['admin', 'owner']) {
    const listed = (await call(user, 'GET', '/api/browser-profiles')).body as { profiles: { id: string }[] }
    assert.ok(!listed.profiles.some((profile) => profile.id === personal), `${user} does not list another account's profile`)
    assert.equal((await call(user, 'GET', `/api/browser-profiles/${personal}`)).code, 'browser_profile_not_found')
    assert.equal((await call(user, 'PATCH', `/api/browser-profiles/${personal}`, { name: 'Pris' })).code, 'browser_profile_not_found')
    assert.equal((await call(user, 'DELETE', `/api/browser-profiles/${personal}/browser`)).code, 'browser_profile_not_found')
    assert.equal((await call(user, 'DELETE', `/api/browser-profiles/${personal}`)).code, 'browser_profile_not_found')
  }
  assert.equal((await call('member', 'PATCH', `/api/browser-profiles/${personal}`, { name: 'Perso 2' })).status, 200)

  // Project: its owner creates and edits; whoever sees the project uses it.
  for (const user of ['admin', 'member']) {
    assert.equal((await call(user, 'POST', '/api/browser-profiles', { name: 'Équipe', projectId: 'shared' })).code, 'project_edit_forbidden')
    assert.equal((await call(user, 'POST', '/api/browser-profiles', { name: 'Équipe', projectId: 'private' })).code, 'project_not_found')
  }
  const team = idOf(await call('owner', 'POST', '/api/browser-profiles', { name: 'Équipe', projectId: 'shared' }))
  for (const user of ['admin', 'member']) {
    const listed = (await call(user, 'GET', '/api/browser-profiles?projectId=shared')).body as { profiles: { id: string; canEdit: boolean }[] }
    assert.deepEqual(listed.profiles.map((profile) => [profile.id, profile.canEdit]), [[team, false]])
    assert.equal((await call(user, 'GET', `/api/browser-profiles/${team}`)).status, 200)
    assert.equal((await call(user, 'PATCH', `/api/browser-profiles/${team}`, { name: 'Autre' })).code, 'project_edit_forbidden')
    assert.equal((await call(user, 'DELETE', `/api/browser-profiles/${team}`)).code, 'project_edit_forbidden')
    assert.equal((await call(user, 'DELETE', `/api/browser-profiles/${team}/browser`)).status, 204, 'closing the browser is work')
  }
  const hidden = idOf(await call('owner', 'POST', '/api/browser-profiles', { name: 'Équipe', projectId: 'private' }))
  assert.equal((await call('member', 'GET', '/api/browser-profiles?projectId=private')).code, 'project_not_found')
  assert.equal((await call('member', 'DELETE', `/api/browser-profiles/${hidden}/browser`)).code, 'browser_profile_not_found')

  // Deleting removes the sign-ins from disk; a project's deletion leaves them to the sweep.
  assert.equal((await call('owner', 'DELETE', `/api/browser-profiles/${team}`)).status, 204)
  await assert.rejects(readFile(join(dir, 'browser', 'persistent', team, 'Default', 'Preferences')))
  db.delete(projects).where(eq(projects.id, 'private')).run()
  assert.equal(db.select().from(browserProfiles).where(eq(browserProfiles.id, hidden)).get(), undefined)
  await browsers.sweepProfiles()
  await assert.rejects(readFile(join(dir, 'browser', 'persistent', hidden, 'Default', 'Preferences')))
  await readFile(join(dir, 'browser', 'persistent', personal, 'Default', 'Preferences'))
})

test('an agent may act in its account\'s own profiles and its project\'s, never in another account\'s', async (t) => {
  const { call, db, browsers } = await harness(t)
  const make = async (user: string, name: string, projectId: string | null = null) => {
    const response = await call(user, 'POST', '/api/browser-profiles', { name, projectId })
    assert.equal(response.status, 201)
    return (response.body as { id: string }).id
  }
  await make('owner', 'Owner own')
  await make('member', 'Member own')
  await make('admin', 'Admin own')
  const team = await make('owner', 'Team', 'shared')
  await make('owner', 'Hidden', 'private')
  const member = { id: 'c-member', userId: 'member', projectId: 'shared' }

  const listed = listBrowserProfiles(db, member)
  assert.match(listed, /Member own/)
  assert.match(listed, /Team/)
  for (const name of ['Owner own', 'Admin own', 'Hidden']) assert.doesNotMatch(listed, new RegExp(name), `${name} is not offered`)
  assert.throws(() => useBrowserProfile(db, browsers, member, { profile: 'Owner own' }, 'https://x'), BrowserProfileRefusal)
  // The line announcing them at start names the same ones.
  const note = browserProfilesNote(db, member) ?? ''
  assert.match(note, /“Member own” \(personal\), “Team” \(project\)/)
  assert.doesNotMatch(note, /Owner own|Hidden/)
  assert.equal(browserProfilesNote(db, { id: 'x', userId: 'nobody', projectId: null }), null)

  assert.match(useBrowserProfile(db, browsers, member, { profile: 'team' }, 'https://x'), /act in browser profile “Team”/)
  assert.deepEqual(browsers.agentOwner('c-member'), { kind: 'profile', profileId: team })
  assert.match(listBrowserProfiles(db, member), /Team.*in use by this session/)
  // Moved out of the project, the session no longer reaches its profile.
  db.update(conversations).set({ projectId: 'private' }).where(eq(conversations.id, 'c-member')).run()
  assert.deepEqual(browsers.agentOwner('c-member'), { kind: 'conversation', conversationId: 'c-member' })
  db.update(conversations).set({ projectId: 'shared' }).where(eq(conversations.id, 'c-member')).run()
  useBrowserProfile(db, browsers, member, { profile: 'none' }, 'https://x')
  assert.deepEqual(browsers.agentOwner('c-member'), { kind: 'conversation', conversationId: 'c-member' })

  // Two profiles of one name, personal and project: the agent is asked for an id.
  await make('owner', 'Team')
  assert.throws(() => useBrowserProfile(db, browsers, { id: 'c-owner', userId: 'owner', projectId: 'shared' }, { profile: 'Team' }, 'https://x'), /pass the id/)
  assert.match(useBrowserProfile(db, browsers, { id: 'c-owner', userId: 'owner', projectId: 'shared' }, { profile: team }, 'https://x'), /“Team” \(project\)/)
})

test('followed sites: whoever uses a profile lists and tests them, whoever edits it chooses them', async (t) => {
  const { call } = await harness(t)
  const team = ((await call('owner', 'POST', '/api/browser-profiles', { name: 'Team', projectId: 'shared' })).body as { id: string }).id
  const added = await call('owner', 'POST', `/api/browser-profiles/${team}/sites`, { url: 'https://www.github.com/' })
  assert.equal(added.status, 201)
  const site = (added.body as { id: string; domain: string }).id
  assert.equal((added.body as { domain: string }).domain, 'github.com')
  assert.equal((await call('owner', 'POST', `/api/browser-profiles/${team}/sites`, { url: 'github.com' })).code, 'browser_site_taken', 'followed once per profile')
  assert.equal((await call('owner', 'POST', `/api/browser-profiles/${team}/sites`, { url: 'not a site' })).code, 'browser_site_invalid')

  for (const user of ['admin', 'member']) {
    const listed = (await call(user, 'GET', `/api/browser-profiles/${team}/sites`)).body as { sites: { id: string }[] }
    assert.deepEqual(listed.sites.map((entry) => entry.id), [site])
    assert.equal((await call(user, 'POST', `/api/browser-profiles/${team}/sites/${site}/refresh`)).status, 200, 'testing a site is work')
    assert.equal((await call(user, 'POST', `/api/browser-profiles/${team}/sites`, { url: 'reddit.com' })).code, 'project_edit_forbidden')
    assert.equal((await call(user, 'PATCH', `/api/browser-profiles/${team}/sites/${site}`, { intervalHours: 6 })).code, 'project_edit_forbidden')
    assert.equal((await call(user, 'DELETE', `/api/browser-profiles/${team}/sites/${site}`)).code, 'project_edit_forbidden')
  }
  assert.equal((await call('owner', 'PATCH', `/api/browser-profiles/${team}/sites/${site}`, { intervalHours: 5 })).status, 400, 'only the offered frequencies')
  assert.equal(((await call('owner', 'PATCH', `/api/browser-profiles/${team}/sites/${site}`, { intervalHours: 6, sessionCookie: 'user_session' })).body as { intervalHours: number }).intervalHours, 6)
  assert.equal((await call('owner', 'PATCH', `/api/browser-profiles/${team}/sites/${site}`, { url: 'https://gitlab.com/' })).code, 'browser_site_other_host', 'a site keeps its host')
  const summary = ((await call('member', 'GET', `/api/browser-profiles/${team}`)).body as { sites: { total: number } }).sites
  assert.equal(summary.total, 1)

  // A personal profile's sites are its account's alone.
  const own = ((await call('member', 'POST', '/api/browser-profiles', { name: 'Mine' })).body as { id: string }).id
  const mine = ((await call('member', 'POST', `/api/browser-profiles/${own}/sites`, { url: 'linkedin.com' })).body as { id: string }).id
  for (const user of ['admin', 'owner']) {
    assert.equal((await call(user, 'GET', `/api/browser-profiles/${own}/sites`)).code, 'browser_profile_not_found')
    assert.equal((await call(user, 'POST', `/api/browser-profiles/${own}/sites/${mine}/refresh`)).code, 'browser_profile_not_found')
  }
  // A site is reached through its own profile only.
  assert.equal((await call('member', 'POST', `/api/browser-profiles/${own}/sites/${site}/refresh`)).code, 'browser_site_not_found')
  assert.equal((await call('owner', 'DELETE', `/api/browser-profiles/${team}/sites/${site}`)).status, 204)
})

test('a conversation\'s panel puts its browser in a profile the session reaches and the viewer may use', async (t) => {
  const { call, db, browsers } = await harness(t)
  const opened: string[] = []
  browsers.openFor = async (owner) => { opened.push(owner.kind === 'profile' ? owner.profileId : owner.conversationId) }
  const team = ((await call('owner', 'POST', '/api/browser-profiles', { name: 'Team', projectId: 'shared' })).body as { id: string }).id
  const mine = ((await call('member', 'POST', '/api/browser-profiles', { name: 'Mine' })).body as { id: string }).id
  const ownerOwn = ((await call('owner', 'POST', '/api/browser-profiles', { name: 'Owner own' })).body as { id: string }).id

  // The member's own conversation: their profile and the project's; never another account's.
  const listed = (await call('member', 'GET', '/api/conversations/c-member/browser/profiles')).body as { current: string | null; profiles: { id: string }[] }
  assert.deepEqual([listed.current, listed.profiles.map((profile) => profile.id).sort()], [null, [mine, team].sort()])
  assert.equal((await call('member', 'PUT', '/api/conversations/c-member/browser/profile', { profileId: ownerOwn })).code, 'browser_profile_not_found')
  assert.equal((await call('member', 'PUT', '/api/conversations/c-member/browser/profile', { profileId: mine, open: true })).status, 200)
  assert.deepEqual(browsers.agentOwner('c-member'), { kind: 'profile', profileId: mine }, 'the agent works there too')
  assert.deepEqual(opened, [mine])
  assert.equal(db.select().from(conversationBrowserProfiles).where(eq(conversationBrowserProfiles.conversationId, 'c-member')).get()?.profileId, mine)

  // The owner watching that conversation sees the project's profile only: the member's is theirs.
  const seen = (await call('owner', 'GET', '/api/conversations/c-member/browser/profiles')).body as { current: string | null; profiles: { id: string }[] }
  assert.deepEqual([seen.current, seen.profiles.map((profile) => profile.id)], [mine, [team]])
  assert.equal((await call('owner', 'PUT', '/api/conversations/c-member/browser/profile', { profileId: mine })).code, 'browser_profile_not_found')
  assert.equal((await call('owner', 'PUT', '/api/conversations/c-member/browser/profile', { profileId: team })).status, 200)
  assert.equal((await call('owner', 'PUT', '/api/conversations/c-member/browser/profile', { profileId: null })).status, 200)
  assert.deepEqual(browsers.agentOwner('c-member'), { kind: 'conversation', conversationId: 'c-member' })
  // An administrator watching it gets no more: a personal profile is its account's alone.
  const admin = (await call('admin', 'GET', '/api/conversations/c-member/browser/profiles')).body as { profiles: { id: string }[] }
  assert.deepEqual(admin.profiles.map((profile) => profile.id), [team])
  assert.equal((await call('admin', 'PUT', '/api/conversations/c-member/browser/profile', { profileId: mine })).code, 'browser_profile_not_found')
})

test('a conversation\'s live browser opens to its readers, but a personal profile it works in stays its owner\'s', async (t) => {
  const { app, call } = await harness(t)
  t.after(() => { for (const socket of app.websocketServer.clients) socket.terminate() })
  const ownerOwn = ((await call('owner', 'POST', '/api/browser-profiles', { name: 'Owner own' })).body as { id: string }).id
  assert.equal((await call('owner', 'PUT', '/api/conversations/c-owner/browser/profile', { profileId: ownerOwn })).status, 200)
  // First message and close code of a view, as each account opens it.
  const open = async (user: string) => {
    // A holder rather than a variable: assigned in a callback, which narrowing does not follow.
    const seen: { first: { t: string; code?: string } | null } = { first: null }
    const socket = await app.injectWS('/api/conversations/c-owner/browser/live', { headers: { 'x-user': user } }, {
      onInit: (ws) => ws.on('message', (raw: Buffer) => { seen.first ??= JSON.parse(raw.toString()) as { t: string; code?: string } }),
    })
    const closed = await Promise.race([
      new Promise<number>((resolve) => socket.on('close', (code: number) => resolve(code))),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 300)),
    ])
    socket.terminate()
    return { first: seen.first, closed }
  }
  const member = await open('member')
  assert.deepEqual([member.first?.code, member.closed], ['profile_forbidden', 4403], 'reading the conversation does not lend the owner\'s sign-ins')
  const owner = await open('owner')
  assert.deepEqual([owner.first?.t, owner.closed], ['state', null], 'the profile\'s owner watches it')
})

test('a new profile opens on its creator\'s search engine unless given a home page', async (t) => {
  const { db, call } = await harness(t)
  writeSearchEngine(db, 'member', 'duckduckgo')
  const plain = (await call('member', 'POST', '/api/browser-profiles', { name: 'Plain' })).body as { homeUrl: string }
  assert.equal(plain.homeUrl, 'https://duckduckgo.com/', 'Google only for those who chose it')
  const chosen = (await call('member', 'POST', '/api/browser-profiles', { name: 'Chosen', homeUrl: 'https://intranet.example/' })).body as { homeUrl: string }
  assert.equal(chosen.homeUrl, 'https://intranet.example/')
  const untouched = (await call('owner', 'POST', '/api/browser-profiles', { name: 'Default' })).body as { homeUrl: string }
  assert.equal(untouched.homeUrl, 'https://www.google.com/', 'an account that never chose keeps Google')
})

test('whoever reads a conversation sees whether its agent has the browser tools; only its owner hands them over', async (t) => {
  const { call, browsers } = await harness(t)
  // Never install anything from a test.
  browsers.ensureTools = () => false
  type Access = { canApply: boolean; canInstall: boolean; available: boolean; reason: string | null }
  const asMember = (await call('member', 'GET', '/api/conversations/c-member/browser/agent-access')).body as Access
  assert.deepEqual([asMember.canApply, asMember.canInstall], [true, false], 'the conversation is the member\'s')
  const asOwner = (await call('owner', 'GET', '/api/conversations/c-member/browser/agent-access')).body as Access
  assert.deepEqual([asOwner.canApply, asOwner.canInstall], [false, false], 'owning the project changes nothing for a member\'s session')
  const asAdmin = (await call('admin', 'GET', '/api/conversations/c-member/browser/agent-access')).body as Access
  assert.deepEqual([asAdmin.canApply, asAdmin.canInstall], [false, true], 'the engine is the administrator\'s')
  assert.equal(asMember.available, false)
  assert.equal(asMember.reason, 'family_off', 'the family is off by default')
  assert.equal((await call('member', 'POST', '/api/conversations/c-member/browser/agent-access')).status, 200)
  assert.equal((await call('owner', 'POST', '/api/conversations/c-member/browser/agent-access')).code, 'conversation_write_forbidden')
  assert.equal((await call('admin', 'POST', '/api/conversations/c-member/browser/agent-access')).code, 'conversation_write_forbidden')
})

test('a profile\'s history and home page follow the profile; its cookies move only with its editor', async (t) => {
  const { call, browsers } = await harness(t)
  const exported = [{ name: 'user_session', value: 'kept-secret', domain: 'github.com', path: '/', expires: Date.now() / 1000 + 3600, session: false, httpOnly: true, secure: true, sameSite: 'Lax' as const }]
  const imported: Array<{ domain?: string; url?: string }> = []
  const signedOut: string[] = []
  browsers.exportCookies = async () => exported
  browsers.importCookies = async (_profileId, cookies) => {
    imported.push(...cookies)
    return { imported: cookies.length, skipped: 0 }
  }
  browsers.signOut = async (_profileId, domain) => {
    signedOut.push(domain)
    return 1
  }

  const created = await call('owner', 'POST', '/api/browser-profiles', { name: 'Team', projectId: 'shared', homeUrl: 'duckduckgo.com' })
  const team = (created.body as { id: string }).id
  assert.equal((created.body as { homeUrl: string }).homeUrl, 'https://duckduckgo.com', 'a home page typed without a scheme')
  assert.equal((await call('owner', 'PATCH', `/api/browser-profiles/${team}`, { homeUrl: 'about:blank' })).code, 'validation_failed', 'never a blank page')
  assert.equal(((await call('owner', 'PATCH', `/api/browser-profiles/${team}`, { homeUrl: 'https://www.qwant.com/' })).body as { homeUrl: string }).homeUrl, 'https://www.qwant.com/')

  browsers.history.record(team, 'https://github.com/sillage/app#readme', 'Sillage')
  browsers.history.record(team, 'https://github.com/login/oauth/callback?code=abc', 'Signing in')
  for (const user of ['admin', 'member']) {
    assert.equal((await call(user, 'PATCH', `/api/browser-profiles/${team}`, { homeUrl: 'https://example.com/' })).code, 'project_edit_forbidden')
    const suggested = (await call(user, 'GET', `/api/browser-profiles/${team}/suggestions?q=git`)).body as { suggestions: { url: string }[] }
    assert.deepEqual(suggested.suggestions.map((entry) => entry.url), ['https://github.com/', 'https://github.com/sillage/app'], 'the host first, the page without its fragment, the sign-in callback not kept')
    assert.equal(((await call(user, 'GET', `/api/browser-profiles/${team}/history`)).body as { count: number }).count, 1)
    assert.equal((await call(user, 'DELETE', `/api/browser-profiles/${team}/history`)).code, 'project_edit_forbidden', 'shared history, cleared by the editor')
    assert.equal((await call(user, 'GET', `/api/browser-profiles/${team}/cookies/export`)).code, 'project_edit_forbidden')
    assert.equal((await call(user, 'POST', `/api/browser-profiles/${team}/cookies/import`, { cookies: [{ name: 'a', value: 'b', domain: '.example.com' }] })).code, 'project_edit_forbidden')
  }

  const file = (await call('owner', 'GET', `/api/browser-profiles/${team}/cookies/export`)).body as Array<{ name: string; value: string; hostOnly: boolean; sameSite: string }>
  assert.deepEqual(file.map((entry) => [entry.name, entry.value, entry.hostOnly, entry.sameSite]), [['user_session', 'kept-secret', true, 'lax']])
  const result = (await call('owner', 'POST', `/api/browser-profiles/${team}/cookies/import`, {
    cookies: [
      { name: 'sid', value: 'x', domain: '.example.com', path: '/', secure: true, expirationDate: Date.now() / 1000 + 3600 },
      { name: 'old', value: 'y', domain: 'example.com', expirationDate: 1 },
    ],
  })).body as { imported: number; skipped: number }
  assert.deepEqual([result.imported, result.skipped], [1, 1], 'an expired cookie is skipped')
  assert.equal(imported[0]?.domain, '.example.com')

  // Removing a site signs out of it when asked, and leaves it free to be followed again.
  const site = ((await call('owner', 'POST', `/api/browser-profiles/${team}/sites`, { url: 'github.com' })).body as { id: string }).id
  assert.equal((await call('owner', 'DELETE', `/api/browser-profiles/${team}/sites/${site}?signOut=1`)).status, 204)
  assert.deepEqual(signedOut, ['github.com'])
  assert.equal((await call('owner', 'POST', `/api/browser-profiles/${team}/sites`, { url: 'github.com' })).status, 201)

  assert.equal((await call('owner', 'DELETE', `/api/browser-profiles/${team}/history`)).status, 204)
  assert.equal(((await call('owner', 'GET', `/api/browser-profiles/${team}/history`)).body as { count: number }).count, 0)

  // A personal profile's history and cookies are its account's alone.
  const own = ((await call('member', 'POST', '/api/browser-profiles', { name: 'Mine' })).body as { id: string; homeUrl: string })
  assert.equal(own.homeUrl, 'https://www.google.com/', 'Google unless chosen otherwise')
  for (const user of ['admin', 'owner']) {
    assert.equal((await call(user, 'GET', `/api/browser-profiles/${own.id}/suggestions?q=a`)).code, 'browser_profile_not_found')
    assert.equal((await call(user, 'GET', `/api/browser-profiles/${own.id}/cookies/export`)).code, 'browser_profile_not_found')
  }
  assert.equal((await call('member', 'GET', '/api/browser-favicons?host=not%20a%20host')).code, 'browser_favicon_host')
})

test('scheduled tasks: viewers read a project’s, its creator or owner changes them; a personal one is its creator’s alone, admins included', async (t) => {
  const { db, dir } = await harness(t)
  const ctx = { db, config: { paths: { data: dir }, server: { publicUrl: 'http://localhost' } } as unknown as Config } as AppContext
  const app = Fastify()
  app.addHook('preHandler', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user']))).get()
  })
  registerErrorHandler(app)
  const registry = { adapter: () => ({ resolveDefaults: async (config: unknown) => config }) } as unknown as AgentRegistry
  // Check trials run for real: the scheduler's own wrapper only adds stopping on shutdown.
  const tasks = { testCheck: (script: string, context: CheckContext) => runCheck(script, context) } as unknown as TaskScheduler
  registerScheduleRoutes(app, ctx, { events: new AppEvents(), sessions: {} as SessionManager, registry, tasks, automations: { key: randomBytes(32) } as unknown as AutomationReceiver })
  t.after(() => app.close())
  const call = async (user: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) => {
    const response = await app.inject({ method, url, headers: { 'x-user': user }, ...(payload ? { payload } : {}) })
    return { status: response.statusCode, body: response.body ? JSON.parse(response.body) as unknown : null }
  }
  const draft = (name: string) => ({ name, agent: 'claude', config: DEFAULT_CLAUDE_CONFIG, prompt: 'x', cadence: { kind: 'interval', minutes: 60 }, decisionsEnabled: true })

  const inProject = (await call('owner', 'POST', '/api/projects/shared/schedules', draft('Projet'))).body as ScheduledTaskDto
  const personal = await call('owner', 'POST', '/api/schedules', draft('Perso'))
  assert.equal(personal.status, 201)
  const mine = personal.body as ScheduledTaskDto
  assert.equal(mine.projectId, null)
  assert.equal(mine.decisionsEnabled, false, 'Decisions wait in a project’s Activity: a personal task has none')
  await call('member', 'POST', '/api/schedules', draft('Perso du membre'))

  const names = async (user: string) => ((await call(user, 'GET', '/api/schedules')).body as ScheduledTaskDto[]).map((task) => task.name).sort()
  assert.deepEqual(await names('owner'), ['Perso', 'Projet'])
  assert.deepEqual(await names('member'), ['Perso du membre', 'Projet'])
  assert.deepEqual(await names('admin'), ['Projet'], 'An administrator does not see personal tasks either')

  // A project task: its creator changes it, a member or an administrator who owns nothing does not.
  assert.equal((await call('member', 'PATCH', `/api/schedules/${inProject.id}`, { enabled: false })).status, 403)
  assert.equal((await call('admin', 'PATCH', `/api/schedules/${inProject.id}`, { enabled: false })).status, 403)

  // A personal task answers as missing to anyone but its creator.
  for (const user of ['admin', 'member']) {
    assert.equal((await call(user, 'PATCH', `/api/schedules/${mine.id}`, { enabled: false })).status, 404, user)
    assert.equal((await call(user, 'DELETE', `/api/schedules/${mine.id}`)).status, 404, user)
    assert.equal((await call(user, 'POST', '/api/schedules/check-test', { script: 'true', timeoutSeconds: 5, taskId: mine.id })).status, 404, user)
  }
  const edited = await call('owner', 'PATCH', `/api/schedules/${mine.id}`, { enabled: false, decisionsEnabled: true })
  assert.equal(edited.status, 200)
  assert.deepEqual([(edited.body as ScheduledTaskDto).enabled, (edited.body as ScheduledTaskDto).decisionsEnabled], [false, false])

  // A project's check trial does not reach a personal task, nor the reverse.
  assert.equal((await call('owner', 'POST', '/api/projects/shared/schedules/check-test', { script: 'true', timeoutSeconds: 5, taskId: mine.id })).status, 404)
  assert.equal((await call('owner', 'POST', '/api/schedules/check-test', { script: 'true', timeoutSeconds: 5, taskId: inProject.id })).status, 404)
  const trial = await call('owner', 'POST', '/api/schedules/check-test', { script: 'pwd', timeoutSeconds: 5 })
  assert.equal((trial.body as { verdict: string }).verdict, 'launch')
  assert.equal((await call('owner', 'DELETE', `/api/schedules/${mine.id}`)).status, 204)
})
