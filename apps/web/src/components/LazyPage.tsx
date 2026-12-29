import { Suspense, useEffect, useMemo, useRef, useState, type ComponentProps, type ComponentType, type ReactElement, type ReactNode } from 'react'
import { createRoutesFromChildren, matchRoutes, useRoutes } from 'react-router-dom'
import { lazyWithReload, loadAhead } from '../lib/lazy-reload'
import { PageFrame } from './PageLoading'

/**
 * Pages in chunks of their own, without the empty screen that would announce it. The chunk is
 * fetched as the finger touches a link to the page, and at rest for the pages opened most; the page
 * then draws at once. Arriving too early for either, one sees its frame rather than nothing.
 */

export interface Preloaded { preload: () => void }

/** Pages worth having ready before anyone asks, then windows: see `usePagesAtRest`. */
const usual: (() => Promise<unknown>)[] = []
const windows: (() => Promise<unknown>)[] = []

/** What stands in for a window on its way: the page under it, as it is. */
export const Nothing = () => null

// Same constraint as `React.lazy`, whose components accept any props.
export function lazyPage<T extends ComponentType<any>>(fetch: () => Promise<{ default: T }>, { frame: Frame = PageFrame, ready = false }: {
  /** What stands in while the chunk comes, with the outline of the page. */
  frame?: ComponentType
  /** Fetched once the app is at rest, before anyone asks. */
  ready?: boolean
} = {}): ((props: ComponentProps<T>) => ReactElement) & Preloaded & { fetch: () => Promise<unknown> } {
  let loaded: T | null = null
  let loading: Promise<{ default: T }> | null = null
  const load = () => loading ??= fetch().then((module) => {
    loaded = module.default
    return module
  }, (error: unknown) => {
    // A later try may find the server again.
    loading = null
    throw error
  })
  const Lazy = lazyWithReload(load)
  if (ready) usual.push(load)

  function Page(props: ComponentProps<T>) {
    // Chosen once: going from one to the other later would mount the page a second time.
    const [Content] = useState(() => (loaded ?? Lazy) as ComponentType<any>)
    return <Suspense fallback={<Frame />}><Content {...props} /></Suspense>
  }
  Page.preload = () => void loadAhead(load)
  Page.fetch = load
  return Page
}

/**
 * A window in a chunk of its own, for what one opens now and then (components/windows.tsx names them
 * all). It comes at rest, after the pages, and opens at once from then on. Mounted the first time it
 * opens, it stays, so that it closes as any other; one without `open` is mounted by whoever opens it.
 */
export function lazyWindow<T extends ComponentType<any>>(fetch: () => Promise<{ default: T }>) {
  const Content = lazyPage(fetch, { frame: Nothing })
  windows.push(Content.fetch)
  return function Window(props: ComponentProps<T> & { open?: boolean }) {
    const open = props.open !== false
    const [met, setMet] = useState(open)
    if (open && !met) setMet(true)
    return open || met ? <Content {...props} /> : null
  }
}

/** The lazy page a route shows, however wrapped its element is. */
function preloadOf(node: ReactNode): (() => void) | undefined {
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined
  const { type, props } = node as ReactElement<{ children?: ReactNode }>
  return typeof type === 'function' && 'preload' in type ? (type as Preloaded).preload : preloadOf(props.children)
}

/** `<Routes>` that starts fetching a page as soon as a link to it is pressed: a tap lasts about as long. */
export function PageRoutes({ children }: { children: ReactNode }) {
  const routes = useMemo(() => createRoutesFromChildren(children), [children])
  const latest = useRef(routes)
  useEffect(() => { latest.current = routes })
  useEffect(() => {
    const onPress = (event: PointerEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a') : null
      if (!link || link.origin !== window.location.origin) return
      for (const { route } of matchRoutes(latest.current, link.pathname) ?? []) preloadOf(route.element)?.()
    }
    document.addEventListener('pointerdown', onPress, { capture: true, passive: true })
    return () => document.removeEventListener('pointerdown', onPress, { capture: true })
  }, [])
  return useRoutes(routes)
}

/** Left to the first screen: its requests, its images and the first gestures come before. */
const REST_DELAY_MS = 3_000

/** One page at a time, each in a pause: evaluating them together would cost a visible stutter. */
export function usePagesAtRest(): void {
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const queue = [...usual, ...windows]
    const inPause = (run: () => void) => {
      if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 5_000 })
      // Safari has none: a short breath between two pages does nearly as well.
      else timer = setTimeout(run, 200)
    }
    const next = () => {
      const load = queue.shift()
      if (stopped || !load) return
      // Out of reach, the others would fail as well: a press will ask again.
      void loadAhead(load).then((came) => { if (came) inPause(next) })
    }
    timer = setTimeout(() => inPause(next), REST_DELAY_MS)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [])
}
