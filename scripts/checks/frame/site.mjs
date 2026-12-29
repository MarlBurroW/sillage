import { setTimeout as delay } from 'node:timers/promises'
import { request } from 'playwright'
import { frameMeasures } from './measure.mjs'

/**
 * An instance as the check of the frame looks at it: contexts of the sizes and pointers the drawing
 * was made for, signed in, and pages that say when they have finished drawing themselves.
 */

/** Asked for as long as the page lives: they say nothing of its being ready. */
const LONG = /\/api\/(events|stream)|\/stream\b|\/ws\b/
const traffic = new WeakMap()

/** Runs in the page, before it: when it last changed. */
function watchChanges() {
  window.__changed = performance.now()
  new MutationObserver(() => { window.__changed = performance.now() }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
}

/** `browser` gives the one to open a context in, asked each time: it may have been replaced. */
export function openSite({ browser, base, login }) {
  // Once for all the contexts: the server refuses a door that is knocked at too often.
  const reader = request.newContext({ baseURL: base }).then(async (reader) => {
    const signed = await reader.post('/api/auth/login', { data: login })
    if (!signed.ok()) throw new Error(`Sign-in failed: ${signed.status()}`)
    return reader
  })
  /** `writes: false` answers every change with nothing: a page where anything can be pressed. */
  async function context({ width = 1512, height = 982, touch = false, still = true, folded = false, writes = true, theme } = {}) {
    const made = await (await browser()).newContext({
      baseURL: base, viewport: { width, height }, hasTouch: touch, locale: 'fr-FR', serviceWorkers: 'block', reducedMotion: still ? 'reduce' : 'no-preference',
      storageState: { cookies: (await (await reader).storageState()).cookies, origins: [] },
    })
    await made.addInitScript(([origin, folded, theme]) => {
      if (window !== window.top || location.origin !== origin) return
      localStorage.setItem('sillage.locale', 'fr')
      // Once per tab: what the check folds afterwards stays so through a reload.
      if (!sessionStorage.getItem('check.frame')) localStorage.setItem('sillage.sidebarHidden', folded ? '1' : '0')
      sessionStorage.setItem('check.frame', '1')
      // Opening Sillage goes back to the last place: here `/` is asked for its own page.
      if (location.pathname === '/') for (const key of Object.keys(localStorage)) if (key.startsWith('sillage.lastContext:')) localStorage.removeItem(key)
      // `?panel=git`: the page with its panel open on that tool, which has no address of its own.
      const panel = new URLSearchParams(location.search).get('panel')
      if (panel) sessionStorage.setItem('sillage.panel.tab', panel)
      if (panel || localStorage.getItem('check.panel')) localStorage.setItem('sillage.panelOpen', panel ? '1' : '0')
      localStorage.setItem('check.panel', panel ?? '')
      if (theme) localStorage.setItem('sillage.theme', theme)
    }, [new URL(base).origin, folded, theme])
    await made.addInitScript(watchChanges)
    await made.addInitScript(frameMeasures)
    if (!writes) await made.route('**/api/**', (route) => (route.request().method() === 'GET' ? route.fallback() : route.fulfill({ status: 204 })))
    made.on('page', (page) => {
      const open = new Set()
      let last = Date.now()
      const done = (request) => { if (open.delete(request)) last = Date.now() }
      page.on('request', (request) => { if (request.resourceType() !== 'eventsource' && !LONG.test(request.url())) open.add(request) })
      page.on('requestfinished', done)
      page.on('requestfailed', done)
      traffic.set(page, { quiet: () => (open.size ? 0 : Date.now() - last), forget: () => open.clear() })
    })
    return made
  }

  const get = async (path) => { const response = await (await reader).get(path); return response.ok() ? response.json() : null }
  const send = async (method, path, data) => {
    const response = await (await reader).fetch(path, { method, data })
    if (!response.ok()) throw new Error(`${method} ${path}: ${response.status()} ${await response.text()}`)
    return response.status() === 204 ? null : response.json()
  }
  return { base, context, get, send }
}

/** What stands in for something still to come: as long as one shows, the page is not itself yet. */
const COMING = '.desk-bones, .sg-thread-loading, [data-page-loading], [aria-busy=true]:not(button)'

/**
 * Nothing asked, nothing changing, every font there. A page that never stands still, where a session
 * runs or a second hand turns, is ready once it has asked nothing for a while; so is one that shows
 * what stands in for a list for good, as the page of the parts does.
 */
export async function settle(page, { quiet = 120, most = 15_000, coming = true } = {}) {
  const from = Date.now()
  const net = traffic.get(page)
  while (Date.now() - from < most) {
    const [idle, wait] = await page.evaluate((coming) => [document.fonts.status === 'loaded' ? performance.now() - window.__changed : 0, coming ? [...document.querySelectorAll(coming)].some((node) => node.checkVisibility()) : false], coming ? COMING : null).catch(() => [0, true])
    const calm = net.quiet(), since = Date.now() - from
    if (calm >= quiet && !wait && (idle >= quiet || since > 1800 && calm > 500) || Math.min(since, calm) > 2000) return true
    await delay(30)
  }
  return false
}

export async function visit(page, path, options) {
  traffic.get(page).forget()
  await page.goto(path, { waitUntil: 'commit' })
  await page.waitForFunction(() => document.querySelector('main') || document.querySelector('form'), null, { timeout: 15_000 })
  const ready = await settle(page, options)
  // Home that sends to a conversation has nothing of its own to measure, and what it opens is somebody's.
  const { pathname } = new URL(page.url())
  if (path === '/' && pathname !== '/') throw new Error(`no page of its own, it leads to ${pathname}`)
  return ready
}

/** After a resize or a fold: the frame that measures, the one that draws, and the observers' own. */
export const drawn = (page) => page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 50))) }))
