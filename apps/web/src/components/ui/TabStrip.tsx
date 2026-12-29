import { useDroppable } from '@dnd-kit/core'
import { useContext, useLayoutEffect, useRef, type ComponentPropsWithRef, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { Link, useNavigate, type LinkProps, type To } from 'react-router-dom'
import type { CountValue } from '../../lib/awaited-count'
import { edgeFade } from '../../lib/edge-fade'
import { lessMotion } from '../../lib/less-motion'
import { listUnderBar, scrollToTop } from '../../lib/scroll-to-top'
import { Count } from './Count'
import { cx } from './cx'
import { InBarContext } from './page-tabs'

export interface TabItem<T extends string> {
  value: T
  label: ReactNode
  icon?: ReactNode
  /** After the label: how many it holds; `useAwaitedCount` where that comes after the tab. */
  count?: CountValue
  /** `caution`: that many wait for the reader. */
  tone?: 'caution'
  /** After the label: a mark of unsaved changes. */
  badge?: ReactNode
  /** Its address: the strip is then a row of links rather than tabs. */
  to?: To
  title?: string
  /** A thin rule before it: another kind of tab starts here. */
  divider?: boolean
  /** Data attributes of the tab itself. */
  data?: Record<`data-${string}`, string | undefined>
}

/**
 * The sections of a page, on one line that never wraps: past the width it scrolls sideways under
 * the finger, its ends fade while they hide something, and the active tab is brought to the middle.
 * For two to four choices inside a panel, `Segmented` shows them all.
 *
 * On a phone, `look` draws the same strip another way: `chips` to filter a list or go between the
 * parts of a page, `segments` for the two to four faces of one thing (the columns of a board). Space
 * around chips goes on what holds them: the strip has margins of its own.
 *
 * `bar` is the strip of a page's bar on larger screens (`PageBar`), where `line` also ends up when the
 * page's frame has a bar to put it in: a mark on the bar's own rule, icons that leave when room is
 * short. Its links are tabs as well: one Tab stop, and the arrows go from one to the next.
 */
export function TabStrip<T extends string>({ label, items, value, onChange, look: asked = 'line', fill = false, panel, droppable, className }: {
  /** Names the strip for a screen reader. */
  label: string
  items: TabItem<T>[]
  value: T | null
  /** Not needed by links. */
  onChange?: (value: T) => void
  look?: 'line' | 'chips' | 'segments' | 'bar'
  /** Tabs share the width left over, instead of standing at the start; `even`, the whole of it in equal parts. */
  fill?: boolean | 'even'
  /** Id of the panel the tabs show; theirs follow from it (`tabId`). */
  panel?: string
  /** Makes each tab a drop target of the surrounding DndContext, under the id this returns. */
  droppable?: (value: T) => string
  className?: string
}) {
  const strip = useRef<HTMLElement>(null)
  const row = useRef<HTMLDivElement>(null)
  const mark = useRef<HTMLSpanElement>(null)
  /** The arrows are going through the tabs. */
  const passing = useRef(false)
  const inBar = useContext(InBarContext)
  const look = asked === 'line' && inBar ? 'bar' : asked
  const bar = look === 'bar'
  const links = !bar && items.some((item) => item.to !== undefined)
  const icons = items.some((item) => item.icon)

  // The mark slides under the active tab, wherever counts and fonts leave it.
  useLayoutEffect(() => {
    const under = mark.current
    const tabs = row.current
    if (!under || !tabs) return
    const follow = () => {
      const tab = tabs.querySelector<HTMLElement>('[data-tab-active]')
      under.style.opacity = tab ? '1' : '0'
      if (!tab) return
      under.style.width = `${tab.offsetWidth}px`
      under.style.translate = `${tab.offsetLeft}px 0`
    }
    follow()
    // Its first place is not a movement.
    const settle = requestAnimationFrame(() => { under.dataset.settled = '' })
    const observer = new ResizeObserver(follow)
    observer.observe(tabs)
    for (const tab of tabs.children) observer.observe(tab)
    return () => { cancelAnimationFrame(settle); observer.disconnect() }
  }, [value, items.length])

  const settled = useRef(false)
  useLayoutEffect(() => {
    const box = strip.current
    const tab = row.current?.querySelector<HTMLElement>('[data-tab-active]')
    if (!box || !tab) return
    // Not scrollIntoView: it would also move the page the strip sits in.
    const animate = settled.current && !lessMotion()
    settled.current = true
    box.scrollTo({ left: tab.offsetLeft - (box.clientWidth - tab.offsetWidth) / 2, behavior: animate ? 'smooth' : 'instant' })
  }, [value])

  // In a page's bar, what stands beside the tabs takes its place after them: the strip shrinks, and
  // the tab one is on must not end up past its edge.
  useLayoutEffect(() => {
    const box = strip.current
    if (!box || !bar) return
    const observer = new ResizeObserver(() => {
      const tab = row.current?.querySelector<HTMLElement>('[data-tab-active]')
      if (!tab || (tab.offsetLeft >= box.scrollLeft && tab.offsetLeft + tab.offsetWidth <= box.scrollLeft + box.clientWidth)) return
      box.scrollTo({ left: tab.offsetLeft - (box.clientWidth - tab.offsetWidth) / 2, behavior: 'instant' })
    })
    observer.observe(box)
    return () => observer.disconnect()
  }, [bar])

  // The tab one is already on goes back to the top of what it shows, as on a phone's tab bar.
  const again = (event: MouseEvent): boolean => {
    if (!matchMedia('(pointer: coarse)').matches || !strip.current) return false
    const list = listUnderBar(strip.current)
    if (!list || list.scrollTop <= 0) return false
    event.preventDefault()
    scrollToTop(list)
    return true
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (links) return
    const tabs = [...row.current?.querySelectorAll<HTMLElement>('[role=tab]') ?? []]
    // From the tab that has the focus: a page answers its new address a moment later than a key held down repeats.
    const at = tabs.findIndex((tab) => tab.contains(event.target as Node))
    const index = at === -1 ? items.findIndex((item) => item.value === value) : at
    const next = event.key === 'ArrowRight' ? (index + 1) % items.length
      : event.key === 'ArrowLeft' ? (index + items.length - 1) % items.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : null
    const target = next === null ? undefined : items[next]
    if (!target) return
    event.preventDefault()
    const tab = tabs[next!]
    // A tab with an address is a link: pressing it is what goes there.
    if (target.to !== undefined) {
      passing.current = true
      tab?.click()
      passing.current = false
    } else onChange?.(target.value)
    tab?.focus({ preventScroll: true })
  }

  const line = (
    // Clipped: on its way from a wider place, the mark would count as more to scroll to, and the last tab fade.
    <div ref={row} className={cx('relative flex h-full w-max min-w-full', bar && 'overflow-x-clip', look === 'chips' && 'gap-2', look === 'segments' && 'isolate gap-0.5', look === 'line' && icons && fill === true && 'gap-1')}>
      {items.map((item, index) => {
        const active = item.value === value
        const content = <>
          {item.icon ? <span aria-hidden data-tab-icon="" className={bar ? undefined : 'flex shrink-0 items-center'}>{item.icon}</span> : null}
          <span className="max-w-56 truncate">{item.label}</span>
          {item.count === undefined ? null : bar ? <Count tone={item.tone}>{item.count}</Count> : typeof item.count === 'number' ? <span className={look === 'chips' ? 'tabular-nums' : 'tab-count'}>{item.count}</span> : null}
          {item.badge}
        </>
        const props = {
          title: item.title,
          'data-tab-active': active ? '' : undefined,
          ...item.data,
          className: look === 'chips' ? 'tab-chip' : look === 'segments' ? 'tab-segment' : bar ? cx('desk-tab', item.divider && 'desk-tab-divided') : cx(
            // The mark's own height stays clear under the words.
            'relative flex min-h-11 shrink-0 items-center justify-center gap-1.5 pb-0.5 text-[0.8125rem] font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
            'roomy:text-sm',
            // Plain labels sharing the width give up their margins first: five of them fit a narrow phone.
            fill === 'even' ? 'grow basis-0 px-1' : fill && !icons ? 'grow px-1 sm:px-3' : cx('px-3', fill && 'grow'),
            item.divider && 'ml-3 before:absolute before:top-1/2 before:-left-1.5 before:h-4 before:w-px before:-translate-y-1/2 before:bg-line',
            active ? 'text-accent' : cx('text-ink-faint hover:text-ink', icons && 'hover:bg-sunken'),
          ),
        }
        const shows = panel ? { id: tabId(panel, item.value), 'aria-controls': panel } : null
        const stop = active || (index === 0 && !items.some((one) => one.value === value)) ? 0 : -1
        if (item.to !== undefined && bar) return <TabLink key={item.value} to={item.to} passing={passing} aria-selected={active} tabIndex={stop} onClick={active ? again : undefined} {...shows} {...props}>{content}</TabLink>
        // On a phone one goes back from a page, not from one of its parts to the one before.
        if (item.to !== undefined) return <Link key={item.value} to={item.to} replace={look !== 'line'} aria-current={active ? 'page' : undefined} onClick={active ? again : undefined} {...props}>{content}</Link>
        const tab = {
          ...props, type: 'button' as const, role: 'tab', 'aria-selected': active,
          ...shows,
          // With nothing selected, the strip is still entered by its first tab.
          tabIndex: stop,
          onClick: (event: MouseEvent) => { if (!active || !again(event)) onChange?.(item.value) },
        }
        return droppable
          ? <DropTab key={item.value} id={droppable(item.value)} {...tab}>{content}</DropTab>
          : <button key={item.value} {...tab}>{content}</button>
      })}
      {look === 'chips' ? null : <span ref={mark} aria-hidden className={bar ? 'desk-tabmark' : cx('absolute left-0 opacity-0 duration-200 ease-out motion-reduce:transition-none',
        look === 'segments' ? 'inset-y-0 -z-1 rounded-[11px] bg-accent-wash transition-[translate]' : 'bottom-0 h-0.5 bg-accent transition-[translate,width]')} />}
    </div>
  )
  const box = {
    ref: (node: HTMLElement | null) => {
      strip.current = node
      return edgeFade(node, bar ? 32 : undefined)
    },
    'aria-label': label,
    'data-fit': bar ? 'tabs' : undefined,
    className: cx('edge-fade min-w-0', look === 'segments' && 'tab-segments', look === 'chips' && 'tab-chips', bar && 'desk-tabs', !inBar && className),
  }
  return links ? <nav {...box}>{line}</nav> : <div {...box} role="tablist" onKeyDown={onKeyDown}>{line}</div>
}

export const tabId = (panel: string, value: string) => `${panel}-${value}`

/** Back returns to the tab one chose, not to each of those the arrows went through. */
function TabLink({ passing, onClick, ...props }: LinkProps & { passing: RefObject<boolean> }) {
  const navigate = useNavigate()
  return <Link role="tab" {...props} onClick={(event) => {
    onClick?.(event)
    if (!passing.current || event.defaultPrevented) return
    event.preventDefault()
    void navigate(props.to, { replace: true })
  }} />
}

/** A tab that takes what is dropped on it, and shows when something hovers it. */
function DropTab({ id, className, ...props }: ComponentPropsWithRef<'button'> & { id: string }) {
  const { setNodeRef, isOver } = useDroppable({ id })
  return <button ref={setNodeRef} {...props} data-drop-over={isOver ? '' : undefined} className={cx(className, isOver && 'rounded-md bg-accent-wash text-accent')} />
}
