import { useQuery } from '@tanstack/react-query'
import { ExternalLink } from 'lucide-react'
import { useEffect, useRef, useState, type FocusEvent, type MouseEvent, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { lineTarget, type RevealTarget } from '../../lib/editor-reveal'
import { readFile } from '../../lib/files-io'
import { languageFromPath } from '../../lib/highlight'
import { useTranslate } from '../../lib/i18n'
import type { WorkspaceScope } from '../../lib/workspace-scope'
import { HighlightedCode } from './HighlightedCode'

/** Same delay as card previews: a pointer crossing the thread opens nothing. */
const HOVER_DELAY_MS = 250
const WIDTH_PX = 560
const ROOM_PX = 320
/** Lines shown around the target, and at most this many of a long range. */
const CONTEXT_LINES = 2
const MAX_RANGE_LINES = 12
/** Fixed so the target band can be placed by line count rather than measured. */
const LINE_PX = 18
/** Matches `py-2` on the gutter and the code. */
const PAD_PX = 8

interface Shown {
  path: string
  spec: string
  target: RevealTarget
  rect: DOMRect
  /** Opened by a tap: stays until dismissed and carries an Open button, hover can't do either. */
  pinned: boolean
}

/** File link with a line location beneath an event. */
function referenceOf(target: EventTarget | null): { element: HTMLElement; path: string; spec: string; target: RevealTarget } | null {
  const element = target instanceof Element ? target.closest<HTMLElement>('[data-sg-path][data-sg-line]') : null
  const path = element?.dataset.sgPath
  const spec = element?.dataset.sgLine
  const reveal = spec ? lineTarget(spec) : null
  return element && path && spec && reveal ? { element, path, spec, target: reveal } : null
}

/**
 * Thread links to a line or range preview those lines on hover or focus, so reading the agent's
 * answer does not mean opening the panel for each location. A tap pins the preview instead of
 * opening the file: on a phone the panel covers the thread, and a second tap or the Open button
 * goes on to the editor. Delegated through the container, like card references, because the links
 * are markdown-it HTML.
 */
export function useFileRefPreview(scope: WorkspaceScope | null, open: (path: string, target: RevealTarget) => void) {
  const [shown, setShown] = useState<Shown | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // A tap also emits mouseover; the hover path must not replace the pinned preview.
  const touch = useRef(false)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  const pinned = shown?.pinned ?? false
  useEffect(() => {
    if (!pinned) return
    const dismiss = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[data-file-ref-preview], [data-sg-line]')) return
      setShown(null)
    }
    const close = () => setShown(null)
    document.addEventListener('pointerdown', dismiss, true)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [pinned])

  const show = (target: EventTarget | null, delay: number) => {
    const reference = referenceOf(target)
    if (!reference || !scope || touch.current || shown?.pinned) return
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setShown({ ...reference, rect: reference.element.getBoundingClientRect(), pinned: false }), delay)
  }
  const hide = (target: EventTarget | null, next: EventTarget | null) => {
    const reference = referenceOf(target)
    if (!reference || (next instanceof Node && reference.element.contains(next))) return
    if (timer.current) clearTimeout(timer.current)
    setShown((current) => (current?.pinned ? current : null))
  }

  const handlers = {
    onPointerDown: (event: PointerEvent) => { touch.current = event.pointerType === 'touch' },
    onMouseOver: (event: MouseEvent) => show(event.target, HOVER_DELAY_MS),
    onMouseOut: (event: MouseEvent) => hide(event.target, event.relatedTarget),
    onFocus: (event: FocusEvent) => show(event.target, 0),
    onBlur: (event: FocusEvent) => hide(event.target, event.relatedTarget),
    onClickCapture: (event: MouseEvent) => {
      const reference = referenceOf(event.target)
      if (!reference) return
      if (timer.current) clearTimeout(timer.current)
      const again = shown?.pinned && shown.path === reference.path && shown.spec === reference.spec
      if (!touch.current || again) {
        // Clicking goes to the editor; the preview has done its job.
        setShown(null)
        return
      }
      event.preventDefault()
      event.stopPropagation()
      setShown({ ...reference, rect: reference.element.getBoundingClientRect(), pinned: true })
    },
  }

  const preview = shown && scope ? (
    <FileRefPreview
      scope={scope}
      shown={shown}
      onOpen={() => {
        setShown(null)
        open(shown.path, shown.target)
      }}
    />
  ) : null
  return { handlers, preview }
}

