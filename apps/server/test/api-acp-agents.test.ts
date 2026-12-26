import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { acpAgents, conversations, openDatabase, projects, runMigrations, scheduledTasks, users } from '@sillage/db'
import {
  builtinAgentSchema, defaultConfigFor,
  type AcpAgentKey, type AcpOption, type AgentConfig, type AgentKind, type ApiExecutionPolicy, type ApiScope, type SillageEvent, type TaskAgentDto,
} from '@sillage/protocol'
import { AcpAgents } from '../src/acp-agents/service.js'
import { PendingInteractions } from '../src/agents/interactions.js'
import { createAgentRegistry, installedModels } from '../src/agents/registry.js'
import type { PermissionDecision, RunnerContext } from '../src/agents/types.js'
import { bearerSecret, createApiToken, resolveApiToken } from '../src/auth/api-tokens.js'
import { loadConfig } from '../src/config.js'
import { AppEvents } from '../src/events/app-events.js'
import { EventLog } from '../src/events/event-log.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerV1Routes } from '../src/http/v1/index.js'
import { LifecycleRegistry } from '../src/lifecycle/registry.js'
import type { TaskScheduler } from '../src/scheduler/task-scheduler.js'
import { SecretStore } from '../src/secrets/store.js'
import { AgentRequests } from '../src/sessions/agent-requests.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import type { WebhookService } from '../src/webhooks/service.js'

const GOOSE = 'acp-goose'
const BUILTIN = builtinAgentSchema.options
const SCOPES: ApiScope[] = ['projects:read', 'tasks:read', 'tasks:write', 'tasks:autonomous', 'mcp']

const option = (role: AcpOption['role'], current: string, ...choices: string[]): AcpOption => ({
  id: role, role, source: 'config', name: role, description: null, type: 'select', current,
  choices: choices.map((value) => ({ value, name: value.toUpperCase(), description: null, group: null })),
})
const OPTIONS = [option('model', 'small', 'small', 'large'), option('effort', 'low', 'low', 'high'), option('mode', 'ask', 'ask', 'yolo')]

/** An agent as its last check left it, whose program exists: nothing here runs it. */
function row(key: AcpAgentKey, name: string, options: AcpOption[] | null, more: Partial<typeof acpAgents.$inferInsert> = {}): typeof acpAgents.$inferInsert {
  return {
    key, name, source: 'command', createdAt: 1, updatedAt: 1,
    launch: JSON.stringify({ command: process.execPath }),
    handshake: options && JSON.stringify({ revision: 1, at: 5, outcome: 'ready', agent: null, capabilities: null, authMethods: [], options, commands: [], signInForms: [], openingRefused: false }),
    ...more,
  }
}
const ROWS = [
  row(GOOSE, 'Goose', OPTIONS),
  row('acp-other', 'Other', OPTIONS),
  row('acp-off', 'Off', OPTIONS, { enabled: false }),
  row('acp-gone', 'Gone', null, { launch: '{}', removedAt: 2 }),
]

interface Key { agent?: AgentKind; policy?: ApiExecutionPolicy | null; scopes?: ApiScope[] }
const rules = (...agents: AgentKind[]): ApiExecutionPolicy => ({ agents: agents.map((agent) => ({ agent, models: null, efforts: null, maxBudgetUsd: null })) })

