import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { InfoHint } from './InfoHint'
import { Pressable, type PressableProps } from './Pressable'
import { cx } from './cx'

/**
 * A rounded block of rows, for sheets and settings on a phone. Rows of the same thing in a long list
 * (sessions, notifications) go on the page itself instead, with the `list-line` classes.
 */
export function ListGroup({ title, hint, action, className, children }: {
  /** Above the block. Leave it out where the rows say enough. */
  title?: string
  /** Behind an info icon beside the title. */
  hint?: ReactNode
  /** At the end of the title's line. */
  action?: ReactNode
  /** Its place in the page: the block has no margin of its own. */
  className?: string
  children: ReactNode
}) {
  return (
    <section className={cx('min-w-0', className)} aria-label={title}>
      {title ? (
        <h2 className="list-heading px-3.5">
          <span className="min-w-0 truncate">{title}</span>
          {hint ? <InfoHint label={title}>{hint}</InfoHint> : null}
          {action ? <span className="ml-auto shrink-0">{action}</span> : null}
        </h2>
      ) : null}
      <div className="list-group">{children}</div>
    </section>
  )
}

/**
 * One row of a `ListGroup`: a link with `to`, a button with `onClick`, else plain. A row that leads
 * somewhere ends on a chevron; one that acts at once does not.
 */
export function ListRow({ icon, title, detail, value, trailing, chevron, critical = false, className, ...props }: PressableProps & {
  /** Drawn at 20 px, faint unless it brings its own colour. */
  icon?: ReactNode
  title: ReactNode
  /** A quieter line under the title. */
  detail?: ReactNode
  /** What it is set to, or how many. Gives way before the title does. */
  value?: ReactNode
  /** A switch, a mark, a badge: whatever is not text. */
  trailing?: ReactNode
  /** Links have one; a button says so when it opens something. */
  chevron?: boolean
  /** It destroys something. */
  critical?: boolean
}) {
  return (
    <Pressable {...props} data-icon={icon ? '' : undefined} className={cx('list-row', critical && 'text-critical', className)}>
      {icon ? <span aria-hidden className={cx('list-row-icon', critical && 'text-critical')}>{icon}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 [overflow-wrap:anywhere]">{title}</span>
        {detail ? <span className="type-13 block truncate text-ink-faint">{detail}</span> : null}
      </span>
      {value !== undefined && value !== null ? <span className="type-14 max-w-[55%] truncate text-ink-faint">{value}</span> : null}
      {/* Its target may be as tall as the row. */}
      {trailing ? <span className="-my-[7px] flex shrink-0 items-center">{trailing}</span> : null}
      {chevron ?? props.to !== undefined ? <ChevronRight aria-hidden size={16} strokeWidth={1.9} className="shrink-0 text-ink-faint" /> : null}
    </Pressable>
  )
}
