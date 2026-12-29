import type { ReactNode } from 'react'
import { GroupHead, PageState, StateTile } from '../ui'
import { InListContext } from '../ui/in-list'
import type { StateQuery } from '../ui/PageState'
import type { EmptyPage } from '../ui/StateTile'

/**
 * A list that is one group of its page, on larger screens: its heading stays over whatever stands in
 * its place, the lines to come, a failure or nothing at all, and says « none » only once it knows.
 * A page that is one list has its heading in its bar, and `PageState` alone.
 */
export function SettingsList<T>({ query, title, count, hint, aside, action, rows = 2, tall = true, failed, empty, children, ...data }: {
  query: StateQuery<T>
  title: string
  count?: number
  hint?: ReactNode
  aside?: ReactNode
  /** Beside the heading, as long as there is something under it: an empty list says how to begin by itself. */
  action?: ReactNode
  rows?: number
  tall?: boolean
  failed: string
  empty?: EmptyPage | false | null
  children: (data: T) => ReactNode
} & Record<`data-${string}`, string | boolean | undefined>) {
  return (
    <section {...data} aria-label={title} className="desk-group">
      <GroupHead title={title} count={count || undefined} hint={hint} aside={aside} action={query.data !== undefined && !empty ? action : null} />
      <PageState query={query} rows={rows} tall={tall} failed={failed} icon={empty ? empty.icon : undefined}>
        {(known) => (
          <div className="desk-card">
            {empty ? <StateTile {...empty} /> : <InListContext value={true}><ul className="desk-list">{children(known)}</ul></InListContext>}
          </div>
        )}
      </PageState>
    </section>
  )
}
