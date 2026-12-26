import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { defaultConfigFor, type AcpLaunch, type SillageEvent } from '@sillage/protocol'
import { AcpAgents, type AcpCheck } from '../src/acp-agents/service.js'
import { createAgentRegistry } from '../src/agents/registry.js'
import { loadConfig } from '../src/config.js'
import { EventLog } from '../src/events/event-log.js'
import { GitCredentialStore } from '../src/git-credentials/store.js'
import { SecretStore } from '../src/secrets/store.js'
import { SessionManager } from '../src/sessions/session-manager.js'
import { goneWithin } from './process-support.js'
import { testAccounts } from './session-support.js'

export const GOOSE = 'acp-goose'
const FIXTURE = fileURLToPath(new URL('./fixtures/acp-agent.mjs', import.meta.url))

export interface TraceEntry {
  launch?: { pid: number; env: Record<string, string | null> }
  received?: { method?: string; params: Record<string, unknown> }
}

/** Ready, and the version its sessions tell too: another one would be checked again, over what a session left. */
const ready: AcpCheck = async ({ revision }) => ({
  check: {
    outcome: 'ready', ms: 0,
    handshake: { revision, at: 0, outcome: 'ready', agent: { name: 'scripted', title: 'Scripted agent', version: '1.0.0' }, capabilities: null, authMethods: [], options: [], commands: [] },
  },
  announced: null,
})

/** Sessions of an added agent, « Goose », with the daemon's own parts from the database to the process. Only its check is a stand-in, unless `check` is the real one. */
export async function acpSessions(t: TestContext, check = ready) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'sillage-acp-sessions-')))
  const cwd = join(dir, 'work')
  await mkdir(cwd)
  const config = loadConfig()
  for (const agent of Object.values(config.agents)) agent.enabled = false
  const { data } = config.paths
  config.paths = Object.fromEntries(Object.entries(config.paths).map(([name, path]) => [name, path.replace(data, dir)])) as typeof config.paths
  const { db, sqlite } = openDatabase(config.paths.database)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'Owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'Project', workspacePath: cwd, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()

  const log = new EventLog(db)
  const secrets = new SecretStore(db, randomBytes(32))
  const gitCredentials = new GitCredentialStore(db, randomBytes(32))
  const agents = new AcpAgents({ db, root: config.paths.acpAgents, secrets, check, sessions: () => sessions })
  const registry = createAgentRegistry(config, {}, agents)
  const sessions = new SessionManager(db, log, config, registry, secrets, testAccounts(db, config), { gitCredentials })
  t.after(async () => {
    await agents.close()
    await sessions.stopAll()
    log.thread.stop()
    sqlite.close()
    const left: number[] = []
    for (const { launch } of await trace().catch(() => [])) {
      if (!launch || await goneWithin(launch.pid)) continue
      process.kill(launch.pid, 'SIGKILL')
      left.push(launch.pid)
    }
    await rm(dir, { recursive: true, force: true })
    assert.deepEqual(left, [], 'no agent outlives its sessions')
  })

  /** The command of the scripted agent, which plays `scenario`. */
  const launch = async (scenario: object, extra: Partial<AcpLaunch> = {}): Promise<AcpLaunch> => {
    const file = join(dir, 'scenario.json')
    await writeFile(file, JSON.stringify(scenario))
    return { command: process.execPath, args: [FIXTURE, file], env: {}, passEnv: [], githubToken: false, signInArgs: null, ...extra }
  }
  const add = async (definition: AcpLaunch) => {
    agents.create('Goose', definition)
    await agents.check(GOOSE)
  }
  const converse = (id: string, row: Partial<typeof conversations.$inferInsert> = {}) => db.insert(conversations).values({
    id, projectId: 'p', userId: 'owner', title: id, agent: GOOSE, config: JSON.stringify(defaultConfigFor(GOOSE)), status: 'idle', createdAt: 1, updatedAt: 1, ...row,
  }).run()
  const journal = (id: string): SillageEvent[] => log.read(id, 0, 1000).map(({ event }) => event)
  const until = async (met: () => boolean, what: string) => {
    const deadline = Date.now() + 8_000
    while (!met()) {
      if (Date.now() > deadline) throw new Error(`${what} did not happen`)
      await delay(5)
    }
  }
  const row = (id: string) => db.select().from(conversations).where(eq(conversations.id, id)).get()!
  let sent = 0
  /** Sends a message and waits for the end of its turn. */
  const say = async (id: string, text: string) => {
    const ended = () => journal(id).filter(({ type }) => type === 'turn.completed').length
    const before = ended()
    await sessions.sendMessage(id, `message-${++sent}`, text)
    await until(() => ended() > before && row(id).status === 'idle', `the turn of “${text}”`)
  }
  const trace = async () => (await readFile(join(dir, 'trace.jsonl'), 'utf8')).split('\n').slice(0, -1).map((line) => JSON.parse(line) as TraceEntry)
  return { dir, cwd, db, config, log, secrets, gitCredentials, agents, registry, sessions, launch, add, converse, journal, until, row, say, trace }
}
