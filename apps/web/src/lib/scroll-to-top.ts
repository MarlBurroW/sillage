import { useEffect } from 'react'
import { lessMotion } from './less-motion'

/** The bars that stand over a list: a page's or a column's own. */
const BAR = 'header, .nav-column-head, .desk-side-head, [data-scroll-top]'
/** What answers to the finger inside a bar. */
const CONTROL = 'button, a, input, select, textarea, label, summary, [role="button"], [role="tab"], [role="menuitem"], [role="slider"], [contenteditable]'
/** A screen's own scroller (ScrollArea), the navigation's, and any other that says so. */
export const SCROLLS = '.scroll-y, .nav-column-scroll, [data-scroll-list], [data-thread-scroller]'
/** A window's bar never moves the page behind it, nor a page's bar the navigation beside it. */
const EDGE = '[role="dialog"], main, aside, .app-layer'
const SLOP_PX = 10
const TAP_MS = 400

/** The list a bar stands over, or null for a heading that is part of a page's content. */
export function listUnderBar(from: Element): HTMLElement | null {
  // A phone's bar lies over the top of its list rather than above it (components/ui/ScreenHeader.tsx).
  const lying = from.closest('[data-screen-header]')
  const bar = lying ?? from
  const around = bar.closest<HTMLElement>(SCROLLS)
  if (around) return getComputedStyle(bar).position === 'sticky' || bar.closest('.sticky-tabs') ? around : null
  const { left, right, bottom } = bar.getBoundingClientRect()
  for (let node = bar.parentElement; node; node = node.parentElement) {
    for (const list of node.querySelectorAll<HTMLElement>(SCROLLS)) {
      const box = list.getBoundingClientRect()
      const middle = box.left + box.width / 2
      // Under it, not beside it: a side panel has a list of its own, and a bar of its own.
      const under = box.top >= bottom - 1 || (lying && box.bottom > bottom)
      if (box.height > 0 && under && middle > left && middle < right && !bar.contains(list)) return list
    }
    if (node.matches(EDGE)) return null
  }
  return null
}

export function scrollToTop(list: HTMLElement): void {
  // A thread is moved by its owner alone (lib/use-thread-scroll.ts), which takes the request.
  if (!list.dispatchEvent(new Event('scrolltotop', { cancelable: true }))) return
  list.scrollTo({ top: 0, behavior: lessMotion() ? 'instant' : 'smooth' })
}

/**
 * A tap on the bar goes back to the top of the list under it. iPhones do it from the clock, by
 * scrolling the page: here the page never scrolls, and nothing tells a site about that tap. Read
 * from the finger rather than from clicks, which iOS does not send for an empty stretch of a bar.
 */
export function useBarTapToTop(): void {
  useEffect(() => {
    let press: { id: number; x: number; y: number; at: number; bar: Element } | null = null
    const down = (event: PointerEvent) => {
      press = null
      if (event.pointerType !== 'touch' || !event.isPrimary || !(event.target instanceof Element)) return
      const bar = event.target.closest(BAR)
      if (!bar || event.target.closest(CONTROL)) return
      press = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, bar }
    }
    const up = (event: PointerEvent) => {
      const tapped = press
      press = null
      if (!tapped || tapped.id !== event.pointerId || event.timeStamp - tapped.at > TAP_MS) return
      if (Math.hypot(event.clientX - tapped.x, event.clientY - tapped.y) > SLOP_PX) return
      const list = listUnderBar(tapped.bar)
      if (list && list.scrollTop > 0) scrollToTop(list)
    }
    const options = { passive: true, capture: true }
    document.addEventListener('pointerdown', down, options)
    document.addEventListener('pointerup', up, options)
    return () => {
      document.removeEventListener('pointerdown', down, options)
      document.removeEventListener('pointerup', up, options)
    }
  }, [])
}
