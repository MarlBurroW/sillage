import { CloudOff, RotateCw, SearchX } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { formatTime } from '../../lib/dates'
import { giveFocus } from '../../lib/focus-ring'
import { focusAfter } from '../../lib/frame-focus'
import { useTranslate } from '../../lib/i18n'
import { Button } from './Button'
import { cx } from './cx'
import { StateTile, useRetry, type EmptyPage } from './StateTile'

/** What `PageState` reads of a TanStack query. */
export interface StateQuery<T = unknown> {
  data: T | undefined
  error: unknown
  isError: boolean
  isFetching: boolean
  dataUpdatedAt: number
  /** 0 again once it is about something else: what failed before is then forgotten. */
  errorUpdateCount?: number
  refetch: () => Promise<unknown>
}

/**
 * What stands where a page's content would be, decided in one place and always in this order: known
 * data, then a failure, then waiting, then nothing. A page that lists something cannot say « None »
 * while it is still asking, nor while it could not ask.
 *
 *   <PageState query={secrets} rows={3} failed={t('secrets.loadError')} icon={<KeyRound />}
 *     empty={secrets.data?.length === 0 && { title: t('secrets.empty'), action: … }}>
 *     {(list) => <ListCard>…</ListCard>}
 *   </PageState>
 *
 * Data already shown stays while a refresh runs, and when it fails: a line above it then says since
 * when it stands still.
 */
export function PageState<T>({ query, rows = 3, tall = false, titled = false, table = false, bones, failed, icon, empty, filter, children }: {
  query: StateQuery<T>
  /** How many lines are to come, and whether they have two lines of text. */
  rows?: number
  tall?: boolean
  /** Their group has a name over it. */
  titled?: boolean
  /** They come in a DataTable, under its head: `'titled'` when the group has a name over it, `'headless'` when that name is its only head. */
  table?: boolean | 'titled' | 'headless'
  /** The outline of what is to come, when it is not a list. */
  bones?: ReactNode
  /** « Unable to load the secrets » : what is missing, in the page's own words. */
  failed: string
  icon?: ReactNode
  /** Falsy as long as there is something to show. */
  empty?: EmptyPage | false | null
  /** What was searched for, when that is why nothing shows. */
  filter?: { text: string; onClear: () => void } | null
  children: ReactNode | ((data: T) => ReactNode)
}) {
  const { data } = query
  // Asked again, a query that never had data forgets its failure and is a first wait once more: the
  // page would blink, and the button one has just pressed would leave with the focus.
  const [failure, setFailure] = useState<unknown>(null)
  if (query.isError && query.error !== failure) setFailure(query.error)
  if (data !== undefined) {
    const shown = empty ? filter?.text ? <NoMatch {...filter} /> : <StateTile {...empty} icon={empty.icon ?? icon} />
      : typeof children === 'function' ? children(data) : children
    return <>{query.isError ? <StaleLine query={query} /> : null}{shown}</>
  }
  if (query.isError || (failure !== null && query.errorUpdateCount !== 0)) return <LoadFailed title={failed} error={query.error ?? failure} icon={icon} retry={query.refetch} />
  return bones ? <Bones>{bones}</Bones> : <ListBones rows={rows} tall={tall} titled={titled} table={table} />
}

export function NoMatch({ text, onClear }: { text: string; onClear: () => void }) {
  const t = useTranslate()
  const clear = (event: MouseEvent<HTMLButtonElement>) => {
    // This button leaves with what it clears: the focus goes to where one types again.
    const search = event.currentTarget.closest('[data-page], [data-nav-column], [role=dialog]')?.querySelector<HTMLElement>('.desk-search > input')
    onClear()
    giveFocus(search)
  }
  return <StateTile icon={<SearchX size={22} />} title={t('desk.state.noMatch', { text })} action={<Button variant="secondary" size="sm" onClick={clear}>{t('desk.state.clearSearch')}</Button>} />
}

