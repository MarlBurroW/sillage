import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import Fastify, { type InjectOptions } from 'fastify'
import {
  acpAgents, apiTokens, conversations, events, mcpServers, messageDeliveries, openDatabase, projects, runMigrations, scheduledTasks, users,
} from '@sillage/db'
import {
  ACP_AGENT_KEY, NO_CAPABILITIES, defaultConfigFor,
  type AcpAgentKey, type AcpHandshake, type AcpInstall, type AcpLaunch, type AcpOption, type AgentKind, type AgentModelsDto, type ProjectCommandsDto, type SillageEvent,
} from '@sillage/protocol'
import { AcpAgents, type AcpCheck, type AcpCheckLaunch, type AcpCheckResult, type AcpSignInForm } from '../src/acp-agents/service.js'
import { AcpAdapter } from '../src/agents/acp/generic/adapter.js'
import { GenericAcpBinary } from '../src/agents/acp/generic/binary.js'
import { checkAgent } from '../src/agents/acp/generic/handshake.js'
import { CliInstaller } from '../src/agents/cli-install.js'
import { createAgentRegistry, type AddedAgents } from '../src/agents/registry.js'
import { RunnerExitTimeout } from '../src/agents/session-close.js'
import type { RunnerContext } from '../src/agents/types.js'
import { AttachmentStore } from '../src/attachments/store.js'
import { createApiToken } from '../src/auth/api-tokens.js'
import { BenchmarkRunner } from '../src/benchmarks/runner.js'
import { loadConfig } from '../src/config.js'
import { AppEvents } from '../src/events/app-events.js'
import { EventLog } from '../src/events/event-log.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerAgentRoutes } from '../src/http/routes/agents.js'
import { registerBenchmarkRoutes } from '../src/http/routes/benchmarks.js'
import { registerConversationRoutes } from '../src/http/routes/conversations.js'
import { registerScheduleRoutes } from '../src/http/routes/schedules.js'
import { SecretStore } from '../src/secrets/store.js'
import { MessageQueue } from '../src/sessions/message-queue.js'
import { fakeRunner, makeSessionManager, testAccounts } from './session-support.js'

const GOOSE = 'acp-goose'

/** A program that exists everywhere: nothing here runs it. */
const LAUNCH: AcpLaunch = { command: process.execPath, args: ['acp'], env: {}, passEnv: [], githubToken: false, signInArgs: null }

const choice = (value: string) => ({ value, name: value.toUpperCase(), description: null, group: null })
const option = (role: AcpOption['role'], current: string, ...choices: string[]): AcpOption =>
  ({ id: role, role, source: 'config', name: role, description: null, type: 'select', current, choices: choices.map(choice) })
const OPTIONS = [option('model', 'small', 'small', 'large'), option('effort', 'low', 'low', 'high'), option('mode', 'ask', 'ask', 'auto'), option('other', 'on', 'on', 'off')]
const COMMANDS = [{ name: 'review', description: 'Reviews', argumentHint: '', aliases: [] }]
const ABILITIES = {
  load: true, resume: false, list: true, deleteSession: false, systemPrompt: false, image: true, embeddedContext: true, additionalDirectories: false, mcpHttp: true, mcpSse: false, steering: false,
}
const FORM: AcpSignInForm = { methodId: 'login', command: null, args: ['login'], env: {} }

const ready = (revision: number, version = '1.0.0'): AcpCheckResult & { check: { handshake: AcpHandshake } } => ({
  check: {
    outcome: 'ready',
    ms: 1,
    handshake: { revision, at: 5, outcome: 'ready', agent: { name: 'goose', title: 'Goose', version }, capabilities: ABILITIES, authMethods: [], options: OPTIONS, commands: COMMANDS },
  },
  announced: { agent: { name: 'goose', title: 'Goose', version }, capabilities: ABILITIES, authMethods: [], signInForms: [FORM] },
})
const failed = (message: string): AcpCheckResult => ({
  check: { outcome: 'failed', ms: 1, failure: { at: 7, code: 'acp_start_failed', stage: 'start', message, stderr: 'trace' } }, announced: null,
})

function deferred<T = void>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
async function until(predicate: () => boolean, what: string) {
  const deadline = Date.now() + 5000
  while (!predicate() && Date.now() < deadline) await delay(5)
  assert.ok(predicate(), what)
}

/**
 * Records every check, and answers at once unless `held`: then the test does. Stopped, it rejects at
 * once, or answers all the same `leaving` ms later, as an agent that had just done so.
 */
function fakeCheck({ held = false, leaving = 0 } = {}) {
  const calls: { launch: AcpCheckLaunch; signal: AbortSignal; found: string[]; answer: (result: AcpCheckResult) => void }[] = []
  const check: AcpCheck = (launch, signal) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => {
      if (leaving) setTimeout(() => resolve(ready(launch.revision, 'stopped')), leaving)
      else reject(signal.reason as Error)
    }, { once: true })
    calls.push({ launch, signal, found: readdirSync(launch.cwd), answer: resolve })
    if (!held) resolve(ready(launch.revision))
  })
  return { calls, check }
}

interface Run { ctx: RunnerContext; stops: number }

/**
 * The service on a real database, session manager, registry and routes. The six are there and
 * disabled, so nothing probes the machine; the runner alone is a stand-in, and the check.
 */
