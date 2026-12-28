import { CircleX, Info, TriangleAlert } from 'lucide-react'
import type { ComponentPropsWithRef, ReactNode } from 'react'
import { usePhoneLayout } from '../../lib/viewport'
import { cx } from './cx'
import { Banner } from './feedback'

type NoticeTone = 'caution' | 'critical' | 'info'

const ICONS = {
  caution: <TriangleAlert size={16} aria-hidden="true" className="text-caution" />,
  critical: <CircleX size={16} aria-hidden="true" className="text-critical" />,
  info: <Info size={16} aria-hidden="true" className="text-ink-faint" />,
}

/**
 * What a page says before its content, once: something waits, is missing, or changed. One sentence and
 * its way out, a `Button size="low" variant="secondary"`. A line right under the bar, or with `box` the
 * first block of a page of forms. What concerns a single setting is said under that one (`RowCause`).
 */
export function PageNotice({ tone = 'caution', icon, box = false, action, className, children, ...props }: Omit<ComponentPropsWithRef<'div'>, 'title'> & {
  tone?: NoticeTone
  /** At 16 px, where the triangle, the cross or the information would not say it: a lock. */
  icon?: ReactNode
  box?: boolean
  action?: ReactNode
}) {
  const phone = usePhoneLayout()
  if (phone) return <Banner tone={tone}>{children}{action ? <div className="mt-2">{action}</div> : null}</Banner>
  return (
    <div role={tone === 'critical' ? 'alert' : 'status'} {...props} data-tone={tone} data-box={box ? '' : undefined} className={cx('desk-notice', className)}>
      {icon ?? ICONS[tone]}
      <div data-selectable className="desk-notice-words">{children}</div>
      {action}
    </div>
  )
}
