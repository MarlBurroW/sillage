import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { useRovingFocus } from '../../lib/roving-focus'
import { useWallIndicators } from '../../lib/wall-indicators'
import { CRITICAL_RATIO, GaugeRingArcs, WARN_RATIO } from '../chat/ContextMeter'
import { PieceList } from '../chat/status-bar/StatusBar'
import { cx, Popover } from '../ui'
import { Meter } from '../ui/Figure'
import { Tooltip } from '../ui/Tooltip'
import { useIndicatorPieces, type IndicatorGauge, type IndicatorPiece, type IndicatorPlace } from './indicator-pieces'
import { useIndicatorPlaces } from './WallIndicators'

const PIECE = '[data-wall-piece]'

/**
 * Tries on the line itself what gives way so that nothing overflows nor scrolls: the word « Today »,
 * then whole pieces behind « +N », the least used quotas first, then the other windows of the quota
 * left: showing them all never looks as if it did nothing. Then the rest, from the end. Told in the
 * `hidden` attribute, which React never writes here; returns the pieces put away.
 */
function giveWay(line: HTMLElement): string[] {
  const pieces = [...line.querySelectorAll<HTMLElement>(PIECE)]
  const more = line.querySelector<HTMLElement>('[data-wall-more]')
  for (const node of line.querySelectorAll<HTMLElement>('[hidden]')) node.hidden = false
  if (more) more.hidden = true
  const over = () => line.scrollWidth > line.clientWidth
  if (!over()) return []
  const words = line.querySelector<HTMLElement>('[data-wall-spare-word]')
  if (words) words.hidden = true
  const quotas = pieces.filter((node) => node.dataset.peak).sort((a, b) => Number(a.dataset.peak) - Number(b.dataset.peak))
  const last = quotas.pop()
  const away: string[] = []
  const put = (node: HTMLElement) => {
    if (!over()) return
    node.hidden = true
    if (more) more.hidden = false
    away.push(node.dataset.wallPiece!)
  }
  quotas.forEach(put)
  if (over()) for (const gauge of last?.querySelectorAll<HTMLElement>('[data-spare]') ?? []) gauge.hidden = true
  for (const node of pieces.filter((one) => !one.dataset.peak).reverse()) put(node)
  if (last) put(last)
  return away
}

/**
 * The band of indicators above the wall, on larger screens: what the account can still spend and what
 * the machine holds, at a glance while the sessions work. There as soon as one is chosen, even before
 * a first value, so that the cards never move when a source answers late. Chosen from the wall's
 * display menu.
 */
export function DeskIndicators() {
  const t = useTranslate()
  const { items } = useWallIndicators()
  const pieces = useIndicatorPieces(items)
  const { open, panel } = useIndicatorPlaces()
  const [away, setAway] = useState<string[]>([])
  const [listing, setListing] = useState(false)
  const line = useRef<HTMLDivElement | null>(null)
  const rove = useRovingFocus<HTMLDivElement>({ axis: 'x' })
  const measure = useCallback(() => {
    if (!line.current || line.current.clientWidth === 0) return
    const found = giveWay(line.current)
    setAway((before) => before.join() === found.join() ? before : found)
  }, [])
  // At every render: ages, resets and figures change the width of what says them.
  useLayoutEffect(measure)
  const shown = items.some((item) => item.on)
  useEffect(() => {
    const node = line.current
    if (!node) return
    const sizes = new ResizeObserver(() => flushSync(measure))
    sizes.observe(node)
    let gone = false
    void document.fonts?.ready.then(() => { if (!gone) measure() })
    return () => { gone = true; sizes.disconnect() }
  }, [measure, shown])
  const ref = useCallback((node: HTMLDivElement | null) => {
    line.current = node
    return rove(node)
  }, [rove])
  if (!shown) return null

  const hidden = pieces.filter((piece) => away.includes(piece.id))
  return (
    <>
      <div ref={ref} className="wall-band" role="toolbar" aria-label={t('wall.indicators.label')} data-wall-indicators>
        {pieces.map((piece) => <Piece key={piece.id} piece={piece} onOpen={open} />)}
        <span className="contents">
          <Popover open={listing && hidden.length > 0} onOpenChange={setListing} label={t('wall.indicators.label')} side="bottom" align="end"
            trigger={<button type="button" data-wall-more="" aria-label={t('statusBar.more', { count: hidden.length })} className="wall-piece wall-piece-more">+{hidden.length}</button>}>
            <div className="w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto p-1">
              <PieceList pieces={hidden.map((piece) => piece.gauges ? piece : { ...piece, value: piece.words })} onOpen={(place) => { setListing(false); open(place) }} />
            </div>
          </Popover>
        </span>
      </div>
      {panel}
    </>
  )
}

function Piece({ piece, onOpen }: { piece: IndicatorPiece; onOpen: (place: IndicatorPlace) => void }) {
  const { icon, label, gauges = [], figure, words, opens, peak } = piece
  const shared = { 'data-wall-piece': piece.id, 'data-peak': peak, className: 'wall-piece' }
  const content = <>
    <span aria-hidden="true" className="wall-piece-icon">{icon}</span>
    <span className="text-ink-soft" data-wall-spare-word={piece.id === 'today' ? '' : undefined}>{label}</span>
    {gauges.map((gauge, index) => <Gauge key={gauge.id} {...gauge} spare={index > 0} />)}
    {figure ? <b>{figure}</b> : null}
    {words ? <span className="tabular-nums">{words}</span> : null}
  </>
  return (
    <Tooltip side="bottom" label={
      <span className="whitespace-pre-line">
        <span className="block font-medium text-ink">{piece.title ?? piece.name}</span>
        {piece.detail}
      </span>
    }>
      {opens?.kind === 'page'
        ? <Link {...shared} to={opens.to}>{content}</Link>
        : <button type="button" {...shared} onClick={() => { if (opens) onOpen(opens) }}>{content}</button>}
    </Tooltip>
  )
}

function Gauge({ label, ratio, text, format, outdated, spare }: IndicatorGauge & { spare: boolean }) {
  const tone = ratio >= CRITICAL_RATIO ? 'critical' : ratio >= WARN_RATIO ? 'caution' : undefined
  return (
    <span className={cx('wall-gauge', outdated && 'opacity-50')} data-tone={tone} data-spare={spare ? '' : undefined}>
      {label ? <span>{label}</span> : null}
      {format === 'bar' ? <Meter value={ratio} tone={tone} role="presentation" className="w-10" /> : null}
      {format === 'ring' ? <svg aria-hidden="true" width={14} height={14} viewBox="0 0 14 14"><GaugeRingArcs center={7} radius={5.5} fill={Math.min(Math.max(ratio, 0), 1)} mark={null} /></svg> : null}
      <b>{format === 'text' && text ? text : `${Math.round(ratio * 100)} %`}</b>
    </span>
  )
}
