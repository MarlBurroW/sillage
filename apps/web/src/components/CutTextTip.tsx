import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { whenStill } from '../lib/scroll-phase'
import { useMediaQuery } from '../lib/viewport'
import { cx } from './ui/cx'
import { tipClass } from './ui/Tooltip'

/** Longer than a key's own tooltip: a name is read where it stands before it is asked for whole. */
const DELAY_MS = 500
/** How far up from the pointer the cut line may be: an icon or a word inside it was under the pointer. */
const DEPTH = 4

/** The line under the pointer, when an ellipsis cuts it. */
function cutAt(from: EventTarget | null): HTMLElement | null {
  let node = from instanceof Element ? from : null
  for (let depth = 0; node && depth < DEPTH; depth++, node = node.parentElement) {
    if (!(node instanceof HTMLElement)) continue
    const style = getComputedStyle(node)
    if (style.textOverflow === 'ellipsis' && style.overflowX !== 'visible' && node.scrollWidth > node.clientWidth) return node
    if (style.webkitLineClamp !== 'none' && node.scrollHeight > node.clientHeight + 1) return node
  }
  return null
}

/** Something already speaks for it: its key's tooltip, a menu, the details of a session. */
const answered = (node: HTMLElement) => node.closest('[title], input, textarea') !== null || document.querySelector('[data-radix-popper-content-wrapper]') !== null

/**
 * Any text cut by an ellipsis shows whole after a moment under the pointer, on every page and in
 * every window. One listener for all of them: a page never has to know which of its names will be
 * too long. A screen reader reads the whole text as it is, so this is for the eyes alone.
 */
export function CutTextTip() {
  const pointer = useMediaQuery('(hover: hover) and (pointer: fine)')
  const [cut, setCut] = useState<{ text: string; box: DOMRect } | null>(null)
  const tip = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!pointer) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let settle: (() => void) | undefined
    let on: HTMLElement | null = null
    const hide = () => {
      clearTimeout(timer)
      settle?.()
      on = null
      setCut(null)
    }
    const onOver = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || (on && event.target instanceof Node && on.contains(event.target))) return
      hide()
      // Something is being carried over it, or a text selected: the name would cover the place it goes to.
      if (event.buttons !== 0) return
      const { target } = event
      timer = setTimeout(() => {
        const node = cutAt(target)
        if (!node?.isConnected) return
        settle = whenStill(node, () => {
          const text = node.innerText.trim()
          if (!text || !node.matches(':hover') || answered(node)) return
          on = node
          setCut({ text, box: node.getBoundingClientRect() })
        })
      }, DELAY_MS)
    }
    // The thread scrolls by itself while an agent writes: only what carries the line moves it.
    const onScroll = ({ target }: Event) => { if (target instanceof Node && target.contains(on)) hide() }
    const options = { capture: true, passive: true }
    document.addEventListener('pointerover', onOver, options)
    document.documentElement.addEventListener('pointerleave', hide)
    document.addEventListener('scroll', onScroll, options)
    for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, hide, options)
    return () => {
      hide()
      document.removeEventListener('pointerover', onOver, options)
      document.documentElement.removeEventListener('pointerleave', hide)
      document.removeEventListener('scroll', onScroll, options)
      for (const type of ['pointerdown', 'keydown']) window.removeEventListener(type, hide, options)
    }
  }, [pointer])

  useLayoutEffect(() => {
    const node = tip.current
    if (!node || !cut) return
    const { left, top, bottom, width } = cut.box
    const x = Math.min(Math.max(8, left + width / 2 - node.offsetWidth / 2), window.innerWidth - node.offsetWidth - 8)
    const above = top - node.offsetHeight - 6
    node.style.translate = `${Math.round(x)}px ${Math.round(above < 8 ? bottom + 6 : above)}px`
  }, [cut])

  if (!cut) return null
  return createPortal(
    <div ref={tip} aria-hidden="true" data-cut-text-tip="" className={cx(tipClass, 'cut-text-tip')}>{cut.text}</div>,
    document.body,
  )
}
