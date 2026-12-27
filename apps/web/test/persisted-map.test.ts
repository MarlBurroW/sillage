import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'
import { resetStorage } from './helpers/storage'
import { installTab, type FakeTab } from './helpers/tab'

const text = (stored: unknown) => typeof stored === 'string' ? stored : null
let tab: FakeTab
let loads = 0

beforeEach(() => {
  resetStorage()
  mock.timers.reset()
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_700_000_000_000 })
})

/** The app starts: a fresh copy of the module, over what the device kept. */
async function start() {
  tab = installTab()
  loads += 1
  return await import(`../src/lib/persisted-map.ts?load=${loads}`) as typeof import('../src/lib/persisted-map')
}

/** The phone takes the app away: nothing runs after the page is hidden. */
function close(): void {
  tab.visibility = 'hidden'
  tab.fireDocument('visibilitychange')
}

test('a value survives the phone closing the app right after it was typed', async () => {
  const first = await start()
  first.openAccount('ada')
  first.persistedMap('drafts', { maxEntries: 10, validate: text }).set('c1', 'half a sen')
  close()

  const second = await start()
  assert.equal(second.currentAccount(), 'ada', 'known before the server confirms the session')
  const drafts = second.persistedMap('drafts', { maxEntries: 10, validate: text })
  assert.equal(drafts.get('c1'), 'half a sen')
  assert.equal(drafts.restored('c1'), true)
  drafts.set('c1', 'half a sentence')
  assert.equal(drafts.restored('c1'), false)
})

test('each account has its own values, and signing out leaves none of them', async () => {
  const app = await start()
  const drafts = app.persistedMap('drafts', { maxEntries: 10, validate: text })
  app.openAccount('ada')
  drafts.set('c1', 'from Ada')
  app.openAccount('bob')
  assert.equal(drafts.get('c1'), undefined)
  drafts.set('c1', 'from Bob')
  app.openAccount('ada')
  assert.equal(drafts.get('c1'), 'from Ada')
  app.forgetAccount()
  assert.equal(drafts.get('c1'), undefined)
  assert.deepEqual(Object.keys(await dump()), ['sillage.kept:drafts:bob'], 'only Ada signed out')
})

test('two tabs keep both their values', async () => {
  const here = await start()
  here.openAccount('ada')
  const mine = here.persistedMap('drafts', { maxEntries: 10, validate: text })
  const there = await start()
  const theirs = there.persistedMap('drafts', { maxEntries: 10, validate: text })
  mine.set('c1', 'one')
  theirs.set('c2', 'two')
  mock.timers.tick(400)
  const { persistedMap } = await start()
  const both = persistedMap('drafts', { maxEntries: 10, validate: text })
  assert.deepEqual([both.get('c1'), both.get('c2')], ['one', 'two'])
})

test('old, unreadable and surplus values are dropped, the least recent first', async () => {
  const app = await start()
  app.openAccount('ada')
  const positions = app.persistedMap('reading', { maxEntries: 2, maxAge: 60_000, validate: text })
  for (const key of ['c1', 'c2', 'c3']) positions.set(key, key)
  assert.deepEqual(positions.keys(), ['c2', 'c3'])
  close()

  const strict = (await start()).persistedMap('reading', { maxEntries: 2, maxAge: 60_000, validate: (stored) => stored === 'c3' ? 'c3' : null })
  assert.deepEqual(strict.keys(), ['c3'], 'a shape this build does not know is not a value')
  mock.timers.tick(61_000)
  const later = (await start()).persistedMap('reading', { maxEntries: 2, maxAge: 60_000, validate: text })
  assert.deepEqual(later.keys(), [])
})

test('refused storage costs the persistence, not the value', async () => {
  const app = await start()
  app.openAccount('ada')
  const drafts = app.persistedMap('drafts', { maxEntries: 10, validate: text })
  const { setItem } = localStorage
  localStorage.setItem = () => { throw new Error('QuotaExceededError') }
  try {
    drafts.set('c1', 'kept in the page')
    mock.timers.tick(400)
    assert.equal(drafts.get('c1'), 'kept in the page')
  } finally {
    localStorage.setItem = setItem
  }
})

async function dump(): Promise<Record<string, string>> {
  const found: Record<string, string> = {}
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index)!
    found[key] = localStorage.getItem(key)!
  }
  return found
}
