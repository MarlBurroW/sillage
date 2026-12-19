import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import { eq } from 'drizzle-orm'
import { conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { DEFAULT_CONFIGS, type AgentConfig, type AgentModelDto, type ListKind, type ServerMessage } from '@sillage/protocol'
import type { AgentRegistry } from '../src/agents/registry.js'
import { AttachmentStore } from '../src/attachments/store.js'
import { bearerSecret, createApiToken, resolveApiToken } from '../src/auth/api-tokens.js'
import type { CloneJobs } from '../src/clone-jobs.js'
import type { Config } from '../src/config.js'
import { createPersonalWorkspace } from '../src/conversations/personal-workspaces.js'
import { AppEvents, type ListsChange } from '../src/events/app-events.js'
import { EventLog } from '../src/events/event-log.js'
import type { AppContext } from '../src/http/context.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerConversationRoutes } from '../src/http/routes/conversations.js'
import { registerProjectRoutes } from '../src/http/routes/projects.js'
import { registerV1Routes } from '../src/http/v1/index.js'
import { LifecycleRegistry } from '../src/lifecycle/registry.js'
import { PresencePort } from '../src/notifications/presence.js'
import { AgentRequests } from '../src/sessions/agent-requests.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import type { TerminalManager } from '../src/terminals/terminal-manager.js'
import type { WebhookService } from '../src/webhooks/service.js'
import { registerWebSocketHub } from '../src/ws/hub.js'

/**
 * Other tabs follow a change to the lists through one announcement made by the domain function
 * that wrote it, whichever door the change came through: the interface, the v1 API, an agent's
 * MCP tool. Each case below drives a mutation the way its client does, then checks that the bus
 * carried exactly the expected changes (reach and kinds) and that the tabs reached are the ones
 * the reach names: every tab for a shared change, the actor's for a personal one.
 */

const ACCOUNTS = ['owner', 'member', 'outsider'] as const
type Account = (typeof ACCOUNTS)[number]

const model = (value: string): AgentModelDto => ({
  value, displayName: value, description: '', hint: null, isDefault: true,
  efforts: [{ value: 'medium', label: 'medium', hint: null }], defaultEffort: 'medium', supportsFastMode: false,
})

async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-list-changes-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'test.sqlite')
  const { db, sqlite } = openDatabase(dbPath)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())

  for (const id of ACCOUNTS) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
  const workspace = join(dir, 'shared')
  await mkdir(workspace)
  db.insert(projects).values({ id: 'shared', name: 'Shared', workspacePath: workspace, ownerId: 'owner', visibility: 'shared', createdAt: 1 }).run()
  const ctx: AppContext = {
    db,
    config: { server: { port: 7317, publicUrl: 'https://example.test' }, paths: { data: dir, database: dbPath, worktrees: join(dir, 'worktrees'), memory: join(dir, 'memory'), skillLibrary: join(dir, 'skills') } } as Config,
  }
  const conversation = (userId: Account, projectId: string | null) => {
    const id = randomUUID()
    const workspaceId = projectId === null ? createPersonalWorkspace(db, join(dir, 'discussions'), userId, 'Discussion').id : null
    db.insert(conversations).values({
      id, projectId, workspaceId, userId, title: `Session ${id.slice(0, 4)}`, agent: 'claude', config: JSON.stringify(DEFAULT_CONFIGS.claude),
      status: 'idle', createdAt: 1, updatedAt: 1,
    }).run()
    return id
  }

  const events = new AppEvents()
  const changes: ListsChange[] = []
  events.on('listsChanged', (change) => changes.push(change))

  const sessions = {
    async sendMessage() {},
    assertCliEnabled() {},
    async terminate() {},
    async dropCheckpoints() {},
    async reloadConfig() {},
    async forkSession() { return randomUUID() },
    async inheritCheckpoints() {},
    modelsFor: async () => ({ models: [model('opus')] }),
    warmConversationIds: () => [],
    isWarm: () => false,
    backgroundCount: () => 0,
    loopCount: () => 0,
    appliedConfig: () => null,
  } as unknown as SessionManager
  const registry = {
    adapter: () => ({ models: async () => ({ models: [model('opus')] }), resolveDefaults: async (config: AgentConfig) => config }),
    all: () => [],
  } as unknown as AgentRegistry
  const log = new EventLog(db)
  const attachments = new AttachmentStore(db, join(dir, 'uploads'))
  const webhooks = { trackMessage() {}, taskStopped() {} } as unknown as WebhookService
  const services = { log, sessions, events, registry, attachments, webhooks, presence: new PresencePort() }

  const token = (scopes: ('tasks:read' | 'tasks:write' | 'projects:write')[], projectIds: string[]) => createApiToken(db, {
    userId: 'owner', label: 'Client', scopes, projectIds, agent: 'claude',
    config: DEFAULT_CONFIGS.claude, executionPolicy: null, expiresAt: null, webhookUrl: null,
  }).secret
  const secret = token(['tasks:read', 'tasks:write'], ['shared'])
  // Creating projects takes a token without a project allowlist.
  const projectsSecret = token(['projects:write'], [])

  const app = Fastify({ logger: { level: 'error' } })
  await app.register(multipart)
  app.addHook('onRequest', async (request) => {
    const identity = resolveApiToken(db, bearerSecret(request.headers.authorization) ?? '')
    if (identity) {
      request.user = identity.user
      request.apiToken = identity.token
      return
    }
    const id = request.headers['x-user']
    if (typeof id === 'string') request.user = db.select().from(users).where(eq(users.id, id)).get()
  })
  registerErrorHandler(app)
  registerConversationRoutes(app, ctx, services)
  const terminals = { aliveCount: () => 0, closeForProject() {} } as unknown as TerminalManager
  registerProjectRoutes(app, ctx, { ...services, terminals, cloneJobs: {} as CloneJobs })
  const lifecycle = new LifecycleRegistry(app.log)
  registerV1Routes(app, ctx, services, lifecycle)
  await registerWebSocketHub(app, ctx, services)
  await app.ready()
  t.after(async () => {
    for (const client of app.websocketServer.clients) client.terminate()
    await app.close()
    await lifecycle.stop()
  })

  const tabs = {} as Record<Account, ServerMessage[]>
  for (const account of ACCOUNTS) {
    const received: ServerMessage[] = []
    const socket = await app.injectWS('/api/ws', { headers: { 'x-user': account } }, {
      onInit: (ws) => ws.on('message', (raw) => received.push(JSON.parse(raw.toString()) as ServerMessage)),
    })
    t.after(() => socket.terminate())
    tabs[account] = received
  }

  const requests = new AgentRequests(ctx, { sessions, registry, events, log, attachments, terminals })
  /** Calls the real MCP server as `from`, a session of `project`, while the daemon sweeps. */
  const mcp = async (from: string, name: string, args: object, project = 'shared') => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
      env: { ...process.env, SILLAGE_MCP_DB: dbPath, SILLAGE_MCP_PROJECT: project, SILLAGE_MCP_CONVERSATION: from },
    })
    let stdout = ''
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) + '\n')
    const deadline = Date.now() + 10_000
    while (!stdout.includes('\n') && Date.now() < deadline) {
      await requests.sweep()
      await new Promise((done) => setTimeout(done, 50))
    }
    child.kill()
    const result = JSON.parse(stdout).result as { content: { text: string }[]; isError?: boolean }
    assert.equal(result.isError, undefined, result.content[0]?.text)
  }

  return { app, db, dir, secret, projectsSecret, conversation, changes, tabs, mcp }
}

