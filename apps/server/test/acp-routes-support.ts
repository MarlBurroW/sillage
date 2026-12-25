import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import Fastify, { type InjectOptions } from 'fastify'
import { acpAgents, conversations, openDatabase, runMigrations, secrets as secretRows, users } from '@sillage/db'
import type { AcpLaunch, AgentKind } from '@sillage/protocol'
import { AcpAgents } from '../src/acp-agents/service.js'
import { checkAgent } from '../src/agents/acp/generic/handshake.js'
import { CliInstaller } from '../src/agents/cli-install.js'
import { createAgentRegistry } from '../src/agents/registry.js'
import { loadConfig } from '../src/config.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerAcpAgentRoutes } from '../src/http/routes/acp-agents.js'
import { registerAcpRegistryRoutes } from '../src/http/routes/acp-registry.js'
import { registerAcpSignInRoutes } from '../src/http/routes/acp-sign-in.js'
import { registerAgentRoutes } from '../src/http/routes/agents.js'
import { registerSecretRoutes } from '../src/http/routes/secrets.js'
import { SecretStore } from '../src/secrets/store.js'
import { logCapture } from './log-support.js'
import { killAfter, running } from './process-support.js'
import { testAccounts } from './session-support.js'

export const GOOSE = 'acp-goose'
export const FIXTURE = fileURLToPath(new URL('./fixtures/acp-agent.mjs', import.meta.url))

interface TraceEntry {
  launch?: { pid: number; args: string[]; cwd: string; env: Record<string, string | null> }
  received?: { method?: string }
  answer?: object
  /** What a browser asked it for, back from a sign-in. */
  browser?: string
}

/** What the scripted agent wrote down beside its scenario, empty until it has started. */
export const traceIn = (dir: string): TraceEntry[] => {
  const file = join(dir, 'trace.jsonl')
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line) as TraceEntry) : []
}

/** Proves that no process of the scripted agent outlived the test, and ends it when one did. */
export function assertGone(t: TestContext, dir: string): void {
  const pids = traceIn(dir).flatMap(({ launch }) => (launch ? [launch.pid] : []))
  killAfter(t, ...pids)
  assert.deepEqual(pids.filter(running), [], 'an agent outlived the test')
}

/**
 * The administrator's routes on the real service, database, secret store, check and error handler.
 * Only the sessions are a stand-in, which nothing uses, and no other machine answers. The account
 * comes from a header, and each call without one is anonymous.
 */
export async function acpRoutes(t: TestContext) {
  const realFetch = globalThis.fetch
  // A sign-in relays an address of this machine.
  t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
    if (['127.0.0.1', 'localhost', '[::1]'].includes(new URL(input).hostname)) return realFetch(input, init)
    throw new Error('no network in this test')
  })
  const dir = await mkdtemp(join(tmpdir(), 'sillage-acp-routes-'))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  for (const [id, isAdmin] of [['admin', true], ['member', false]] as const) {
    db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', isAdmin, createdAt: 1 }).run()
  }
  const config = loadConfig()
  for (const agent of Object.values(config.agents)) agent.enabled = false
  const root = join(dir, 'acp-agents')
  config.paths = { ...config.paths, data: dir, agents: join(dir, 'agents'), acpAgents: root }
  const secrets = new SecretStore(db, randomBytes(32))
  /** Agents whose idle sessions had to stop. */
  const released: AgentKind[] = []
  /** Agents with a session that started before their last change. */
  const outdated = new Set<AgentKind>()
  const agents = new AcpAgents({ db, root, secrets, check: checkAgent, sessions: () => ({ releaseAgent: async (key) => { released.push(key) }, runsOutdated: (key) => outdated.has(key), prepareCliUpdate: async () => () => {} }) })
  const installer = new CliInstaller(config.paths.agents)

  const { logger, lines } = logCapture()
  const app = Fastify({ loggerInstance: logger })
  const routes: { method: InjectOptions['method']; url: string }[] = []
  app.addHook('onRoute', ({ method, url }) => { routes.push(...[method].flat().map((method) => ({ method: method as InjectOptions['method'], url }))) })
  app.addHook('onRequest', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user']))).get()
  })
  registerErrorHandler(app)
  const ctx = { db, config }
  registerAgentRoutes(app, ctx, { registry: createAgentRegistry(config, {}, agents), installer, acpAgents: agents, accounts: testAccounts(db, config) })
  registerSecretRoutes(app, ctx, secrets)
  registerAcpAgentRoutes(app, agents)
  registerAcpSignInRoutes(app, agents)
  registerAcpRegistryRoutes(app, agents)
  t.after(async () => {
    await app.close()
    installer.close()
    await agents.close()
    assertGone(t, dir)
    sqlite.close()
    await rm(dir, { recursive: true, force: true })
  })

  /** The answers of an administrator, unless `user` says otherwise. */
  const call = async <Body = Record<string, unknown>>(method: InjectOptions['method'], url: string, payload?: object, user: string | null = 'admin') => {
    const response = await app.inject({ method, url, headers: user === null ? {} : { 'x-user': user }, ...(payload ? { payload } : {}) })
    return { status: response.statusCode, text: response.body, body: (response.body ? response.json() : null) as Body }
  }
  /** `<status> <code>` of a refusal, with its parameters. */
  const refusal = async (...request: Parameters<typeof call>) => {
    const { status, body: { error } } = await call<{ error: { code: string; params?: object } }>(...request)
    return { refused: `${status} ${error.code}`, params: error.params }
  }
  /** The command of the scripted agent, which plays `scenario` from its next start on. */
  const launch = async (scenario: object, extra: Partial<AcpLaunch> = {}): Promise<AcpLaunch> => {
    const file = join(dir, 'scenario.json')
    // Without its list, a check would wait for it.
    await writeFile(file, JSON.stringify({ commands: [], ...scenario }))
    return { command: process.execPath, args: [FIXTURE, file], env: {}, passEnv: [], githubToken: false, signInArgs: null, ...extra }
  }
  /** Added over HTTP, and checked once. */
  const add = async (definition: AcpLaunch, typed: object = {}) => {
    const { status, text } = await call('POST', '/api/acp-agents', { source: 'command', name: 'Goose', launch: definition, ...typed })
    assert.equal(status, 201, text)
    await agents.check(GOOSE)
  }
  /** Everything these routes may write. */
  const stored = () => JSON.stringify([acpAgents, secretRows].map((table) => db.select().from(table).all()))
  const converse = (agent: typeof GOOSE = GOOSE) => db.insert(conversations).values({
    id: agent, projectId: null, userId: 'member', title: 'x', agent, config: '{}', status: 'idle', createdAt: 1, updatedAt: 1,
  }).run()
  const starts = () => traceIn(dir).filter((entry) => entry.launch).length
  return { dir, root, db, secrets, agents, released, outdated, routes, lines, call, refusal, launch, add, stored, converse, starts, trace: () => traceIn(dir) }
}
