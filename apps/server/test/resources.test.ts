import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import type { DiskUsageDto, ResourcesDto, ServiceAppDto, ServiceDto } from '@sillage/protocol'
import type { Config } from '../src/config.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerResourceRoutes } from '../src/http/routes/resources.js'
import { LifecycleRegistry } from '../src/lifecycle/registry.js'
import { parseDu, sillagePlace } from '../src/resources/disk-usage.js'
import { busyPercent, diskMargin, mountPoint, parseLimit, parseMeminfo, parseMemoryStat, parseNetDev, parsePressure, parseProcStat } from '../src/resources/readings.js'
import { consumerKey, otherName, type RawConsumer } from '../src/resources/sampler.js'
import { visibleConsumers } from '../src/resources/visible.js'
import { processCpuTicks, type ServiceProcess } from '../src/services/processes.js'
import { processOrigins } from '../src/services/origins.js'

test('processor counters: machine and threads, iowait counted as idle', () => {
  const before = parseProcStat('cpu  100 0 100 700 100 0 0 0 0 0\ncpu0 50 0 50 350 50 0 0 0 0 0\ncpu1 50 0 50 350 50 0 0 0 0 0\nintr 1 2\n')
  const after = parseProcStat('cpu  200 0 200 1300 300 0 0 0 0 0\ncpu0 150 0 50 400 50 0 0 0 0 0\ncpu1 50 0 150 900 250 0 0 0 0 0\n')
  assert.equal(before.cores.length, 2)
  assert.equal(busyPercent(before.total, after.total), 20)
  assert.equal(busyPercent(before.cores[0], after.cores[0]!), 2 / 3 * 100)
  assert.equal(busyPercent(undefined, after.total), 0, 'no rate without a previous reading')
  // utime 14 and stime 15, after a name holding spaces and parentheses.
  assert.equal(processCpuTicks('42 (node (worker) x) S 1 42 42 0 -1 4194304 10 0 0 0 250 50 0 0 20 0 1 0 1234 0 0'), 300)
})

test('memory as free computes it, cache apart from what programs hold', () => {
  const memory = parseMeminfo([
    'MemTotal:       65436196 kB', 'MemFree:        19771484 kB', 'MemAvailable:   55296292 kB', 'Buffers:          100000 kB',
    'Cached:         36000000 kB', 'Shmem:            346880 kB', 'SReclaimable:    1000000 kB', 'SwapTotal:       8388604 kB', 'SwapFree:        3580000 kB',
  ].join('\n'))
  assert.equal(memory.total, 65436196 * 1024)
  assert.equal(memory.used, (65436196 - 55296292) * 1024)
  assert.equal(memory.cache, (36000000 + 100000 + 1000000 - 346880) * 1024)
  assert.equal(memory.swapUsed, (8388604 - 3580000) * 1024)
})

test('network, cgroup and pressure files', () => {
  const net = parseNetDev('Inter-|   Receive\n face |bytes    packets\n    lo: 500 5 0 0 0 0 0 0 500 5 0 0 0 0 0 0\nenp6s0: 1000 10 0 0 0 0 0 0 2000 20 0 0 0 0 0 0\n')
  assert.deepEqual(net.get('enp6s0'), { rx: 1000, tx: 2000 })
  assert.deepEqual(parseMemoryStat('anon 572000000\nfile 788000000\nkernel 1000\nshmem 3000\n'), { anon: 572000000, file: 788000000, shmem: 3000 })
  assert.equal(parsePressure('some avg10=18.25 avg60=3.00 avg300=0.50 total=1\nfull avg10=1.00 avg60=0 avg300=0 total=0\n'), 18.25)
  assert.equal(parsePressure(''), null)
  assert.equal(parseLimit('max\n'), null)
  assert.equal(parseLimit('25769803776\n'), 25769803776)
  const mounts = '/dev/md3 / ext4 rw 0 0\n/dev/md2 /boot ext4 rw 0 0\n/dev/sdb1 /mnt/my\\040disk ext4 rw 0 0\n'
  assert.equal(mountPoint(mounts, '/home/me/.local/share/sillage'), '/')
  assert.equal(mountPoint(mounts, '/mnt/my disk/data'), '/mnt/my disk')
  assert.equal(mountPoint(mounts, '/bootstrap'), '/', 'a prefix must end at a path separator')
  assert.equal(diskMargin(100 * 1024 ** 3), 10 * 1024 ** 3)
  assert.equal(diskMargin(1000 * 1024 ** 3), 50 * 1024 ** 3)
})

