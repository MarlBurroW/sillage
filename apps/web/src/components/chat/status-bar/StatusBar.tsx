import { ChevronRight, SlidersHorizontal } from 'lucide-react'
import { useContext, useLayoutEffect, useRef, useState } from 'react'
import { Tooltip } from '../../ui/Tooltip'
import { IconButton, Popover, cx } from '../../ui'
import * as Sheet from '../../ui/Sheet'
import { useLocale, useTranslate } from '../../../lib/i18n'
import type { StatusData } from '../../../lib/status-data'
import type { StatusItem } from '../../../lib/status-bar'
import { useNow } from '../../../lib/now'
import { togetherSignals, TurnNowContext } from '../../../lib/turn-now'
import { useMediaQuery, usePhoneLayout } from '../../../lib/viewport'
import { statusPieces, type StatusPiece, type StatusPlace } from './pieces'

/** Matches `gap-3` between pieces. */
const GAP = 12
/** Room kept for "+N" and for the settings button, measured once rendered. */
const MORE_WIDTH = 32
const CONFIGURE_WIDTH = 34

/** Words a line needs for its own buttons and sheet. */
interface StatusLineLabels {
  /** The whole line, for the touch button and the "+N" popover. */
  line: string
  sheetTitle: string
}

/** The line's own way into its settings; without it, something around the line leads there. */
interface StatusLineConfigure {
  /** Of the button at the end of the line. */
  label: string
  /** Of the button under the touch sheet. */
  sheet: string
  open: () => void
}

/**
 * The status line under the composer, in place of the old fixed row. One line at every width:
 * pieces show in the account's order while they fit, the rest goes behind "+N". The shortcut
 * reminder keeps the far right and is the first to go, without counting in "+N": it is a hint,
 * not information.
 *
 * With a mouse, a piece shows its detail on hover and opens where it comes from. On touch
 * screens, where hover does not exist, the whole line opens the full list instead.
 */
export function StatusBar({ items, data, onConfigure, onOpen, preview = false }: {
  items: StatusItem[]
  data: StatusData
  onConfigure: () => void
  onOpen: (place: StatusPlace) => void
  /** Settings preview: same rendering, nothing to open. */
  preview?: boolean
}) {
  const t = useTranslate()
  const locale = useLocale()
  const compact = useMediaQuery('(max-width: 639px)')
  const phone = usePhoneLayout()
  const touch = useMediaQuery('(pointer: coarse)')
  // Resets move with time even when no figure does, as on the wall's band.
  const now = useNow(60_000)
  // Sub-agents and background work stand over the field (`togetherSignals`): not said twice.
  const besides = togetherSignals(useContext(TurnNowContext)?.signals ?? []).some(({ kind }) => kind === 'subagents' || kind === 'background')
  const pieces = items.filter((item) => preview || (item.key !== 'cli' && !(item.key === 'agents' && besides)))
    .flatMap((item) => statusPieces(item, data, { compact, phone, touch, t, locale, now }))
  return (
    <StatusLine pieces={pieces} onOpen={onOpen} preview={preview} side="top" ends={!preview}
      className={preview ? 'px-1.5 pt-1' : 'min-w-0 flex-1'} data-status-bar=""
      labels={{ line: t('statusBar.label'), sheetTitle: t('statusBar.sheet.title') }}
      configure={{ label: t('statusBar.configure'), sheet: t('statusBar.sheet.customize'), open: onConfigure }} />
  )
}

/**
 * Lays pieces out on one line, whatever they describe: the composer's status line and the
 * Activity wall's indicator band. `P` is where a piece leads when chosen.
 */
