import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createOverlayHistory } from '../src/lib/overlay-history'

/**
 * A browser's session history and, over it, what React Router's BrowserRouter does with one: `idx`
 * in the state, a render on each `popstate` it hears. Steps are asynchronous, as in a browser.
 */
function browser({ reload }: { reload?: { entries: { state: unknown; url: string }[]; index: number } } = {}) {
  const entries = reload?.entries ?? [{ state: null as unknown, url: '/home' }]
  let index = reload?.index ?? 0
  let active = true
  let overlays: ReturnType<typeof createOverlayHistory>
  const page = { url: entries[index]!.url, renders: 0 }
  const native = {
    get state() { return entries[index]!.state },
    pushState(state: unknown, _title: string, url?: string | URL | null) {
      entries.splice(index + 1, Infinity, { state: structuredClone(state), url: String(url ?? entries[index]!.url) })
      index += 1
    },
    replaceState(state: unknown, _title: string, url?: string | URL | null) {
      entries[index] = { state: structuredClone(state), url: String(url ?? entries[index]!.url) }
    },
    go(delta: number) {
      setTimeout(() => {
        if (!entries[index + delta]) return
        index += delta
        let stopped = false
        overlays.onPop({ stopImmediatePropagation: () => { stopped = true } })
        if (stopped) return
        page.url = entries[index]!.url
        page.renders += 1
      }, 5)
    },
  }
  overlays = createOverlayHistory({ history: native, href: () => entries[index]!.url, touched: () => active })
  const idx = () => (native.state as { idx?: number } | null)?.idx
  if (idx() === undefined) overlays.replacePage({ idx: 0 }, '')
  return {
    page,
    entries,
    index: () => index,
    url: () => entries[index]!.url,
    open: overlays.open,
    closeAll: overlays.closeAll,
    stay: overlays.stay,
    unloading: overlays.unloading,
    /** Opened by itself, not by a touch. */
    openAlone: (close: () => boolean | void) => { active = false; const closed = overlays.open(close); active = true; return closed },
    navigate(url: string) { overlays.pushPage({ idx: idx()! + 1 }, '', url); page.url = url },
    replace(url: string) { overlays.replacePage({ idx: idx() }, '', url); page.url = url },
    back: async () => { native.go(-1); await settled() },
    forward: async () => { native.go(1); await settled() },
  }
}
const settled = () => delay(140)

/** A layer as a component holds it: `close` is what Back calls, `dismiss` its own button. */
function layer(b: ReturnType<typeof browser>, open = b.open) {
  const self = { open: true, asks: false, dismiss: () => { self.open = false; closed() } }
  const closed = open(() => {
    if (self.asks) return false
    self.dismiss()
  })
  return self
}

test('Back closes the layer and stays on the page', async () => {
  const b = browser()
  b.navigate('/a')
  const sheet = layer(b)
  await b.back()
  assert.equal(sheet.open, false)
  assert.deepEqual([b.page.url, b.url(), b.page.renders], ['/a', '/a', 0])
  await b.back()
  assert.equal(b.page.url, '/home')
})

test('closing by a button takes the entry back: the next Back leaves the page', async () => {
  const b = browser()
  b.navigate('/a')
  layer(b).dismiss()
  await settled()
  assert.equal(b.index(), 1)
  assert.equal(b.page.renders, 0)
  await b.back()
  assert.equal(b.page.url, '/home')
})

test('Back closes nested layers one at a time', async () => {
  const b = browser()
  b.navigate('/a')
  const sheet = layer(b)
  const question = layer(b)
  await b.back()
  assert.deepEqual([sheet.open, question.open], [true, false])
  await b.back()
  assert.deepEqual([sheet.open, b.page.url], [false, '/a'])
  await b.back()
  assert.equal(b.page.url, '/home')
})

test('a link followed from a layer takes its entry: one Back returns to the page', async () => {
  const b = browser()
  b.navigate('/a')
  const drawer = layer(b)
  b.navigate('/b')
  drawer.dismiss()
  await settled()
  assert.deepEqual([b.page.url, b.url(), b.entries.length], ['/b', '/b', 3])
  await b.back()
  assert.equal(b.page.url, '/a')
  await b.back()
  assert.equal(b.page.url, '/home')
})

test('a link followed while the browser is taking the entry back is not lost', async () => {
  const b = browser()
  b.navigate('/a')
  layer(b).dismiss()
  // The entry goes back after a beat; the page changes just as the browser has been asked to.
  await delay(61)
  b.navigate('/b')
  await settled()
  assert.deepEqual([b.page.url, b.url()], ['/b', '/b'])
  await b.back()
  assert.equal(b.page.url, '/a')
})

test('a link followed from nested layers leaves no dead step behind', async () => {
  const b = browser()
  b.navigate('/a')
  const sheet = layer(b)
  const inner = layer(b)
  b.navigate('/b')
  inner.dismiss()
  sheet.dismiss()
  await settled()
  await b.back()
  assert.equal(b.page.url, '/a')
  await b.forward()
  assert.deepEqual([b.page.url, b.url()], ['/b', '/b'])
  await b.back()
  await b.back()
  assert.equal(b.page.url, '/home')
})

test('a layer opened by another takes over its entry', async () => {
  const b = browser()
  b.navigate('/a')
  layer(b).dismiss()
  const dialog = layer(b)
  await settled()
  assert.equal(b.entries.length, 3)
  await b.back()
  assert.deepEqual([dialog.open, b.page.url], [false, '/a'])
  await b.back()
  assert.equal(b.page.url, '/home')
})