async function harness(t: TestContext, { fake = fakeCheck(), rows = [] }: { fake?: ReturnType<typeof fakeCheck>; rows?: (typeof acpAgents.$inferInsert)[] } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-acp-agents-'))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'Owner', passwordHash: '', isAdmin: true, createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'Project', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  if (rows.length > 0) db.insert(acpAgents).values(rows).run()

  const config = loadConfig()
  for (const agent of Object.values(config.agents)) agent.enabled = false
  const root = join(dir, 'acp-agents')
  config.paths = { ...config.paths, data: dir, agents: join(dir, 'agents'), memory: join(dir, 'memory'), acpAgents: root }
  const log = new EventLog(db)
  const secrets = new SecretStore(db, randomBytes(32))
  const agents = new AcpAgents({ db, root, secrets, check: fake.check, sessions: () => sessions })

  const runs: Run[] = []
  /** What a runner waits for before it has started, and before its process has left. */
  const process = { opening: async () => {}, leaving: async () => {} }
  const added: AddedAgents = {
    enabled: () => agents.enabled(),
    adapter: (key) => {
      const adapter = agents.adapter(key)
      if (!(adapter instanceof AcpAdapter)) return adapter
      return Object.assign(Object.create(adapter) as AcpAdapter, {
        createRunner(ctx: RunnerContext) {
          const run: Run = { ctx, stops: 0 }
          runs.push(run)
          return fakeRunner(ctx, { requiresConfirmedExit: true, start: () => process.opening(), async stop() { run.stops++; await process.leaving() } })
        },
      })
    },
  }
  const registry = createAgentRegistry(config, {}, added)
  const sessions = makeSessionManager({ db, log, config, registry, secrets })
  const services = { log, sessions, events: new AppEvents(), registry, attachments: new AttachmentStore(db, join(dir, 'uploads')), terminals: {} as never, webhooks: {} as never }
  const installer = new CliInstaller(config.paths.agents)
  const app = Fastify()
  app.addHook('onRequest', async (request) => { request.user = db.select().from(users).get() })
  registerErrorHandler(app)
  const ctx = { db, config }
  registerAgentRoutes(app, ctx, { registry, installer, acpAgents: agents, accounts: testAccounts(db, config) })
  registerConversationRoutes(app, ctx, services)
  registerScheduleRoutes(app, ctx, { ...services, tasks: {} as never, automations: {} as never })
  registerBenchmarkRoutes(app, ctx, new BenchmarkRunner(ctx, sessions, services.events, registry, log, services.attachments))
  t.after(async () => {
    process.leaving = async () => {}
    await app.close()
    installer.close()
    await agents.close()
    await sessions.stopAll()
    log.thread.stop()
    sqlite.close()
    await rm(dir, { recursive: true, force: true })
  })

  const converse = (id: string, agent: AgentKind = GOOSE) => db.insert(conversations).values({
    id, projectId: 'p', userId: 'owner', title: id, agent, config: JSON.stringify(defaultConfigFor(agent)), status: 'idle', createdAt: 1, updatedAt: 1,
  }).run()
  /** The conversation shows as running from the send on: only then does its turn run. */
  const delivered = (messageId: string) => until(
    () => db.select().from(messageDeliveries).where(eq(messageDeliveries.clientMessageId, messageId)).get()?.state === 'done', `${messageId} reaches the agent`,
  )
  /** Opens a session whose turn is running. */
  const turn = async (id: string): Promise<Run> => {
    if (!db.select().from(conversations).where(eq(conversations.id, id)).get()) converse(id)
    const message = `${id}-${runs.length}`
    await sessions.sendMessage(id, message, 'Hello')
    await delivered(message)
    return runs.at(-1)!
  }
  const row = (key: AcpAgentKey = GOOSE) => db.select().from(acpAgents).where(eq(acpAgents.key, key)).get()!
  const call = (method: InjectOptions['method'], url: string, payload?: object) => app.inject({ method, url, ...(payload ? { payload } : {}) })
  return { dir, root, db, config, log, secrets, agents, registry, sessions, runs, process, fake, converse, delivered, turn, row, call }
}

/** Added and checked, as an administrator finds it a moment later. */
async function addGoose(h: Awaited<ReturnType<typeof harness>>, launch: Partial<AcpLaunch> = {}) {
  const { key } = h.agents.create('Goose', { ...LAUNCH, ...launch })
  await h.agents.check(key)
  h.fake.calls.length = 0
}

test('a name gives a key once: no other agent gets it, and a new name keeps it', async (t) => {
  const h = await harness(t)
  const add = (name: string) => h.agents.create(name, LAUNCH).key
  assert.deepEqual([add('Goose'), add(' goose! '), add('GOOSE')], [GOOSE, 'acp-goose-2', 'acp-goose-3'])
  const long = 'a'.repeat(60)
  assert.deepEqual([add(long), add(long)], [`acp-${'a'.repeat(40)}`, `acp-${'a'.repeat(38)}-2`])
  assert.equal(add('鹅'), 'acp-agent')
  // A database restored without its agents still names this one: its conversations would open on another program.
  h.converse('old', 'acp-kimi')
  assert.equal(add('Kimi'), 'acp-kimi-2')
  for (const { key } of h.agents.list()) assert.match(key, ACP_AGENT_KEY)

  await Promise.all(h.agents.list().map(({ key }) => h.agents.check(key)))
  h.fake.calls.length = 0
  const renamed = h.agents.update(GOOSE, { name: 'Aardvark' })
  assert.deepEqual([renamed.key, renamed.name, renamed.revision], [GOOSE, 'Aardvark', 1])
  assert.equal(h.registry.adapter(GOOSE).label, 'Aardvark')
  await delay(20)
  assert.equal(h.fake.calls.length, 0, 'the same program is not checked again for a name')
})

test('the registry lists the six, then the agents that can start, by name, as they change', async (t) => {
  const h = await harness(t)
  const six = h.registry.all().map(({ kind }) => kind)
  assert.equal(six.length, 6)
  const added = () => h.registry.all().slice(6).map(({ label }) => label)
  h.agents.create('Kimi', LAUNCH)
  await addGoose(h)
  assert.deepEqual(added(), ['Goose', 'Kimi'])
  h.agents.update(GOOSE, { name: 'Zebra' })
  assert.deepEqual(added(), ['Kimi', 'Zebra'])
  h.agents.update('acp-kimi', { enabled: false })
  assert.deepEqual(added(), ['Zebra'])
  await h.agents.remove(GOOSE)
  assert.deepEqual(added(), [])
  assert.deepEqual(h.agents.list().map(({ key }) => key), ['acp-kimi'], 'an administrator still sees the one turned off')
  assert.deepEqual(h.registry.all().map(({ kind }) => kind), six)
})

