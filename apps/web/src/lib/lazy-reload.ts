import { lazy, type ComponentType, type LazyExoticComponent } from 'react'

/**
 * Lazy chunks of an older build disappear from the server at each deployment, and a tab left open
 * then fails to load them: the error reached no boundary and the page went blank. Reloading fetches
 * the current build. A guard in session storage keeps a missing chunk on the new build from turning
 * into a reload loop: the second failure within a minute is left to the error boundary.
 *
 * Without a network every chunk fails, and reloading would trade the page being read for the
 * browser's own error page: only a server that answers without the file means an older build.
 */
const GUARD_KEY = 'sillage.chunk-reload'
const GUARD_MS = 60_000

function reloadedRecently(): boolean {
  try {
    const last = Number(sessionStorage.getItem(GUARD_KEY))
    return Number.isFinite(last) && Date.now() - last < GUARD_MS
  } catch {
    return false
  }
}

/** The page is on its way out: whatever else misses the same chunk only has to wait. */
let leaving = false

/** Whether the server answers, whatever the file it lacks. The service worker does not keep this one. */
async function serverAnswers(): Promise<boolean> {
  try {
    return (await fetch('/version.json', { cache: 'no-store', signal: AbortSignal.timeout(5_000) })).ok
  } catch {
    return false
  }
}

const RETRY_MS = 3_000
const beforeRetry = () => new Promise<void>((resolve) => {
  const done = () => {
    clearTimeout(timer)
    window.removeEventListener('online', done)
    resolve()
  }
  const timer = setTimeout(done, RETRY_MS)
  window.addEventListener('online', done)
})

/** How long to wait for a new service worker to install and take control before reloading anyway. */
const TAKEOVER_MS = 8_000

/**
 * Hands control to a newer service worker. With `registerType: 'prompt'` a new worker stays
 * waiting while this page is open, and a plain reload keeps the page overlapping, so the old
 * worker served the old bundle again: an old build crashing on new server data stayed broken
 * after "Reload" until a hard refresh.
 */
async function activateNewerWorker(registration: ServiceWorkerRegistration): Promise<void> {
  const sw = navigator.serviceWorker
  if (!sw.controller) return
  const installing = registration.installing
  if (installing && !registration.waiting) {
    await new Promise<void>((resolve) => {
      const done = () => {
        if (installing.state === 'installed' || installing.state === 'redundant' || installing.state === 'activated') resolve()
      }
      installing.addEventListener('statechange', done)
      done()
    })
  }
  const waiting = registration.waiting
  if (!waiting) return
  const takenOver = new Promise<void>((resolve) => sw.addEventListener('controllerchange', () => resolve(), { once: true }))
  // Same message the vite-plugin-pwa prompt flow sends; the generated worker answers with skipWaiting().
  waiting.postMessage({ type: 'SKIP_WAITING' })
  await takenOver
}

/** Asks the service worker for the current build, lets it take over, then reloads. */
export async function reloadForUpdate(): Promise<void> {
  leaving = true
  try {
    sessionStorage.setItem(GUARD_KEY, String(Date.now()))
  } catch {
    // Storage refused (private mode): reloading still helps.
  }
  try {
    const registration = await navigator.serviceWorker?.getRegistration()
    if (registration) {
      await registration.update()
      await Promise.race([activateNewerWorker(registration), new Promise((resolve) => setTimeout(resolve, TAKEOVER_MS))])
    }
  } catch {
    // No service worker, or offline: the reload alone fetches what the server has.
  }
  window.location.reload()
}

/**
 * `React.lazy` that reloads once when the chunk is gone, instead of throwing into a blank page, and
 * waits behind its fallback while the server is out of reach.
 */
// Same constraint as `React.lazy`, whose components accept any props.
export function lazyWithReload<T extends ComponentType<any>>(load: () => Promise<{ default: T }>): LazyExoticComponent<T> {
  return lazy(() => loadOrReload(load))
}

/**
 * Stylesheets of a chunk that never came. Vite asks for each only once: the next try would bring
 * the page without them.
 */
const unstyled = new Set<string>()

function fetchStyles(href: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.crossOrigin = ''
    link.href = href
    link.onload = () => {
      unstyled.delete(href)
      resolve()
    }
    link.onerror = () => {
      link.remove()
      reject(new Error(`Unable to load ${href}`))
    }
    document.head.append(link)
  })
}

/** Loads whose failure is dealt with where they were asked for. */
let handled = 0
async function attempt<M>(load: () => Promise<M>): Promise<M> {
  handled += 1
  try {
    if (unstyled.size > 0) await Promise.all([...unstyled].map(fetchStyles))
    return await load()
  } finally {
    handled -= 1
  }
}

export async function loadOrReload<M>(load: () => Promise<M>): Promise<M> {
  let missing = false
  for (;;) {
    try {
      return await attempt(load)
    } catch (err) {
      if (await serverAnswers()) {
        // The network may have come back in between: only a file missing twice is gone.
        if (!missing) {
          missing = true
          continue
        }
        if (!leaving) {
          if (reloadedRecently()) throw err
          void reloadForUpdate()
        }
        // The page is going away; keep React waiting rather than flashing the error.
        return new Promise<M>(() => {})
      }
      missing = false
      await beforeRetry()
    }
  }
}

/** Fetches a chunk nobody asked for yet, and says whether it came. Missing it is no reason to reload. */
export async function loadAhead(load: () => Promise<unknown>): Promise<boolean> {
  try {
    await attempt(load)
    return true
  } catch {
    return false
  }
}

/** Vite reports a failed preload of a module's dependencies here: for the imports nothing above looks after. */
export function reloadOnPreloadError(): void {
  window.addEventListener('vite:preloadError', (event) => {
    const styles = /preload CSS for (\S+)/.exec(event.payload.message)?.[1]
    if (styles) unstyled.add(styles)
    if (handled > 0 || reloadedRecently()) return
    void serverAnswers().then((answers) => { if (answers && !leaving) void reloadForUpdate() })
  })
}