test('disk usage lines and data directory places', () => {
  assert.deepEqual(parseDu('1024\t/home/me/projects\n2048\t/home/me/a b\ndu: cannot read\n'), [
    { bytes: 1024, path: '/home/me/projects' }, { bytes: 2048, path: '/home/me/a b' },
  ])
  assert.equal(sillagePlace('sillage.db'), 'database')
  assert.equal(sillagePlace('sillage.db-wal'), 'database')
  assert.equal(sillagePlace('codex-accounts'), 'accounts')
  assert.equal(sillagePlace('app'), 'releases')
  assert.equal(sillagePlace('logs'), 'other')
})

const process_ = (overrides: Partial<ServiceProcess>): ServiceProcess => ({
  id: 'boot:1:1', kind: 'launcher', pid: 1, name: 'claude', command: null, parentPid: 0, parentName: null, launcherPid: null,
  stopsWithSillage: true, cwd: null, ports: [], startedAt: 0, memoryBytes: 0, cpuSeconds: 0, processCount: 1, processes: [],
  members: [], origin: null, cliTaskId: null, ...overrides,
})

test('processes fold by conversation, terminal or alone; Docker reads as one', () => {
  assert.deepEqual(consumerKey(process_({ origin: { projectId: 'p', conversationId: 'c' } })), { key: 'conversation:c', kind: 'session' })
  assert.deepEqual(consumerKey(process_({ kind: 'command', pid: 9, launcherPid: 4, origin: { projectId: 'p', conversationId: null } })), { key: 'terminal:4', kind: 'terminal' })
  assert.deepEqual(consumerKey(process_({ id: 'x', kind: 'detached' })), { key: 'process:x', kind: 'other' })
  assert.equal(otherName('/system.slice/docker-5b7eca8af4e8.scope').key, 'other:docker')
  assert.equal(otherName('/system.slice/containerd.service').name, 'Docker')
  assert.deepEqual(otherName('/system.slice/caddy.service'), { key: 'other:/system.slice/caddy.service', name: 'caddy' })
})

const consumer = (overrides: Partial<RawConsumer>): RawConsumer => ({
  key: 'k', kind: 'session', processIds: [], appId: null, conversationId: null, name: 'claude', detail: 'claude', commands: 0,
  memory: 100, cache: null, cpuPercent: 1, processes: 1, ports: [], history: [1], ...overrides,
})

test('each account sees what Services shows it; the rest folds into one line', () => {
  const raw = [
    consumer({ key: 'sillage', kind: 'sillage', name: 'Sillage' }),
    consumer({ key: 'conversation:mine', processIds: ['p1', 'p2'], conversationId: 'mine', memory: 300 }),
    consumer({ key: 'conversation:theirs', processIds: ['p3'], conversationId: 'theirs', memory: 500, cpuPercent: 4 }),
    consumer({ key: 'app:web', kind: 'app', appId: 'web#1', name: 'web' }),
    consumer({ key: 'other:docker', kind: 'other', name: 'Docker', memory: 700, cpuPercent: 2 }),
  ]
  const seen = { id: 'p2', projectId: 'project', projectName: 'Project', conversationId: 'mine', conversationTitle: 'My session' } as ServiceDto
  const app = { id: 'web#1', projectId: 'project', projectName: 'Project', conversationId: null } as ServiceAppDto
  const member = visibleConsumers(raw, { processes: [seen], apps: [app], agents: new Map([['mine', 'codex']]), isAdmin: false })
  assert.deepEqual(member.consumers.map((entry) => entry.id), ['sillage', 'conversation:mine', 'app:web'])
  const session = member.consumers[1]!
  assert.equal(session.name, 'My session')
  assert.equal(session.agent, 'codex')
  assert.equal(session.projectName, 'Project')
  assert.deepEqual(member.rest, { count: 2, memory: 1200, cpuPercent: 6 })

  const admin = visibleConsumers(raw, { processes: [seen], apps: [app], agents: new Map(), isAdmin: true })
  assert.ok(admin.consumers.some((entry) => entry.id === 'other:docker'), 'administrators see services outside Sillage')
  // Another user's private project stays hidden from administrators too, as in Services.
  assert.deepEqual(admin.rest, { count: 1, memory: 500, cpuPercent: 4 })
})

