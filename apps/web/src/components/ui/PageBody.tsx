import type { ComponentProps } from 'react'
import { cx } from './cx'
import { usePagePlace } from './page-place'
import { ScrollArea } from './ScrollArea'

/** What the page is for decides how wide its content is, never the page itself. */
export type PageWidth =
  /** To read: the thread's own measure, the one people set in Appearance. */
  | 'read'
  /** To manage: 896 px in the middle, lists and forms. */
  | 'manage'
  /** To survey: the whole page, 16 px at its edges. */
  | 'survey'

/**
 * What scrolls under a page's bar: its width, its margins, the room under its last line and the place
 * it is come back to. No page sets a `max-w-*` of its own. Under a bar with tabs, it is what they show.
 */
export function PageBody({ width = 'manage', className, contentClassName, children, ...props }: ComponentProps<typeof ScrollArea> & {
  width?: PageWidth
}) {
  const page = usePagePlace()
  const panel = page?.panel
  return (
    <ScrollArea {...(panel ? { id: panel.id, role: 'tabpanel', 'aria-labelledby': panel.tab } : null)} {...props} data-width={width} className={cx('desk-body', className)} contentClassName={cx('desk-body-in', contentClassName)}>
      {page ? <div ref={page.setHead} className="desk-body-head" /> : null}
      {children}
    </ScrollArea>
  )
}
