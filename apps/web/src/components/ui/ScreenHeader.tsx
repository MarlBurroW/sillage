import { ChevronLeft } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, type ComponentPropsWithRef, type ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import type { PhoneBack } from '../../lib/phone-nav'
import { listUnderBar, SCROLLS } from '../../lib/scroll-to-top'
import { tourAnchor } from '../tour/anchors'
import { cx } from './cx'
import { CountDot } from './feedback'
import { TooltipButton } from './Tooltip'

/**
 * A page of the phone, from the clock to the bottom edge: a `ScreenHeader`, then its content.
 *
 *   <Screen>
 *     <ScreenHeader title={…} back={usePhoneBack()} actions={…} />
 *     <ScrollArea>…</ScrollArea>
 *   </Screen>
 *
 * Every page of a phone is made this way: the shell draws no bar and keeps no room for the clock. A
 * `ScrollArea` starts under the bar and passes behind it by itself; any other scroller reads
 * `--screen-top`.
 */
export function Screen({ className, ...props }: ComponentPropsWithRef<'div'>) {
  return <div {...props} data-screen="" className={cx('screen', className)} />
}

/** How much of the first scroll a large title takes to reach the bar. */
const COLLAPSE_PX = 40

/**
 * The phone's one bar: 44 px under the clock, the way back always at the same place, a title on one
 * line. A tap on it goes back to the top of the list (lib/scroll-to-top.ts).
 */
export function ScreenHeader({ title, large = false, detail, mark, back, waiting = 0, actions, lined = false, flow = false, children, className, ref, ...props }: Omit<ComponentPropsWithRef<'header'>, 'title'> & {
  title: ReactNode
  /** The root of a space, without a way back: its title is large until the page is scrolled. */
  large?: boolean
  /** A quiet line under the title; several pieces stand side by side. Wrap the one that may be cut in `truncate`. */
  detail?: ReactNode
  /** Before the title: the logo of a CLI at 24 px, the mark of a project at 26. */
  mark?: ReactNode
  /** What the chevron does: `usePhoneBack()`. None on a root. */
  back?: PhoneBack | null
  /** What waits elsewhere, in amber on the chevron: `useWaitingElsewhere()`. */
  waiting?: number
  /** `ScreenButton`s: two at most, then « ⋯ ». */
  actions?: ReactNode
  /** Keeps the line under the bar when nothing is under it: a conversation. */
  lined?: boolean
  /** Takes its room above the content instead of lying over it: a terminal, an editor, a web page. */
  flow?: boolean
  /** A second row of the bar, which stays in sight with it: segments, a search field. */
  children?: ReactNode
}) {
  const t = useTranslate()
  const bar = useRef<HTMLElement | null>(null)

  /** What the scroll changes is written on the bar alone: no render, and nothing below it restyled. */
  const draw = useRef<(list: HTMLElement | null) => void>(() => {})
  useLayoutEffect(() => {
    let shown = ''
    draw.current = (list) => {
      const node = bar.current
      if (!node) return
      const top = list?.scrollTop ?? 0
      const under = top > 0.5
      // A list that can hardly move never takes the title halfway.
      const reach = large && list ? Math.min(COLLAPSE_PX, list.scrollHeight - list.clientHeight) : 0
      const collapsed = !large ? 1 : reach < COLLAPSE_PX / 2 ? 0 : Math.min(1, Math.max(0, top / reach))
      const pulled = large && top < 0 ? -top : 0
      if (shown === (shown = `${under} ${collapsed} ${pulled}`)) return
      node.toggleAttribute('data-under', large ? collapsed === 1 : under)
      node.style.setProperty('--p', String(collapsed))
      node.style.setProperty('--pull', String(pulled))
    }
  }, [large])

  // After every render: another tab of the page brings another list, at a place of its own, and
  // other words another width to bring the large title to.
  useLayoutEffect(() => {
    const node = bar.current
    if (!node) return
    draw.current(listUnderBar(node))
    const [from, to] = [node.querySelector('.screen-bar-large'), node.querySelector('.screen-bar-title')]
    if (from && to) node.style.setProperty('--fit', (to.scrollWidth * 1.875 / Math.max(1, from.scrollWidth)).toFixed(4))
  })

  useEffect(() => {
    const screen = bar.current?.closest<HTMLElement>('[data-screen]')
    if (!screen) return
    const onScroll = (event: Event) => {
      const node = bar.current
      const moved = event.target
      if (!node || !(moved instanceof HTMLElement)) return
      // Sideways, from one list to the next (columns), the one under the bar has to be found again.
      if (!moved.matches(SCROLLS)) draw.current(listUnderBar(node))
      else if (moved.scrollHeight > moved.clientHeight && !moved.parentElement?.closest(SCROLLS)) draw.current(moved)
    }
    // Scrolls do not bubble; caught on the way down, a list mounted later needs nobody to say so.
    screen.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => screen.removeEventListener('scroll', onScroll, { capture: true })
  }, [])

  // Text size and a second row change the height of the bar, and with it where the list starts.
  useLayoutEffect(() => {
    const node = bar.current
    const screen = node?.closest<HTMLElement>('[data-screen]')
    if (!node || !screen) return
    const measure = () => {
      screen.style.setProperty('--screen-top', flow ? '0px' : `${node.offsetHeight}px`)
      screen.style.setProperty('--screen-rest', large ? '12px' : '0px')
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [flow, large])

  return (
    <header
      {...props}
      ref={(node) => {
        bar.current = node
        if (typeof ref === 'function') return ref(node)
        if (ref) ref.current = node
      }}
      data-screen-header=""
      data-large={large ? '' : undefined}
      data-flow={flow ? '' : undefined}
      data-lined={lined ? '' : undefined}
      className={cx('screen-bar', className)}
    >
      <div aria-hidden className="screen-bar-ground glass" />
      <div className="screen-bar-row">
        {back ? (
          <ScreenButton data-back="" {...tourAnchor('menu')} onClick={back.go}
            label={waiting > 0 ? `${back.label} · ${t('shell.overview.awaitingCount', { count: waiting })}` : back.label}>
            <ChevronLeft aria-hidden />
            {waiting > 0 ? <CountDot count={waiting} className="top-1 right-px" /> : null}
          </ScreenButton>
        ) : null}
        {mark ? <span className="screen-bar-mark">{mark}</span> : null}
        <div className="screen-bar-text">
          {large ? <span aria-hidden className="screen-bar-large type-30">{title}</span> : null}
          {title === null ? null : <h1 className={cx('screen-bar-title', large || detail ? 'type-16' : 'type-17')}>{title}</h1>}
          {detail ? <div className="screen-bar-detail type-12">{detail}</div> : null}
        </div>
        {actions}
      </div>
      {children}
    </header>
  )
}

/** A button of the bar: a 44 px target around an icon drawn at 21, whose name shows when held. */
export function ScreenButton({ label, className, ...props }: ComponentPropsWithRef<'button'> & { label: string }) {
  return <TooltipButton type="button" {...props} aria-label={label} className={cx('screen-bar-button', className)} />
}