test('a check opens in an empty folder, serves whoever asks meanwhile, and fills the lists', async (t) => {
  const h = await harness(t, { fake: fakeCheck({ held: true }) })
  h.secrets.put('KEY', 'value')
  // A database restored without the key of its secrets: to give again, like one that is gone.
  new SecretStore(h.db, randomBytes(32)).put('FOREIGN', 'value')
  const env = { API_KEY: '{{secret.KEY}}', OTHER: '{{secret.GONE}}', THIRD: '{{secret.FOREIGN}}', PLAIN: 'x' }
  h.agents.create('Goose', { ...LAUNCH, env, passEnv: ['GITHUB_TOKEN'], githubToken: true })
  assert.equal(h.agents.state(h.agents.list()[0]!), 'unchecked')
  assert.deepEqual((await h.registry.adapter(GOOSE).models()).models, [])
  await until(() => h.fake.calls.length === 1, 'a creation is checked')
  const waiting = [h.agents.check(GOOSE), h.agents.check(GOOSE)]
  const [{ launch, answer }] = h.fake.calls as [typeof h.fake.calls[number]]
  const cwd = join(h.root, '.check', GOOSE)
  assert.deepEqual(launch, {
    command: process.execPath, args: ['acp'], registryEnv: {}, env, passEnv: ['GITHUB_TOKEN'], githubToken: true, secrets: { KEY: 'value' }, revision: 1, cwd,
  })
  if (process.platform !== 'win32') assert.equal((await stat(cwd)).mode & 0o777, 0o700)
  await writeFile(join(cwd, 'AGENTS.md'), 'left by the agent')
  answer(ready(1))
  assert.deepEqual(await Promise.all(waiting), [ready(1).check, ready(1).check])
  assert.equal(h.fake.calls.length, 1)

  const adapter = h.registry.adapter(GOOSE)
  const { models, modes, options, fetchedAt } = await adapter.models()
  const efforts = [{ value: 'low', label: 'LOW', hint: null }, { value: 'high', label: 'HIGH', hint: null }]
  assert.deepEqual(models.map(({ value, isDefault, efforts }) => [value, isDefault, efforts]), [['small', true, efforts], ['large', false, efforts]])
  assert.deepEqual([modes.map(({ mode }) => mode), options, fetchedAt], [['ask', 'auto'], OPTIONS, 5])
  assert.deepEqual((await adapter.commands('', false)).commands, COMMANDS)
  assert.deepEqual(adapter.capabilities(null), { ...NO_CAPABILITIES, cliSessions: true, draftCommands: true })
  const [agent] = h.agents.list()
  assert.equal(h.agents.state(agent!), 'ready')
  assert.deepEqual(agent!.signInForms, [FORM])
  assert.ok(!('signInForms' in agent!.handshake!), 'an administrator reads the handshake, not the commands behind a sign-in')

  // A server that starts reads what is stored, and starts no agent.
  const again = new AcpAgents({ db: h.db, root: h.root, secrets: h.secrets, check: h.fake.check, sessions: () => h.sessions })
  assert.deepEqual(again.list(), h.agents.list())
  assert.equal((await again.adapter(GOOSE).models()).models.length, 2)
  assert.equal(h.fake.calls.length, 1)

  const next = h.agents.check(GOOSE)
  await until(() => h.fake.calls.length === 2, 'asked again, it is checked again')
  assert.deepEqual(h.fake.calls[1]!.found, [], 'nothing is left of the previous check')
  h.fake.calls[1]!.answer(ready(1, '1.1.0'))
  await next
})

test('a check that fails says why and keeps the last answer', async (t) => {
  const h = await harness(t, { fake: fakeCheck({ held: true }) })
  h.agents.create('Goose', LAUNCH)
  let asked = 0
  const outcome = async (result: AcpCheckResult) => {
    const check = h.agents.check(GOOSE)
    asked++
    await until(() => h.fake.calls.length === asked, 'checked')
    h.fake.calls.at(-1)!.answer(result)
    assert.deepEqual(await check, result.check)
    const [agent] = h.agents.list()
    return { state: h.agents.state(agent!), failure: agent!.failure, options: agent!.handshake!.options, forms: agent!.signInForms }
  }
  assert.deepEqual(await outcome(ready(1)), { state: 'ready', failure: null, options: OPTIONS, forms: [FORM] })
  assert.deepEqual(await outcome(failed('No model')), {
    state: 'check_failed', failure: { at: 7, code: 'acp_start_failed', stage: 'start', message: 'No model', stderr: 'trace' }, options: OPTIONS, forms: [FORM],
  })
  const protocol = await outcome({ check: { outcome: 'protocol', ms: 1, offered: 2 }, announced: null })
  assert.deepEqual([protocol.state, protocol.failure?.code, protocol.options], ['check_failed', 'acp_protocol_unsupported', OPTIONS])
  const signIn = ready(1)
  assert.equal((await outcome({ ...signIn, check: { ...signIn.check, outcome: 'sign_in', handshake: { ...signIn.check.handshake, outcome: 'sign_in' } } })).state, 'sign_in_required')

  // It is no failure of the next definition, whether or not that one can be checked.
  h.secrets.put('KEY', 'one')
  for (const change of [() => { h.agents.update(GOOSE, { launch: { ...LAUNCH, env: { KEY: '{{secret.KEY}}' } } }) }, () => { h.secrets.put('KEY', 'two') }]) {
    assert.equal((await outcome(failed('No model'))).failure?.message, 'No model')
    change()
    const [agent] = h.agents.list()
    assert.deepEqual([h.agents.state(agent!), agent!.failure], ['unchecked', null])
    asked++
    await until(() => h.fake.calls.length === asked, 'checked')
    const check = h.agents.check(GOOSE)
    h.fake.calls.at(-1)!.answer(ready(agent!.revision))
    await check
  }
})

