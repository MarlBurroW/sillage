import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { conversations, openDatabase, runMigrations, users } from '@sillage/db'
import { defaultConfigFor, PREFERRED_CLI_RELEASES, type AgentKind } from '@sillage/protocol'
import { CachedProbe, CachedProbeMap } from '../src/agents/cached-probe.js'
import { alignInstalledClis, needsCliUpgrade } from '../src/agents/cli-alignment.js'
import { CliInstaller } from '../src/agents/cli-install.js'
import { CliBinary } from '../src/agents/cli-binary.js'
import { AgentRegistry, type AgentAdapter } from '../src/agents/registry.js'
import type { RunnerContext } from '../src/agents/types.js'
import { loadConfig } from '../src/config.js'
import { createConversation } from '../src/conversations/create.js'
import { createPersonalWorkspace } from '../src/conversations/personal-workspaces.js'
import { EventLog } from '../src/events/event-log.js'
import { registerAgentRoutes } from '../src/http/routes/agents.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { AppEvents } from '../src/events/app-events.js'
import { fakeAdapter, fakeRunner, makeSessionManager } from './session-support.js'

function deferred<T = void>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
async function until(predicate: () => boolean) {
  const deadline = Date.now() + 5000
  while (!predicate() && Date.now() < deadline) await delay(10)
  assert.ok(predicate(), 'Expected background transition')
}

class TestInstaller extends CliInstaller {
  installCalls: AgentKind[] = []
  run = async (_kind: AgentKind) => {}
  protected override async install(kind: AgentKind): Promise<void> {
    this.installCalls.push(kind)
    await this.run(kind)
  }
}

test('CLI updates wait for activity, serialize the shared prefix and allow queued cancellation', async (t) => {
  let busy = true
  const released: AgentKind[] = []
  const finished = deferred()
  const installer = new TestInstaller('/unused', {
    acquire: async (kind) => kind === 'codex' && busy ? null : () => { released.push(kind) },
  })
  t.after(() => installer.close())
  installer.run = async (kind) => { if (kind === 'claude') await finished.promise }
  assert.equal(installer.start('codex'), true)
  await until(() => installer.state('codex').status === 'queued')
  await delay(0)
  assert.deepEqual(installer.installCalls, [])
  assert.equal(installer.start('codex'), false)
  installer.start('claude')
  await until(() => installer.state('claude').status === 'running')
  installer.start('grok')
  assert.equal(installer.cancel('grok'), true)
  assert.equal(installer.cancel('claude'), false)
  busy = false
  finished.resolve()
  await until(() => installer.state('codex').status === 'idle')
  assert.deepEqual(installer.installCalls, ['claude', 'codex'])
  assert.deepEqual(released, ['claude', 'codex'])
})

test('each CLI of npm installs with the same arguments, in the environment of the server, and shows npm\'s own words', { skip: process.platform === 'win32' }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'sillage-cli-npm-'))
  const path = process.env.PATH
  t.after(() => { process.env.PATH = path; delete process.env.SILLAGE_TEST_NPM; return rm(root, { recursive: true, force: true }) })
  const asked = join(root, 'asked')
  await writeFile(join(root, 'npm'), `#!${process.execPath}
require('node:fs').appendFileSync(${JSON.stringify(asked)}, JSON.stringify([process.env.SILLAGE_TEST_NPM, ...process.argv.slice(2)]) + '\\n')
if (process.env.SILLAGE_TEST_NPM === 'offline') { console.error('npm http fetch GET 503 https://example.com/x 1ms\\nnpm error code E503\\nnpm error 503 Unavailable'); process.exit(1) }
`, { mode: 0o755 })
  process.env.PATH = root
  process.env.SILLAGE_TEST_NPM = 'inherited'
  const prefix = join(root, 'agents')
  const installer = new CliInstaller(prefix)
  t.after(() => installer.close())
  const names = { claude: '@anthropic-ai/claude-code', codex: '@openai/codex', opencode: '@opencode/cli', grok: '@xai-official/grok', copilot: '@github/copilot' }
  for (const [kind, name] of Object.entries(names) as [keyof typeof names, string][]) {
    installer.start(kind)
    await until(() => installer.state(kind).status === 'idle')
    const calls = (await readFile(asked, 'utf8')).trim().split('\n').map((line) => JSON.parse(line) as string[])
    await rm(asked)
    assert.deepEqual(calls, [
      ...(kind === 'opencode' ? [['inherited', 'uninstall', '-g', '--prefix', prefix, '--no-fund', '--no-audit', 'opencode-ai']] : []),
      ['inherited', 'install', '-g', '--prefix', prefix, '--no-fund', '--no-audit', '--no-progress', '--loglevel=http', `--allow-scripts=${name}`, `${name}@${PREFERRED_CLI_RELEASES[kind].version}`],
    ])
  }
  process.env.SILLAGE_TEST_NPM = 'offline'
  installer.start('claude')
  await until(() => installer.state('claude').status === 'failed')
  assert.deepEqual(installer.state('claude'), { status: 'failed', version: PREFERRED_CLI_RELEASES.claude.version, error: 'npm error code E503\nnpm error 503 Unavailable' })
})

