import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BenchmarkDto } from '@sillage/protocol'
import './helpers/storage'
import { installTab } from './helpers/tab'

// These modules reach the socket client, which listens to the tab as it loads.
installTab()
const { activitySectionIds, announceWall, showOverWall } = await import('../src/lib/activity')
const { runLabel } = await import('../src/lib/benchmarks')

const session = (id: string) => ({ conversation: { id } })
const followed = {
  cutSessions: [{ conversationId: 'cut' }],
  decisions: [{ conversationId: 'asked' }],
  waitingRuns: [{ run: { conversationId: 'measured' } }],
  awaiting: [session('blocked'), session('asked')],
  running: [session('working'), session('asked')],
  unread: [session('read-me')],
  favorites: [{ id: 'kept' }],
} as unknown as Parameters<typeof activitySectionIds>[0]

test('the wall follows the list: cut sessions, decisions, benchmark runs, then sessions, each once', () => {
  assert.deepEqual(activitySectionIds(followed, 'awaiting'), ['cut', 'asked', 'measured', 'blocked'])
  assert.deepEqual(activitySectionIds(followed, null), ['cut', 'asked', 'measured', 'blocked', 'working'])
  assert.deepEqual(activitySectionIds(followed, 'running'), ['working', 'asked'])
  assert.deepEqual(activitySectionIds(followed, 'unread'), ['read-me'])
  assert.deepEqual(activitySectionIds(followed, 'favorites'), ['kept'])
})

test('a session of the list opens on the wall on screen, by the address where there is none', () => {
  const shown: string[] = []
  const went: unknown[] = []
  const navigate = ((to: unknown) => { went.push(to) }) as Parameters<typeof showOverWall>[1]
  const first = announceWall(null, (id) => shown.push(`first ${id}`))
  showOverWall('s1', navigate)
  // Another wall takes over before the first has left, as when one opens for the other: its leaving changes nothing.
  const second = announceWall('s1', (id) => shown.push(`second ${id}`))
  first()
  showOverWall('s2', navigate)
  assert.deepEqual([shown, went], [['first s1', 'second s2'], []])
  second()
  Object.assign(window, { history: { state: null }, location: { pathname: '/wall', search: '' } })
  showOverWall('s3', navigate)
  assert.deepEqual([shown.length, went], [2, ['/wall?tile=s3']])
})

test('a run is named by its configuration, and by its number where there are several', () => {
  const benchmark = { variants: [{ id: 'v1', label: 'Opus' }], repetitions: 1 } as unknown as BenchmarkDto
  assert.equal(runLabel({ benchmark, run: { variantId: 'v1', repetition: 1 } }), 'Opus')
  assert.equal(runLabel({ benchmark: { ...benchmark, repetitions: 3 }, run: { variantId: 'v1', repetition: 2 } }), 'Opus · 2')
  assert.equal(runLabel({ benchmark, run: { variantId: 'gone', repetition: 1 } }), 'gone')
})
