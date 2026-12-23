import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { conversations, events, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { subsystemLogger } from '../src/logging/logger.js'
import { defaultSessionLimits, inSessionScope, parseMemoryEvents, sessionLimits, SessionScopes, useSessionScopes, type SessionMemoryEvent, type SessionMemoryLimits } from '../src/platform/session-scopes.js'
import type { OutgoingNotification } from '../src/notifications/dispatcher.js'
import { EventLog } from '../src/events/event-log.js'
import { sessionMemoryNotices } from '../src/sessions/memory-notices.js'
import { executionLink, stopsWithHost, type ProcessHost, type ProcessNode } from '../src/services/ownership.js'

const GB = 1024 ** 3
const MB = 1024 ** 2

test('limits follow the machine until the administrator chooses, and one session never exceeds them all', () => {
  const inGb = ({ session, total }: SessionMemoryLimits) => [session / GB, Number((total / GB).toFixed(1))]
  assert.deepEqual(inGb(defaultSessionLimits(62 * GB)), [12, 40])
  assert.deepEqual(inGb(defaultSessionLimits(32 * GB)), [8, 20], 'a type check beside a test run needs several')
  assert.deepEqual(inGb(defaultSessionLimits(8 * GB)), [4, 5], 'never over half of a small machine')
  assert.deepEqual(inGb(defaultSessionLimits(2 * GB)), [1, 1.3], 'a small machine keeps the rest')
  assert.deepEqual(inGb(sessionLimits({ sessionMemoryGb: 20, totalMemoryGb: null }, 62 * GB)), [20, 40])
  assert.deepEqual(inGb(sessionLimits({ sessionMemoryGb: null, totalMemoryGb: 6 }, 62 * GB)), [6, 6])
})

test("the kernel's counters: ends of processes apart from limits reached", () => {
  assert.deepEqual(parseMemoryEvents('low 0\nhigh 0\nmax 41\noom 2\noom_kill 3\noom_group_kill 0\n'), { kills: 3, own: 2 })
  assert.deepEqual(parseMemoryEvents(''), { kills: 0, own: 0 })
})

test('a command in a scope stays the daemon\'s, and nothing else is moved', () => {
  const group = '/user.slice/sillage.slice/sillage-abc.slice'
  const host: ProcessHost = { pid: 100, cgroup: '/user.slice/sillage.service', stopsWithService: true, ownsScope: (cgroup) => cgroup?.startsWith(`${group}/`) ?? false }
  const make = (pid: number, parent: number, cgroup: string): [number, ProcessNode] => [pid, { pid, parent, start: '1', name: 'node', cgroup }]
  const scope = `${group}/sillage-abc-1.scope`
  const nodes = new Map([make(100, 1, host.cgroup!), make(110, 100, scope), make(120, 1, scope), make(130, 1, '/user.slice/other.scope')])
  assert.equal(executionLink(110, nodes, host), 'descendant')
  assert.equal(executionLink(120, nodes, host), 'service-group', 'left behind by a shell that ended')
  assert.equal(executionLink(130, nodes, host), null)
  assert.deepEqual([scope, host.cgroup, '/user.slice/other.scope', null].map((cgroup) => stopsWithHost(cgroup, host)), [true, true, false, false])

  const env = { SILLAGE_PROCESS_ORIGIN: 'token' }
  useSessionScopes(null)
  assert.deepEqual(inSessionScope('/bin/sh', ['-c', 'true'], env), { command: '/bin/sh', args: ['-c', 'true'], env })
})

// ── With a real user systemd ──────────────────────────────────────────────────────────────────

const limits = { session: 128 * MB, total: 512 * MB }

async function started(t: TestContext, dataDir: string, chosen = limits): Promise<SessionScopes | null> {
  const scopes = new SessionScopes({ dataDir, limits: chosen, logger: subsystemLogger('memory') })
  await scopes.start()
  t.after(() => scopes.stop())
  if (scopes.active) return scopes
  t.skip('no user systemd that limits memory')
  return null
}

async function folder(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-scopes-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

/** Allocates until something stops it, far past the limit and its swap, but never the machine's worth. */
const HOG = 'const held = []; while (held.length < 24) held.push(Buffer.alloc(64 * 1024 * 1024, 1))'

function launch(scopes: SessionScopes, script: string, origin = 'token'): ChildProcess & { said: () => string } {
  const { command, args, env } = scopes.wrap('/bin/sh', ['-c', script], { ...process.env, NODE: process.execPath, HOG, SILLAGE_PROCESS_ORIGIN: origin })
  const child = spawn(command, args, { env, stdio: ['pipe', 'pipe', 'inherit'] })
  let output = ''
  child.stdout.on('data', (chunk) => { output += String(chunk) })
  return Object.assign(child, { said: () => output })
}

async function until(what: string, condition: () => boolean | Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await condition())) {
    if (Date.now() > deadline) assert.fail(`timed out: ${what}`)
    await delay(50)
  }
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

test('a command past the limit is ended alone: the session that started it goes on, and is told', { timeout: 60_000 }, async (t) => {
  const scopes = await started(t, await folder(t))
  if (!scopes) return
  const told: SessionMemoryEvent[] = []
  scopes.onEvent((event) => told.push(event))
  assert.equal(scopes.wrap('/bin/sh', [], {}).command, '/bin/sh', "nobody's command")
  assert.equal(scopes.wrap('/nowhere/claude', [], { SILLAGE_PROCESS_ORIGIN: 'token' }).command, '/nowhere/claude', 'keeps its own error')

  const child = launch(scopes, 'cat /proc/self/cgroup; env | grep -c SILLAGE_SCOPE; read -r go; "$NODE" -e "$HOG"; echo "exit $?"; read -r last')
  await until('the scope', () => child.said().split('\n').length > 2)
  const [line = '', leaked] = child.said().split('\n')
  assert.ok(scopes.owns(line.replace('0::', '')), line)
  assert.equal(leaked, '0', 'the settings of the launch do not reach the command')
  await scopes.check()
  assert.deepEqual(told, [])

  child.stdin!.write('go\n')
  await until('the end of the command', () => child.said().includes('exit '), 40_000)
  assert.match(child.said(), /exit 137/)
  assert.equal(child.exitCode, null, 'its shell is still there')
  await scopes.check()
  assert.deepEqual(told.map(({ origin, reason, limit }) => ({ origin, reason, limit })), [{ origin: 'token', reason: 'session', limit: limits.session }])
  child.stdin!.write('end\n')
  await once(child, 'exit')
  assert.equal(child.exitCode, 0)
})

test('new limits reach running sessions; what they leave behind ends with the daemon, or at the next start', { timeout: 60_000 }, async (t) => {
  const dir = await folder(t)
  const scopes = await started(t, dir)
  if (!scopes) return
  const leftBehind = async (from: SessionScopes) => {
    const child = launch(from, 'cat /proc/self/cgroup; sleep 300 >/dev/null 2>&1 & echo "$!"')
    await once(child, 'exit')
    const [first = '', second = ''] = child.said().trim().split('\n').sort()
    return { group: first.replace('0::', ''), pid: Number(second) }
  }
  const before = await leftBehind(scopes)
  assert.ok(alive(before.pid))
  const limitOf = async (group: string) => Number(await readFile(`/sys/fs/cgroup${group}/memory.max`, 'utf8'))
  assert.equal(await limitOf(before.group), limits.session)
  await scopes.setLimits({ session: 192 * MB, total: 640 * MB })
  await until('the new limits', async () => await limitOf(before.group) === 192 * MB && await limitOf(scopes.envelope!.group) === 640 * MB)

  // A daemon that died without its shutdown: the next one, on the same data, ends what it left.
  const next = await started(t, dir)
  assert.ok(next)
  await until('the sweep at startup', () => !alive(before.pid))
  const after = await leftBehind(next)
  assert.ok(alive(after.pid), 'the sweep spares the new run')
  await next.stop()
  await until('the stop', () => !alive(after.pid))
  assert.equal(next.active, false)
  const units = () => execFileSync('systemctl', ['--user', 'list-units', '--all', '--plain', '--no-legend', after.group.split('/').at(-1)!], { encoding: 'utf8' })
  await until('the unit to go', () => units() === '')
})

// ── What its owner hears ──────────────────────────────────────────────────────────────────────

test('the owner reads it in the thread and in a notification; a warning stays out of the thread', async (t) => {
  const { db, sqlite } = openDatabase(':memory:')
  t.after(() => sqlite.close())
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'owner', passwordHash: '', isAdmin: false, createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', ownerId: 'owner', name: 'project', workspacePath: '/tmp/project', visibility: 'private', createdAt: 1 }).run()
  db.insert(conversations).values({ id: 'conversation', userId: 'owner', projectId: 'project', title: 'Heavy tests', agent: 'claude', config: '{}', status: 'running', createdAt: 1, updatedAt: 1 }).run()
  const sent: { userId: string; notification: OutgoingNotification }[] = []
  const tell = sessionMemoryNotices({
    db, log: new EventLog(db),
    origins: { byToken: (token) => token === 'terminal' ? { projectId: 'project', conversationId: null } : { projectId: 'project', conversationId: token } },
    notifications: { dispatch: async (userId, notification) => { sent.push({ userId, notification }) } },
  })
  const event = { origin: 'conversation', unit: 'u', limit: 12 * GB }
  await tell({ ...event, reason: 'near' })
  assert.equal(db.select().from(events).all().length, 0)
  await tell({ ...event, reason: 'session' })
  await tell({ ...event, reason: 'machine', limit: null })
  assert.deepEqual(db.select().from(events).all().map((row) => JSON.parse(row.payload as string)).map(({ type, code, details }) => ({ type, code, details })), [
    { type: 'agent.notice', code: 'memory_limit_reached', details: { reason: 'session', limitMb: 12 * 1024 } },
    { type: 'agent.notice', code: 'memory_limit_reached', details: { reason: 'machine', limitMb: null } },
  ])
  assert.deepEqual(sent.map(({ userId, notification }) => [userId, notification.push.url, notification.push.tag, notification.push.memoryReason, notification.push.limitMb]), [
    ['owner', '/p/project/c/conversation', 'session-memory:conversation', 'near', 12 * 1024],
    ['owner', '/p/project/c/conversation', 'session-memory:conversation', 'session', 12 * 1024],
    ['owner', '/p/project/c/conversation', 'session-memory:conversation', 'machine', undefined],
  ])
  // A terminal's shell says it itself, and a deleted conversation has nobody to tell.
  await tell({ ...event, origin: 'terminal', reason: 'session' })
  await tell({ ...event, origin: 'deleted', reason: 'session' })
  assert.equal(sent.length, 3)
})