export function StatusLine<P>({ pieces, labels, configure, onOpen, preview = false, side, ends = false, className, ...rest }: {
  pieces: StatusPiece<P>[]
  labels: StatusLineLabels
  configure?: StatusLineConfigure
  onOpen: (place: P) => void
  preview?: boolean
  /** Where the "+N" popover opens: away from the screen edge the line sits on. */
  side: 'top' | 'bottom'
  /** The pieces stand against the end of the line, whose beginning is someone else's. */
  ends?: boolean
  className?: string
  [data: `data-${string}`]: string | undefined
}) {
  const t = useTranslate()
  const touch = !useMediaQuery('(hover: hover) and (pointer: fine)')
  const ordered = [...pieces.filter((piece) => !piece.end), ...pieces.filter((piece) => piece.end)]
  const row = useRef<HTMLDivElement>(null)
  const ruler = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(ordered.length)
  const [sheet, setSheet] = useState(false)
  const [more, setMore] = useState(false)
  const inlineConfigure = !touch && !preview ? configure : undefined

  // Measured on every render: the turn clock, agents and quotas change widths as they move.
  useLayoutEffect(() => {
    const measure = () => {
      if (!row.current || !ruler.current) return
      const widths = Array.from(ruler.current.children, (child) => (child as HTMLElement).offsetWidth)
      const available = row.current.clientWidth - (inlineConfigure ? CONFIGURE_WIDTH : 0)
      const total = widths.reduce((sum, width, index) => sum + width + (index ? GAP : 0), 0)
      let count = widths.length
      if (total > available) {
        let used = 0
        count = 0
        for (const [index, width] of widths.entries()) {
          const next = used + width + (index ? GAP : 0)
          if (next + GAP + MORE_WIDTH > available) break
          used = next
          count += 1
        }
      }
      setFit((current) => (current === count ? current : count))
    }
    measure()
    const observer = new ResizeObserver(measure)
    if (row.current) observer.observe(row.current)
    return () => observer.disconnect()
  })

  const shown = ordered.slice(0, fit)
  const hidden = ordered.slice(fit).filter((piece) => !piece.end)
  const main = shown.filter((piece) => !piece.end)
  const tail = shown.filter((piece) => piece.end)
  const open = (place: P | undefined) => { if (place !== undefined && !preview) onOpen(place) }

  const inline = (piece: StatusPiece<P>) => (touch || preview) ? (
    <span key={piece.id} className={cx('flex shrink-0 items-center', piece.end && !ends && 'ml-auto')}>{piece.node}</span>
  ) : (
    <Tooltip key={piece.id} label={(
      <span className="whitespace-pre-line">
        {piece.title ? <span className="block font-medium text-ink">{piece.title}</span> : null}
        {piece.detail}
      </span>
    )}>
      <button type="button" onClick={() => open(piece.opens)}
        className={cx(
          'flex shrink-0 items-center rounded-sm focus-visible:outline-2 focus-visible:outline-accent',
          piece.opens !== undefined ? 'hover:text-ink' : 'cursor-default',
          piece.end && !ends && 'ml-auto',
        )}>
        {piece.node}
      </button>
    </Tooltip>
  )
  const moreBadge = hidden.length > 0 ? (
    <span aria-hidden className="shrink-0 rounded border border-line px-1 leading-4 text-ink-soft">+{hidden.length}</span>
  ) : null

  return (
    <div className={cx('relative min-w-0 text-[0.6875rem] text-ink-faint', className)} {...rest}>
      {/* Invisible copy at natural width, to decide how many pieces fit. */}
      <div ref={ruler} aria-hidden className="pointer-events-none invisible absolute top-0 left-0 flex gap-3 whitespace-nowrap">
        {ordered.map((piece) => <span key={piece.id} className="flex shrink-0 items-center">{piece.node}</span>)}
      </div>

      {touch && !preview ? (
        <button ref={row as React.RefObject<HTMLButtonElement & HTMLDivElement>} type="button" onClick={() => setSheet(true)}
          aria-label={labels.line} aria-haspopup="dialog"
          className={cx('flex min-h-7 w-full min-w-0 items-center gap-3 overflow-hidden whitespace-nowrap rounded-sm text-left focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:min-h-11', ends && 'justify-end')}>
          {main.map(inline)}
          {moreBadge}
          {tail.map(inline)}
        </button>
      ) : (
        <div ref={row} className={cx('flex min-h-7 min-w-0 items-center gap-3 overflow-hidden whitespace-nowrap', ends && 'justify-end')}>
          {main.map(inline)}
          {hidden.length > 0 && !preview ? (
            <Popover open={more} onOpenChange={setMore} label={labels.line} side={side} align="end"
              trigger={(
                <button type="button" aria-label={t('statusBar.more', { count: hidden.length })}
                  className="shrink-0 rounded-sm hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
                  {moreBadge}
                </button>
              )}>
              <div className="w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto p-1">
                <PieceList pieces={hidden} onOpen={(place) => { setMore(false); open(place) }} />
              </div>
            </Popover>
          ) : moreBadge}
          {tail.map(inline)}
          {inlineConfigure ? (
            <span className={cx('flex shrink-0', ends ? '-ml-1.5' : tail.length === 0 && 'ml-auto')}>
              <IconButton label={inlineConfigure.label} size="sm" onClick={inlineConfigure.open}>
                <SlidersHorizontal size={ends ? 14 : 12} />
              </IconButton>
            </span>
          ) : null}
        </div>
      )}

      <Sheet.Root open={sheet} onOpenChange={setSheet}>
        <Sheet.Content width="24rem" className="inset-auto right-4 bottom-4 m-0 max-h-[80dvh]">
          <Sheet.Header title={labels.sheetTitle} />
          <Sheet.Body className="px-1.5 py-1.5">
            {/* Everything, not only what overflowed: the line is a summary, this is the full view. */}
            <PieceList pieces={ordered.filter((piece) => !piece.end)} onOpen={(place) => { setSheet(false); open(place) }} />
          </Sheet.Body>
          {configure ? <Sheet.Footer className="px-2 py-2 [--sheet-end:0.5rem]">
            <button type="button" onClick={() => { setSheet(false); configure.open() }}
              className="flex min-h-11 w-full items-center justify-center gap-2 rounded-md text-sm text-ink-soft hover:bg-surface-high hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
              <SlidersHorizontal size={15} className="roomy:size-4" />{configure.sheet}
            </button>
          </Sheet.Footer> : null}
        </Sheet.Content>
      </Sheet.Root>
    </div>
  )
}

