import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { alreadyShown, pathInside } from '../src/lib/open-outside'

test('only an address of the app opens inside it', () => {
  const origin = 'https://sillage.test'
  assert.equal(pathInside('/p/a/c/b?x=1', origin), '/p/a/c/b?x=1')
  assert.equal(pathInside('https://sillage.test/decisions?open=1', origin), '/decisions?open=1')
  assert.equal(pathInside('https://elsewhere.test/p/a', origin), null)
  assert.equal(pathInside('//elsewhere.test/p/a', origin), null)
  assert.equal(pathInside(undefined, origin), null)
})

test('a page already on screen is left as it is', () => {
  const at = (pathname: string, search = '') => ({ pathname, search, hash: '' })
  assert.equal(alreadyShown('/p/a/c/b', at('/p/a/c/b', '?panel=git')), true)
  assert.equal(alreadyShown('/decisions?open=2', at('/decisions', '?open=1')), false)
  assert.equal(alreadyShown('/p/a/c/b', at('/p/a/c/other')), false)
})

type Client = { url: string; focused: boolean; visibilityState: string; focus: () => Promise<Client>; navigate: (url: string) => Promise<void>; postMessage: (message: { url: string }, ports: MessagePort[]) => void }

/** The worker's own script, with the windows the system would list. */
function worker(windows: Client[], patience?: number) {
  const listeners = new Map<string, (event: unknown) => void>()
  const opened: string[] = []
  const badges: (number | null)[] = []
  const self = {
    navigator: { language: 'fr', setAppBadge: async (count: number) => { badges.push(count) }, clearAppBadge: async () => { badges.push(null) } },
    location: { origin: 'https://sillage.test' },
    registration: { showNotification: async () => {} },
    clients: { matchAll: async () => windows, openWindow: async (url: string) => { opened.push(url) } },
    addEventListener: (type: string, listener: (event: unknown) => void) => { listeners.set(type, listener) },
  }
  // How long it waits for an answer is not the subject: what follows is.
  runInNewContext(readFileSync(new URL('../public/push-sw.js', import.meta.url), 'utf8'), {
    self, URL, MessageChannel, Promise, clearTimeout, setTimeout: (run: () => void, ms: number) => setTimeout(run, patience ?? ms),
  })
  const send = async (type: string, event: object) => {
    const waits: Promise<unknown>[] = []
    listeners.get(type)!({ ...event, waitUntil: (promise: Promise<unknown>) => { waits.push(promise) } })
    await Promise.all(waits)
  }
  return {
    opened, badges,
    tap: (url: string) => send('notificationclick', { action: '', notification: { close: () => {}, data: { url } } }),
    push: (payload: object) => send('push', { data: { json: () => payload } }),
  }
}

function client(name: string, { answers = true, focused = false, origin = 'https://sillage.test' } = {}) {
  const seen: string[] = []
  const self: Client = {
    url: `${origin}/${name}`, focused, visibilityState: focused ? 'visible' : 'hidden',
    focus: async () => { seen.push('focus'); return self },
    navigate: async (url) => { seen.push(`load ${url}`) },
    postMessage: ({ url }, [port]) => { seen.push(`ask ${url}`); if (answers) port!.postMessage(true); port!.close() },
  }
  return { self, seen }
}

test('a tapped notification goes to the running app, the one in front first, without loading it again', async () => {
  const back = client('back')
  const front = client('front', { focused: true })
  const other = client('other', { origin: 'https://elsewhere.test', focused: true })
  const sw = worker([other.self, back.self, front.self])
  await sw.tap('/p/a/c/b')
  assert.deepEqual(front.seen, ['focus', 'ask /p/a/c/b'])
  assert.deepEqual([back.seen, other.seen, sw.opened], [[], [], []])
})

test('an app that does not answer loads the page, and none at all opens a window', async () => {
  const stuck = client('login', { answers: false })
  await worker([stuck.self], 30).tap('/p/a/c/b')
  assert.deepEqual(stuck.seen, ['focus', 'ask /p/a/c/b', 'load /p/a/c/b'])
  const closed = worker([])
  await closed.tap('/p/a/c/b')
  assert.deepEqual(closed.opened, ['/p/a/c/b'])
})

test('each push sets the icon to what waits, and takes the number away at none', async () => {
  const sw = worker([])
  await sw.push({ title: 'x', body: 'y', url: '/', tag: 't', badge: 3 })
  await sw.push({ title: 'x', body: 'y', url: '/', tag: 't', badge: 0 })
  await sw.push({ title: 'x', body: 'y', url: '/', tag: 't' })
  assert.deepEqual(sw.badges, [3, null])
})
