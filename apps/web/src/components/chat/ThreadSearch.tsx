import { TooltipButton } from '../ui/Tooltip'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { findRanges, nearestMatch, samePlace, supportsHighlight } from '../../lib/find-in-page'
import { useTranslate } from '../../lib/i18n'
import { useOverlayHistory } from '../../lib/overlay-history'
import type { ThreadScroll } from '../../lib/use-thread-scroll'
import { fieldAttributes } from '../../lib/field-kind'
import { keepTyping, keyboardIsOpen, lowerKeyboard } from '../../lib/viewport'
import { cx } from '../ui'

/** Highlight registry names kept in sync with CSS highlight selectors. */
const ALL = 'sg-find'
const CURRENT = 'sg-find-current'

/** Space above targeted occurrences to preserve context. */
const SCROLL_MARGIN_PX = 96

/** The match gone to, over the others, which are set again each time the thread changes and would cover it. */
function highlightCurrent(range: Range | undefined): void {
  if (!supportsHighlight() || !range) return
  const current = new Highlight(range)
  current.priority = 1
  CSS.highlights.set(CURRENT, current)
}

function clearHighlights(): void {
  if (!supportsHighlight()) return
  CSS.highlights.delete(ALL)
  CSS.highlights.delete(CURRENT)
}

/**
 * Search the displayed conversation. The owner loads earlier pages while this is open and
 * shows progress until the complete history is available. Custom
 * Highlight API colors ranges without DOM changes that would break Markdown/code. Without support,
 * scrolling and message rings still locate matches.
 *
 * It starts from the match nearest to what was being read when it opened, whatever the letters typed
 * on the way led to, and the reader who scrolls meanwhile moves that place along.
 */
