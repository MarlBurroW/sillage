import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '../../lib/i18n'
import type { InterfaceHighlightMessage } from '../../lib/ws-client'
import { Logo } from '../Logo'
import { Button } from '../ui'
import { LANDMARK_ANCHORS } from '../tour/anchors'
import { HALO, anchorOf, boxOf, bubblePlace, sameBox, type Box } from './highlight-geometry'

/** The first anchor of the landmark on screen: the menu button stands for the drawer on a phone. */
function landmarkNode(highlight: InterfaceHighlightMessage): HTMLElement | null {
  for (const anchor of LANDMARK_ANCHORS[highlight.landmark]) {
    const node = anchorOf(anchor)
    if (node) return node
  }
  return null
}

/**
 * A part of the interface the welcome agent points at (`show_interface`): the page dimmed around
 * it, the agent's caption beside it. Informative only: any click, Escape or
 * the button closes it, and nothing behind is triggered by that click. Loaded on the first one.
 */
export function InterfaceHighlight({ highlight, onClose }: { highlight: InterfaceHighlightMessage; onClose: () => void }) {
  const t = useTranslate()
  const [box, setBox] = useState<Box | null>(null)
  const bubble = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })

  // Follow the element as the layout settles.
  useLayoutEffect(() => {
    landmarkNode(highlight)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const measure = () => {
      const node = landmarkNode(highlight)
      const next = node ? boxOf(node) : null
      setBox((current) => (sameBox(current, next) ? current : next))
    }
    measure()
    const timer = window.setInterval(measure, 250)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [highlight])

  useLayoutEffect(() => {
    const node = bubble.current
    if (!node) return
    const measure = () => setSize((current) => (current.width === node.offsetWidth && current.height === node.offsetHeight ? current : { width: node.offsetWidth, height: node.offsetHeight }))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const placed = size.height > 0
  useEffect(() => {
    if (placed) bubble.current?.querySelector<HTMLButtonElement>('[data-highlight-close]')?.focus()
  }, [placed])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose])

  const frame = box ? { top: box.top - HALO, left: box.left - HALO, width: box.width + HALO * 2, height: box.height + HALO * 2 } : null
  const place = bubblePlace(frame, size)

  return createPortal(
    <div className="fixed inset-0 z-[90]" data-interface-highlight={highlight.landmark}>
      <div
        className="absolute inset-0"
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          event.stopPropagation()
          onClose()
        }}
      />
      <div
        aria-hidden
        data-highlight-frame
        className="pointer-events-none absolute rounded-xl ring-2 ring-accent motion-safe:transition-[top,left,width,height] motion-safe:duration-200"
        style={{ ...(frame ?? { top: '50%', left: '50%', width: 0, height: 0 }), boxShadow: '0 0 0 200vmax rgb(0 0 0 / 0.55)' }}
      />
      <div
        ref={bubble}
        role="dialog"
        aria-modal="true"
        aria-describedby="interface-highlight-caption"
        aria-label={t('welcome.highlight.label')}
        className="surface shadow-float absolute flex w-[min(20rem,calc(100vw-1.5rem))] flex-col gap-3 rounded-xl border border-line p-4 text-ink"
        style={{ top: place.top, left: place.left, visibility: placed ? 'visible' : 'hidden' }}
      >
        <p id="interface-highlight-caption" className="flex gap-2.5 text-sm leading-relaxed text-ink">
          <span className="gradient-accent mt-0.5 grid size-6 shrink-0 place-items-center rounded-md">
            <Logo size={13} className="text-accent-ink" />
          </span>
          <span className="min-w-0">{highlight.caption}</span>
        </p>
        <Button size="sm" className="self-end" onClick={onClose} data-highlight-close>{t('welcome.highlight.close')}</Button>
      </div>
    </div>,
    document.body,
  )
}
