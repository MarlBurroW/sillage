import { Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Button, buttonClass, ListCard, ListCards, ListRow, PageState, type StateQuery } from '../ui'

/**
 * What a project holds of its own, MCP servers or browser profiles, on larger screens: its rows, then
 * one line that leads to those of everywhere. On a phone, `ProjectSection`.
 */
export function OwnThings<T>({ query, title, hint, notice, icon, failed, add, empty, elsewhere, children }: {
  query: StateQuery<T>
  title: string
  hint: string
  /** What keeps them from working, over the list. */
  notice?: ReactNode
  /** At 22 px, for its states. */
  icon: ReactNode
  failed: string
  /** Absent for whoever may only read. */
  add: { label: string; onClick: () => void; data?: Record<`data-${string}`, string> } | null
  /** Falsy once there is one. */
  empty: { title: string; text: string } | false
  /** The same kind of things, outside the project; without a `detail` as long as nobody knows how many. */
  elsewhere: { icon: ReactNode; title: string; detail: string | undefined; to: string; action: string }
  children: (data: T) => ReactNode
}) {
  const others = (
    <ListRow icon={elsewhere.icon} title={elsewhere.title} detail={elsewhere.detail}
      trailing={<Link to={elsewhere.to} className={buttonClass({ variant: 'secondary', size: 'sm' })}>{elsewhere.action}</Link>} />
  )
  return (
    <ListCards>
      {notice}
      <PageState query={query} rows={2} tall failed={failed} icon={icon}
        empty={empty && { ...empty, action: add ? <Button size="sm" icon={<Plus size={16} />} onClick={add.onClick} {...add.data}>{add.label}</Button> : undefined }}>
        {(data) => (
          <ListCard title={title} hint={hint} action={add ? <Button size="low" variant="ghost" icon={<Plus size={14} />} onClick={add.onClick} {...add.data}>{add.label}</Button> : null}>
            {children(data)}
            {others}
          </ListCard>
        )}
      </PageState>
      {/* Still the way to them while the project has none of its own. */}
      {query.data !== undefined && empty ? <ListCard aria-label={elsewhere.title}>{others}</ListCard> : null}
    </ListCards>
  )
}
