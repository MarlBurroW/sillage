import { useContext, type ComponentPropsWithRef, type ReactNode } from 'react'
import { useRovingFocus } from '../../lib/roving-focus'
import { usePhoneLayout } from '../../lib/viewport'
import { Count } from './Count'
import { cx } from './cx'
import { InfoHint } from './InfoHint'
import { ListGroup } from './ListRow'
import { InListContext } from './in-list'
import { FADED, useStandDown } from './stand-down'

export interface ListCardProps extends Omit<ComponentPropsWithRef<'section'>, 'title'> {
  /** Over the card, in small capitals. Leave it out where the rows say enough. */
  title?: string
  /** How many there are. */
  count?: number
  hint?: ReactNode
  /** In place of the title: the second level of tabs, as a `Segmented` with `low`. */
  views?: ReactNode
  /** After the title, short: where the group's items live. */
  aside?: ReactNode
  /** At the end of the title's line: a search, `Button size="low"`, `IconButton size="sm"`. */
  action?: ReactNode
  /** Free content instead of rows: `padded` gives it the card's margins, `bare` nothing at all (a `DataTable`). */
  content?: 'rows' | 'padded' | 'bare'
  /** Inside the card, under the last row: `FormFoot`, `MoreLine`. */
  foot?: ReactNode
  /**
   * The keyboard stops once for all the rows, then ↑ ↓ go from one to the next and ← → along it: for
   * things one looks through, however many. Never for settings, whose controls want the arrows.
   */
  oneStop?: boolean
}

/**
 * A block of a page: a list of `ListRow`s in a card, or free content, under a small title. On a
 * phone, the rounded block of `ListGroup`.
 *
 *   <ListCard title={t('…')} count={3} action={<Button size="low" variant="ghost" icon={…}>…</Button>}>
 *     <ListRow icon={…} title={…} detail={…} to={…} trailing={…} />
 *   </ListCard>
 */
export function ListCard({ title, count, hint, views, aside, action, content = 'rows', foot, oneStop = false, className, children, ...props }: ListCardProps) {
  const phone = usePhoneLayout()
  if (phone) return (
    <ListGroup title={title} hint={hint} action={views || aside || action ? <>{views}{aside}{action}</> : undefined} className={className}>
      {content === 'padded' ? <div className="flex flex-col gap-4 p-3.5">{children}</div> : children}
      {foot}
    </ListGroup>
  )
  return (
    <section aria-label={title} {...props} className={cx('desk-group', className)}>
      <GroupHead title={title} count={count} hint={hint} views={views} aside={aside} action={action} />
      <div className="desk-card">
        <InListContext value={content === 'rows'}>
          {content === 'rows' ? oneStop ? <Lines>{children}</Lines> : <ul className="desk-list">{children}</ul> : content === 'padded' ? <div className="desk-card-plain">{children}</div> : children}
        </InListContext>
        {foot}
      </div>
    </section>
  )
}

function Lines({ children }: { children: ReactNode }) {
  const list = useRovingFocus<HTMLUListElement>({ rows: '.desk-row', others: true })
  return <ul ref={list} className="desk-list">{children}</ul>
}

/** What stands over a card, on larger screens: nothing when there is nothing to say. */
export function GroupHead({ title, count, hint, hintLabel, views, aside, action }: Pick<ListCardProps, 'title' | 'count' | 'hint' | 'views' | 'aside' | 'action'> & {
  /** What the hint is about, where no title says it. */
  hintLabel?: string
}) {
  if (!title && !views && !action) return null
  return (
    <div className="desk-group-head">
      {views}
      {title ? <div className="desk-group-title"><h2 className="truncate">{title}</h2>{count === undefined ? null : <Count>{count}</Count>}</div> : null}
      {hint ? <InfoHint label={title ?? hintLabel ?? ''}>{hint}</InfoHint> : null}
      {aside}
      {action ? <div className="desk-group-action">{action}</div> : null}
    </div>
  )
}

/** The groups of a page, one under the other. */
export function ListCards({ className, ...props }: ComponentPropsWithRef<'div'>) {
  return <div {...props} className={cx('desk-groups', className)} />
}

/** The last line of a list that goes on: « Show older ones ». */
export function MoreLine({ busy = false, className, children, ...props }: ComponentPropsWithRef<'button'> & { busy?: boolean }) {
  const list = useContext(InListContext)
  const line = <button type="button" {...useStandDown(props, busy)} className={cx('desk-more', FADED, className)}>{children}</button>
  return list ? <li>{line}</li> : line
}

/** « Nothing here », in one line of a card or of a column: what would be there, in a few words. */
export function NothingHere({ className, children }: { className?: string; children: ReactNode }) {
  const list = useContext(InListContext)
  const Line = list ? 'li' : 'p'
  return <Line className={cx('desk-nothing', className)}>{children}</Line>
}