/** The real service, registry, routes and tool server on a database that holds `rows`. The six are there and disabled, so nothing probes the machine; no session starts. */
async function harness(t: TestContext, rows = ROWS) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-api-acp-'))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'Owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'Project', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  if (rows.length > 0) db.insert(acpAgents).values(rows).run()

  const config = loadConfig()
  for (const agent of Object.values(config.agents)) agent.enabled = false
  config.paths = { ...config.paths, data: dir, database: join(dir, 'test.sqlite'), agents: join(dir, 'agents'), memory: join(dir, 'memory'), worktrees: join(dir, 'worktrees'), acpAgents: join(dir, 'acp-agents') }
  const encryptionKey = randomBytes(32)
  const agents = new AcpAgents({ db, root: config.paths.acpAgents, secrets: new SecretStore(db, encryptionKey), check: () => Promise.reject(new Error('nothing here asks for a check')), sessions: () => sessions })
  const registry = createAgentRegistry(config, {}, agents)
  const sent: string[] = []
  const sessions = {
    modelsFor: (_user: string, wanted: AgentConfig) => installedModels(registry.adapter(wanted.agent)),
    sendMessage: async (id: string) => { sent.push(id) }, interrupt: async () => {}, steer: async () => true,
  } as unknown as SessionManager

  const log = new EventLog(db)
  const events = new AppEvents()
  const ctx = { db, config }
  const app = Fastify()
  app.addHook('onRequest', async (request) => {
    const identity = resolveApiToken(db, bearerSecret(request.headers.authorization) ?? '')
    if (identity) { request.user = identity.user; request.apiToken = identity.token }
  })
  registerErrorHandler(app)
  const lifecycle = new LifecycleRegistry(app.log)
  registerV1Routes(app, ctx, { events, log, sessions, registry, webhooks: { trackMessage() {}, taskStopped() {} } as unknown as WebhookService }, lifecycle)
  const ran: string[] = []
  const tasks = { runNow: async (id: string) => { ran.push(id); return { id: 'run', status: 'running', conversationId: 'c' } } } as unknown as TaskScheduler
  const requests = new AgentRequests(ctx, { events, sessions, registry, encryptionKey, log, tasks })
  requests.start()
  t.after(async () => { requests.stop(); await app.close(); await lifecycle.stop(); await agents.close(); sqlite.close(); await rm(dir, { recursive: true, force: true }) })

  const key = ({ agent = 'claude', policy = null, scopes = SCOPES }: Key = {}) => {
    const { secret } = createApiToken(db, { userId: 'owner', label: 'Client', scopes, projectIds: [], agent, config: defaultConfigFor(agent), executionPolicy: policy, expiresAt: null, webhookUrl: null })
    const headers = { authorization: `Bearer ${secret}` }
    const read = async (path: string) => {
      const response = await app.inject({ url: `/api/v1${path}`, headers })
      assert.equal(response.statusCode, 200, response.body)
      return response.body.replaceAll(dir, '<dir>')
    }
    const post = (path: string, payload: object) => app.inject({ method: 'POST', url: `/api/v1${path}`, headers, payload })
    const task = (body: object) => post('/projects/p/tasks', { prompt: 'Go', ...body })
    const tool = async (name: string, args: object) => {
      const { isError = false, content } = (await post(`/tools/${name}`, { project: 'p', ...args })).json<{ isError?: boolean; content: { text: string }[] }>()
      return { isError, text: content[0]!.text }
    }
    const agentsListed = async () => (JSON.parse(await read('/agents')) as { agents: TaskAgentDto[] }).agents
    /** Values of `agent` that a tool accepts. */
    const choices = async (name: string) => (JSON.parse(await read('/tools')) as { tools: { name: string; inputSchema: { properties: { agent: { enum: string[] } } } }[] })
      .tools.find((entry) => entry.name === name)!.inputSchema.properties.agent.enum
    return { read, post, task, tool, agentsListed, choices }
  }
  const converse = (id: string, agent: AgentKind) => db.insert(conversations).values({
    id, projectId: 'p', userId: 'owner', title: id, agent, config: JSON.stringify(defaultConfigFor(agent)), status: 'idle', createdAt: 1, updatedAt: 1,
  }).run()
  return { db, log, sessions, sent, ran, key, converse }
}
type Client = ReturnType<Awaited<ReturnType<typeof harness>>['key']>

/** Every way a key has of making an agent work, on a session of that agent for those that need one. */
async function refusals(client: Client, agent: AgentKind, session: string): Promise<string[]> {
  const launch = { agent, prompt: 'Go', name: 'Nightly', every_minutes: 60 }
  const responses = [
    await client.task({ agent }),
    await client.post(`/tasks/${session}/messages`, { prompt: 'Go on' }),
    await client.post(`/tasks/${session}/steer`, { prompt: 'Go on' }),
    await client.post(`/tasks/${session}/replies/x`, { kind: 'permission', decision: 'allowed' }),
  ]
  const tools = [
    await client.tool('start_session', launch), await client.tool('schedule_task', launch), await client.tool('create_automation', launch),
    await client.tool('message_session', { session, body: 'Go on' }), await client.tool('steer_session', { session, body: 'Go on' }),
  ]
  assert.deepEqual([...responses.map((response) => response.statusCode), ...tools.map((tool) => tool.isError)], [403, 403, 403, 403, true, true, true, true, true])
  return [...responses.map((response) => response.json<{ error: { code: string } }>().error.code), ...tools.map((tool) => tool.text)]
}