test('what the scripted agent answers the real check is stored whole, and served to everyone', async (t) => {
  const h = await harness(t, { fake: { calls: [], check: checkAgent } })
  const scenario = join(h.dir, 'scenario.json')
  const answers = (says: object) => writeFile(scenario, JSON.stringify({
    initialize: { agentInfo: { name: 'goose', version: '1.64.0' }, agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } }, authMethods: [{ id: 'login', name: 'Log in', type: 'terminal', args: ['login'] }] }, ...says,
  }))
  await answers({
    session: {
      configOptions: [
        { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'small', options: [{ name: 'Cloud', options: [{ value: 'small', name: 'Small', description: 'Fast, on sk-live-0123456789' }, { value: 'large', name: 'Large' }] }] },
        { id: 'web', name: 'Web search', type: 'boolean', currentValue: true },
      ],
      modes: { currentModeId: 'auto', availableModes: [{ id: 'auto', name: 'Auto' }, { id: 'approve', name: 'Approve' }] },
    },
    commands: [{ name: 'plan', description: 'Plans on sk-live-0123456789', input: { hint: '<goal>' } }],
  })
  h.secrets.put('KEY', 'sk-live-0123456789')
  const launch = { ...LAUNCH, args: [fileURLToPath(new URL('./fixtures/acp-agent.mjs', import.meta.url)), scenario], env: { KEY: '{{secret.KEY}}' } }
  h.agents.create('Goose', launch)
  assert.equal((await h.agents.check(GOOSE)).outcome, 'ready')

  const { models, modes, options } = (await h.call('GET', `/api/agents/${GOOSE}/models`)).json<AgentModelsDto>()
  assert.deepEqual(models.map(({ value, displayName, isDefault, group }) => [value, displayName, isDefault, group]), [['small', 'Small', true, 'Cloud'], ['large', 'Large', false, 'Cloud']])
  assert.equal(options![0]!.choices[0]!.description, 'Fast, on {{secret.KEY}}')
  assert.deepEqual(modes.map(({ mode, label }) => [mode, label]), [['auto', 'Auto'], ['approve', 'Approve']])
  assert.deepEqual(options!.map(({ id, role, source, current }) => [id, role, source, current]), [['model', 'model', 'config', 'small'], ['web', 'other', 'config', true], ['legacy-mode', 'mode', 'legacy-mode', 'auto']])
  const { commands } = (await h.call('GET', `/api/projects/p/commands?agent=${GOOSE}`)).json<ProjectCommandsDto>()
  assert.deepEqual(commands, [{ name: 'plan', description: 'Plans on {{secret.KEY}}', argumentHint: '<goal>', aliases: [] }])
  const [agent] = h.agents.list()
  assert.deepEqual([h.agents.state(agent!), agent!.unreadable, agent!.signInForms], ['ready', false, [{ methodId: 'login', command: null, args: ['login'], env: {} }]])

  // No session, no lists: those of the last one stay.
  await answers({ signIn: { error: { code: -32000, message: 'Authentication required' }, variable: 'NEVER_SET' } })
  assert.equal((await h.agents.check(GOOSE)).outcome, 'sign_in')
  const refused = h.agents.list()[0]!
  assert.deepEqual([h.agents.state(refused), refused.handshake!.options, refused.handshake!.commands], ['sign_in_required', options, commands])
  await answers({ stderr: 'sk-live-0123456789 refused\n', exit: 3 })
  assert.equal((await h.agents.check(GOOSE)).outcome, 'failed')
  assert.deepEqual([h.agents.state(h.agents.list()[0]!), h.agents.list()[0]!.failure?.stderr], ['check_failed', '{{secret.KEY}} refused'])
  assert.doesNotMatch(JSON.stringify(h.row()), /sk-live/u, 'a secret the agent repeats is not stored')
  h.secrets.delete('KEY')
  await h.agents.check(GOOSE)
  assert.deepEqual([h.agents.list()[0]!.failure?.code, h.agents.list()[0]!.failure?.stage], ['agent_secret_missing', 'command'])
})

test('an edit replaces the check in progress, whose callers get the answer of the new definition', async (t) => {
  const h = await harness(t, { fake: fakeCheck({ held: true }) })
  h.agents.create('Goose', LAUNCH)
  await until(() => h.fake.calls.length === 1, 'checked')
  const waiting = h.agents.check(GOOSE)
  assert.equal(h.agents.update(GOOSE, { launch: { ...LAUNCH, args: ['serve'] } }).revision, 2)
  await until(() => h.fake.calls.length === 2, 'the new definition is checked')
  const [first, second] = h.fake.calls as [typeof h.fake.calls[number], typeof h.fake.calls[number]]
  assert.equal(first.signal.aborted, true)
  assert.deepEqual([second.launch.revision, second.launch.args], [2, ['serve']])
  second.answer(ready(2, '2.0.0'))
  assert.deepEqual(await waiting, ready(2, '2.0.0').check)
  assert.equal(h.agents.update(GOOSE, { launch: { ...LAUNCH, args: ['serve'] } }).revision, 2, 'the same command is the same definition')

})

test('a check that is stopped counts for nothing, and the next one waits for its agent to leave', async (t) => {
  const h = await harness(t, { fake: fakeCheck({ held: true, leaving: 100 }) })
  const { calls } = h.fake
  /** Changes something while the `count`th check runs: it is stopped, and alone until its agent has left. */
  const during = async (count: number, change: () => unknown) => {
    await until(() => calls.length === count, 'checked')
    change()
    await delay(20)
    assert.deepEqual([calls.length, calls.at(-1)!.signal.aborted], [count, true])
  }
  const turn = (enabled: boolean) => h.agents.update(GOOSE, { enabled })
  h.agents.create('Goose', LAUNCH)
  const edited = h.agents.check(GOOSE)
  await during(1, () => h.agents.update(GOOSE, { launch: { ...LAUNCH, args: ['serve'] } }))
  await until(() => calls.length === 2, 'the new definition is checked')
  calls[1]!.answer(ready(2, '2.0.0'))
  assert.deepEqual(await edited, ready(2, '2.0.0').check)

  const refused = assert.rejects(h.agents.check(GOOSE), { code: 'agent_disabled' })
  await during(3, () => turn(false))
  await refused
  assert.equal(h.agents.list()[0]!.handshake!.agent!.version, '2.0.0')

  // Turned on again before it has left: it is not joined, and who waited for it gets the next answer.
  turn(true)
  const waiting = [h.agents.check(GOOSE)]
  await during(4, () => { turn(false); turn(true); waiting.push(h.agents.check(GOOSE)) })
  await until(() => calls.length === 5, 'checked again')
  calls[4]!.answer(ready(2, '3.0.0'))
  assert.deepEqual(await Promise.all(waiting), Array(2).fill(ready(2, '3.0.0').check))

  // The end of the server ends the agent a check started, and waits for it too.
  let closed = false
  const last = assert.rejects(h.agents.check(GOOSE), { name: 'AbortError' })
  await until(() => calls.length === 6, 'checked')
  const closing = h.agents.close().then(() => { closed = true })
  await delay(20)
  assert.deepEqual([calls[5]!.signal.aborted, closed], [true, false])
  await closing
  await last
})

test('a check that cannot be given its empty folder has failed, and says where', async (t) => {
  const h = await harness(t)
  await mkdir(h.root)
  await writeFile(join(h.root, '.check'), 'not a folder')
  h.agents.create('Goose', LAUNCH)
  const check = await h.agents.check(GOOSE)
  assert.ok(check.outcome === 'failed')
  assert.deepEqual([check.failure.code, check.failure.stage, check.failure.stderr], ['acp_start_failed', 'command', ''])
  assert.ok(check.failure.message.includes(join(h.root, '.check')), check.failure.message)
  const [agent] = h.agents.list()
  assert.deepEqual([h.agents.state(agent!), agent!.failure, h.fake.calls], ['check_failed', check.failure, []])
})

