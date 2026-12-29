import { useEffect, useRef } from 'react'
import { useMediaQuery, usePhoneLayout } from './viewport'

/**
 * Back closes the layer on top, and only it.
 *
 * On a phone every layer opened by a tap (sheet, tool panel, image) puts one entry of its
 * own on top of the page's in the browser history: same address, same router state, plus a mark.
 * Back, Android's button and the iOS edge swipe then leave that entry, and the layer closes; the
 * swipe even shows the page without its layer while the finger is down. React Router never hears of
 * those entries: the listener below runs first and keeps their `popstate` events to itself.
 *
 * What makes it hold together:
 * - closing any other way takes the entry back, a beat later, so a layer opening or a page
 *   following in the same gesture takes its place instead of racing the browser;
 * - a page opened from inside a layer replaces the layer's entry, so Back returns to the page the
 *   layer covered in one step;
 * - browsers skip entries added without a touch, together with the page under them. A layer that
 *   opens by itself (a decision, the release notes) therefore adds none: Back closes it too, and
 *   the page it would have left is restored.
 */

/** What an entry carries beside the router's own state. `depth` counts the layers above their page. */
interface Mark { pos: number; depth: number }
type EntryState = Record<string, unknown> & { sg?: Mark }

interface Layer {
  /** `false` when the layer stays: it asks before losing what was typed. */
  close: () => boolean | void
  /** Whether an entry of the history stands for it. */
  marked: boolean
  /** Goes with the page it was opened on, unlike a layer of the app's own. */
  ofPage: boolean
  /** Whether Back closes it: not with a mouse, whose Back is for pages. */
  back: boolean
  /** Whether it would ask before losing something: then even a mouse's Back waits for the answer. */
  asks: () => boolean
}

export interface LayerOptions {
  /** `false` for what closes at the least touch anyway (menus, popovers): no entry of its own. */
  mark?: boolean
  /** Opening another page closes it too: the tool panel shows the one it was opened on. */
  ofPage?: boolean
  back?: boolean
  /** Whether closing it now would ask something first. */
  asks?: () => boolean
}

interface Browser {
  history: Pick<History, 'state' | 'go' | 'pushState' | 'replaceState'>
  href: () => string
  /** Whether the person just touched the page: without it, browsers skip the entry on the way back. */
  touched: () => boolean
}

/** Time left to a page or another layer to follow a closing one before its entry is taken back. */
const HANDOVER_MS = 60
/** How long a page waits behind the question of a layer that stays. */
const ANSWER_MS = 20_000
/** A step the browser never reported, such as one stopped by a page unload. */
const LOST_STEP_MS = 600