/** Name, value and detail of each piece; rows that lead somewhere are buttons. */
export function PieceList<P>({ pieces, onOpen }: { pieces: StatusPiece<P>[]; onOpen: (place: P) => void }) {
  return (
    <ul className="flex flex-col">
      {pieces.map((piece) => {
        const body = (
          <>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex items-center justify-between gap-3 text-sm">
                {/* The name stays whole; a long value (worktree state, previews) truncates instead. */}
                <span className="shrink-0 text-ink-soft">{piece.name}</span>
                <span className="min-w-0 truncate text-right text-ink">{piece.value}</span>
              </span>
              <span className="whitespace-pre-line text-xs leading-relaxed text-ink-faint">{piece.detail}</span>
            </span>
            {piece.opens !== undefined ? <ChevronRight size={15} aria-hidden className="shrink-0 text-ink-faint roomy:size-4" /> : <span aria-hidden className="w-[15px] shrink-0" />}
          </>
        )
        return (
          <li key={piece.id}>
            {piece.opens !== undefined ? (
              <button type="button" onClick={() => onOpen(piece.opens as P)}
                className="flex min-h-11 w-full items-center gap-2 rounded-md px-2.5 py-2 text-left hover:bg-surface-high focus-visible:outline-2 focus-visible:outline-accent">
                {body}
              </button>
            ) : <div className="flex min-h-11 items-center gap-2 px-2.5 py-2">{body}</div>}
          </li>
        )
      })}
    </ul>
  )
}