test('a session says who answered and whether it opened, never its commands nor its options', async (t) => {
  const h = await harness(t)
  await addGoose(h)
  const host = () => (h.agents.adapter(GOOSE) as AcpAdapter).host
  const handshake = () => h.agents.list()[0]!.handshake!
  const { agent, capabilities } = ready(1).check.handshake
  const project = { options: [option('model', 'private', 'private')], commands: [{ ...COMMANDS[0]!, name: 'deploy' }] }

  const before = h.row()
  host().recordStart({ answer: { agent, capabilities, ...project }, failure: null })
  assert.deepEqual(h.row(), before, 'nothing new was said')

  const abilities = { ...ABILITIES, load: false }
  host().recordStart({ answer: { agent, capabilities: abilities, ...project }, failure: null })
  assert.deepEqual(handshake(), { ...ready(1).check.handshake, capabilities: abilities })
  assert.equal(h.registry.adapter(GOOSE).capabilities(null).cliSessions, false, 'its sessions are listed, and cannot be opened again')
  await delay(20)
  assert.equal(h.fake.calls.length, 0)

  // Another version may offer other lists: a check reads them, once.
  const updated = { ...agent!, version: '2.0.0' }
  host().recordStart({ answer: { agent: updated, capabilities, ...project }, failure: null })
  assert.deepEqual([handshake().agent, handshake().options, handshake().commands], [updated, OPTIONS, COMMANDS])
  await until(() => h.fake.calls.length === 1, 'another version is checked')
  await h.agents.check(GOOSE)
  h.fake.calls.length = 0

  const failure = { at: 9, code: 'acp_sign_in_required', stage: 'session', message: 'Sign in', stderr: '' } as const
  host().recordStart({ answer: { agent: { ...agent!, version: '3.0.0' }, capabilities }, failure })
  assert.deepEqual([h.agents.state(h.agents.list()[0]!), h.agents.list()[0]!.failure, handshake().options], ['sign_in_required', failure, OPTIONS])
  await delay(20)
  assert.equal(h.fake.calls.length, 0, 'a session that did not open is followed by no check, which would erase why')
  const late = host()
  late.recordStart({ answer: { agent, capabilities }, failure: null })
  assert.equal(h.agents.list()[0]!.failure, null)
  await until(() => h.fake.calls.length === 1, 'an agent that opens again is checked')
  await h.agents.check(GOOSE)

  // A session that started before an edit speaks of a program that is no longer the agent.
  h.agents.update(GOOSE, { launch: { ...LAUNCH, args: ['serve'] } })
  await h.agents.check(GOOSE)
  const edited = h.row()
  h.fake.calls.length = 0
  late.recordStart({ answer: { agent: updated, capabilities }, failure })
  await delay(20)
  assert.deepEqual([h.row(), h.fake.calls.length], [edited, 0])
})

const INSTALL: AcpInstall = {
  registryId: 'goose',
  current: { version: '1.0.0', distribution: 'binary', directory: 'acp-goose/one', command: 'bin/goose', run: 'direct', nodeArgs: [], args: ['--stdio'], env: { FROM: 'registry' }, sha256: null, verified: true, consent: null, scripts: { packages: [], ran: false }, leftOut: [] },
  previous: null,
}
const MARK = { viewBox: '0 0 24 24', color: null, paths: [{ d: 'M0 0h24v24H0z' }] }
const REGISTRY_ROW = {
  key: GOOSE, name: 'Goose', source: 'registry', launch: JSON.stringify({ ...LAUNCH, command: '', args: ['--mine'], env: { MODEL: 'large' } }), install: JSON.stringify(INSTALL),
  vendor: 'Block', description: 'An agent', website: 'https://example.test', mark: JSON.stringify(MARK), createdAt: 1, updatedAt: 1,
} as const

test('an installed agent starts from its own folder, through this Node when its file asks for it', async (t) => {
  const h = await harness(t, { rows: [
    REGISTRY_ROW,
    { ...REGISTRY_ROW, key: 'acp-kimi', name: 'Kimi', install: JSON.stringify({ ...INSTALL, current: { ...INSTALL.current, directory: 'acp-kimi/one', command: 'cli.js', run: 'node', nodeArgs: ['--no-warnings'] } }) },
    { ...REGISTRY_ROW, key: 'acp-none', name: 'None', install: null },
  ] })
  assert.deepEqual(h.agents.list().map((agent) => h.agents.state(agent)), ['not_installed', 'not_installed', 'not_installed'])
  const program = join(h.root, 'acp-goose/one/bin/goose')
  await mkdir(join(program, '..'), { recursive: true })
  await writeFile(program, '', { mode: 0o755 })
  assert.equal(h.agents.state(h.agents.list()[0]!), 'not_installed', 'an installation cut short is none')
  await writeFile(join(h.root, 'acp-goose/one/.complete'), '')
  assert.equal(h.agents.state(h.agents.list()[0]!), 'unchecked', 'an installation is seen at once')
  const launched = (key: AcpAgentKey) => {
    const { command, args, registryEnv, env } = (h.agents.adapter(key) as AcpAdapter).host.resolveLaunch()
    return { command, args, registryEnv, env }
  }
  const set = { registryEnv: { FROM: 'registry' }, env: { MODEL: 'large' } }
  assert.deepEqual(launched(GOOSE), { command: program, args: ['--stdio', '--mine'], ...set })
  const script = join(h.root, 'acp-kimi/one/cli.js')
  await mkdir(join(script, '..'), { recursive: true })
  await writeFile(script, '', { mode: 0o644 })
  await writeFile(join(h.root, 'acp-kimi/one/.complete'), '')
  assert.equal(h.agents.state(h.agents.list()[1]!), 'unchecked', 'Node reads its file, which needs not be executable')
  assert.deepEqual(launched('acp-kimi'), { command: process.execPath, args: ['--no-warnings', script, '--stdio', '--mine'], ...set })
  await assert.rejects(h.agents.check('acp-none'), { code: 'agent_not_installed', status: 409 })
})