type Harness = Awaited<ReturnType<typeof harness>>

/** What one case expects on the bus, in order, each change with the tabs it must reach. */
type Expected = { reach: 'shared'; kinds?: ListKind[] } | { reach: 'personal'; userId: Account; kinds?: ListKind[] }

/** Messages cross asynchronous streams: wait briefly before concluding. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

async function expectChanges(h: Harness, name: string, run: () => Promise<unknown>, expected: Expected[]) {
  h.changes.length = 0
  for (const account of ACCOUNTS) h.tabs[account].length = 0
  await run()
  await settle()
  assert.deepEqual(h.changes, expected, `${name}: announced changes`)
  const reached = Object.fromEntries(ACCOUNTS.map((account) => [account, h.tabs[account].filter((m) => m.t === 'lists-changed').length]))
  const wanted = Object.fromEntries(ACCOUNTS.map((account) => [account, expected.filter((change) => change.reach === 'shared' || change.userId === account).length]))
  assert.deepEqual(reached, wanted, `${name}: tabs reached`)
}

/** Asserts a response's status, so a case that failed is not read as a change that announced nothing. */
async function ok(response: Promise<{ statusCode: number; body: string }>, status = 200) {
  const answered = await response
  assert.equal(answered.statusCode, status, answered.body)
  return answered
}

