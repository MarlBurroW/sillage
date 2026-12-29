import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useNavigationType } from 'react-router-dom'
import { persistedMap } from './persisted-map'

/** Where each screen was left, also when the system closed the app meanwhile. */
const positions = persistedMap<number>('scroll', {
  maxEntries: 200,
  maxAge: 24 * 60 * 60 * 1000,
  validate: (stored) => typeof stored === 'number' && stored >= 0 ? stored : null,
})
/** Lists fill in after they mount: how long the saved place waits for its rows. */
const GROW_MS = 2500

/** The tabs that stay at the top of a scroller once its heading has gone (styles/scrolling.css). */
const STICKY_TABS = '.sticky-tabs'
const isSticky = (tabs: HTMLElement) => tabs.getClientRects().length > 0 && getComputedStyle(tabs).position === 'sticky'

/** How far `node` scrolls before `tabs`, inside it, stop at its top. */
export function stickAt(node: HTMLElement, tabs: HTMLElement): number {
  const offset = Number.parseFloat(getComputedStyle(tabs).top) || 0
  // Out of the way of its own stickiness, the element says where it belongs.
  const { position } = tabs.style
  tabs.style.position = 'static'
  const at = tabs.getBoundingClientRect().top - node.getBoundingClientRect().top - node.clientTop + node.scrollTop - offset
  tabs.style.position = position
  return Math.max(0, at)
}

/**
 * Where a tab opens: under its tabs, which must not move under the finger that tapped them. While
 * the heading is still on screen everything stays put; once it has gone, the tab returns to its own
 * place, or to its beginning.
 */
export function tabPosition({ before, saved, stuck }: { before: number; saved: number | undefined; stuck: number }): number {
  if (stuck === 0) return saved ?? 0
  return before < stuck ? before : Math.max(saved ?? 0, stuck)
}

/**
 * For tabs without an address: a new one opens at its beginning, under tabs that have not moved.
 * Shorter than the one before, it is given the room to hold them there.
 */
export function openUnderTabs(tabs: HTMLElement): void {
  const node = tabs.closest<HTMLElement>('.scroll-y')
  if (!node || !isSticky(tabs)) return
  const stuck = stickAt(node, tabs)
  if (node.scrollTop < stuck) return
  node.style.setProperty('--scroll-room', `${stuck}px`)
  node.scrollTop = stuck
}

/**
 * Puts a scroller back where it was left. By default only on the way back, a link followed from
 * elsewhere starting at the top; `always` for tabs, which are places one returns to either way.
 *
 * `sight` is a selector for the line that must show whatever the place kept, that of the page one is
 * on. Asked here: rows that come late have the place put back once more, after anybody else moved it.
 */
export function useScrollMemory(scroller: RefObject<HTMLElement | null>, key: string | undefined, when: 'back' | 'always' = 'back', sight?: string): void {
  const back = useNavigationType() === 'POP'
  /** The place under the previous key: by the time a tab changes, a shorter one has already moved the scroller. */
  const last = useRef<{ node: HTMLElement; top: number } | null>(null)
  useLayoutEffect(() => {
    const node = scroller.current
    if (!node || !key) return
    const before = last.current?.node === node ? last.current.top : null
    let target = positions.get(key) ?? 0
    if (before !== null) {
      const tabs = [...node.querySelectorAll<HTMLElement>(STICKY_TABS)].find(isSticky)
      const stuck = tabs ? stickAt(node, tabs) : 0
      target = tabPosition({ before, saved: positions.get(key), stuck })
      // A tab shorter than the screen would let the heading drop back in: it is given the room to stay.
      node.style.setProperty('--scroll-room', `${Math.min(target, stuck)}px`)
    } else if (!back && when !== 'always') target = 0
    const show = () => { if (sight) node.querySelector(sight)?.scrollIntoView({ block: 'nearest' }) }
    let waiting: ResizeObserver | null = null
    const settle = () => {
      waiting?.disconnect()
      waiting = null
    }
    if (target > 0 || node.scrollTop > 0) node.scrollTop = target
    if (node.scrollTop < target - 1) {
      waiting = new ResizeObserver(() => {
        node.scrollTop = target
        if (node.scrollTop >= target - 1) settle()
        show()
      })
      for (const child of node.children) waiting.observe(child)
    }
    show()
    last.current = { node, top: node.scrollTop }
    const timer = setTimeout(settle, GROW_MS)
    const save = () => {
      if (waiting) return
      const top = Math.max(0, node.scrollTop)
      positions.set(key, top)
      last.current = { node, top }
    }
    node.addEventListener('scroll', save, { passive: true })
    // The reader is quicker than the rows: the place is now theirs to choose.
    node.addEventListener('pointerdown', settle, { passive: true })
    node.addEventListener('wheel', settle, { passive: true })
    return () => {
      clearTimeout(timer)
      settle()
      node.removeEventListener('scroll', save)
      node.removeEventListener('pointerdown', settle)
      node.removeEventListener('wheel', settle)
    }
    // Read as the key changes: how one arrived matters then, not on later navigations inside the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scroller, key])
}
