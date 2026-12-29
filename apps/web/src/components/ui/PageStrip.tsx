import { ChevronDown, Search, X } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { TABS_LINE_PX } from '../../lib/bar-fit'
import { edgeFade } from '../../lib/edge-fade'
import { useTranslate } from '../../lib/i18n'
import { rootScale } from '../../lib/root-scale'
import { rove } from '../../lib/roving-focus'
import { cx } from './cx'
import { usePagePlace } from './page-place'
import { KeyTip, Tooltip } from './Tooltip'

/** What a strip has room for: all of it, its icons without their words, or less still: it then scrolls. */
type StripRoom = 'whole' | 'lean' | 'tight'
const StripRoomContext = createContext<StripRoom>('whole')

const STOP = { axis: 'x', choices: true } as const

/** Whether everything in the line ends before its end margin. */
function fits(line: HTMLElement): boolean {
  const last = line.lastElementChild
  if (!last) return true
  const box = getComputedStyle(line)
  return last.getBoundingClientRect().right + Number.parseFloat(getComputedStyle(last).marginRight)
    <= line.getBoundingClientRect().right - Number.parseFloat(box.paddingRight) + 0.5
}

/**
 * Each way is tried on the line itself, from the roomiest, in the same frame: words that are hidden
 * have no width to add up. Told by the line's own content, which a page fills with whatever filters it has.
 */
function useStripRoom(paged: boolean) {
  const line = useRef<HTMLDivElement | null>(null)
  const [room, setRoom] = useState<StripRoom>('whole')
  const measure = useCallback(() => {
    const node = line.current
    if (!node || node.clientWidth === 0) return
    // A page's own rule: a panel is always that narrow, and keeps its words as long as they fit.
    const narrow = paged && node.clientWidth < TABS_LINE_PX * rootScale()
    const at = node.scrollLeft
    const found = (narrow ? ['lean'] as const : ['whole', 'lean'] as const).find((way) => { node.dataset.room = way; return fits(node) }) ?? 'tight'
    node.dataset.room = found
    // Tried without scrolling, it is back at its start.
    if (found === 'tight') node.scrollLeft = at
    setRoom(found)
  }, [paged])
  useLayoutEffect(measure)
  useEffect(() => {
    const node = line.current
    if (!node) return
    const sizes = new ResizeObserver(() => flushSync(measure))
    sizes.observe(node)
    // A filter takes a longer value without the strip being told.
    const texts = new MutationObserver(measure)
    texts.observe(node, { childList: true, characterData: true, subtree: true })
    let gone = false
    void document.fonts?.ready.then(() => { if (!gone) measure() })
    return () => { gone = true; sizes.disconnect(); texts.disconnect() }
  }, [measure])
  const ref = useCallback((node: HTMLDivElement | null) => {
    line.current = node
    if (!node) return undefined
    // Its filters are one Tab stop, arrows inside, a segmented choice among them; its search keeps its own.
    const fade = edgeFade(node, 32)
    const stop = rove(node, () => STOP)
    return () => { stop(); fade?.() }
  }, [])
  return { room, ref }
}

/** What has the focus in there, and the caret of a field, survive a move: taken out of the page for an instant, it would lose both. */
function moveInto(place: Element | null | undefined, box: HTMLElement): void {
  if (!place || box.parentElement === place) return
  const active = document.activeElement
  const held = active instanceof HTMLElement && box.contains(active) ? active : null
  const caret = held instanceof HTMLInputElement ? [held.selectionStart, held.selectionEnd] as const : null
  place.append(box)
  if (!held || document.activeElement === held) return
  held.focus({ preventScroll: true })
  if (caret && caret[0] !== null) (held as HTMLInputElement).setSelectionRange(caret[0], caret[1])
}

/**
 * The one line under a page's bar, for what is looked at rather than where one is: a search first,
 * then the filters, then at the right (after `StripSpace`) what acts on the whole list. Only when a
 * page has something to filter: a single group keeps its controls in its own head. The search is one
 * Tab stop, all that stands beside it another: ← and → go through them.
 *
 * On a page too narrow for the tabs to stay in the bar, they take this line, and what it held goes to
 * the head of the page's content; `keep` leaves both, one under the other (Activity).
 */
