import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ResourcesDto, ServiceAppDto, ServiceDto } from '@sillage/protocol'
import './helpers/storage'

// The status socket, reached through the features hook, registers page listeners when it loads.
Object.assign(globalThis, {
  window: Object.assign(new EventTarget(), { setTimeout, clearTimeout, setInterval, clearInterval }),
  document: Object.assign(new EventTarget(), { visibilityState: 'hidden' }),
})
const { groupServices, runningFor, sortApps } = await import('../src/lib/services')
const { envelopeTone, isHeavy, memorySize, percent, resourceAlerts } = await import('../src/lib/resources')
const { markAt, stepAlong } = await import('../src/lib/reading')
const { keepOrder } = await import('../src/lib/steady-order')
const { DESK_TABS, SUPERVISION_TABS } = await import('../src/lib/supervision')

const GB = 1024 ** 3
const service = (pid: number, over: Partial<ServiceDto> = {}) => ({ pid, kind: 'command', launcherPid: null, ...over }) as ServiceDto

test('commands and helpers stand under what started them, and follow it when the page is filtered', () => {
  const services = [
    service(1, { kind: 'launcher' }), service(2, { launcherPid: 1 }), service(3, { kind: 'helper', launcherPid: 1 }),
    service(4, { kind: 'launcher' }), service(5, { launcherPid: 4 }),
    // Its launcher is another account's: it is shown alone, not lost.
    service(6, { launcherPid: 99 }), service(7, { kind: 'detached' }),
  ]
  const all = groupServices(services, () => true)
  assert.deepEqual(all.launchers.map(({ pid }) => pid), [1, 4])
  assert.deepEqual(all.commandsOf(services[0]!).map(({ pid }) => pid), [2])
  assert.deepEqual(all.helpersOf(services[0]!).map(({ pid }) => pid), [3])
  assert.deepEqual(all.stray.map(({ pid }) => pid), [6])
  assert.deepEqual(all.detached.map(({ pid }) => pid), [7])
  const none = groupServices(services, ({ pid }) => pid === 5)
  assert.deepEqual([none.launchers, none.stray, none.detached].flat(), [])
})

test('a failed app comes first, a stopped one last, each by its name', () => {
  const app = (unit: string, state: string) => ({ unit, state }) as ServiceAppDto
  const units = sortApps([app('sillage-app-b.service', 'active'), app('sillage-app-a.service', 'inactive'), app('sillage-app-c.service', 'failed'), app('sillage-app-a2.service', 'activating')]).map(({ unit }) => unit)
  assert.deepEqual(units, ['sillage-app-c.service', 'sillage-app-a2.service', 'sillage-app-b.service', 'sillage-app-a.service'])
})

test('how long something has run is said in one unit', () => {
  const minute = 60_000
  assert.equal(runningFor(-5, 'en'), '0m')
  assert.equal(runningFor(59.9 * minute, 'en'), '59m')
  assert.equal(runningFor(60 * minute, 'en'), '1h')
  assert.match(runningFor(23.9 * 60 * minute, 'fr'), /^23\sh$/)
  assert.equal(runningFor(49 * 60 * minute, 'en'), '2d')
  assert.match(runningFor(49 * 60 * minute, 'fr'), /^2\sj$/)
})

test('live figures keep their width: a decimal for gigabytes even at zero, none in a limit', () => {
  const plain = (text: string) => text.replace(/\s/g, ' ')
  assert.match(plain(memorySize(412.4 * 1024 ** 2)), /^412 (MB|Mo)$/)
  assert.match(plain(memorySize(999.9 * 1024 ** 2)), /^1[.,]0 (GB|Go)$/)
  assert.match(plain(memorySize(6 * GB)), /^6[.,]0 (GB|Go)$/)
  assert.match(plain(memorySize(40 * GB, true)), /^40 (GB|Go)$/)
  assert.match(percent(4.25), /^4[.,]3 %$/)
  assert.equal(percent(42.4), '42 %')
  assert.equal(percent(4.25, 0), '4 %')
})

test('what needs a look is counted: the disk, the memory of Sillage, the room left to sessions', () => {
  const machine = (over: Partial<ResourcesDto>) => ({ disk: { free: 90 * GB, margin: 25 * GB }, heap: { exhausted: null }, envelope: { held: 10 * GB, ceiling: 40 * GB }, ...over }) as ResourcesDto
  assert.equal(resourceAlerts(machine({})), 0)
  assert.equal(resourceAlerts(machine({ disk: null, envelope: null })), 0)
  assert.equal(resourceAlerts(machine({ disk: { free: 6 * GB, margin: 25 * GB } as ResourcesDto['disk'], heap: { exhausted: { at: 1, count: 2 } } as ResourcesDto['heap'] })), 2)
  assert.equal(envelopeTone({ held: 28 * GB, ceiling: 40 * GB } as ResourcesDto['envelope']), undefined)
  assert.equal(envelopeTone({ held: 29 * GB, ceiling: 40 * GB } as ResourcesDto['envelope']), 'caution')
  assert.equal(envelopeTone({ held: 35 * GB, ceiling: 40 * GB } as ResourcesDto['envelope']), 'critical')
  assert.ok(isHeavy({ memory: 5 * GB, cpuPercent: 0 }))
  assert.ok(!isHeavy({ memory: 4 * GB, cpuPercent: 20 }))
})

test('a chart is read by its nearest mark: points stand on the edges, bars between them', () => {
  assert.deepEqual([-0.2, 0, 0.12, 0.13, 1, 1.4].map((share) => markAt(share, 5, 'points')), [0, 0, 0, 1, 4, 4])
  assert.deepEqual([0, 0.19, 0.21, 0.99, 1].map((share) => markAt(share, 5, 'bars')), [0, 0, 1, 4, 4])
  assert.deepEqual(['ArrowRight', 'ArrowLeft', 'Home', 'End', 'a'].map((key) => stepAlong(key, null, 5)), [0, 4, 0, 4, null])
  assert.deepEqual([stepAlong('ArrowRight', 4, 5), stepAlong('ArrowLeft', 0, 5), stepAlong('ArrowLeft', 3, 5), stepAlong('End', 1, 0)], [4, 0, 2, null])
})

test('a live list does not move under its reader: who left is gone, who came is last', () => {
  assert.deepEqual(keepOrder(['a', 'b', 'c'], ['c', 'd', 'a']), ['a', 'c', 'd'])
  assert.deepEqual(keepOrder([], ['b', 'a']), ['b', 'a'])
})

test('the page of larger screens has the same three tabs, in its own order', () => {
  assert.deepEqual([...DESK_TABS].sort(), [...SUPERVISION_TABS].sort())
})
