import { ChevronRight } from 'lucide-react'
import { useContext, type ReactNode } from 'react'
import { usePhoneLayout } from '../../lib/viewport'
import { ContextMenu } from './ContextMenu'
import { cx } from './cx'
import { InListContext } from './in-list'
import { InfoHint } from './InfoHint'
import { Pressable, type PressableProps } from './Pressable'
import { RowLink } from './RowLink'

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

export type ListRowProps = Omit<PressableProps, 'value'> & {
  /** Drawn at 20 px on a phone, 16 elsewhere; faint unless it brings its own colour. */
  icon?: ReactNode
  /** A control in the place of the icon, which screen readers do not hear: a `CheckBox` with its `label`. */
  lead?: ReactNode
  title: ReactNode
  /** A quieter line under the title. */
  detail?: ReactNode
  /** What it is set to, or how many. Gives way before the title does. */
  value?: ReactNode
  /** A switch, a mark, a field, buttons: whatever is not text. */
  trailing?: ReactNode
  /** Links have one on a phone; a button says so when it opens something. */
  chevron?: boolean
  /** It destroys something. */
  critical?: boolean
  /** After the title: `Tag`s. */
  tag?: ReactNode
  /** Behind an info icon after the title. */
  hint?: ReactNode
  /** Names that icon when the title is not plain text. */
  hintLabel?: string
  /** Switched off: its words fade, its controls stay as they are. */
  off?: boolean
  /** Under the line, on the line of its words: a `RowCause`, a command, what it unfolds. */
  below?: ReactNode
  /** Its menu, on a right click, a held finger or ⇧F10: `ContextMenuItem`s. */
  menu?: ReactNode
}

/**
 * One row of a list: a link with `to`, a button with `onClick`, else plain. On a phone, a row of a
 * `ListGroup`, which ends on a chevron when it leads somewhere; elsewhere one of a `ListCard`: 56 px,
 * 64 with a detail, opened by its whole surface while its controls stay their own.
 */
export function ListRow(props: ListRowProps) {
  const phone = usePhoneLayout()
  const { menu, below, ...row } = props
  const drawn = phone ? <PhoneRow {...row} /> : <DeskRow {...row} />
  return (
    <>
      {menu ? <ContextMenu trigger={drawn}>{menu}</ContextMenu> : drawn}
      {/* Beside the row rather than around both: what the row holds outlives what comes under it. */}
      {below ? <RowBelow>{below}</RowBelow> : null}
    </>
  )
}

/** What a row's `below` stands in, by itself where it belongs to no row in particular: the refusal of a whole form, what a chosen value means. */
export function RowBelow({ children }: { children: ReactNode }) {
  const phone = usePhoneLayout()
  const list = useContext(InListContext)
  const Under = list ? 'li' : 'div'
  return <Under role={list ? 'none' : undefined} className={phone ? 'flex flex-col gap-2 px-3.5 pb-3' : 'desk-row-below'}>{children}</Under>
}

function PhoneRow({ icon, lead, title, detail, value, trailing, chevron, critical = false, className, tag, hint, hintLabel, off, ...props }: Omit<ListRowProps, 'menu' | 'below'>) {
  return (
    <Pressable {...props} data-icon={icon ? '' : undefined} className={cx('list-row', critical && 'text-critical', off && 'opacity-45', className)}>
      {icon ? <span aria-hidden className={cx('list-row-icon', critical && 'text-critical')}>{icon}</span> : null}
      {lead}
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 [overflow-wrap:anywhere]">{title}{tag ? <span className="ml-2 inline-flex gap-1 align-middle">{tag}</span> : null}</span>
        {detail ? <span className="type-13 block truncate text-ink-faint">{detail}</span> : null}
      </span>
      {hint && !props.onClick && props.to === undefined ? <InfoHint label={hintLabel ?? (typeof title === 'string' ? title : '')}>{hint}</InfoHint> : null}
      {value !== undefined && value !== null ? <span className="type-14 max-w-[55%] truncate text-ink-faint">{value}</span> : null}
      {/* Its target may be as tall as the row. */}
      {trailing ? <span className="-my-[7px] flex shrink-0 items-center">{trailing}</span> : null}
      {chevron ?? props.to !== undefined ? <ChevronRight aria-hidden size={16} strokeWidth={1.9} className="shrink-0 text-ink-faint" /> : null}
    </Pressable>
  )
}

/** What stays on the line when the name takes everything a link or a button is given. */
const ON_LINE = /^(data-|id$|aria-current$|style$|onContextMenu$)/

function DeskRow({ icon, lead, title, detail, value, trailing, chevron: _, critical = false, className, tag, hint, hintLabel, off = false, ref, ...props }: Omit<ListRowProps, 'menu' | 'below'>) {
  const list = useContext(InListContext)
  const opens = props.to !== undefined || props.href !== undefined || props.onClick !== undefined || props['aria-haspopup'] !== undefined || props.type !== undefined
  const given = Object.entries(props)
  const line = opens ? Object.fromEntries(given.filter(([name]) => ON_LINE.test(name))) : props
  const link = opens ? Object.fromEntries(given.filter(([name]) => !ON_LINE.test(name))) as Omit<PressableProps, 'ref'> : null
  const Item = list ? 'li' : 'div'
  return (
    <Item {...line as object} ref={ref as never} className={cx('desk-row', className)} data-tall={detail ? '' : undefined} data-opens={opens ? '' : undefined} data-off={off ? '' : undefined}>
      {lead ? <span data-above="" className="desk-row-icon">{lead}</span> : icon ? <span aria-hidden="true" className={cx('desk-row-icon', critical && 'text-critical')}>{icon}</span> : null}
      <div className="desk-row-main">
        <div className={cx('desk-row-title', critical && 'text-critical')}>
          {link ? <RowLink {...link}>{title}</RowLink> : typeof title === 'string' ? <span className="truncate">{title}</span> : title}
          {hint ? <InfoHint label={hintLabel ?? (typeof title === 'string' ? title : '')}>{hint}</InfoHint> : null}
          {tag}
        </div>
        {detail ? <div className="desk-row-detail">{typeof detail === 'string' ? <span className="truncate">{detail}</span> : detail}</div> : null}
      </div>
      {trailing || (value !== undefined && value !== null) ? (
        <div className="desk-row-ends">
          {value === undefined || value === null ? null : <span className="desk-row-value truncate">{value}</span>}
          {trailing}
        </div>
      ) : null}
    </Item>
  )
}