test('a key without a policy has no added agent but its own default one', async (t) => {
  const h = await harness(t)
  h.converse('theirs', GOOSE)
  const former = h.key()
  assert.deepEqual((await former.agentsListed()).map((entry) => entry.agent), BUILTIN)
  for (const path of ['/access', '/projects', '/agents', '/tools']) assert.doesNotMatch(await former.read(path), /acp-|Goose/, path)
  assert.doesNotMatch((await former.tool('list_models', {})).text, /acp-|Goose/)
  assert.equal((await former.tool('list_models', { agent: GOOSE })).isError, true)
  for (const refusal of await refusals(former, GOOSE, 'theirs')) assert.match(refusal, /token_agent_denied|acp-goose is not allowed by this token/)
  // Whether the server has the agent is not something the key learns.
  assert.equal((await former.task({ agent: 'acp-never' })).json().error.code, 'token_agent_denied')

  const own = h.key({ agent: GOOSE })
  assert.deepEqual((await own.agentsListed()).map((entry) => entry.agent), [...BUILTIN, GOOSE])
  assert.deepEqual(await own.choices('create_task'), [...BUILTIN, GOOSE])
  for (const path of ['/access', '/agents']) assert.equal(JSON.parse(await own.read(path)).executionPolicy, null, path)
  assert.equal((await own.task({ agent: 'acp-other' })).json().error.code, 'token_agent_denied')
  assert.deepEqual([h.sent, h.db.select().from(scheduledTasks).all()], [[], []])

  const started = await own.task({})
  assert.deepEqual([started.statusCode, started.json().agent], [201, GOOSE], started.body)
  assert.equal((await own.post('/tasks/theirs/messages', { prompt: 'Go on' })).statusCode, 202)
  assert.deepEqual(h.sent, [started.json().id, 'theirs'])
})

test('a rule gives an added agent, with its models and efforts and nothing else to choose', async (t) => {
  const h = await harness(t)
  const client = h.key({ policy: rules('claude', GOOSE, 'acp-off', 'acp-gone') })
  assert.deepEqual((await client.agentsListed()).at(-1), {
    agent: GOOSE, label: 'Goose', agentName: 'Goose', available: true, effortField: 'effort', outputStyles: [],
    models: [{ value: 'small', displayName: 'SMALL', isDefault: true, efforts: ['low', 'high'] }, { value: 'large', displayName: 'LARGE', isDefault: false, efforts: ['low', 'high'] }],
  })
  assert.deepEqual((await client.agentsListed()).map((entry) => entry.agent), ['claude', GOOSE])
  assert.deepEqual(await client.choices('create_task'), [...BUILTIN, GOOSE])

  const chosen = async (body: object) => {
    const response = await client.task({ agent: GOOSE, ...body })
    assert.equal(response.statusCode, 201, response.body)
    const { model, effort, mode } = response.json<{ config: { model: string; effort: string; mode: string } }>().config
    return [model, effort, mode]
  }
  assert.deepEqual(await chosen({}), ['', '', ''])
  assert.deepEqual(await chosen({ model: 'LARGE', effort: 'max' }), ['large', 'high', ''])
  assert.deepEqual(await chosen({ config: { effort: 'low' } }), ['', 'low', ''])
  assert.equal((await client.tool('start_session', { agent: GOOSE, prompt: 'Go', model: 'large' })).isError, false)
  assert.equal(h.sent.length, 4)

  for (const [body, code] of [
    [{ model: 'huge' }, 'model_unknown'], [{ effort: 'extreme' }, 'effort_unknown'], [{ config: { mode: 'yolo' } }, 'config_field_locked'],
    [{ config: { options: { mode: 'yolo' } } }, 'config_field_locked'], [{ config: { maxBudgetUsd: 1 } }, 'config_field_locked'],
  ] as const) assert.equal((await client.task({ agent: GOOSE, ...body })).json().error.code, code)

  const limited = h.key({ policy: { agents: [{ agent: GOOSE, models: ['small'], efforts: ['low'], maxBudgetUsd: null }] } })
  const [goose, ...others] = await limited.agentsListed()
  assert.deepEqual([goose!.models.map(({ value, efforts }) => [value, efforts]), others], [[['small', ['low']]], []])
  for (const [body, code] of [
    [{ model: 'large', effort: 'low' }, 'token_model_denied'], [{ model: 'small', effort: 'high' }, 'token_effort_denied'],
    // What the agent would choose by itself is not known: it cannot be held to a list.
    [{ effort: 'low' }, 'token_model_denied'], [{ model: 'small' }, 'token_effort_denied'],
  ] as const) assert.equal((await limited.task({ agent: GOOSE, ...body })).json().error.code, code)
  assert.equal((await limited.task({ agent: GOOSE, model: 'small', effort: 'low' })).statusCode, 201)
})