export function createOverlayHistory({ history, href, touched }: Browser) {
  const push = history.pushState.bind(history)
  const replace = history.replaceState.bind(history)
  const path = () => href().split(/[?#]/, 1)[0]
  const markOf = (): Mark => (history.state as EntryState | null)?.sg ?? { pos: 0, depth: 0 }

  let layers: Layer[] = []
  /** Where the app stands, whatever entry the browser is on for the time of a silent step. */
  let here = markOf().pos
  /** The furthest entry known: a mark with nothing after it is not worth a step forward. */
  let last = here
  /**
   * Addresses changed under an open layer (a filter, a tab), by the place of the page's own entry,
   * which takes them the next time the browser is on it.
   */
  const owed = new Map<number, { state: EntryState; url: string }>()
  let stepping: ReturnType<typeof setTimeout> | null = null
  /** A page waiting for the layer that had something to ask first. */
  let held: { layer: Layer; then: () => void } | null = null
  let handover: ReturnType<typeof setTimeout> | null = null

  const step = (delta: number) => {
    if (stepping) clearTimeout(stepping)
    stepping = setTimeout(() => { stepping = null; here = markOf().pos }, LOST_STEP_MS)
    history.go(delta)
  }

  const catchUp = (mark: Mark) => {
    const page = owed.get(mark.pos - mark.depth)
    if (!page) return
    replace({ ...page.state, sg: mark }, '', page.url)
    if (mark.depth === 0) owed.delete(mark.pos)
  }

  /** Bring the browser to where the app stands, and the page's entry up to date once on it. */
  const settle = () => {
    const mark = markOf()
    if (mark.pos !== here) step(here - mark.pos)
    else catchUp(mark)
  }

  const takeBack = () => {
    handover = null
    if (stepping) return
    const extra = markOf().depth - layers.filter((layer) => layer.marked).length
    if (extra <= 0) return
    here -= extra
    settle()
  }
  const later = () => {
    if (handover) clearTimeout(handover)
    handover = setTimeout(takeBack, HANDOVER_MS)
  }

  const onPop = (event: { stopImmediatePropagation: () => void }) => {
    const mark = markOf()
    if (stepping) {
      clearTimeout(stepping)
      stepping = null
      event.stopImmediatePropagation()
      settle()
      later()
      return
    }
    const delta = mark.pos - here
    const top = layers.filter((layer) => layer.back).at(-1)
    // A longer jump, from the browser's own list of pages, is a choice of page.
    if (delta === -1 && top) {
      event.stopImmediatePropagation()
      if (top.close() !== false) {
        layers = layers.filter((layer) => layer !== top)
        if (top.marked) here -= 1
      }
      settle()
      return
    }
    // Left to a mouse, Back takes the page with the window over it: what was typed there is asked about first.
    const asking = delta === 0 ? undefined : layers.filter((layer) => !layer.back && layer.asks()).at(-1)
    if (asking) {
      event.stopImmediatePropagation()
      settle()
      asking.close()
      hold(asking, () => history.go(delta))
      return
    }
    if (mark.depth > 0) {
      // A mark whose layer is gone. Nothing to show there: on to the page beyond it, or back.
      event.stopImmediatePropagation()
      if (delta > 0 && mark.pos >= last) step(here - mark.pos)
      else history.go(delta > 0 ? 1 : -1)
      return
    }
    here = mark.pos
    // Before the router reads the address.
    catchUp(mark)
  }

  /** In place of `history.pushState`: a page opened over a mark takes its entry. */
  const pushPage = (state: unknown, title: string, url?: string | URL | null) => {
    const mark = markOf()
    const left = path()
    const over = mark.depth > 0
    const pos = over ? mark.pos : mark.pos + 1
    const next = { ...(state as EntryState | null), sg: { pos, depth: 0 } }
    if (over) replace(next, title, url)
    else push(next, title, url)
    here = last = pos
    for (const place of owed.keys()) if (place >= pos) owed.delete(place)
    for (const layer of layers) layer.marked = false
    if (path() !== left) layers = layers.filter((layer) => !layer.ofPage || layer.close() === false)
  }

  /** In place of `history.replaceState`: keeps the mark, and tells the page under it. */
  const replacePage = (state: unknown, title: string, url?: string | URL | null) => {
    const mark = markOf()
    replace({ ...(state as EntryState | null), sg: mark }, title, url)
    if (mark.depth > 0) owed.set(mark.pos - mark.depth, { state: { ...(state as EntryState | null) }, url: href() })
    else owed.delete(mark.pos)
  }

  /** Keeps `then` for when the layer, which has something to ask, closes on its answer. */
  function hold(layer: Layer, then: () => void): void {
    const waiting = held = { layer, then }
    setTimeout(() => { if (held === waiting) held = null }, ANSWER_MS)
  }

  /**
   * Closes every layer, from the top, then runs `then`. One that stays, having something to ask
   * first, holds it until the person has answered; what they go on doing there drops it.
   */
  function closeAll(then: () => void): void {
    held = null
    const layer = [...layers].reverse().find((open) => open.close() === false)
    if (!layer) return then()
    hold(layer, then)
  }

  // Loaded again while a layer was open: the layer is gone, its entry with it.
  if (markOf().depth > 0) {
    here -= markOf().depth
    owed.set(here, { state: { ...(history.state as EntryState) }, url: href() })
    settle()
  }

  return {
    onPop,
    pushPage,
    replacePage,
    /** Declares an open layer; the function returned says it has closed. */
    open(close: Layer['close'], { mark = true, ofPage = false, back = true, asks = () => false }: LayerOptions = {}): () => void {
      const layer: Layer = { close, marked: false, ofPage, back, asks }
      if (mark && back && touched()) {
        const { pos, depth } = markOf()
        if (depth > layers.filter((other) => other.marked).length) {
          // The entry of a layer that has just closed: this one takes it, even if the browser is
          // already leaving it, in which case it comes back.
          layer.marked = true
          if (stepping) here += 1
        } else if (!stepping) {
          try {
            push({ ...(history.state as EntryState | null), sg: { pos: pos + 1, depth: depth + 1 } }, '', href())
            here = last = pos + 1
            layer.marked = true
          } catch {
            // Safari refuses past a hundred entries in thirty seconds: the layer goes without.
          }
        }
      }
      layers.push(layer)
      return () => {
        if (!layers.includes(layer)) return
        layers = layers.filter((other) => other !== layer)
        if (layer.marked) later()
        if (held?.layer === layer) closeAll(held.then)
      }
    },
    closeAll,
    /** One goes on with the layer that asked: the page that was waiting no longer comes by itself. */
    stay: () => { held = null },
    /**
     * The document is about to go. A step back now would call the reload off; the marks left are
     * dealt with when the page is loaded again, or on the way back to it.
     */
    unloading: () => { if (handover) clearTimeout(handover); handover = null },
  }
}

const overlays = typeof window === 'undefined' ? null : createOverlayHistory({
  history: window.history,
  href: () => window.location.href,
  touched: () => navigator.userActivation?.isActive ?? true,
})

if (overlays) {
  window.history.pushState = overlays.pushPage
  window.history.replaceState = overlays.replacePage
  // Loaded with the shell, before the router listens; `capture` keeps this one first whatever the order.
  window.addEventListener('popstate', overlays.onPop, { capture: true })
  window.addEventListener('beforeunload', overlays.unloading)
}

/** Touch screens have Back within a finger's reach; a mouse keeps Back for pages. */
export function useBackClosesLayers(): boolean {
  const phone = usePhoneLayout()
  return useMediaQuery('(pointer: coarse)') || phone
}

/**
 * While `open`, Back calls `close` instead of leaving the page. Return `false` from it to stay open.
 */
export function useOverlayHistory(open: boolean, close: () => boolean | void, { mark = true, ofPage = false, asks }: LayerOptions = {}): void {
  const back = useBackClosesLayers()
  const latest = useRef(close)
  const latestAsks = useRef(asks)
  useEffect(() => {
    latest.current = close
    latestAsks.current = asks
  })
  useEffect(() => {
    if (!open) return
    const closed = overlays?.open(() => latest.current(), { mark, ofPage, back, asks: () => latestAsks.current?.() ?? false })
    const unwatch = back && !mark ? watchClose(() => latest.current()) : undefined
    return () => {
      unwatch?.()
      closed?.()
    }
  }, [open, mark, ofPage, back])
}

/**
 * Android asks the page before its Back button moves the history. A menu, which has no entry there,
 * is closed that way: under it may be the first page of all, and Back would have left the app.
 */
function watchClose(close: () => void): (() => void) | undefined {
  // Chromium's alone, and unknown to TypeScript so far.
  const { CloseWatcher } = window as { CloseWatcher?: new () => { onclose: (() => void) | null; destroy: () => void } }
  if (!CloseWatcher) return
  const watcher = new CloseWatcher()
  watcher.onclose = close
  return () => watcher.destroy()
}

/** Mounted with a menu's open state, whose own component is one of hundreds: Back closes that menu. */
export function ClosesOnBack({ onClose }: { onClose: () => void }): null {
  useOverlayHistory(true, onClose, { mark: false })
  return null
}

/**
 * Before opening a page from outside the layers in the way, a notification for one: they close
 * first, and one that asks before losing what was typed holds `then` until it has its answer.
 */
export function closeLayers(then: () => void): void {
  if (overlays) overlays.closeAll(then)
  else then()
}

/** The window that asked stays, and so does its page. */
export const stayOnPage = (): void => overlays?.stay()