test('Verification failures are visible, release the CLI and can be retried', async (t) => {
  let verify = false
  let releases = 0
  const installer = new TestInstaller('/unused', {
    acquire: async () => () => { releases++ },
    onInstalled: async () => { if (!verify) throw new Error('Wrong version after installation') },
  })
  t.after(() => installer.close())
  installer.start('codex')
  await until(() => installer.state('codex').status === 'failed')
  assert.match(JSON.stringify(installer.state('codex')), /Wrong version/)
  assert.equal(releases, 1)
  verify = true
  installer.start('codex')
  await until(() => installer.state('codex').status === 'idle')
  assert.equal(releases, 2)
})

test('Invalidation cannot resurrect an old catalog from an in-flight probe and clears every account', async () => {
  const old = deferred<{ version: number }>()
  let calls = 0
  const cache = new CachedProbe(60_000, () => ++calls === 1 ? old.promise : Promise.resolve({ version: 2 }))
  const initial = cache.read()
  cache.invalidate()
  assert.equal((await cache.read()).version, 2)
  old.resolve({ version: 1 })
  await initial
  assert.equal((await cache.read()).version, 2)
  let version = 1
  const accounts = new CachedProbeMap(60_000, async () => ({ version }))
  await accounts.read('host')
  await accounts.read('personal')
  version = 2
  accounts.invalidate()
  assert.equal((await accounts.read('host')).version, 2)
  assert.equal((await accounts.read('personal')).version, 2)
})

test('Installation routes require admin rights and refuse disabled, custom and newer executables', async (t) => {
  let version = '0.146.0'
  let installable = true
  const adapter = { kind: 'codex', label: 'Codex', cli: {
    get installable() { return installable }, describe: async () => ({ version }),
  } } as unknown as AgentAdapter
  const installer = new TestInstaller('/unused', { acquire: async () => null })
  const app = Fastify()
  app.addHook('preHandler', async (request) => { request.user = { isAdmin: request.headers['x-admin'] === '1' } as never })
  registerErrorHandler(app)
  registerAgentRoutes(app, {} as never, { registry: new AgentRegistry([adapter]), installer, accounts: {} as never })
  t.after(async () => { installer.close(); await app.close() })
  const install = (admin = true) => app.inject({ method: 'POST', url: '/api/agents/codex/install', headers: admin ? { 'x-admin': '1' } : {} })
  assert.equal((await install(false)).statusCode, 403)
  installable = false
  assert.equal((await install()).json().error.code, 'cli_install_unmanaged')
  installable = true
  version = '9.0.0'
  assert.equal((await install()).json().error.code, 'cli_newer_version')
  version = '0.146.0'
  assert.equal((await install()).statusCode, 202)
  assert.equal((await install()).statusCode, 409)
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/agents/codex/install' })).statusCode, 403)
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/agents/codex/install', headers: { 'x-admin': '1' } })).statusCode, 204)
  assert.deepEqual(installer.installCalls, [])
  assert.equal(new CliBinary('codex', 'Codex', 'C:\\Tools\\codex.exe', true, '/unused').installable, false)
  assert.equal(new CliBinary('codex', 'Codex', 'codex', true, '/unused').installable, true)
  assert.equal(new CliBinary('codex', 'Codex', 'codex', false, '/unused').installable, false)
})

