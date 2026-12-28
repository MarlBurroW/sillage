import { useCallback, useMemo, useRef, useState, type ComponentPropsWithRef } from 'react'
import { flushSync } from 'react-dom'
import { TABS_LINE_PX } from '../../lib/bar-fit'
import { rootScale } from '../../lib/root-scale'
import { cx } from './cx'
import { PageContext, type PagePanel, type PagePlace } from './page-place'

/**
 * A page beside the navigation, on every screen but a phone's (which has `Screen`):
 *
 *   <Page>
 *     <PageBar mark={…} context={…} title={…} tabs={…} primary={…} />
 *     <PageStrip>…</PageStrip>                 only when something filters what is shown
 *     <PageBody width="manage">…</PageBody>
 *   </Page>
 *
 * Nothing else stands above the content. It fills the place it is given, and tells its parts how
 * wide that is: the same page is narrow beside an open panel and wide without it.
 */
export function Page({ frame, className, ref, children, ...props }: ComponentPropsWithRef<'div'> & {
  /** From `usePageFrame`, when the bar or the content is rendered beside this page rather than in it. */
  frame?: PageFrame
}) {
  const own = usePageFrame()
  const { place, box } = frame ?? own
  const given = useRef(ref)
  given.current = ref
  // One function for the life of the page: a new one would have the page measured again at each render.
  const node = useCallback((page: HTMLDivElement | null) => {
    const done = box(page)
    const give = (to: HTMLDivElement | null) => {
      if (typeof given.current === 'function') given.current(to)
      else if (given.current) given.current.current = to
    }
    give(page)
    return () => { done?.(); give(null) }
  }, [box])
  return (
    <PageContext value={place}>
      <div
        {...props}
        ref={node}
        data-page=""
        className={cx('desk-page', className)}
      >
        {children}
      </div>
    </PageContext>
  )
}

export interface PageFrame {
  place: PagePlace
  /** Goes on the page's own box. */
  box: (node: HTMLElement | null) => (() => void) | undefined
}

/**
 * What a page tells its parts. `Page` makes its own; the frame of a page that outlives a change of
 * layout (`useKeptContent`) makes it above, for `PageContext` to reach what is rendered beside it.
 */
export function usePageFrame(): PageFrame {
  const [narrow, setNarrow] = useState(false)
  const [tabs, setTabs] = useState(false)
  const [panel, setPanel] = useState<PagePanel | null>(null)
  const [head, setHead] = useState<HTMLElement | null>(null)
  const box = useCallback((node: HTMLElement | null) => {
    if (!node) return undefined
    const measure = () => setNarrow(node.clientWidth > 0 && node.clientWidth < TABS_LINE_PX * rootScale())
    measure()
    const sizes = new ResizeObserver(() => flushSync(measure))
    sizes.observe(node)
    return () => sizes.disconnect()
  }, [])
  const place = useMemo<PagePlace>(() => ({ narrow, tabs, setTabs, panel, setPanel, head, setHead }), [narrow, tabs, panel, head])
  return { place, box }
}