test('API: a session appears with its title for its owner, folded for others; disk is for administrators', { skip: process.platform !== 'linux' }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-resources-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  for (const id of ['owner', 'other', 'admin']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', isAdmin: id === 'admin', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'Private', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  db.insert(conversations).values({ id: 'conversation', projectId: 'project', userId: 'owner', title: 'Busy session', agent: 'claude', config: '{}', status: 'idle', createdAt: 1, updatedAt: 1 }).run()

  // A CLI-like child of this process (the test plays the daemon) running a busy command.
  const origins = processOrigins(dir)
  const child = spawn(process.execPath, ['-e', `
    const { spawn } = require('node:child_process')
    spawn(process.execPath, ['-e', 'const end = Date.now() + 20000; while (Date.now() < end) {}'], { stdio: 'ignore' })
    setInterval(() => {}, 1000)
  `], { env: { ...process.env, ...origins.environment('project', 'conversation') }, stdio: 'ignore' })
  t.after(() => { child.kill('SIGKILL') })
  await once(child, 'spawn')

  const app = Fastify()
  app.addHook('preHandler', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-test-user']))).get()
  })
  registerErrorHandler(app)
  const lifecycle = new LifecycleRegistry(app.log)
  registerResourceRoutes(app, { db, config: { paths: { data: dir } } as Config } as Parameters<typeof registerResourceRoutes>[1], lifecycle)
  t.after(async () => { await app.close(); await lifecycle.stop() })
  const read = async (user: string) => (await app.inject({ method: 'GET', url: '/api/resources', headers: { 'x-test-user': user } })).json<ResourcesDto>()

  let mine: ResourcesDto['consumers'] = null
  for (let attempt = 0; attempt < 30; attempt++) {
    const sample = await read('owner')
    mine = sample.consumers
    if (mine?.find((entry) => entry.conversationId === 'conversation' && entry.commands > 0 && entry.cpuPercent > 0)) break
    await delay(500)
  }
  const session = mine?.find((entry) => entry.conversationId === 'conversation')
  assert.ok(session, 'the session is listed for its owner')
  assert.equal(session.name, 'Busy session')
  assert.equal(session.agent, 'claude')
  assert.ok(session.memory > 0 && session.processes >= 2)
  assert.ok(session.cpuPercent > 0, 'a busy command shows processor use')

  const theirs = await read('other')
  assert.ok(theirs.consumers && !theirs.consumers.some((entry) => entry.conversationId === 'conversation'))
  assert.ok(theirs.rest && theirs.rest.count >= 1)
  assert.ok(theirs.cpu.cores.length > 0 && theirs.memory.total > 0 && theirs.disk && theirs.disk.total > 0)
  assert.equal(theirs.canInspectDisk, false)

  assert.equal((await app.inject({ method: 'GET', url: '/api/resources/disk', headers: { 'x-test-user': 'owner' } })).statusCode, 403)
  const idle = await app.inject({ method: 'GET', url: '/api/resources/disk', headers: { 'x-test-user': 'admin' } })
  assert.equal(idle.json<DiskUsageDto>().state, 'idle')
})
