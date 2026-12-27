import { useEffect, useImperativeHandle, useRef, type HTMLAttributes, type ReactNode, type Ref } from 'react'
import { useScrollMemory } from '../../lib/scroll-memory'
import { PullToRefresh, useRefreshing } from '../PullToRefresh'
import { cx } from './cx'

/**
 * The one vertical scroller of a screen, the way a native list behaves: its end moves nothing
 * around it, it bounces on iOS even when short, its content runs to the bottom edge of the screen
 * and clears the home indicator, and it can be pulled to refresh. A tap on the bar above it goes
 * back to its top (lib/scroll-to-top.ts).
 *
 * Never one inside another: the inner one would take the finger and stop the page. Long text in a
 * page is cut with « Show all » (ClampedBlock) instead.
 */
export function ScrollArea({ ref, as: Box = 'div', memory, restore, onRefresh, refreshing, className, contentClassName, children, ...props }: HTMLAttributes<HTMLElement> & {
  /** The scrolling element. */
  ref?: Ref<HTMLElement | null>
  as?: 'div' | 'main' | 'section'
  /** Names the place to come back to; see `useScrollMemory`. */
  memory?: string
  restore?: 'back' | 'always'
  /** Offers pull to refresh. */
  onRefresh?: () => Promise<unknown> | void
  /** Says when it is done, for a refresh whose promise does not. */
  refreshing?: boolean
  /** Of the scroller: how it sits in the page. */
  className?: string
  /** Of what scrolls: its padding above all, so that content reaches the edges. */
  contentClassName?: string
  children: ReactNode
}) {
  const scroller = useRef<HTMLElement>(null)
  useImperativeHandle<HTMLElement | null, HTMLElement | null>(ref, () => scroller.current, [])
  useScrollMemory(scroller, memory, restore)
  const refresh = useRefreshing(onRefresh ?? (() => {}))

  useEffect(() => {
    if (!import.meta.env.DEV) return
    const outer = scroller.current?.parentElement?.closest('.scroll-y')
    if (outer) console.warn('ScrollArea inside another one: the inner takes the finger and the page stops.', scroller.current)
  }, [])

  const list = (
    <Box ref={scroller as Ref<HTMLDivElement>} className={cx('scroll-y min-h-0 min-w-0 flex-1', className)} {...props}>
      <div className={cx('scroll-content', contentClassName)}>{children}</div>
    </Box>
  )
  if (!onRefresh) return list
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <PullToRefresh target={scroller} refreshing={Boolean(refreshing) || refresh.refreshing} onRefresh={refresh.run} />
      {list}
    </div>
  )
}