test('removing an agent erases what started it, its own secrets and its folders, and keeps what it was', async (t) => {
  const env = Object.fromEntries(['ACP_GOOSE_KEY', 'ACP_GOOSE_SHARED', 'ACP_GOOSE_MCP', 'ACP_GOOSE2_KEY', 'COMMON'].map((name) => [name, `{{secret.${name}}}`]))
  const h = await harness(t, { rows: [{ ...REGISTRY_ROW, launch: JSON.stringify({ ...LAUNCH, env }) }] })
  for (const name of [...Object.keys(env), 'ACP_GOOSE_OTHER']) h.secrets.put(name, 'x')
  h.agents.create('Kimi', { ...LAUNCH, env: { KEY: '{{secret.ACP_GOOSE_SHARED}}' } })
  h.db.insert(mcpServers).values({ id: 'mcp', name: 'mcp', ownerId: 'owner', transport: JSON.stringify({ type: 'http', url: 'https://example.test', headers: { A: '{{secret.ACP_GOOSE_MCP}}' } }), createdAt: 1, updatedAt: 1 } as typeof mcpServers.$inferInsert).run()
  await mkdir(join(h.root, 'acp-goose/one'), { recursive: true })
  await writeFile(join(h.root, 'acp-goose/one/.complete'), '')
  await h.agents.check(GOOSE)
  await h.agents.check('acp-kimi')
  h.db.update(acpAgents).set({ failure: JSON.stringify(failed('path').check) }).where(eq(acpAgents.key, GOOSE)).run()
  const { revision } = h.row()

  await h.agents.remove(GOOSE)
  const { removedAt, updatedAt, ...left } = h.row()
  assert.equal(removedAt, updatedAt)
  assert.deepEqual(left, {
    // Its entry in the registry, for whoever restores it.
    key: GOOSE, name: 'Goose', source: 'registry', enabled: true, launch: '{}', install: JSON.stringify({ registryId: 'goose', current: null, previous: null }), handshake: null, failure: null, revision: revision + 1,
    vendor: 'Block', description: 'An agent', website: 'https://example.test', mark: JSON.stringify(MARK), createdAt: 1,
  })
  assert.deepEqual([existsSync(join(h.root, GOOSE)), existsSync(join(h.root, '.check', GOOSE)), existsSync(join(h.root, '.check/acp-kimi'))], [false, false, true])
  // Its own only: not one another agent or an MCP server uses, nor one it did not refer to.
  assert.deepEqual(h.secrets.list().map(({ name }) => name).sort(), ['ACP_GOOSE2_KEY', 'ACP_GOOSE_MCP', 'ACP_GOOSE_OTHER', 'ACP_GOOSE_SHARED', 'COMMON'])
  await assert.rejects(h.agents.remove(GOOSE), { code: 'agent_removed' })
  await assert.rejects(h.agents.remove('acp-ghost'), { code: 'agent_not_found', status: 404 })
})

test('an agent in use is not removed, and nothing goes before its idle processes have left', async (t) => {
  const h = await harness(t, { fake: fakeCheck({ held: true }) })
  h.agents.create('Goose', { ...LAUNCH, env: { KEY: '{{secret.KEY}}' } })
  const kept = async (why: string, turns = 0) => {
    await assert.rejects(h.agents.remove(GOOSE), { code: 'agent_busy', status: 409, params: { agent: 'Goose', turns } }, why)
    assert.equal(h.row().removedAt, null, why)
    assert.notEqual(h.row().launch, '{}', why)
  }
  /** Answers the check in progress, which is the `count`th. */
  const answer = async (count: number) => {
    await until(() => h.fake.calls.length === count, 'checked')
    const check = h.agents.check(GOOSE)
    h.fake.calls.at(-1)!.answer(ready(h.row().revision))
    await check
  }
  await answer(1)

  const opening = deferred()
  h.process.opening = () => opening.promise
  h.converse('one')
  await h.sessions.sendMessage('one', 'first', 'Hello')
  await until(() => h.runs.length === 1, 'the session starts')
  await kept('a start', 1)
  opening.resolve()
  await h.delivered('first')
  await kept('a turn', 1)
  const { ctx } = h.runs[0]!
  ctx.setStatus('awaiting_input')
  await kept('a question', 1)
  ctx.setStatus('idle')
  new MessageQueue(h.db, h.log).accept('one', { clientMessageId: 'next', text: 'Next', attachments: [], mentions: [], skills: [] }, 'queued')
  await kept('a queued message')
  h.db.delete(messageDeliveries).run()
  ctx.emit({ type: 'background.updated', tasks: [{ id: 'server' }] } as SillageEvent)
  await kept('background work')
  ctx.emit({ type: 'background.updated', tasks: [] })
  const checking = h.agents.check(GOOSE)
  await kept('a check')
  await answer(2)
  await checking
  assert.equal(h.runs[0]!.stops, 0, 'a refusal stops nothing')

  h.process.leaving = async () => { throw new RunnerExitTimeout('still there') }
  await kept('a process that does not leave')
  let leaving = deferred()
  h.process.leaving = () => leaving.promise
  const overtaken = kept('a check begun while they leave')
  await until(() => h.runs[0]!.stops === 2, 'the idle process is stopped')
  h.secrets.put('KEY', 'another')
  await until(() => h.fake.calls.length === 3, 'the new value is checked')
  leaving.resolve()
  await overtaken
  await answer(3)

  h.process.opening = async () => {}
  const last = await h.turn('one')
  last.ctx.setStatus('idle')
  leaving = deferred()
  await mkdir(join(h.root, GOOSE), { recursive: true })
  const removal = h.agents.remove(GOOSE)
  await until(() => last.stops === 1, 'the idle process is stopped')
  await delay(20)
  assert.deepEqual([h.row().removedAt, existsSync(join(h.root, GOOSE))], [null, true], 'its exit is awaited')
  await assert.rejects(h.sessions.sendMessage('one', 'second', 'Hello again'), { code: 'cli_updating' })
  leaving.resolve()
  await removal
  assert.notEqual(h.row().removedAt, null)
  assert.equal(existsSync(join(h.root, GOOSE)), false)
  await assert.rejects(h.sessions.sendMessage('one', 'second', 'Hello again'), { code: 'agent_removed' })
  assert.equal(h.runs.length, 2)
})