const SHARED: Expected = { reach: 'shared', kinds: ['conversations'] }
const OWNERS: Expected = { reach: 'personal', userId: 'owner', kinds: ['conversations'] }
const config = { agent: 'claude', config: DEFAULT_CONFIGS.claude }

test('conversation changes from the interface and the v1 API announce once, to whoever can read them', async (t) => {
  const h = await harness(t)
  const as = (user: Account) => ({ 'x-user': user })
  const inject = (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object, user: Account = 'owner') =>
    h.app.inject({ method, url, payload, headers: as(user) })
  const project = h.conversation('owner', 'shared')
  const personal = h.conversation('owner', null)

  await expectChanges(h, 'create in a project', () => ok(inject('POST', '/api/projects/shared/conversations', config), 201), [SHARED])
  await expectChanges(h, 'create a personal discussion', () => ok(inject('POST', '/api/discussions', config), 201), [OWNERS])
  await expectChanges(h, 'create through the v1 API', () => ok(h.app.inject({
    method: 'POST', url: '/api/v1/projects/shared/tasks', headers: { authorization: `Bearer ${h.secret}` }, payload: { prompt: 'Go.' },
  }), 201), [SHARED])
  await expectChanges(h, 'fork', () => ok(inject('POST', `/api/conversations/${project}/fork`, { throughSeq: 0 }, 'member'), 201), [SHARED])
  await expectChanges(h, 'fork a personal discussion', () => ok(inject('POST', `/api/conversations/${personal}/fork`, { throughSeq: 0 }), 201), [OWNERS])
  await expectChanges(h, 'rename', () => ok(inject('PATCH', `/api/conversations/${project}`, { title: 'Renamed' })), [SHARED])
  await expectChanges(h, 'archive a personal discussion', () => ok(inject('PATCH', `/api/conversations/${personal}`, { archived: true })), [OWNERS])
  await expectChanges(h, 'an edit refused', () => ok(inject('PATCH', `/api/conversations/${project}`, { title: 'Mine' }, 'member'), 403), [])
  await expectChanges(h, 'bookmark', () => ok(inject('PUT', `/api/conversations/${project}/favorite`, undefined, 'member')), [
    { reach: 'personal', userId: 'member', kinds: ['conversations'] },
  ])
  await expectChanges(h, 'remove a bookmark', () => ok(inject('DELETE', `/api/conversations/${project}/favorite`, undefined, 'member')), [
    { reach: 'personal', userId: 'member', kinds: ['conversations'] },
  ])
  await expectChanges(h, 'reorder a project', () => ok(inject('POST', '/api/projects/shared/conversations/order', { ids: [project] }, 'member')), [SHARED])
  await expectChanges(h, 'reorder personal discussions', () => ok(inject('POST', '/api/discussions/order', { ids: [personal] })), [OWNERS])
  await expectChanges(h, 'advance the read cursor', () => ok(inject('POST', `/api/conversations/${project}/read`, { seq: 0 })), [])
  await expectChanges(h, 'delete', () => ok(inject('DELETE', `/api/conversations/${project}`), 204), [SHARED])
  await expectChanges(h, 'delete a personal discussion', () => ok(inject('DELETE', `/api/conversations/${personal}`), 204), [OWNERS])
})

test('a session an agent starts announces itself once, like one started from the interface', async (t) => {
  const h = await harness(t)
  const lead = h.conversation('owner', 'shared')
  await expectChanges(h, 'start_session', () => h.mcp(lead, 'start_session', { prompt: 'Write the runbook.' }), [SHARED])
  await expectChanges(h, 'start_session under a new topic', () => h.mcp(lead, 'start_session', { prompt: 'Migrate.', topic: 'Kafka' }), [
    { reach: 'shared', kinds: ['topics'] },
    SHARED,
  ])
})

