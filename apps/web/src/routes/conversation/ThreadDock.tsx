import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { usePhoneLayout } from '../../lib/viewport'

/** What lies over the two ends of the thread, beside it in the same column. */
const BARS = ':scope > :is([data-screen-header], [data-thread-dock])'

/**
 * Keeps the thread clear of the bars that lie over it on a phone: they are its padding, in whole and
 * at once. `ThreadScroll` reads it as the edges of what one sees, and answers a bar that grows as it
 * does a box that shrinks. Written on the scroller itself: a variable would restyle every row.
 */
export function clearBars(scroller: HTMLElement): void {
  let top = 0
  let bottom = 0
  for (const bar of scroller.closest('[data-screen]')?.querySelectorAll<HTMLElement>(BARS) ?? []) {
    // While one searches the thread they take a place of their own, or none.
    if (getComputedStyle(bar).position !== 'absolute') continue
    if (bar.hasAttribute('data-thread-dock')) bottom = bar.offsetHeight
    else top = bar.offsetHeight
  }
  keepClear(scroller, top, bottom)
}

function keepClear({ style }: HTMLElement, top: number, bottom: number): void {
  style.paddingTop = style.scrollPaddingTop = top ? `${top}px` : ''
  style.paddingBottom = style.scrollPaddingBottom = bottom ? `${bottom}px` : ''
}

/**
 * The voice, the state of the session and the message field. Under the thread, whose room they take;
 * on a phone over its end, which fades behind them, so that a field that grows never resizes the
 * thread while a finger moves it.
 */
export function ThreadDock({ scroller, children }: { scroller: RefObject<HTMLElement | null>; children: ReactNode }) {
  const phone = usePhoneLayout()
  const dock = useRef<HTMLDivElement>(null)

  // Before the page opens the thread at its end (`useThreadPositioning`): children's effects come
  // first. The dock stands higher in the page than the thread, whose own observer then answers a
  // change of height within the same frame.
  useLayoutEffect(() => {
    const node = scroller.current
    const column = dock.current?.parentElement
    if (!phone || !node || !column) return
    const clear = () => clearBars(node)
    clear()
    const observer = new ResizeObserver(clear)
    for (const bar of column.querySelectorAll(BARS)) observer.observe(bar)
    return () => {
      observer.disconnect()
      keepClear(node, 0, 0)
    }
  }, [phone, scroller])

  return <div ref={dock} data-thread-dock={phone ? '' : undefined} className={phone ? 'thread-dock keyboard-glide' : 'contents'}>{children}</div>
}