function FileRefPreview({ scope, shown, onOpen }: { scope: WorkspaceScope; shown: Shown; onOpen: () => void }) {
  const t = useTranslate()
  const { path, spec, target, rect, pinned } = shown
  // Its own key rather than the editor's: tabs read outside react-query, and a preview is
  // read-only, so a short-lived cached copy is enough while the reader moves between links.
  const file = useQuery({
    queryKey: ['file-ref-preview', scope, path],
    queryFn: () => readFile(scope, path),
    staleTime: 10_000,
    retry: false,
  })

  const width = Math.min(WIDTH_PX, window.innerWidth - 16)
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
  const below = rect.bottom + ROOM_PX < window.innerHeight
  const position = below ? { top: rect.bottom + 6 } : { bottom: window.innerHeight - rect.top + 6 }

  const lines = file.data?.content.split(/\r\n?|\n/) ?? []
  const start = Math.min(Math.max(target.line, 1), Math.max(lines.length, 1))
  const end = Math.min(Math.max(target.endLine ?? start, start), lines.length || start)
  const shownEnd = Math.min(end, start + MAX_RANGE_LINES - 1)
  const hidden = end - shownEnd
  const first = Math.max(1, start - CONTEXT_LINES)
  // A cut range gets no trailing context: those lines still belong to it, unmarked.
  const last = Math.min(lines.length, hidden > 0 ? shownEnd : shownEnd + CONTEXT_LINES)
  const excerpt = lines.slice(first - 1, last)

  return createPortal(
    <div
      role={pinned ? 'dialog' : 'tooltip'}
      data-file-ref-preview=""
      style={{ left, width, ...position }}
      className={`surface fixed z-50 flex flex-col overflow-hidden rounded-lg border border-line text-left shadow-pop ${pinned ? '' : 'pointer-events-none'}`}
    >
      <div className="flex min-h-8 items-center gap-2 border-b border-line px-3 font-mono text-[0.6875rem] text-ink-faint">
        <span className="min-w-0 flex-1 truncate" dir="rtl">
          {/* Keep the file name and line visible when a long path is cut, from the left. */}
          <bdi>{`${path}:${spec}`}</bdi>
        </span>
        {pinned ? (
          <button
            type="button"
            onClick={onOpen}
            className="-mr-2 inline-flex min-h-8 shrink-0 items-center gap-1 px-2 font-sans text-xs text-accent hover:underline"
          >
            <ExternalLink size={12} />
            {t('code.ref.open')}
          </button>
        ) : null}
      </div>
      {file.isError ? (
        <p className="px-3 py-2 text-xs text-ink-faint">{t('code.ref.unavailable')}</p>
      ) : !file.data ? (
        <div style={{ height: (CONTEXT_LINES * 2 + 1) * LINE_PX + PAD_PX * 2 }} />
      ) : (
        <div className="relative flex bg-sunken font-mono text-[0.75rem]" style={{ lineHeight: `${LINE_PX}px` }}>
          {/* The target band sits under the text: highlighted HTML may not split cleanly by line. */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bg-accent-wash"
            style={{ top: PAD_PX + (start - first) * LINE_PX, height: (shownEnd - start + 1) * LINE_PX }}
          />
          <div aria-hidden className="relative shrink-0 select-none px-2 py-2 text-right text-ink-faint">
            {excerpt.map((_, index) => <div key={index}>{first + index}</div>)}
          </div>
          <HighlightedCode
            code={excerpt.join('\n')}
            language={languageFromPath(path)}
            className="relative min-w-0 flex-1 py-2 pr-3"
          />
        </div>
      )}
      {file.data && hidden > 0 ? (
        <p className="border-t border-line px-3 py-1 text-[0.6875rem] text-ink-faint">
          {t(hidden === 1 ? 'code.ref.more.one' : 'code.ref.more.many', { count: hidden })}
        </p>
      ) : null}
    </div>,
    document.body,
  )
}