test('Session maintenance waits for startup, turns, questions and detached work, then resumes on a fresh runner', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'sillage-cli-maintenance-'))
  const { db, sqlite } = openDatabase(join(root, 'test.db'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'user', username: 'user', displayName: 'User', passwordHash: '', createdAt: 1 }).run()
  const workspace = createPersonalWorkspace(db, root, 'user', 'Test')
  db.insert(conversations).values({ id: 'conversation', userId: 'user', workspaceId: workspace.id, title: 'Test', status: 'idle', agent: 'codex', config: JSON.stringify(defaultConfigFor('codex')), createdAt: 1, updatedAt: 1 }).run()
  const config = loadConfig()
  config.paths = { ...config.paths, data: root, agents: join(root, 'agents'), memory: join(root, 'memory') }
  const startup = deferred()
  const contexts: RunnerContext[] = []
  let stops = 0
  let sent = 0
  const adapter = fakeAdapter('codex', config.paths.agents, (ctx) => {
    contexts.push(ctx)
    return fakeRunner(ctx, {
      async start() { await startup.promise; ctx.setAgentSessionId('native-session') },
      async send() { sent++; ctx.setStatus('running') },
      async stop() { stops++ },
    })
  })
  const sessions = makeSessionManager({ db, log: new EventLog(db), config, adapters: [adapter] })
  t.after(async () => { await sessions.stopAll(); sqlite.close(); await rm(root, { recursive: true, force: true }) })
  const send = sessions.sendMessage('conversation', 'first', 'hello')
  await until(() => contexts.length > 0)
  assert.equal(await sessions.prepareCliUpdate('codex'), null, 'startup must not be interrupted')
  startup.resolve()
  await send
  // Delivery is detached from the send: wait for the hand-over before touching the status.
  await until(() => sent === 1)
  assert.equal(await sessions.prepareCliUpdate('codex'), null, 'active turn')
  const ctx = contexts[0]!
  ctx.setStatus('awaiting_input')
  assert.equal(await sessions.prepareCliUpdate('codex'), null, 'pending question')
  ctx.setStatus('idle')
  ctx.emit({ type: 'background.updated', tasks: [{ id: 'background' }] } as never)
  assert.equal(await sessions.prepareCliUpdate('codex'), null, 'background task')
  ctx.emit({ type: 'background.updated', tasks: [] })
  ctx.emit({ type: 'loops.updated', loops: [{ id: 'loop' }] } as never)
  assert.equal(await sessions.prepareCliUpdate('codex'), null, 'armed loop')
  ctx.emit({ type: 'loops.updated', loops: [] })
  const release = await sessions.prepareCliUpdate('codex')
  assert.ok(release)
  assert.equal(stops, 1)
  await assert.rejects(sessions.sendMessage('conversation', 'retry', 'hello again'), { code: 'cli_updating' })
  release()
  await sessions.sendMessage('conversation', 'retry', 'hello again')
  // Detached like the first delivery: the fresh runner starts after the send returns.
  await until(() => contexts.length === 2)
  assert.equal(contexts[1]?.resumeSessionId, 'native-session')
})

