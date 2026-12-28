import { useContext, useRef, type ComponentPropsWithRef, type ComponentPropsWithoutRef, type ReactElement, type ReactNode } from 'react'
import { NavLink, type To } from 'react-router-dom'
import { compactRelativeDate, relativeDate } from '../../lib/dates'
import { useRovingFocus, useRovingIn, type Roving } from '../../lib/roving-focus'
import { useScrollMemory } from '../../lib/scroll-memory'
import { ContextMenu } from './ContextMenu'
import { Count } from './Count'
import { cx } from './cx'
import { InListContext } from './in-list'
import { RowLink } from './RowLink'
import { Tooltip } from './Tooltip'

/**
 * What a list beside the page is made of, on larger screens: the column of a space, that of a page's
 * own list, the explorer of the panel. Logos and icons stand at 11 px, words at 35, whatever the line.
 *
 *   <SideHead title={…}>keys of 28 px, the fold key last</SideHead>
 *   <SideScroll memory="column:…">
 *     <SideHeading>…</SideHeading>
 *     <SideList>…<SideRow /> or <SideLink /></SideList>
 *   </SideScroll>
 *
 * A search between the two stands in a `desk-side-search`. The keyboard stops once at the head, once
 * at the search and once at the list, whatever its length: arrows do the rest.
 */
export function SideHead({ title, lead, children, className, ...props }: Omit<ComponentPropsWithoutRef<'div'>, 'title'> & {
  title: ReactNode
  /** Before the title, at 20 px. */
  lead?: ReactNode
  /** Its keys: `IconButton size="sm"`. */
  children?: ReactNode
}) {
  const keys = useRovingFocus({ axis: 'x' })
  return (
    <div {...props} ref={keys} className={cx('desk-side-head', className)}>
      {lead}
      <h2>{title}</h2>
      {children ? <span className="desk-side-keys">{children}</span> : null}
    </div>
  )
}

/** A heading with a key is a line among the others. */
const LINES: Roving = { rows: '.desk-side-row, .desk-side-link', others: true }

/** What scrolls under the head. With `memory`, it is found again where it was left: a glance at another space unmounts it. */
export function SideScroll({ memory, className, ...props }: Omit<ComponentPropsWithoutRef<'div'>, 'ref'> & { memory?: string }) {
  const list = useRef<HTMLDivElement>(null)
  useScrollMemory(list, memory, 'always')
  useRovingIn(list, LINES)
  return <div ref={list} {...props} className={cx('desk-side-scroll scroll-y', className)} />
}

/** The name of a part of the list. */
export function SideHeading({ count, action, id, children }: { count?: number; action?: ReactNode; id?: string; children: ReactNode }) {
  return (
    <div className="desk-side-heading">
      <h3 id={id}>{children}</h3>
      {count === undefined ? null : <Count>{count}</Count>}
      {action ? <span className="ml-auto flex items-center">{action}</span> : null}
    </div>
  )
}

export function SideList({ className, ...props }: ComponentPropsWithRef<'ul'>) {
  return <InListContext value={true}><ul {...props} className={cx('desk-side-list', className)} /></InListContext>
}

/** A place among a few: an icon, its name, at most a count or a dot. 36 px. */
export function SideLink({ icon, count, dot, children, className, ...props }: Omit<ComponentPropsWithRef<typeof NavLink>, 'children' | 'className'> & {
  /** At 16 px. */
  icon?: ReactNode
  count?: number
  /** Something waits there: `UpdateDot`, a state's dot. */
  dot?: ReactNode
  children: ReactNode
  className?: string
}) {
  const list = useContext(InListContext)
  const link = (
    <NavLink {...props} className={cx('desk-side-link', className)}>
      {icon ? <span aria-hidden="true" className="desk-side-icon">{icon}</span> : null}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {count === undefined ? null : <Count>{count}</Count>}
      {dot}
    </NavLink>
  )
  return list ? <li>{link}</li> : link
}

export interface SideRowProps extends Omit<ComponentPropsWithRef<'li'>, 'title' | 'onClick'> {
  /** The logo of the session's CLI, or what the line is about, at 16 px. */
  icon?: ReactNode
  title: ReactNode
  /** Its second line: 52 px instead of 44. */
  detail?: ReactNode
  to?: To
  onClick?: () => void
  current?: boolean
  /** Not read yet: full ink and weight, an ink edge. */
  unread?: boolean
  /** Put away: its words and its logo stand back. */
  faded?: boolean
  /** The tail, always packed in this order at the right. What is absent takes no room. */
  star?: ReactNode
  card?: ReactNode
  /** Its state, a dot of 6 px. */
  state?: ReactNode
  /** The dot of an armed loop. */
  loop?: ReactNode
  /** `WorktreeStateIcon`, at 16 px. */
  tree?: ReactNode
  /** Anything else, before the age. */
  tail?: ReactNode
  /** Since when: always an age, never a deadline. */
  age?: number
  /** Buttons of 28 px that take the tail's place under the pointer, or with the focus inside. */
  actions?: ReactNode
  /** On a right click, a held finger or ⇧F10: `ContextMenuItem`s. On touch it stands in for `actions`. */
  menu?: ReactNode
  /** Wraps the name in what follows it: the details of a session. */
  wrap?: (link: ReactElement) => ReactNode
}

/** One line of a column: a session, a run, a request. The whole line opens it. */
export function SideRow({ icon, title, detail, to, onClick, current = false, unread = false, faded = false, star, card, state, loop, tree, tail, age, actions, menu, wrap, className, ...line }: SideRowProps) {
  const link = <RowLink to={to} onClick={onClick} aria-current={current ? 'page' : undefined}>{title}</RowLink>
  const row = (
    <li {...line} className={cx('desk-side-row', className)} data-two={detail ? '' : undefined} data-unread={unread && !current ? '' : undefined} data-current={current ? '' : undefined}
      data-faded={faded ? '' : undefined} data-menu={menu ? '' : undefined}>
      {icon ? <span className="desk-side-icon">{icon}</span> : null}
      <span className="desk-side-text">
        {wrap ? wrap(link) : link}
        {detail ? <span className="desk-side-detail">{detail}</span> : null}
      </span>
      <span className="desk-side-tail">
        {star}
        {typeof card === 'number' || typeof card === 'string' ? <span className="desk-side-card">#{card}</span> : card}
        {state}{loop}{tree}{tail}
        {age === undefined ? null : <Tooltip label={relativeDate(age)}><time data-above="" className="desk-side-age" dateTime={new Date(age).toISOString()}>{compactRelativeDate(age)}</time></Tooltip>}
      </span>
      {actions ? <span className="desk-side-actions">{actions}</span> : null}
    </li>
  )
  return menu ? <ContextMenu trigger={row}>{menu}</ContextMenu> : row
}

/** A dot of a state: what it means is said by its name, in a tooltip. */
export function SideDot({ label, color }: { label: string; color: string }) {
  return <Tooltip label={label}><span role="img" aria-label={label} data-above="" className="desk-side-dot" style={{ background: color }} /></Tooltip>
}