export function ThreadSearch({
  scroller,
  thread,
  open,
  onClose,
  /** Changes for every received event, triggering match recomputation. */
  revision,
  loading = false,
  phoneContext,
}: {
  scroller: RefObject<HTMLDivElement | null>
  thread: ThreadScroll
  open: boolean
  onClose: () => void
  revision: number
  loading?: boolean
  /** A linked machine must stay identifiable while the phone header is hidden. */
  phoneContext?: ReactNode
}) {
  const [query, setQuery] = useState('')
  const [count, setCount] = useState(0)
  const [index, setIndex] = useState(0)
  /** One more for each match to go to, which finding the same ones again is not. */
  const [visit, setVisit] = useState(0)
  const ranges = useRef<Range[]>([])
  /** `index`, for what runs between two renders. */
  const at = useRef(0)
  /** What the matches in `ranges` were found for. */
  const searched = useRef('')
  /** The line being read, where it was on the screen, and the position the search last left the thread at. */
  const origin = useRef<{ element: Element; offset: number; position: number } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const t = useTranslate()

  // It covers the header on a phone: Back leaves the search, not the conversation.
  useOverlayHistory(open, onClose, { ofPage: true })

  // Ranges belong to thread DOM and cannot survive closing or conversation changes.
  useEffect(() => clearHighlights, [])

  /**
   * Escape closes from anywhere, including next/previous buttons where focus otherwise left the
   * search bar open.
   */
  useEffect(() => {
    if (!open) return

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onClose()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  const readFrom = useCallback(() => {
    const row = thread.rowInView()
    origin.current = row && { ...row, position: thread.position }
  }, [thread])

  useEffect(() => {
    if (open) {
      readFrom()
      input.current?.focus()
    } else {
      clearHighlights()
      setQuery('')
      setCount(0)
      setIndex(0)
      ranges.current = []
      at.current = 0
      searched.current = ''
    }
  }, [open, readFrom])

  /** Reread matches from the currently displayed thread. */
  const refresh = useCallback((): Range[] => {
    const container = scroller.current
    const before = searched.current === query ? ranges.current[at.current] : undefined
    const found = container ? findRanges(container, query) : []
    ranges.current = found

    if (found.length > 0) {
      // Retain the current occurrence: earlier activity loaded above it, or a turn that ends, must
      // not take the reader to another one.
      let next = before ? samePlace(found, before) : -1
      if (next === -1) {
        if (!before && origin.current && Math.abs(thread.position - origin.current.position) > 1) readFrom()
        const from = before ? null : origin.current
        const moved = from?.element.isConnected ? thread.offsetOf(from.element) - from.offset : 0
        next = nearestMatch(found.length, (match) => thread.offsetOf(found[match]!) - moved, thread.boxHeight)
        if (!before) setVisit((count) => count + 1)
      }
      at.current = next
      searched.current = query
    } else at.current = 0
    setCount(found.length)
    setIndex(at.current)

    if (supportsHighlight()) {
      if (found.length === 0) clearHighlights()
      else CSS.highlights.set(ALL, new Highlight(...found))
    }
    highlightCurrent(found[at.current])

    return found
  }, [query, readFrom, scroller, thread])

  useEffect(() => {
    if (open) refresh()
  }, [open, refresh, revision])

  /** Promote an occurrence and bring it into view. */
  const latest = useRef(refresh)
  useLayoutEffect(() => { latest.current = refresh })
  useEffect(() => {
    const container = scroller.current
    if (!open || !container || visit === 0) return

    // Collapsed ranges indicate DOM redraw since searching: browsers reanchor them to parents and
    // lose their location.
    const range = ranges.current[at.current]?.collapsed ? latest.current()[at.current] : ranges.current[at.current]
    if (!range) return
    highlightCurrent(range)

    // A match inside a fold (an answered plan, a notice's details) has no place on screen until it opens.
    for (let fold = range.startContainer.parentElement?.closest('details'); fold && container.contains(fold); fold = fold.parentElement?.closest('details')) fold.open = true
    // Those of the desktop's lines are not `details` (StepLine).
    range.startContainer.parentElement?.closest('[data-folded]')?.dispatchEvent(new Event('reveal'))
    // Nor one past where a phone cuts long content off (ClampedBlock).
    range.startContainer.parentElement?.closest('[data-clamped]')?.dispatchEvent(new Event('reveal'))

    thread.toMatch(range, SCROLL_MARGIN_PX)
    if (origin.current) origin.current.position = thread.position
  }, [open, scroller, thread, visit])

  if (!open) return null

  const step = (direction: 1 | -1) => {
    if (count === 0) return
    at.current = (at.current + direction + count) % count
    setIndex(at.current)
    setVisit((current) => current + 1)
    // Restore input focus after arrow clicks so further typing continues searching. On touch the
    // arrows leave the keyboard as it is, up or down.
    if (!window.matchMedia('(pointer: coarse)').matches) input.current?.focus()
  }

  const position = (
    <span className="shrink-0 text-xs text-ink-faint tabular-nums phone:min-w-0 phone:flex-1 phone:truncate phone:text-sm" role="status">
      {loading ? t('journal.history.loading') : query.trim() === ''
        ? ''
        : count === 0
          ? t('thread.search.noResults')
          : t('thread.search.position', { index: index + 1, count })}
    </span>
  )
  const button = 'flex size-7 shrink-0 items-center justify-center rounded text-ink-faint hover:text-ink disabled:opacity-40 roomy:disabled:opacity-45 phone:size-11'
  const arrows = (
    <>
      <TooltipButton type="button" onMouseDown={keepTyping} onClick={() => step(-1)} disabled={count === 0} aria-label={t('thread.search.previous')} className={button}>
        <ChevronUp className="size-4 phone:size-5" />
      </TooltipButton>
      <TooltipButton type="button" onMouseDown={keepTyping} onClick={() => step(1)} disabled={count === 0} aria-label={t('thread.search.next')} className={button}>
        <ChevronDown className="size-4 phone:size-5" />
      </TooltipButton>
    </>
  )

  return (
    <>
      {/* On a phone it takes the place of the header, which `data-finding` hides with the composer (ConversationPage). */}
      <div
        className={cx(
          'surface sticky top-[var(--header-height)] z-10 flex shrink-0 items-center gap-2',
          'border-b border-line px-3 py-1.5 phone:top-0 phone:pt-[calc(var(--sg-safe-top)+0.25rem)] phone:pr-1 phone:pb-1',
        )}
        data-thread-search
      >
        <Search size={15} className="shrink-0 text-ink-faint roomy:size-4" />
        <input
          {...fieldAttributes('search')}
          ref={input}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault()
            // The Search key of a phone shows what was found; the arrows go through it.
            if (keyboardIsOpen()) lowerKeyboard()
            else step(event.shiftKey ? -1 : 1)
          }}
          placeholder={t('thread.search.placeholder')}
          aria-label={t('thread.search.placeholder')}
          className="h-8 min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint phone:h-11 phone:text-base"
        />
        <div className="contents phone:hidden">
          {position}
          {arrows}
        </div>
        <TooltipButton type="button" onClick={onClose} aria-label={t('thread.search.close')} className={button}>
          <X className="size-4 phone:size-5" />
        </TooltipButton>
      </div>

      {/* Phones: under the thread, where the composer was, within the thumb's reach. */}
      <div className="surface order-last hidden shrink-0 items-center gap-1 border-t border-line pr-1 pb-safe pl-4 phone:flex" data-thread-search-results>
        {position}
        {phoneContext}
        {arrows}
      </div>
    </>
  )
}
