import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'

/** The few parts of a browser `lazy-reload` touches. */
const stored = new Map<string, string>()
const page = new EventTarget()
let reloads = 0
const styles: string[] = []
let server: 'up' | 'unreachable' | 'restarting' = 'up'

Object.assign(globalThis, {
  window: Object.assign(page, { location: { reload: () => { reloads += 1 } } }),
  sessionStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) },
  document: {
    createElement: () => ({ remove() {} }),
    head: { append: (link: { href: string; onload: () => void; onerror: () => void }) => {
      styles.push(link.href)
      queueMicrotask(server === 'up' ? link.onload : link.onerror)
    } },
  },
  fetch: async () => {
    if (server === 'unreachable') throw new TypeError('Failed to fetch')
    return new Response('{}', { status: server === 'up' ? 200 : 502 })
  },
})

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const missing = async (message = 'Failed to fetch dynamically imported module') => {
  const payload = new TypeError(message)
  page.dispatchEvent(Object.assign(new Event('vite:preloadError', { cancelable: true }), { payload }))
  throw payload
}

let fresh = 0
/** A page just loaded: the module keeps whether it is leaving. */
const load = () => import(`../src/lib/lazy-reload.ts?page=${++fresh}`) as Promise<typeof import('../src/lib/lazy-reload')>

beforeEach(() => { stored.clear(); reloads = 0; server = 'up' })
afterEach(() => { server = 'up' })

test('a chunk the server no longer has reloads the page once, then goes to the boundary', async () => {
  const first = await load()
  let settled = false
  void first.loadOrReload(missing).finally(() => { settled = true })
  await settle()
  assert.equal(reloads, 1)
  assert.equal(settled, false, 'the fallback stays while the page goes away')
  const second = await load()
  await assert.rejects(second.loadOrReload(missing))
  assert.equal(reloads, 1)
})

test('out of reach, an opened page waits for the network and then shows', async () => {
  const { loadOrReload } = await load()
  server = 'unreachable'
  let there = false
  const opened = loadOrReload(async () => there ? 'the page' : missing())
  await settle()
  server = 'restarting'
  page.dispatchEvent(new Event('online'))
  await settle()
  there = true
  server = 'up'
  page.dispatchEvent(new Event('online'))
  assert.equal(await opened, 'the page')
  assert.equal(reloads, 0)
})

test('a chunk missed while the network flickers is asked for again before reloading', async () => {
  const { loadOrReload } = await load()
  let tries = 0
  assert.equal(await loadOrReload(async () => ++tries === 1 ? missing() : 'the page'), 'the page')
  assert.equal(reloads, 0)
})

test('a page fetched before anyone asked for it never reloads the one being read', async () => {
  const { loadAhead, reloadOnPreloadError } = await load()
  reloadOnPreloadError()
  assert.equal(await loadAhead(missing), false)
  server = 'unreachable'
  assert.equal(await loadAhead(missing), false)
  await missing().catch(() => {})
  await settle()
  assert.equal(reloads, 0, 'nor any other import without a network')
  server = 'up'
  await missing().catch(() => {})
  await settle()
  assert.equal(reloads, 1)
})

test('the styles that did not come are asked for again with their page', async () => {
  const { loadAhead, loadOrReload, reloadOnPreloadError } = await load()
  reloadOnPreloadError()
  server = 'unreachable'
  await loadAhead(() => missing('Unable to preload CSS for /assets/SidePanel.css'))
  server = 'up'
  assert.equal(await loadOrReload(async () => 'the page'), 'the page')
  assert.equal(await loadOrReload(async () => 'another'), 'another')
  assert.deepEqual(styles, ['/assets/SidePanel.css'])
  assert.equal(reloads, 0)
})