test('an added agent needs tasks:autonomous, whatever its mode is called', async (t) => {
  const h = await harness(t)
  h.converse('theirs', GOOSE)
  const client = h.key({ policy: rules('claude', GOOSE), scopes: SCOPES.filter((scope) => scope !== 'tasks:autonomous') })
  for (const refusal of await refusals(client, GOOSE, 'theirs')) assert.match(refusal, /config_requires_autonomous|requires the tasks:autonomous scope/)
  assert.deepEqual([h.sent, h.db.select().from(scheduledTasks).all()], [[], []])
})

test('a schedule that runs an added agent takes a change only from a key that may use it', async (t) => {
  const h = await harness(t)
  const schedule = (agent: AgentKind) => h.db.insert(scheduledTasks).values({
    id: agent, projectId: 'p', userId: 'owner', name: agent, agent, config: JSON.stringify(defaultConfigFor(agent)), prompt: 'Go', cadence: '{"kind":"interval","minutes":60}', maxDurationMinutes: 60, createdAt: 1, updatedAt: 1,
  }).run()
  schedule(GOOSE)
  schedule('grok')
  const before = h.db.select().from(scheduledTasks).all()
  for (const [what, client] of Object.entries({ 'no policy': h.key(), 'another CLI': h.key({ policy: rules('claude') }) })) {
    for (const change of [{ prompt: 'Else' }, { every_minutes: 120 }, { enabled: true }]) {
      const refused = await client.tool('update_schedule', { task: GOOSE, ...change })
      assert.deepEqual([refused.isError, /acp-goose is not allowed by this token/.test(refused.text)], [true, true], `${what}: ${refused.text}`)
    }
  }
  // A key that may read the project's schedules reads which agent they run, and starts none of its runs.
  const former = h.key()
  assert.match((await former.tool('list_schedules', {})).text, /Runs: CLI Goose \(acp-goose\)/)
  assert.deepEqual(await former.tool('run_schedule', { task: GOOSE }), { isError: true, text: 'CLI acp-goose is not allowed by this token.' })
  assert.equal((await h.key({ policy: rules(GOOSE) }).tool('run_schedule', { task: GOOSE })).isError, false)
  assert.deepEqual(h.ran, [GOOSE])
  const small = h.key({ policy: { agents: [{ agent: GOOSE, models: ['small'], efforts: null, maxBudgetUsd: null }] } })
  assert.match((await small.tool('update_schedule', { task: GOOSE, prompt: 'Else' })).text, /Model \(CLI default\) is not allowed/)
  assert.deepEqual(h.db.select().from(scheduledTasks).all(), before)

  const allowed = await h.key({ policy: rules(GOOSE) }).tool('update_schedule', { task: GOOSE, prompt: 'Else' })
  assert.equal(allowed.isError, false, allowed.text)
  // The built-in CLIs keep their rule: the key is held to what it changes.
  const builtin = await h.key({ policy: rules('claude') }).tool('update_schedule', { task: 'grok', prompt: 'Else' })
  assert.equal(builtin.isError, false, builtin.text)
})