test('a layer opened while the entry of the last one goes still answers Back', async () => {
  const b = browser()
  b.navigate('/a')
  layer(b).dismiss()
  await delay(61)
  const dialog = layer(b)
  await settled()
  await b.back()
  assert.deepEqual([dialog.open, b.page.url], [false, '/a'])
  await b.back()
  assert.equal(b.page.url, '/home')
})

test('a layer that opened by itself closes on Back, and the page stays', async () => {
  const b = browser()
  b.navigate('/a')
  const decision = layer(b, b.openAlone)
  await b.back()
  assert.deepEqual([decision.open, b.page.url, b.url(), b.page.renders], [false, '/a', '/a', 0])
  await b.back()
  assert.equal(b.page.url, '/home')
})

test('a layer that asks before closing keeps its entry', async () => {
  const b = browser()
  b.navigate('/a')
  const form = layer(b)
  form.asks = true
  await b.back()
  const question = layer(b, b.openAlone)
  assert.deepEqual([form.open, b.url(), b.index()], [true, '/a', 2])
  await b.back()
  assert.deepEqual([form.open, question.open], [true, false])
  form.asks = false
  await b.back()
  assert.deepEqual([form.open, b.page.url, b.index()], [false, '/a', 1])
})

test('an address changed under an open layer stays the address of the page', async () => {
  for (const how of ['button', 'back'] as const) {
    const b = browser()
    b.navigate('/a')
    const sheet = layer(b)
    b.replace('/a?tab=2')
    if (how === 'button') sheet.dismiss()
    else await b.back()
    await settled()
    assert.deepEqual([sheet.open, b.page.url, b.url(), b.index()], [false, '/a?tab=2', '/a?tab=2', 1], how)
  }
})

test('Forward does not bring back a closed layer', async () => {
  const b = browser()
  b.navigate('/a')
  layer(b)
  await b.back()
  await b.forward()
  assert.deepEqual([b.page.url, b.index(), b.page.renders], ['/a', 1, 0])
})

test('reloaded with a layer open, the page keeps one entry in the way of Back', async () => {
  const first = browser()
  first.navigate('/a')
  layer(first)
  first.replace('/a?q=1')
  const b = browser({ reload: { entries: first.entries, index: first.index() } })
  await settled()
  assert.deepEqual([b.index(), b.url()], [1, '/a?q=1'])
  await b.back()
  assert.equal(b.page.url, '/home')
})

test('a card in the address: Back closes it, whatever was picked from it, and leaves the address clean', async () => {
  const b = browser()
  b.navigate('/board')
  b.replace('/board?carte=1')
  let open = true
  b.open(() => { open = false; b.replace('/board') })
  // Another card opened from the first one's links.
  b.replace('/board?carte=2')
  await b.back()
  await settled()
  assert.deepEqual([open, b.page.url, b.url(), b.index()], [false, '/board', '/board', 1])
})

test('a layer of the page closes when the page changes, not when its address does', async () => {
  const b = browser()
  b.navigate('/a')
  let closed = 0
  b.open(() => { closed += 1 }, { ofPage: true })
  b.replace('/a?tab=2')
  assert.equal(closed, 0)
  b.navigate('/b')
  assert.equal(closed, 1)
  await b.back()
  assert.equal(b.page.url, '/a?tab=2')
})

test('a page asked for from outside closes the layers, and waits for the one that asks first', async () => {
  const b = browser()
  b.navigate('/a')
  const lists = layer(b)
  const card = layer(b)
  let opened = 0
  const open = () => { opened += 1; b.replace('/b') }
  card.asks = true
  b.closeAll(open)
  assert.deepEqual([opened, card.open, lists.open], [0, true, true], 'Typed text is asked about before anything moves')
  card.asks = false
  card.dismiss()
  assert.deepEqual([opened, lists.open], [1, false])
  await settled()
  assert.deepEqual([b.page.url, b.url(), b.index()], ['/b', '/b', 1])
  await b.back()
  assert.equal(b.page.url, '/home')
})

test('a mouse goes Back over a window that asks: it asks first, and leaves with its answer', async () => {
  const b = browser()
  b.navigate('/a')
  const typed = { is: true }
  const open = () => {
    const self = { open: true, asked: 0, leave: () => { self.open = false; closed() } }
    const closed = b.open(() => { self.asked += 1; return false }, { back: false, asks: () => typed.is })
    return self
  }
  const window = open()
  await b.back()
  assert.deepEqual([window.asked, b.page.url, b.url(), b.page.renders], [1, '/a', '/a', 0], 'the page stays, address included')
  window.leave()
  await settled()
  assert.deepEqual([b.page.url, b.url()], ['/home', '/home'], 'what was typed is given up: Back goes on')

  await b.forward()
  const kept = open()
  await b.back()
  b.stay()
  kept.leave()
  await settled()
  assert.equal(b.page.url, '/a', 'one went on typing, then saved: the page stays')

  typed.is = false
  const empty = open()
  await b.back()
  assert.deepEqual([empty.asked, b.page.url], [0, '/home'], 'nothing to lose, nothing to ask')
})

test('a page that reloads right after a layer closed is not called back', async () => {
  const b = browser()
  const sheet = layer(b)
  sheet.dismiss()
  b.unloading()
  await settled()
  assert.equal(b.index(), 1, 'no step over the reload')
  // Loaded again on the entry left behind: it goes back to the page's own.
  const again = browser({ reload: { entries: b.entries, index: b.index() } })
  await settled()
  assert.equal(again.index(), 0)
  assert.equal(again.url(), '/home')
})
