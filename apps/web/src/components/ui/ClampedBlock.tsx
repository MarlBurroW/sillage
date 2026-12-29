import { ChevronDown, ChevronUp } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { useTranslate } from '../../lib/i18n'
import { lessMotion } from '../../lib/less-motion'
import { useMediaQuery } from '../../lib/viewport'
import { cx } from './cx'
import * as Sheet from './Sheet'

/** What a cut must hide to be worth a button, in pixels: two or three lines are simply shown. */
const SLACK_PX = 56
/** Past this many screens, opening in place would push the rest of the page out of reach. */
const SHEET_SCREENS = 2

/**
 * Long content inside a page: a file, a prompt, a log. A mouse scrolls it in its own box, `max`
 * high. A finger would land in that box and stop the page, so on touch it is cut at the same height,
 * fades out and opens with « Show all »: in place, or in a sheet of its own when very long. It then
 * only ever scrolls sideways, for lines that do not wrap.
 *
 * For text, not for lists of things to pick or act on: those need their whole height.
 */
export function ClampedBlock({ max, title, tail = false, decisive = false, className, children, ...props }: Omit<HTMLAttributes<HTMLDivElement>, 'title'> & {
  /** Height of the box. */
  max: `${number}rem`
  /** What it is: the sheet's title, and what « Show all » opens for a screen reader. */
  title: string
  /** Shows its end and follows it, as a terminal does, unless the reader scrolled up. */
  tail?: boolean
  /** Someone is about to approve what it says: that some of it is hidden must not be missed. */
  decisive?: boolean
  /** Of the box: its ground, its padding, its type. */
  className?: string
  children: ReactNode
}) {
  const t = useTranslate()
  const touch = useMediaQuery('(pointer: coarse)')
  const box = useRef<HTMLDivElement>(null)
  const [cut, setCut] = useState(false)
  const [open, setOpen] = useState(false)
  const [sheet, setSheet] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const following = useRef(true)

  // The thread's search found something in the part that is cut off.
  useEffect(() => {
    const node = root.current
    const reveal = () => {
      // At once: the search goes to its match as soon as this returns, before the next render.
      if (box.current) box.current.style.maxHeight = 'none'
      setOpen(true)
    }
    node?.addEventListener('reveal', reveal)
    return () => node?.removeEventListener('reveal', reveal)
  }, [])

  const measure = useCallback(() => {
    const node = box.current
    if (!node) return
    // Compared rather than tried on: a box made short for the time of a measure gives the page less
    // to scroll, and the browser moves it back at once.
    if (touch) setCut(node.scrollHeight > parseFloat(max) * parseFloat(getComputedStyle(document.documentElement).fontSize) + SLACK_PX)
    if (tail && following.current) node.scrollTop = node.scrollHeight
  }, [max, touch, tail])
  // After every render: the content is the caller's, and may have grown.
  useLayoutEffect(measure)
  useLayoutEffect(() => {
    if (!box.current || !touch) return
    const observer = new ResizeObserver(measure)
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [measure, touch])

  const showAll = () => {
    const node = box.current
    if (!node) return
    const [from, to] = [node.clientHeight, node.scrollHeight]
    if (to > window.innerHeight * SHEET_SCREENS) return setSheet(true)
    flushSync(() => setOpen(true))
    if (lessMotion()) return
    node.animate({ maxHeight: [`${from}px`, `${to}px`] }, { duration: 260, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' })
  }

  const showLess = (button: HTMLElement) => {
    const before = button.getBoundingClientRect().top
    flushSync(() => setOpen(false))
    // The page gives back the height that left above the finger, so that the button stays under it.
    let scroller = button.parentElement
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement
    // A thread does it by itself, and lets nothing else move it (lib/use-thread-scroll.ts).
    if (scroller && !scroller.hasAttribute('data-thread-scroller')) scroller.scrollTop += button.getBoundingClientRect().top - before
  }

  const clamped = touch && cut
  return (
    <div ref={root} className="min-w-0" data-clamped={clamped && !open ? '' : undefined}>
      <div {...props} ref={box}
        onScroll={tail && !touch ? ({ currentTarget: node }) => { following.current = node.scrollHeight - node.scrollTop - node.clientHeight < 8 } : props.onScroll}
        className={cx(touch ? 'overflow-x-auto overflow-y-hidden' : 'overflow-auto', className)}
        style={{
          maxHeight: touch && (!cut || open) ? undefined : max,
          maskImage: clamped && !open ? `linear-gradient(${tail ? 'to top, ' : ''}#000 calc(100% - 3.5rem), transparent)` : undefined,
        }}>
        {children}
      </div>
      {clamped ? (
        <button type="button" aria-expanded={open} aria-label={`${t(open ? 'common.showLess' : 'common.showAll')} · ${title}`}
          onClick={(event) => open ? showLess(event.currentTarget) : showAll()}
          className={cx('flex min-h-11 w-full items-center justify-center gap-1.5 rounded-md text-xs font-medium active:bg-accent-wash',
            decisive && !open ? 'border border-caution/60 bg-caution/10 text-ink' : 'text-accent')}>
          {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          {t(open ? 'common.showLess' : 'common.showAll')}
        </button>
      ) : null}
      {clamped ? (
        <Sheet.Root open={sheet} onOpenChange={setSheet}>
          <Sheet.Content size="full" width="48rem" dirty={false} aria-describedby={undefined}>
            <Sheet.Header title={title} />
            <Sheet.Body><div className={cx('overflow-x-auto', className)}>{children}</div></Sheet.Body>
          </Sheet.Content>
        </Sheet.Root>
      ) : null}
    </div>
  )
}