test('an agent that cannot start is said so, and nothing is written for it', async (t) => {
  const h = await harness(t, [
    ...ROWS,
    row('acp-fresh', 'Fresh', null),
    row('acp-lost', 'Lost', OPTIONS, { launch: JSON.stringify({ command: '/nowhere/lost' }) }),
    row('acp-plain', 'Plain', [option('mode', 'ask', 'ask', 'yolo')]),
  ])
  const client = h.key({ policy: rules('acp-off', 'acp-gone', 'acp-fresh', 'acp-lost', 'acp-plain') })
  const listed = (await client.agentsListed()).map(({ agent, available, models }) => [agent, available, models.length])
  assert.deepEqual(listed, [['acp-fresh', true, 0], ['acp-lost', false, 0], ['acp-plain', true, 0]])
  for (const [agent, code] of [['acp-off', 'agent_disabled'], ['acp-gone', 'agent_removed']] as const) {
    const refused = await client.task({ agent })
    assert.deepEqual([refused.statusCode, refused.json().error.code], [409, code])
  }
  // Checked, it has neither models nor efforts; never checked, nobody knows.
  assert.equal((await client.task({ agent: 'acp-plain', model: 'small' })).json().error.code, 'model_unknown')
  assert.equal((await client.task({ agent: 'acp-plain', effort: 'low' })).json().error.code, 'effort_unknown')
  assert.deepEqual([h.sent, h.db.select().from(conversations).all()], [[], []])
  assert.equal((await client.task({ agent: 'acp-fresh', model: 'small', effort: 'low' })).statusCode, 201)
})

test('a key that names no added agent reads the same bytes, whatever was added', async (t) => {
  const without = await harness(t, [])
  const beside = await harness(t)
  for (const [what, key] of Object.entries<Key>({
    'no policy': {}, 'a policy': { policy: rules('claude', 'codex') }, 'task scopes only': { scopes: ['projects:read', 'tasks:write'] },
  })) {
    const [before, after] = [without.key(key), beside.key(key)]
    for (const path of ['/access', '/projects', '/agents', '/tools']) assert.equal(await after.read(path), await before.read(path), `${path}, ${what}`)
    assert.equal(JSON.parse(await before.read('/agents')).agents.some((entry: object) => 'agentName' in entry), false, what)
  }
})

test('a permission is answered with a choice of the agent, and never with a longer one than was asked', async (t) => {
  const h = await harness(t)
  h.converse('theirs', GOOSE)
  const interactions = new PendingInteractions({ emit: (event: SillageEvent) => h.log.append('theirs', event), setStatus() {} } as unknown as RunnerContext, () => true)
  Object.assign(h.sessions, { resolvePermission: (_id: string, requestId: string, decision: PermissionDecision) => interactions.resolvePermission(requestId, decision) })
  const client = h.key({ policy: rules(GOOSE) })
  const asked = () => interactions.requestPermission({ toolName: 'shell', input: { command: 'ls' }, exact: true, suggestions: [
    { id: 'allow_always', label: 'allow_always', scope: 'always', behavior: 'allow' }, { id: 'allow_once', label: 'allow_once', scope: 'once', behavior: 'allow' },
  ] }, () => {})

  const first = asked()
  const { pending } = JSON.parse(await client.read('/tasks/theirs')) as { pending: { event: { exact?: boolean; suggestions: { id: string }[] } } }
  assert.deepEqual([pending.event.exact, pending.event.suggestions.map(({ id }) => id)], [true, ['allow_always', 'allow_once']])
  const refused = await client.post(`/tasks/theirs/replies/${first}`, { kind: 'permission', decision: 'allowed', scope: 'session' })
  assert.deepEqual([refused.statusCode, refused.json().error.code], [400, 'permission_choice_unavailable'])
  const chosen = await client.post(`/tasks/theirs/replies/${first}`, { kind: 'permission', decision: 'allowed', option: 'allow_always' })
  assert.equal(chosen.statusCode, 200, chosen.body)
  const second = asked()
  const tool = await client.tool('reply_task', { taskId: 'theirs', requestId: second, kind: 'permission', decision: 'allowed', option: 'allow_always' })
  assert.equal(tool.isError, false, tool.text)
  assert.deepEqual(h.log.latest('theirs', ['permission.resolved'], 2).map(({ event }) => event.type === 'permission.resolved' && [event.scope, event.option]), [['always', 'allow_always'], ['always', 'allow_always']])
})
