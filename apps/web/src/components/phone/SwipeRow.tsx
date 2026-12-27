import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { haptic } from '../../lib/haptics'
import { swallowNextClick } from '../../lib/long-press'
import { LEAD_COMMIT, settleSwipe, swipeOffset, swipeStarts } from '../../lib/row-swipe'
import { cx } from '../ui'

export interface SwipeAction {
  label: string
  icon: ReactNode
  tone?: 'critical' | 'accent'
  /** The row goes off the screen with it. */
  removes?: boolean
  onSelect: () => void
}

/** One row at a time stands open; the next one, a scroll or a tap elsewhere closes it. */
let closeOpenRow: (() => void) | null = null

/** As long as the movement in phone-pages.css. */
const SETTLE_MS = 280

/** Width of one uncovered button. */
const BUTTON = 76

/**
 * A row of a list that slides under the finger: to the left it uncovers its actions, to the right it
 * does one, let go past the point where the finger ticks. The browser keeps the vertical scroll and
 * its own swipe back from the edge. Nothing is only there: the same actions stand in the row's menu,
 * held or by the keyboard.
 */
export function SwipeRow({ lead, actions, children, ...data }: {
  /** A swipe to the right. */
  lead?: SwipeAction | null
  /** Uncovered by a swipe to the left, the last one at the edge. */
  actions: SwipeAction[]
  children: ReactNode
} & Record<`data-${string}`, string | undefined>) {
  const row = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointer: number; x: number; y: number; start: number; moving: boolean; offset: number; last: { x: number; at: number }; velocity: number; armed: boolean } | null>(null)
  const [open, setOpen] = useState(false)
  const sides = { reveal: actions.length * BUTTON, leads: Boolean(lead) }

  const home = useRef(0)
  const move = (offset: number, settled: boolean) => {
    const node = row.current
    if (!node) return
    clearTimeout(home.current)
    node.toggleAttribute('data-settling', settled)
    if (offset !== 0) node.setAttribute('data-moved', offset > 0 ? 'lead' : 'actions')
    // What it uncovered stays painted until the row is back over it.
    else home.current = window.setTimeout(() => node.removeAttribute('data-moved'), SETTLE_MS)
    node.style.setProperty('--swipe', `${offset}px`)
  }
  const rest = (next: boolean) => {
    move(next ? -sides.reveal : 0, true)
    setOpen(next)
  }

  useEffect(() => {
    if (!open) return
    const node = row.current
    const close = () => { move(0, true); setOpen(false) }
    closeOpenRow?.()
    closeOpenRow = close
    // As in iOS's lists, the tap that closes an open row does nothing else.
    const elsewhere = (event: Event) => {
      const target = event.target as Node
      if (node?.querySelector('.swipe-actions')?.contains(target)) return
      close()
      if (event.type === 'pointerdown' && !node?.contains(target)) swallowNextClick()
    }
    const options = { capture: true, passive: true }
    window.addEventListener('scroll', elsewhere, options)
    const pressed = (event: Event) => { if (!node?.contains(event.target as Node)) elsewhere(event) }
    window.addEventListener('pointerdown', pressed, options)
    return () => {
      window.removeEventListener('scroll', elsewhere, options)
      window.removeEventListener('pointerdown', pressed, options)
      if (closeOpenRow === close) closeOpenRow = null
    }
  }, [open])

  const run = (action: SwipeAction) => {
    if (action.removes) {
      // It leaves to the side it was pushed to; should it still be there afterwards, it comes back.
      move(-(row.current?.offsetWidth ?? 400), true)
      setTimeout(() => rest(false), 1_200)
    } else rest(false)
    action.onSelect()
  }

  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === 'mouse' || !event.isPrimary) return
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, start: open ? -sides.reveal : 0, moving: false, offset: 0, last: { x: event.clientX, at: event.timeStamp }, velocity: 0, armed: false }
  }
  const onPointerMove = (event: PointerEvent) => {
    const current = drag.current
    if (!current || event.pointerId !== current.pointer) return
    const dx = event.clientX - current.x
    if (!current.moving) {
      const starts = swipeStarts(current, dx, event.clientY - current.y, sides, open)
      if (starts === false) drag.current = null
      if (!starts) return
      current.moving = true
      // From here the row starts under the finger, without a jump of the distance it took to know.
      current.x = event.clientX
      row.current?.setPointerCapture(event.pointerId)
      return
    }
    const elapsed = event.timeStamp - current.last.at
    if (elapsed > 0) current.velocity = 0.7 * ((event.clientX - current.last.x) / elapsed) + 0.3 * current.velocity
    current.last = { x: event.clientX, at: event.timeStamp }
    current.offset = swipeOffset(current.start, dx, sides)
    move(current.offset, false)
    const armed = Boolean(lead) && current.offset >= LEAD_COMMIT
    if (armed !== current.armed) {
      current.armed = armed
      row.current?.toggleAttribute('data-armed', armed)
      if (armed) haptic('threshold')
    }
  }
  const onPointerEnd = (event: PointerEvent) => {
    const current = drag.current
    if (!current || event.pointerId !== current.pointer) return
    drag.current = null
    row.current?.removeAttribute('data-armed')
    if (!current.moving) {
      // A tap on a row that stands open puts it back.
      if (open && event.type === 'pointerup' && !(event.target as Element).closest('.swipe-actions')) { swallowNextClick(); rest(false) }
      return
    }
    swallowNextClick()
    // A finger that paused before lifting has no speed left.
    const velocity = event.timeStamp - current.last.at > 90 ? 0 : current.velocity
    const end = event.type === 'pointercancel' ? 'closed' : settleSwipe(current.offset, velocity, sides)
    rest(end === 'open')
    if (end === 'lead' && lead) lead.onSelect()
  }

  return (
    <div {...data} ref={row} className="swipe-row" data-swipe-open={open || undefined} style={{ '--reveal': `${sides.reveal}px` } as CSSProperties}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}>
      {lead ? <span aria-hidden className="swipe-lead"><span>{lead.icon}</span></span> : null}
      <div className="swipe-content">{children}</div>
      <div className="swipe-actions" inert={!open}>
        {actions.map((action) => (
          <button key={action.label} type="button" onClick={() => run(action)} className={cx('swipe-action', action.tone === 'critical' && 'swipe-action-critical')}>
            {action.icon}<span>{action.label}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
