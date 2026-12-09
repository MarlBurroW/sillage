import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { openDatabase, runMigrations, users } from '@sillage/db'
import { heapFlagMb, heapRaise, ServerHeap, takeHeapReport, type HeapProcess } from '../src/instance/heap.js'
import type { OutgoingNotification } from '../src/notifications/dispatcher.js'

const DAY = 24 * 60 * 60 * 1000

function folder(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'sillage-heap-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'reports')
}

test('a process that fills its heap leaves a report the next start reads once', { timeout: 60_000 }, (t) => {
  const dir = folder(t)
  const died = spawnSync(process.execPath, ['--max-old-space-size=64', '--import', import.meta.resolve('tsx'), fileURLToPath(new URL('./fixtures/heap-exhaustion.mts', import.meta.url)), dir], { timeout: 50_000 })
  assert.notEqual(died.status, 0)
  if (process.platform !== 'win32') assert.equal(statSync(dir).mode & 0o077, 0, 'the report may hold the environment')
  const report = takeHeapReport(dir)
  assert.equal(report?.limitMb, 64)
  assert.ok(Math.abs(Date.now() - report.at) < 60_000)
  assert.deepEqual(readdirSync(dir), [])
  assert.equal(takeHeapReport(dir), null)
})

test('other fatal errors and cut reports say nothing, and do not stay either', (t) => {
  const dir = folder(t)
  mkdirSync(dir)
  for (const content of ['{"header":{"trigger":"FatalError"}}', '{"header":{"trig']) {
    writeFileSync(join(dir, 'fatal.json'), content)
    assert.equal(takeHeapReport(dir), null)
    assert.deepEqual(readdirSync(dir), [])
  }
})

test('each installation is told its own way to raise the limit', () => {
  const on = (patch: Partial<HeapProcess>) => heapRaise({
    channel: 'installer', execArgv: ['--max-old-space-size=1024'], env: {}, platform: 'linux', totalMemory: 64 * 1024 ** 3, ...patch,
  })
  assert.equal(heapFlagMb(['--max-old-space-size=256', '--max_old_space_size=512']), 512)
  assert.deepEqual(on({ env: { SILLAGE_HEAP_MB: '1024' } }), { how: 'systemd', toMb: 2048 })
  assert.deepEqual(on({ execArgv: ['--max-old-space-size=256'] }), { how: 'installer', toMb: 1024 }, 'a unit older than the variable')
  assert.deepEqual(on({ platform: 'darwin' }), { how: 'installer', toMb: 2048 })
  assert.deepEqual(on({ channel: 'docker' }), { how: 'docker', toMb: 2048 })
  assert.deepEqual(on({ channel: 'docker', env: { KUBERNETES_SERVICE_HOST: '10.0.0.1' } }), { how: 'helm', toMb: 2048 })
  assert.deepEqual(on({ channel: 'none' }), { how: 'command', toMb: 2048 })
  assert.equal(on({ channel: 'desktop', execArgv: [] }), null, 'Node chose the limit')
  assert.deepEqual(on({ env: { SILLAGE_HEAP_MB: '1024' }, totalMemory: 2 * 1024 ** 3 }), { how: 'systemd', toMb: 1536 })
  assert.equal(on({ totalMemory: 1024 ** 3 }), null, 'the machine has no more to give')
})

test('administrators hear of it once a day, and a higher limit settles it', async (t) => {
  const { db, sqlite } = openDatabase(':memory:')
  t.after(() => sqlite.close())
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  for (const [id, isAdmin] of [['admin', true], ['member', false]] as const) {
    db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', isAdmin, createdAt: 1 }).run()
  }
  const sent: { userId: string; notification: OutgoingNotification }[] = []
  let resolved = 0
  const notifications = {
    dispatch: async (userId: string, notification: OutgoingNotification) => { sent.push({ userId, notification }) },
    resolve: () => { resolved += 1 },
  }
  const heap = new ServerHeap(db, 'installer')
  const now = Date.now()
  for (const minute of [0, 1, 2]) await heap.started({ at: now + minute * 60_000, limitMb: 256 }, notifications, now + minute * 60_000)
  assert.deepEqual(sent.map((entry) => [entry.userId, entry.notification.toast]), [['admin', { kind: 'serverMemory', limitMb: 256 }]])
  assert.deepEqual(heap.dto(true).exhausted, { at: now + 120_000, count: 3 })
  assert.deepEqual([heap.dto(false).exhausted, heap.dto(false).raise], [null, null])
  await heap.started({ at: now + 2 * DAY, limitMb: 256 }, notifications, now + 2 * DAY)
  assert.equal(sent.length, 2)

  // This test's own process runs above 256 MB: the limit was raised.
  await heap.started(null, notifications, now + 2 * DAY)
  assert.equal(resolved, 1)
  assert.equal(heap.dto(true).exhausted, null)
})

test('under the same limit, it is forgotten after a quiet week', async (t) => {
  const { db, sqlite } = openDatabase(':memory:')
  t.after(() => sqlite.close())
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  const notifications = { dispatch: async () => undefined, resolve: () => undefined }
  const heap = new ServerHeap(db, 'installer')
  await heap.started({ at: 1, limitMb: 1_000_000 }, notifications, 1)
  await heap.started(null, notifications, DAY)
  assert.equal(heap.dto(true).exhausted?.count, 1)
  await heap.started(null, notifications, 8 * DAY)
  assert.equal(heap.dto(true).exhausted, null)
})