test('adding a removed agent again offers to restore it, with what would work again', async (t) => {
  const h = await harness(t)
  await addGoose(h)
  h.converse('one')
  h.converse('two')
  h.converse('other', 'claude')
  const token = (agent: AgentKind, rules: AgentKind[] | null, expiresAt: number | null = null) => createApiToken(h.db, {
    userId: 'owner', label: 'x', scopes: ['tasks:write'], projectIds: [], agent, config: defaultConfigFor(agent), expiresAt, webhookUrl: null,
    executionPolicy: rules && { agents: rules.map((agent) => ({ agent })) } as never,
  }).row.id
  token(GOOSE, null)
  token('claude', ['claude', GOOSE])
  token('claude', ['acp-goose-2'])
  token('claude', null)
  token(GOOSE, null, 1)
  h.db.update(apiTokens).set({ revokedAt: 1 }).where(eq(apiTokens.id, token(GOOSE, null))).run()
  for (const [id, enabled] of [['on', true], ['off', false]] as const) h.db.insert(scheduledTasks).values({
    id, projectId: 'p', userId: 'owner', name: id, agent: GOOSE, config: '{}', prompt: 'x', cadence: '{}', maxDurationMinutes: 30, enabled, createdAt: 1, updatedAt: 1,
  }).run()
  const uses = { conversations: 2, tokens: 2, schedules: 1 }
  await assert.rejects(async () => h.agents.restore(GOOSE, 'Goose', LAUNCH), { code: 'agent_not_found' }, 'there is nothing to restore')

  const removal = h.agents.remove(GOOSE)
  while (h.row().removedAt === null) await new Promise((resolve) => setImmediate(resolve))
  assert.equal(existsSync(join(h.root, '.check', GOOSE)), true)
  assert.throws(() => h.agents.restore(GOOSE, 'Goose', LAUNCH), { code: 'agent_busy', status: 409 }, 'its folders are still being deleted')
  await removal
  const { removedAt } = h.row()
  assert.deepEqual(h.agents.removed(), [{ key: GOOSE, name: 'Goose', source: 'command', registryId: null, removedAt, ...uses }])
  assert.throws(() => h.agents.create('goose', LAUNCH), { code: 'agent_restorable', status: 409, params: { agent: 'Goose', key: GOOSE, ...uses } })
  assert.equal(h.db.select().from(acpAgents).all().length, 1)
  // The other answer is a key of its own; a token already names the next one.
  assert.equal(h.agents.create('goose', LAUNCH, true).key, 'acp-goose-3')

  await h.agents.check('acp-goose-3')
  h.fake.calls.length = 0
  const { revision } = h.row()
  const restored = h.agents.restore(GOOSE, 'Goose again', { ...LAUNCH, args: ['serve'] })
  assert.deepEqual([restored.key, restored.name, restored.removedAt, restored.enabled, restored.launch?.args, restored.revision], [GOOSE, 'Goose again', null, true, ['serve'], revision + 1])
  await until(() => h.fake.calls.length === 1, 'a restoration is checked')
  assert.deepEqual(h.agents.removed(), [])
  await h.turn('one')
})

test('an agent that is removed, turned off or unknown refuses every start with its own code, and nothing is left of the attempt', async (t) => {
  const h = await harness(t)
  await addGoose(h)
  h.agents.create('Kimi', LAUNCH)
  await h.agents.check('acp-kimi')
  await h.agents.remove(GOOSE)
  h.agents.update('acp-kimi', { enabled: false })
  h.converse('claude', 'claude')
  h.log.append('claude', { type: 'message.completed', messageId: 'm', role: 'user', blocks: [{ type: 'text', text: 'Hello' }], parentToolCallId: null })
  const tables = () => [conversations, events, messageDeliveries, scheduledTasks, acpAgents].map((table) => h.db.select().from(table).all())

  for (const [agent, code, status, name] of [[GOOSE, 'agent_removed', 409, 'Goose'], ['acp-kimi', 'agent_disabled', 409, 'Kimi'], ['acp-ghost', 'agent_not_found', 404, 'acp-ghost']] as const) {
    h.converse(agent, agent)
    const chosen = { agent, config: defaultConfigFor(agent) }
    const message = { clientMessageId: 'b0a1a0f2-5f0e-4a53-9c46-0f7a4f0a1a11', text: 'Hello' }
    const doors: [string, InjectOptions['method'], string, object?][] = [
      ['conversation', 'POST', '/api/projects/p/conversations', { ...chosen, firstMessage: message }],
      ['message', 'POST', `/api/conversations/${agent}/messages`, message],
      ['handoff', 'POST', '/api/conversations/claude/handoff', chosen],
      ['schedule', 'POST', '/api/projects/p/schedules', { name: 'x', ...chosen, prompt: 'x', cadence: { kind: 'interval', minutes: 30 } }],
      ['benchmark', 'POST', '/api/benchmarks', { name: 'x', prompt: 'x', variants: [{ config: chosen.config }] }],
      ['models', 'GET', `/api/agents/${agent}/models`],
      ['models, read again', 'GET', `/api/agents/${agent}/models?refresh=1`],
      ['commands', 'GET', `/api/projects/p/commands?agent=${agent}`],
      ['usage', 'GET', `/api/agents/${agent}/usage`],
    ]
    const before = tables()
    for (const [what, method, url, payload] of doors) {
      const response = await h.call(method, url, payload)
      const { error } = response.json<{ error: { code: string; message: string; params: object } }>()
      assert.deepEqual([response.statusCode, error.code, error.params], [status, code, { agent: name }], `${what}, ${agent}: ${response.body}`)
      assert.ok(!error.message.includes('{agent}'), error.message)
    }
    assert.deepEqual(tables(), before, agent)
    await assert.rejects(h.agents.check(agent), { code, status })
  }
  assert.equal(h.runs.length, 0)
})

test('the file changes of a removed agent stay readable', async (t) => {
  const h = await harness(t)
  await addGoose(h)
  h.converse('one')
  h.log.append('one', { type: 'tool.completed', toolCallId: 'edit', output: null, isError: false } as unknown as SillageEvent, { update: {}, diffs: [{ path: join(h.dir, 'a.txt'), oldText: null, newText: 'new line' }] })
  const read = async (id: string) => {
    const response = await h.call('GET', `/api/conversations/${id}/edits/edit?path=a.txt`)
    return [response.statusCode, response.json<{ kind: string }>().kind, response.body.includes('+new line')]
  }
  assert.deepEqual(await read('one'), [200, 'patch', true])
  await h.agents.remove(GOOSE)
  assert.deepEqual(await read('one'), [200, 'patch', true])
  // Nor does a database restored without its agents lose them.
  h.db.update(conversations).set({ agent: 'acp-ghost' }).run()
  assert.deepEqual(await read('one'), [200, 'patch', true])
})