/** `error`: a failure of the server or a kept copy of one, whose words are shown; without words, that the server is out of reach. */
export function LoadFailed({ title, error, icon, retry }: { title: string; error?: unknown; icon?: ReactNode; retry: () => unknown }) {
  const t = useTranslate()
  const { busy, run } = useRetry(retry)
  const tile = useRef<HTMLDivElement>(null)
  // What was asked for came: the button leaves with the focus on it, which goes on to what stands there now.
  useLayoutEffect(() => {
    const node = tile.current
    return () => { if (node?.contains(document.activeElement)) focusAfter(node) }
  }, [])
  return (
    // lib/api.ts already words every failure for a reader.
    <StateTile ref={tile} alert icon={icon ?? <CloudOff size={22} />} title={title} text={typeof error === 'object' && error && 'message' in error ? String(error.message) : t('error.unreachable')}
      // Not `disabled` while it tries: a disabled button loses the focus, and with it one's place.
      action={<Button variant="secondary" size="sm" icon={<RotateCw size={16} className={cx(busy && 'motion-safe:animate-spin')} />} aria-busy={busy || undefined} onClick={run}>{t('editor.retry')}</Button>} />
  )
}

/** Over data that could not be refreshed: since when it stands still. */
export function StaleLine({ query }: { query: Pick<StateQuery, 'dataUpdatedAt' | 'refetch'> }) {
  const t = useTranslate()
  const { busy, run } = useRetry(query.refetch)
  return (
    <p role="status" className="desk-stale">
      <CloudOff size={14} aria-hidden="true" />
      {/* Kept on the device by the last visit, it has no time of its own (lib/local-store.ts). */}
      <span className="truncate">{query.dataUpdatedAt ? t('desk.state.stale', { time: formatTime(query.dataUpdatedAt) }) : t('desk.state.stale.kept')}</span>
      <Button variant="ghost" size="low" aria-busy={busy || undefined} onClick={run}>{t('editor.retry')}</Button>
    </p>
  )
}

/** Outlines wait a moment before they show: most answers come sooner, and a flash says nothing. */
export function Bones({ label, children }: { label?: string; children: ReactNode }) {
  const t = useTranslate()
  return <div role="status" aria-label={label ?? t('desk.state.loading')} className="desk-bones"><div aria-hidden="true" className="contents">{children}</div></div>
}

export function Bone({ className }: { className?: string }) {
  return <span className={cx('desk-bone', className)} />
}

const WIDTHS = ['w-2/5', 'w-1/3', 'w-1/2', 'w-1/4']

/** The lines to come, at their own size: nothing moves when they arrive. */
export function ListBones({ label, rows = 3, tall = false, titled = false, table = false }: { label?: string; rows?: number; tall?: boolean; titled?: boolean; table?: boolean | 'titled' | 'headless' }) {
  const lines = Array.from({ length: rows }, (_, row) => {
    const words = (
      <span className="desk-row-main">
        <span className="flex h-5 items-center"><Bone className={cx('h-3', WIDTHS[row % WIDTHS.length])} /></span>
        {tall ? <span className="flex h-4 items-center"><Bone className="h-2.5 w-3/5" /></span> : null}
      </span>
    )
    return table
      ? <div key={row} className="desk-tr"><Bone className="size-4" />{words}</div>
      : <div key={row} className="desk-row" data-tall={tall ? '' : undefined}><span className="desk-row-icon"><Bone className="size-4" /></span>{words}</div>
  })
  return (
    <Bones label={label}>
      {titled || typeof table === 'string' ? <div className="desk-group-head"><Bone className="h-2.5 w-24" /></div> : null}
      <div className="desk-card">
        {table ? (
          <div className="desk-table" data-tall={tall ? '' : undefined} style={{ '--desk-columns': '1rem minmax(0, 1fr)' } as CSSProperties}>
            {table === 'headless' ? null : <div className="desk-tr" data-head=""><span /><Bone className="h-2.5 w-20" /></div>}
            {lines}
          </div>
        ) : lines}
      </div>
    </Bones>
  )
}
