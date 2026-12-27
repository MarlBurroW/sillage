import { Check, ChevronsDown } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { useTranslate } from '../../../lib/i18n'
import type { PanPoint } from '../../../lib/momentum-pan'
import { TooltipButton } from '../../ui/Tooltip'
import type { SelectionEnd, TerminalTouch, TouchOverlay as Overlay } from './touch'

const BAR_HEIGHT = 44
const GAP = 10
const MARGIN = 6
/** Room a finger gets around a selection end, whatever its drawing. */
const GRAB = 44
/** How long « Copied » stays before the selection leaves. */
const COPIED_MS = 700

/**
 * Over a terminal held by a finger: the two ends of the selection and a small bar with what to do
 * with it. Nothing is ever pasted by the press itself, only by its button.
 */
export function HeldSelection({ held, touch, onCopy, onPaste, onSend }: {
  held: NonNullable<Overlay['held']>
  touch: TerminalTouch
  onCopy: () => void
  onPaste: () => void
  /** Absent where no message can take it. */
  onSend?: () => void
}) {
  const t = useTranslate()
  const bar = useRef<HTMLDivElement>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(touch.dismiss, COPIED_MS)
    return () => clearTimeout(timer)
  }, [copied, touch])

  // Above the text like the system's own, below it for want of room, and never past the sides.
  useLayoutEffect(() => {
    const node = bar.current
    const area = node?.offsetParent
    if (!node || !area) return
    const above = held.top - GAP - BAR_HEIGHT
    const below = held.bottom + GAP
    const room = area.clientHeight - MARGIN - BAR_HEIGHT
    node.style.top = `${above >= MARGIN ? above : below <= room ? below : room / 2}px`
    node.style.left = `${Math.max(MARGIN, Math.min(area.clientWidth - MARGIN - node.offsetWidth, held.x - node.offsetWidth / 2))}px`
  })

  /** `short` where four of them share the width of a narrow phone. */
  const action = (label: string, run: () => void, short?: string) => (
    <button type="button" aria-label={short ? label : undefined} onPointerDown={(event) => event.preventDefault()} onClick={run}
      className="flex h-11 items-center gap-1.5 px-3.5 whitespace-nowrap active:bg-accent-wash">
      {short ?? label}
    </button>
  )

  return (
    <>
      {held.ends ? <>
        <End end="start" at={held.ends.start} row={held.row} touch={touch} />
        <End end="end" at={held.ends.end} row={held.row} touch={touch} />
      </> : null}
      {held.live ? null : (
        <div ref={bar} role="toolbar" aria-label={t('terminal.selection')} data-terminal-selection
          className="surface absolute z-20 flex max-w-[calc(100%-0.75rem)] divide-x divide-line overflow-x-auto rounded-xl border border-line-strong text-sm font-medium text-ink shadow-pop transition-[opacity,scale] duration-150 ease-out [scrollbar-width:none] motion-reduce:transition-none starting:scale-95 starting:opacity-0">
          {copied ? (
            <span role="status" className="flex h-11 items-center gap-1.5 px-4"><Check size={15} className="text-positive" />{t('common.copied')}</span>
          ) : <>
            {held.ends ? action(t('terminal.view.copy.action'), () => { onCopy(); setCopied(true) }) : null}
            {action(t('terminal.view.paste.action'), onPaste)}
            {action(t('terminal.selection.all'), touch.selectAll, held.ends ? t('terminal.selection.all.short') : undefined)}
            {held.ends && onSend ? action(t('terminal.selection.send'), onSend, t('terminal.selection.send.short')) : null}
          </>}
        </div>
      )}
    </>
  )
}

/** One end of the selection: a stem as tall as its row, and a head to pull it by. */
function End({ end, at, row, touch }: { end: SelectionEnd; at: { x: number; y: number }; row: number; touch: TerminalTouch }) {
  /** From the finger to the middle of the character at this end: the end does not jump under the finger. */
  const grip = useRef<PanPoint | null>(null)
  const follow = (event: PointerEvent) => {
    if (grip.current) touch.extend(end, { x: event.clientX + grip.current.x, y: event.clientY + grip.current.y })
  }
  const release = () => {
    if (!grip.current) return
    grip.current = null
    touch.extended()
  }
  const starts = end === 'start'
  const top = starts ? at.y : at.y - row
  return (
    <span aria-hidden data-selection-end={end}
      onPointerDown={(event) => {
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        const area = (event.currentTarget.offsetParent as HTMLElement).getBoundingClientRect()
        grip.current = { x: area.left + at.x + (starts ? 2 : -2) - event.clientX, y: area.top + top + row / 2 - event.clientY }
      }}
      onPointerMove={follow}
      onPointerUp={release}
      onPointerCancel={release}
      className="absolute z-10 flex touch-none justify-center"
      style={{ left: at.x - GRAB / 2, top: top - (GRAB - row) / 2, width: GRAB, height: GRAB }}
    >
      <span className="absolute w-0.5 bg-accent" style={{ top: (GRAB - row) / 2, height: row }} />
      <span className="absolute size-3 rounded-full bg-accent" style={{ top: starts ? (GRAB - row) / 2 - 10 : (GRAB + row) / 2 - 2 }} />
    </span>
  )
}

/** Back to what the program prints now. Mice and keyboards have the scroll bar, and typing. */
export function BackToEnd({ onClick }: { onClick: () => void }) {
  const t = useTranslate()
  return (
    <TooltipButton type="button" aria-label={t('terminal.toEnd')} onPointerDown={(event) => event.preventDefault()} onClick={onClick}
      className="surface hidden size-11 items-center justify-center rounded-full border border-line-strong text-ink shadow-float transition-[opacity,scale] duration-150 active:scale-95 motion-reduce:transition-none pointer-coarse:flex starting:scale-90 starting:opacity-0">
      <ChevronsDown size={18} />
    </TooltipButton>
  )
}