test('Disabled CLIs are refused before anything is journaled or spawned', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'sillage-cli-disabled-'))
  const { db, sqlite } = openDatabase(join(root, 'test.db'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'user', username: 'user', displayName: 'User', passwordHash: '', createdAt: 1 }).run()
  const workspace = createPersonalWorkspace(db, root, 'user', 'Test')
  db.insert(conversations).values({ id: 'conversation', userId: 'user', workspaceId: workspace.id, title: 'Test', status: 'idle', agent: 'claude', config: JSON.stringify(defaultConfigFor('claude')), createdAt: 1, updatedAt: 1 }).run()
  const config = loadConfig()
  config.paths = { ...config.paths, data: root, agents: join(root, 'agents'), memory: join(root, 'memory') }
  let runners = 0
  const adapter = {
    kind: 'claude', label: 'Claude Code', binary: 'sillage-test-no-cli', rawFormat: 'test',
    cli: new CliBinary('claude', 'Claude Code', 'sillage-test-no-cli', false, config.paths.agents),
    createRunner() { runners++; throw new Error('A disabled CLI must never be launched') },
  } as unknown as AgentAdapter
  const log = new EventLog(db)
  const sessions = makeSessionManager({ db, log, config, adapters: [adapter] })
  t.after(async () => { await sessions.stopAll(); sqlite.close(); await rm(root, { recursive: true, force: true }) })

  await assert.rejects(sessions.sendMessage('conversation', 'first', 'hello'), { status: 503, code: 'cli_disabled' })
  await assert.rejects(createConversation({ db: db, sessions: sessions, events: new AppEvents() }, {
    projectId: null, workspaceId: workspace.id, userId: 'user', agent: 'claude', config: defaultConfigFor('claude'),
    worktreeId: null, cardId: null, origin: null,
    firstMessage: { clientMessageId: 'new', text: 'hello', attachments: [], mentions: [], skills: [] },
  }), { code: 'cli_disabled' })
  assert.equal(runners, 0)
  // Catalogs and usage gauges launch through `executable()`, outside sessions.
  await assert.rejects((adapter.cli as CliBinary).executable(), { code: 'cli_disabled' })
  assert.equal(log.read('conversation', 0, 100).length, 0, 'the refused message must not be journaled')
  assert.equal(db.select().from(conversations).all().length, 1, 'no conversation row for a disabled CLI')
})

test('deployment upgrades only present, older, installable CLIs of the same generation', async t => {
  const root = await mkdtemp(join(tmpdir(), 'sillage-alignment-'))
  const release = join(root, 'current')
  await mkdir(release)
  const modulePath = join(release, 'main.js')
  await writeFile(modulePath, '')
  const marker = join(root, 'align-installed-clis')
  const installer = new TestInstaller('/unused')
  t.after(async () => { installer.close(); await rm(root, { recursive: true, force: true }) })
  const cli = new CliBinary('codex', 'Codex', 'codex', true, root)
  const current = { agent: 'codex' as const, enabled: true, binary: 'codex', path: 'codex', reason: null,
    managed: true, installable: true, installed: true, version: '0.1.0' }
  let probes = 0
  cli.describe = async () => { probes++; return current }
  const registry = new AgentRegistry([{ kind: 'codex', cli } as AgentAdapter])
  const run = (entry = modulePath) => alignInstalledClis(root, root, registry, installer, Fastify().log, entry)
  await run()
  await writeFile(marker, root + '-different')
  await run()
  await writeFile(marker, root + '\n')
  await run(marker)
  assert.equal(probes, 0)
  await run()
  await run()
  assert.equal(probes, 1)
  assert.deepEqual(installer.installCalls, ['codex'])
  for (const change of [
    { enabled: false }, { installed: false }, { installable: false }, { version: null }, { version: 'unknown' },
    { version: PREFERRED_CLI_RELEASES.codex.version }, { version: '0.99999.0' },
    { agent: 'opencode' as const, version: '1.19.5' },
  ]) assert.equal(needsCliUpgrade({ ...current, ...change }), false)
})

