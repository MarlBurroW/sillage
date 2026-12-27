import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { RefreshCw } from 'lucide-react'
import { haptic } from '../lib/haptics'
import { cx } from './ui/cx'

/** Damped indicator travel required to refresh. */
const THRESHOLD_PX = 64
/** Maximum indicator downward travel. */
const MAX_PULL_PX = 96
/** The indicator covers half the finger's way, about what the bounce of an iOS list does. */
const RESISTANCE = 0.5
/** Below this threshold touch jitter implies no gesture yet. */
const SLOP_PX = 10
/** Indicator size, initially hidden above the edge. */
const BADGE_PX = 36

/** One touch on a list, from the finger's landing to its lift. */
interface Pull {
  scroller: HTMLElement
  x: number
  y: number
  /** Where the finger was when the list had nothing left above; null while it scrolls. */
  from: number | null
  vertical: boolean
}

/**
 * Pull-to-refresh within scrollable areas. Installed PWAs lack browser refresh and Sillage
 * documents never scroll (index.css), so phones otherwise had no gesture.
 *
 * It only watches: every listener is passive and the scroll is never held back. Preventing the
 * first movement, as this once did, made iOS give up scrolling for the whole touch: a swipe that
 * began a pixel the wrong way did nothing. A list already at its top has nothing to move, so
 * following the finger is enough, and where the list bounces (iOS) its own travel is the pull.
 */
function usePull(target: RefObject<HTMLElement | null>, draw: (distance: number) => void, onRefresh: () => void): void {
  // Use refs so listeners mounted once invoke the current callbacks.
  const latest = useRef({ draw, onRefresh })
  latest.current = { draw, onRefresh }

  useEffect(() => {
    const node = target.current
    if (!node) return

    let pull: Pull | null = null
    let distance = 0
    const show = (next: number) => {
      if (next === distance) return
      if (next >= THRESHOLD_PX && distance < THRESHOLD_PX) haptic('threshold')
      distance = next
      latest.current.draw(next)
    }
    const reset = () => {
      pull = null
      show(0)
    }

    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0]
      const scroller = event.touches.length === 1 && event.target instanceof Element ? listUnder(event.target, node) : null
      if (!scroller || !touch) return reset()
      pull = { scroller, x: touch.clientX, y: touch.clientY, from: scroller.scrollTop <= 0 ? touch.clientY : null, vertical: false }
    }

    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0]
      if (!pull || !touch) return
      // The finger carries a row: the list under it is not being pulled.
      if (event.defaultPrevented) return reset()
      const { clientX: x, clientY: y } = touch
      if (!pull.vertical) {
        if (Math.hypot(x - pull.x, y - pull.y) < SLOP_PX) return
        if (Math.abs(x - pull.x) > Math.abs(y - pull.y)) return reset()
        pull.vertical = true
        if (pull.from !== null) pull.from = y
      }
      const { scrollTop } = pull.scroller
      if (scrollTop > 0) {
        pull.from = null
        show(0)
        return
      }
      pull.from ??= y
      show(Math.min(MAX_PULL_PX, Math.max(-scrollTop, (y - pull.from) * RESISTANCE, 0)))
    }

    const onEnd = () => {
      if (pull && distance >= THRESHOLD_PX) latest.current.onRefresh()
      reset()
    }

    node.addEventListener('touchstart', onStart, { passive: true })
    node.addEventListener('touchmove', onMove, { passive: true })
    node.addEventListener('touchend', onEnd)
    node.addEventListener('touchcancel', reset)
    return () => {
      node.removeEventListener('touchstart', onStart)
      node.removeEventListener('touchmove', onMove)
      node.removeEventListener('touchend', onEnd)
      node.removeEventListener('touchcancel', reset)
    }
  }, [target])
}

/**
 * The list the finger is on: the outermost vertical scroller up to `container`. None for what
 * stands around the list, nor from inside a box that is itself scrolled down.
 */
function listUnder(target: Element, container: HTMLElement): HTMLElement | null {
  let list: HTMLElement | null = null
  for (let node: Element | null = target; node instanceof HTMLElement || node instanceof SVGElement; node = node.parentElement) {
    if (node instanceof HTMLElement && /auto|scroll/.test(getComputedStyle(node).overflowY)) {
      if (list && list.scrollTop > 0) return null
      list = node
    }
    if (node === container) break
  }
  return list
}

/**
 * Indicator follows the finger then spins during refresh. Place in the positioned observed
 * container, overlaying its top without shifting or rerendering list contents during the gesture.
 */
export function PullToRefresh({ target, refreshing, onRefresh }: {
  target: RefObject<HTMLElement | null>
  refreshing: boolean
  onRefresh: () => void
}) {
  const badge = useRef<HTMLSpanElement>(null)
  // Drawn by hand: a finger moves it at every frame, and nothing else on the page depends on it.
  const draw = useCallback((distance: number) => {
    const node = badge.current
    if (!node) return
    const offset = refreshing ? THRESHOLD_PX : distance
    // Follow fingers immediately; animate only after release.
    node.style.transitionProperty = distance > 0 && !refreshing ? 'none' : ''
    node.style.translate = `0 ${offset - BADGE_PX}px`
    node.style.opacity = offset > 0 ? String(Math.min(1, offset / BADGE_PX)) : '0'
    node.toggleAttribute('data-armed', offset >= THRESHOLD_PX)
    const icon = node.firstElementChild as HTMLElement | SVGElement
    icon.style.rotate = refreshing || distance === 0 ? '' : `${distance * 3}deg`
  }, [refreshing])
  useLayoutEffect(() => draw(0), [draw])
  usePull(target, draw, onRefresh)

  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 top-[var(--screen-top,0px)] z-20 flex h-28 justify-center overflow-hidden" data-pull-to-refresh={refreshing ? 'refreshing' : 'idle'}>
      <span ref={badge} style={{ width: BADGE_PX, height: BADGE_PX }}
        className="surface group flex items-center justify-center rounded-full border border-line opacity-0 shadow-float transition-[translate,opacity] duration-200 ease-out">
        <RefreshCw size={16} className={cx('text-ink-faint group-data-armed:text-accent', refreshing && 'animate-spin')} />
      </span>
    </div>
  )
}

/** Long enough to be seen turning: an answer that comes at once would otherwise look like nothing happened. */
const MIN_REFRESH_MS = 600

/** Runs `refresh` once at a time, and says while it does. */
export function useRefreshing(refresh: () => Promise<unknown> | void): { refreshing: boolean; run: () => void } {
  const [refreshing, setRefreshing] = useState(false)
  const running = useRef(false)
  const run = () => {
    if (running.current) return
    running.current = true
    setRefreshing(true)
    void Promise.allSettled([refresh(), new Promise((resolve) => setTimeout(resolve, MIN_REFRESH_MS))]).then(() => {
      running.current = false
      setRefreshing(false)
    })
  }
  return { refreshing, run }
}