test('an edit, a changed secret and turning off stop idle sessions now, the others once they are done', async (t) => {
  const h = await harness(t)
  h.secrets.put('KEY', 'one')
  await addGoose(h, { env: { KEY: '{{secret.KEY}}' } })
  h.agents.create('Kimi', LAUNCH)
  h.converse('elsewhere', 'acp-kimi')
  const elsewhere = await h.turn('elsewhere')
  elsewhere.ctx.setStatus('idle')

  const changes: Record<string, () => void> = {
    'an edit': () => h.agents.update(GOOSE, { launch: { ...h.agents.list()[0]!.launch!, args: ['serve'] } }),
    'another value': () => h.secrets.put('KEY', 'two'),
    'a deleted secret': () => h.secrets.delete('KEY'),
    'turning off': () => h.agents.update(GOOSE, { enabled: false }),
  }
  for (const [what, change] of Object.entries(changes)) {
    const idle = await h.turn('idle')
    idle.ctx.setStatus('idle')
    const working = await h.turn('working')
    const hosting = await h.turn('hosting')
    hosting.ctx.setStatus('idle')
    hosting.ctx.emit({ type: 'background.updated', tasks: [{ id: 'server' }] } as SillageEvent)
    await delay(20)
    h.fake.calls.length = 0
    const { revision } = h.row()

    change()
    await until(() => idle.stops === 1, `${what} stops an idle session`)
    const off = !h.row().enabled
    assert.equal(h.row().revision, off ? revision : revision + 1, what)
    if (!off) await until(() => h.fake.calls.length === 1, `${what}: the new definition is checked`)
    await delay(20)
    assert.equal(h.fake.calls.length, off ? 0 : 1, what)
    assert.deepEqual([working.stops, hosting.stops], [0, 0], `${what} interrupts nothing`)
    // Behind the turn: it goes to what the agent has become.
    await h.sessions.sendMessage('working', `queued-${what}`, 'Next')
    const runs = h.runs.length
    working.ctx.setStatus('idle')
    await until(() => working.stops === 1, `${what} stops a session after its turn`)
    if (off) {
      const failed = () => h.log.read('working', 0, 1000).find(({ event }) => event.type === 'error')
      await until(() => failed() !== undefined, 'the message says why it did not leave')
      assert.match(JSON.stringify(failed()), /Goose is turned off on this server/)
    } else {
      await h.delivered(`queued-${what}`)
      assert.equal(h.runs.length, runs + 1, `${what}: the queued message starts a new session`)
      const next = h.runs.at(-1)!
      next.ctx.setStatus('idle')
      await delay(20)
      assert.equal(next.stops, 0, 'a session of the new definition stays')
      await h.sessions.releaseRunner('working')
    }
    hosting.ctx.emit({ type: 'background.updated', tasks: [] })
    await until(() => hosting.stops === 1, `${what} stops a session after its background work`)
  }
  assert.equal(elsewhere.stops, 0)
  h.fake.calls.length = 0
  h.secrets.put('UNRELATED', 'x')
  h.agents.update(GOOSE, { enabled: true })
  await delay(20)
  assert.equal(h.fake.calls.length, 0, 'turned on again, it is the definition already checked')
})

test('an unreadable row costs its own agent a failed state, and the others nothing', async (t) => {
  const row = (key: AcpAgentKey, values: object) => ({ key, name: key, source: 'command', launch: JSON.stringify(LAUNCH), createdAt: 1, updatedAt: 1, ...values }) as typeof acpAgents.$inferInsert
  const h = await harness(t, { rows: [
    row('acp-a', { launch: 'not JSON' }), row('acp-b', { launch: JSON.stringify({ ...LAUNCH, later: true }) }), row('acp-c', { handshake: '{"outcome":"other"}' }),
    row('acp-d', { mark: '{}' }), row('acp-e', { failure: '[]' }), row('acp-fine', {}),
  ] })
  await h.agents.check('acp-fine')
  assert.deepEqual(h.agents.list().map((agent) => [agent.key, h.agents.state(agent)]), [
    ['acp-a', 'check_failed'], ['acp-b', 'check_failed'], ['acp-c', 'check_failed'], ['acp-d', 'check_failed'], ['acp-e', 'check_failed'], ['acp-fine', 'ready'],
  ])
  assert.match(h.agents.list()[0]!.failure!.message, /cannot read what is stored .*\(launch\)/)
  const listed = (await h.call('GET', '/api/agents')).json<{ agents: { agent: string }[] }>().agents
  assert.deepEqual(listed.slice(6).map(({ agent }) => agent), ['acp-a', 'acp-b', 'acp-c', 'acp-d', 'acp-e', 'acp-fine'])
  await assert.rejects(h.agents.check('acp-a'), { code: 'acp_start_failed', status: 409 })
  // Saving it again is what repairs it.
  h.agents.update('acp-a', { launch: LAUNCH })
  await h.agents.check('acp-a')
  assert.equal(h.agents.state(h.agents.list()[0]!), 'ready')
})

test('a program is looked up where its sessions find it, and never run to learn its version', { skip: process.platform === 'win32' }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-acp-binary-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const binary = (command: string, env: Record<string, string>) => new GenericAcpBinary(GOOSE, 'Goose', command, dir, { env, version: '3.2.1', run: 'direct' })
  const own = binary('sillage-test-goose', { PATH: ['/nowhere', dir].join(delimiter) })
  assert.deepEqual([own.resolve(), await own.status()], [null, { found: false, reason: 'not_on_path' }])
  const path = join(dir, 'sillage-test-goose')
  await writeFile(path, `#!/bin/sh\ntouch '${dir}/ran'\necho 9.9.9\n`, { mode: 0o755 })
  assert.deepEqual([own.launchPath(), await own.status()], [path, { found: true, path, version: '3.2.1' }])
  assert.equal(binary('sillage-test-goose', {}).resolve(), null)
  assert.equal(binary('', { PATH: dir }).resolve(), null, 'an installation that is missing is not a folder of the PATH')
  // Read by every member.
  const { binary: shown, path: shownPath, installed, version, installable } = await own.describe()
  assert.deepEqual([shown, shownPath, installed, version, installable], ['', null, true, '3.2.1', false])
  assert.equal(existsSync(join(dir, 'ran')), false)
})

test('without an added agent, the list of agents is the same bytes as without the service', async (t) => {
  const h = await harness(t)
  const app = Fastify()
  app.addHook('onRequest', async (request) => { request.user = h.db.select().from(users).get() })
  registerAgentRoutes(app, { db: h.db, config: h.config }, { registry: createAgentRegistry(h.config), installer: new CliInstaller(h.config.paths.agents), accounts: testAccounts(h.db, h.config) })
  t.after(() => app.close())
  const before = (await app.inject('/api/agents')).body
  assert.equal((await h.call('GET', '/api/agents')).body, before)
  assert.equal(JSON.parse(before).agents.length, 6)
  await addGoose(h)
  await h.agents.remove(GOOSE)
  assert.equal((await h.call('GET', '/api/agents')).body, before, 'nor does a removed agent add to it')
})