export function PageStrip({ label, keep = false, className, children }: {
  /** Names the group for a screen reader. */
  label?: string
  keep?: boolean
  className?: string
  children: ReactNode
}) {
  const page = usePagePlace()
  const moved = Boolean(page && page.narrow && page.tabs && !keep)
  const head = page?.head ?? null
  const spot = useRef<HTMLDivElement>(null)
  const { room, ref } = useStripRoom(page !== null)
  // One box that goes from a place to the other: what is typed in it, and the focus, survive the page getting narrower.
  const [box] = useState(() => {
    const node = document.createElement('div')
    node.className = 'contents'
    return node
  })
  // A child's effects come first: whatever the strip measures of itself, it does once more when it is in the page.
  useLayoutEffect(() => { moveInto(moved ? head : spot.current, box) }, [box, moved, head])
  return (
    <>
      <div ref={spot} className="contents" />
      {createPortal(
        <StripRoomContext value={room}>
          <div ref={ref} role="group" aria-label={label} data-room={room} data-moved={moved ? '' : undefined} className={cx('desk-strip', className)}>{children}</div>
        </StripRoomContext>, box)}
    </>
  )
}

/** Between the filters and what stands at the right of a strip. */
export function StripSpace() {
  return <span className="min-w-0 flex-1" />
}

/**
 * A button of a strip: a filter, an order, what acts on the whole list. A filter that is on holds its
 * choice and takes the accent. Where the strip has no room for them all, the icon stays alone, its words in a tooltip.
 */
export function StripButton({ icon, label, value, detail, on = Boolean(value), opens = false, shortcut, tip, className, ...props }: Omit<ComponentPropsWithRef<'button'>, 'children' | 'value'> & {
  /** Drawn at 14 px. */
  icon: ReactNode
  label: string
  /** What a filter keeps, in place of its name. */
  value?: string | null
  /** Fainter, after it: the figure that tells two of the same name apart. */
  detail?: string
  /** Takes the accent: a filter that is on, by default as soon as it has a value. */
  on?: boolean
  /** It opens a list of choices: a small arrow says so. */
  opens?: boolean
  shortcut?: string
  /** What its name leaves out, in the tooltip at any width: another way to the same place. */
  tip?: string
}) {
  const lean = useContext(StripRoomContext) !== 'whole'
  // Said in full where the words on it are cut short.
  const name = props['aria-label'] ?? label
  return (
    <Tooltip label={<KeyTip label={tip && !lean ? tip : label} detail={tip ? lean ? tip : null : detail && value ? `${value} ${detail}` : value} shortcut={shortcut} />} side="bottom" disabled={!lean && !shortcut && !value && !tip}>
      <button type="button" data-ghost="low" {...props} data-on={on ? '' : undefined} aria-label={value ? `${name}, ${value}${detail ? ` ${detail}` : ''}` : name} className={cx('desk-strip-button', className)}>
        {icon}
        <span className="desk-strip-words truncate">{value || label}</span>
        {detail ? <span className="desk-strip-words text-ink-faint tabular-nums">{detail}</span> : null}
        {opens ? <ChevronDown size={12} aria-hidden="true" className="desk-strip-arrow" /> : null}
      </button>
    </Tooltip>
  )
}

/** Asked by a window or a panel, which hears `Escape` before what it holds: this one is for a search with something in it. */
export const emptiesSearch = ({ target }: Event): boolean => target instanceof HTMLInputElement && target.value !== '' && target.closest('.desk-search') !== null

/** The search of a strip, of a column or of a group's head. `Escape` empties it, then leaves it. */
export function StripSearch({ value, onChange, label, placeholder = label, className, onKeyDown, ref, ...props }: Omit<ComponentPropsWithRef<'input'>, 'value' | 'onChange'> & {
  value: string
  onChange: (value: string) => void
  label: string
}) {
  const t = useTranslate()
  const field = useRef<HTMLInputElement>(null)
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    // Left to this field by the window it is in (`emptiesSearch`).
    const left = event.defaultPrevented && value !== ''
    onKeyDown?.(event)
    if ((event.defaultPrevented && !left) || event.key !== 'Escape') return
    // The first press is the field's own: a window under it stays open.
    if (value) {
      event.preventDefault()
      event.stopPropagation()
      onChange('')
    } else event.currentTarget.blur()
  }
  return (
    <span className={cx('desk-search', className)}>
      <Search size={14} aria-hidden="true" />
      <input
        {...props}
        ref={(node) => {
          field.current = node
          if (typeof ref === 'function') return ref(node)
          if (ref) ref.current = node
        }}
        type="search" enterKeyHint="search" autoComplete="off" spellCheck={false}
        aria-label={label} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} onKeyDown={keys}
      />
      {value ? (
        <button type="button" tabIndex={-1} aria-label={t('desk.search.clear')} className="desk-search-clear" onClick={() => { onChange(''); field.current?.focus() }}>
          <X size={14} aria-hidden="true" />
        </button>
      ) : null}
    </span>
  )
}