test('a queued deployment stands down when the operator opts out or another release takes over', async t => {
  for (const change of ['opt-out', 'switch']) {
    const root = await mkdtemp(join(tmpdir(), 'sillage-deployment-'))
    const current = join(root, 'current')
    const release = join(root, 'r1')
    const marker = join(root, 'align-installed-clis')
    const entry = join(release, 'main.js')
    let released = false
    const installer = new TestInstaller('/unused', {
      acquire: async () => {
        if (change === 'opt-out') await rm(marker)
        else {
          await rm(current)
          await symlink(join(root, 'r2'), current, 'junction')
        }
        return () => { released = true }
      },
    })
    t.after(async () => { installer.close(); await rm(root, { recursive: true, force: true }) })
    await mkdir(release)
    await mkdir(join(root, 'r2'))
    await symlink(release, current, 'junction')
    await writeFile(marker, root)
    await writeFile(entry, '')
    const cli = new CliBinary('codex', 'Codex', 'codex', true, root)
    cli.describe = async () => ({ agent: 'codex', enabled: true, binary: 'codex', path: 'codex', reason: null,
      managed: true, installable: true, installed: true, version: '0.1.0' })
    const registry = new AgentRegistry([{ kind: 'codex', cli } as AgentAdapter])
    await alignInstalledClis(root, root, registry, installer, Fastify().log, entry)
    assert.equal(released, true)
    assert.deepEqual(installer.installCalls, [])
    assert.deepEqual(installer.state('codex'), { status: 'idle' })
    await assert.rejects(readFile(join(root, 'last-cli-alignment')), { code: 'ENOENT' })
  }
})

test('an automatic upgrade rechecks the CLI after waiting and releases a stale request', async t => {
  const calls: string[] = []
  const installer = new TestInstaller('/unused', {
    acquire: async (_, source) => {
      calls.push(source)
      if (calls.length === 1) return null
      return source === 'deployment' ? 'skip' : () => {}
    },
  })
  t.after(() => installer.close())
  const done = installer.deploy('codex')
  await until(() => installer.state('codex').status === 'idle')
  assert.equal(await done, true)
  assert.deepEqual(calls, ['deployment', 'deployment'])
  assert.deepEqual(installer.installCalls, [])
  installer.start('codex')
  await until(() => installer.state('codex').status === 'idle')
  assert.equal(installer.installCalls.length, 1)
})

test('a busy CLI can be checked again after shutdown but an explicit cancel is final', async () => {
  for (const cancel of [true, false]) {
    const installer = new TestInstaller('/unused', { acquire: async () => null })
    const pending = installer.deploy('claude')
    await delay(0)
    assert.equal(installer.state('claude').status, 'queued')
    if (cancel) assert.equal(installer.cancel('claude'), true)
    installer.close()
    assert.equal(await pending, cancel)
    assert.deepEqual(installer.installCalls, [])
  }
})

test('a deployment keeps the global Grok postinstall out of the signed-in account', { skip: process.platform === 'win32' }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'sillage-grok-install-'))
  const prefix = join(root, 'agents')
  const home = join(root, 'account')
  await mkdir(home)
  await writeFile(join(home, 'config.toml'), 'channel = "unified"')
  await writeFile(join(root, 'npm'), `#!/usr/bin/env node
const fs = require('node:fs')
fs.writeFileSync(process.env.GROK_HOME + '/config.toml', 'installer = "npm"')
fs.writeFileSync(process.argv[process.argv.indexOf('--prefix') + 1] + '/called', process.env.GROK_HOME)`, { mode: 0o700 })
  const before = { PATH: process.env.PATH, GROK_HOME: process.env.GROK_HOME }
  const installer = new CliInstaller(prefix)
  t.after(async () => {
    installer.close()
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(root, { recursive: true, force: true })
  })
  process.env.PATH = root + ':' + process.env.PATH
  process.env.GROK_HOME = home
  await installer.deploy('grok')
  assert.equal(installer.state('grok').status, 'idle')
  assert.equal(await readFile(join(home, 'config.toml'), 'utf8'), 'channel = "unified"')
  const scratch = await readFile(join(prefix, 'called'), 'utf8')
  assert.ok(scratch.startsWith(join(prefix, '.grok-')))
  await assert.rejects(readFile(join(scratch, 'config.toml')), { code: 'ENOENT' })
})