test('project changes announce once from the function that makes them, whichever door they come through', async (t) => {
  const h = await harness(t)
  const inject = (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object, user: Account = 'owner') =>
    h.app.inject({ method, url, payload, headers: { 'x-user': user } })
  const PROJECTS: Expected = { reach: 'shared', kinds: ['projects'] }
  const FOLDERS: Expected = { reach: 'shared', kinds: ['folders'] }
  const EVERYTHING: Expected = { reach: 'shared' }
  const directory = async (name: string) => {
    const path = join(h.dir, name)
    await mkdir(path)
    return path
  }
  const created = async (response: Promise<{ statusCode: number; body: string }>) => (JSON.parse((await ok(response, 201)).body) as { id: string }).id

  let project = ''
  await expectChanges(h, 'create', async () => {
    project = await created(inject('POST', '/api/projects', { name: 'Fresh', workspacePath: await directory('fresh') }))
  }, [PROJECTS])
  await expectChanges(h, 'create through the v1 API', async () => ok(h.app.inject({
    method: 'POST', url: '/api/v1/projects', headers: { authorization: `Bearer ${h.projectsSecret}` },
    payload: { name: 'Client', workspacePath: await directory('client') },
  }), 201), [PROJECTS])
  await expectChanges(h, 'create the sample project', () => ok(inject('POST', '/api/projects/sample', { parentDir: join(h.dir, 'samples') }), 201), [PROJECTS])
  const personal = h.conversation('owner', null)
  await expectChanges(h, 'continue a discussion in a new project', async () => ok(inject('POST', `/api/conversations/${personal}/project`, {
    project: { name: 'Continued', workspacePath: await directory('continued') }, brief: 'Carry on.',
  }), 201), [PROJECTS, SHARED])

  await expectChanges(h, 'reorder', () => ok(inject('POST', '/api/projects/order', { ids: [project] })), [PROJECTS])
  await expectChanges(h, 'rename', () => ok(inject('PATCH', `/api/projects/${project}`, { name: 'Renamed' })), [PROJECTS])
  await expectChanges(h, 'share', () => ok(inject('PATCH', `/api/projects/${project}`, { visibility: 'shared' })), [EVERYTHING])
  await expectChanges(h, 'an edit refused', () => ok(inject('PATCH', '/api/projects/shared', { name: 'Mine' }, 'member'), 403), [])
  await expectChanges(h, 'pin', () => ok(inject('PUT', '/api/projects/shared/pin', undefined, 'member')), [
    { reach: 'personal', userId: 'member', kinds: ['projects'] },
  ])
  await expectChanges(h, 'unpin', () => ok(inject('DELETE', '/api/projects/shared/pin', undefined, 'member')), [
    { reach: 'personal', userId: 'member', kinds: ['projects'] },
  ])

  const extra = await directory('extra')
  let folder = ''
  await expectChanges(h, 'attach a folder', async () => {
    folder = (JSON.parse((await ok(inject('POST', '/api/projects/shared/folders', { path: extra }))).body) as { id: string }).id
  }, [FOLDERS])
  await expectChanges(h, 'attach it again', () => ok(inject('POST', '/api/projects/shared/folders', { path: extra })), [])
  await expectChanges(h, 'detach it', () => ok(inject('DELETE', `/api/projects/shared/folders/${folder}`), 204), [FOLDERS])

  const boundary = 'sillage-test'
  await expectChanges(h, 'upload an image', () => ok(h.app.inject({
    method: 'PUT', url: '/api/projects/shared/image', headers: { 'x-user': 'owner', 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: `--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="logo"\r\n\r\n<svg xmlns="http://www.w3.org/2000/svg"/>\r\n--${boundary}--\r\n`,
  })), [PROJECTS])
  await expectChanges(h, 'remove the image', () => ok(inject('DELETE', '/api/projects/shared/image'), 204), [PROJECTS])

  await expectChanges(h, 'delete', () => ok(inject('DELETE', `/api/projects/${project}`), 204), [EVERYTHING])
})

test('project changes an agent makes reach other tabs like the interface\'s', async (t) => {
  const h = await harness(t)
  const lead = h.conversation('owner', 'shared')
  const logo = join(h.dir, 'logo.svg')
  await writeFile(logo, '<svg xmlns="http://www.w3.org/2000/svg"/>')
  await expectChanges(h, 'set_project_image', () => h.mcp(lead, 'set_project_image', { path: logo, provisional: true }), [
    { reach: 'shared', kinds: ['projects'] },
  ])
  await expectChanges(h, 'attach_project_folder', async () => h.mcp(lead, 'attach_project_folder', { path: await mkdtemp(join(h.dir, 'extra-')) }), [
    { reach: 'shared', kinds: ['folders'] },
  ])
})
