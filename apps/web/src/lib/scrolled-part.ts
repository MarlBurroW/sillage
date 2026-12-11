import { useCallback, useLayoutEffect, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'

/** In rem: the list is drawn again every few rows, rather than at every pixel. */
const STEP = 6

/**
 * The part of a long list worth drawing, in rem from its top: what is in view, and a screen on each
 * side. Two thousand rows take half a second to build, and a fifth of one to take away. The others
 * keep their place without being there, so every row needs a height known beforehand.
 */
export function useScrolledPart(scroller: RefObject<HTMLElement | null>): { from: number; to: number } {
  const [part, setPart] = useState({ from: 0, to: 0 })
  const read = useCallback(() => {
    const list = scroller.current
    if (!list) return
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
    const screen = list.clientHeight / rem
    const top = Math.floor(list.scrollTop / rem / STEP) * STEP
    const next = { from: top - screen, to: top + STEP + 2 * screen }
    setPart((last) => (last.from === next.from && last.to === next.to ? last : next))
  }, [scroller])

  // After every drawing: a list that got shorter has moved by itself.
  useLayoutEffect(read)
  useLayoutEffect(() => {
    const list = scroller.current
    if (!list) return
    // Within the frame that scrolls: one later, a quick scroll would show a hole.
    const scrolled = () => flushSync(read)
    list.addEventListener('scroll', scrolled, { passive: true })
    const resized = new ResizeObserver(read)
    resized.observe(list)
    return () => {
      list.removeEventListener('scroll', scrolled)
      resized.disconnect()
    }
  }, [scroller, read])
  return part
}
