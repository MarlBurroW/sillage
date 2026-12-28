import { useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { usePhoneLayout } from '../../lib/viewport'
import { cx } from './cx'
import { InBarContext, PageTabsContext } from './page-tabs'

/**
 * The strip that goes between the parts of a page: it stands in the page's bar, on every screen. A
 * page whose frame has no bar to give keeps it at the top of what scrolls, on the page's own colour.
 */
export function PageTabs({ className, children }: { className?: string; children: ReactNode }) {
  const row = useContext(PageTabsContext)
  const phone = usePhoneLayout()
  if (row) return row.node ? createPortal(phone ? children : <InBarContext value={true}>{children}</InBarContext>, row.node) : null
  return <div className={cx('sticky-tabs border-b border-line', className)}>{children}</div>
}
