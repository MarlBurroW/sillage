import { useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cx } from './cx'
import { PageTabsContext } from './page-tabs'

/**
 * The strip that goes between the parts of a page. Beside the navigation it stays at the top of what
 * scrolls, on the colour of the page; on a phone it stands in the page's bar.
 */
export function PageTabs({ className, children }: { className?: string; children: ReactNode }) {
  const row = useContext(PageTabsContext)
  if (row) return row.node ? createPortal(children, row.node) : null
  return <div className={cx('sticky-tabs border-b border-line', className)}>{children}</div>
}
