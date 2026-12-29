import { ArrowDown } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import type { To } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { useRovingIn } from '../../lib/roving-focus'
import { rootScale } from '../../lib/root-scale'
import { ContextMenu } from './ContextMenu'
import { cx } from './cx'
import { InfoHint } from './InfoHint'
import { RowLink } from './RowLink'

export interface TableSort<Id extends string = string> {
  by: Id
  up: boolean
}

export interface TableColumn<T, Id extends string = string> {
  id: Id
  /** Its head. */
  label: string
  /** The head says nothing one can see: an icon's column, the keys at the end. */
  silent?: boolean
  hint?: ReactNode
  /** After them, short: where these lines live. */
  aside?: ReactNode
  /** Its track, as in `grid-template-columns`: `minmax(0, 1.4fr)`, `7rem`. */
  width?: string
  /** For the keys at the end, instead: how many `IconButton size="sm"`. A finger's are wider, and their column with them. */
  keys?: number
  align?: 'end' | 'center'
  /** Dates and numbers: figures of one width. */
  figures?: boolean
  /** The head sorts by it. */
  sorts?: boolean
  /** Only from this width of the table, in px at the usual size of text. Never on the name, the state in words nor the keys. */
  from?: number
  /**
   * The name of the line: what the line opens, and what a screen reader says for it. A string is
   * drawn as the name, a second node under it as its detail.
   */
  cell: (row: T) => ReactNode
}

/** What a line of the table does. */
export interface TableLine {
  /** Opened by its whole surface: an address, or what to do. */
  to?: To
  /** Kept with that address in the history: where one came from. */
  state?: unknown
  onOpen?: () => void
  current?: boolean
  /** On a right click or ⇧F10: `ContextMenuItem`s. */
  menu?: ReactNode
  data?: Record<`data-${string}`, string | boolean | undefined>
}

/** So many keys of 28 px, 36 for a finger, 8 between two: the last one's glyph, not its box, ends the line. */
const keysTrack = (count: number) => `calc(${count} * (var(--sg-control-low) + 8px) - 8px + (1rem - var(--sg-control-low)) / 2)`

/**
 * Lines compared column by column: 36 px of heads, 44 a line, 64 with two lines of text (`tall`).
 * One Tab stop for all of it: ↑ ↓ go from line to line in the same column, ← → along the line, and
 * the line's menu opens on ⇧F10. Goes in a `ListCard` with `content="bare"`.
 *
 *   <DataTable label={t('…')} rows={services} rowKey={(row) => row.id} name="name" columns={[
 *     { id: 'icon', label: t('…'), silent: true, width: '1rem', cell: … },
 *     { id: 'name', label: t('…'), width: 'minmax(0, 1fr)', sorts: true, cell: (row) => <TableName name={row.name} detail={row.path} /> },
 *     { id: 'since', label: t('…'), width: '7rem', figures: true, from: 700, cell: … },
 *     { id: 'keys', label: t('…'), silent: true, keys: 2, align: 'end', cell: … },
 *   ]} line={(row) => ({ to: `/…/${row.id}`, menu: … })} />
 *
 * Narrower, columns leave by their own `from`, the least useful first.
 */
export function DataTable<T, Id extends string = string>({ label, columns, rows, rowKey, name, line, tall = false, head = true, sort, onSort, className, before, below }: {
  /** Names the table for a screen reader. */
  label: string
  columns: TableColumn<T, Id>[]
  rows: readonly T[]
  rowKey: (row: T) => string
  /** The column whose cell opens the line. */
  name?: Id
  line?: (row: T) => TableLine
  tall?: boolean
  /** Without heads, for a handful of lines that say what they are. */
  head?: boolean
  sort?: TableSort<Id>
  onSort?: (sort: TableSort<Id>) => void
  className?: string
  /** Over a line, on the line of the names: the name of the ones that follow (`TableGroup`). */
  before?: (row: T) => ReactNode
  /** Under a line, across all columns: what it unfolds. */
  below?: (row: T) => ReactNode
}) {
  const table = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY)
  // A column that leaves is a line of React, not only of style: it leaves the keyboard's way too.
  const measured = columns.some((column) => column.from !== undefined)
  useLayoutEffect(() => {
    const node = table.current
    if (!node || !measured) return
    const measure = () => setWidth(node.clientWidth / rootScale())
    measure()
    const sizes = new ResizeObserver(() => flushSync(measure))
    sizes.observe(node)
    return () => sizes.disconnect()
  }, [measured])
  useRovingIn(table, { rows: '.desk-tr:not([data-head])' })

  const shown = columns.filter((column) => column.from === undefined || width >= column.from)
  return (
    <div ref={table} role="table" aria-label={label} data-tall={tall ? '' : undefined} className={cx('desk-table', className)}
      style={{ '--desk-columns': shown.map(({ width: track, keys }) => track ?? (keys ? keysTrack(keys) : 'auto')).join(' ') } as CSSProperties}>
      {head ? (
        <div role="row" className="desk-tr" data-head="">
          {shown.map((column) => {
            const on = sort?.by === column.id
            return (
              <span key={column.id} role="columnheader" className="desk-td" data-align={column.align}
                aria-sort={column.sorts ? on ? sort.up ? 'ascending' : 'descending' : 'none' : undefined}>
                {column.silent ? <span className="sr-only">{column.label}</span>
                  : column.sorts && onSort ? <SortHead label={column.label} on={on} up={on && sort.up} onSort={() => onSort({ by: column.id, up: on ? !sort.up : false })} />
                  : <span className="truncate">{column.label}</span>}
                {column.hint ? <InfoHint label={column.label}>{column.hint}</InfoHint> : null}
                {column.aside}
              </span>
            )
          })}
        </div>
      ) : null}
      {rows.map((row) => {
        const { to, state, onOpen, current = false, menu, data } = line?.(row) ?? {}
        const opens = to !== undefined || onOpen !== undefined
        const drawn = (
          <div {...data} role="row" className="desk-tr" data-opens={opens ? '' : undefined} aria-current={current || undefined}>
            {shown.map((column) => {
              const content = column.cell(row)
              return (
                <span key={column.id} role="cell" className="desk-td" data-align={column.align} data-figures={column.figures ? '' : undefined}>
                  {column.id === name && opens
                    ? <RowLink to={to} state={state} onClick={onOpen} className={typeof content === 'string' ? 'text-sm font-medium text-ink' : 'flex-1'}>{content}</RowLink>
                    : typeof content === 'string' || typeof content === 'number' ? <span className="truncate">{content}</span> : content}
                </span>
              )
            })}
          </div>
        )
        const over = before?.(row)
        const under = below?.(row)
        return [
          over ? <div key={`${rowKey(row)} before`} role="row" className="desk-tr" data-head="" data-group=""><div role="columnheader" aria-colspan={shown.length} className="desk-td">{over}</div></div> : null,
          menu ? <ContextMenu key={rowKey(row)} trigger={drawn}>{menu}</ContextMenu> : <Line key={rowKey(row)}>{drawn}</Line>,
          under ? <div key={`${rowKey(row)} below`} role="row"><div role="cell" className="desk-row-below">{under}</div></div> : null,
        ]
      })}
    </div>
  )
}

/** For its key: a line without a menu stands in the table as it is. */
function Line({ children }: { children: ReactNode }) {
  return children
}

/** What stands `before` the first line of a group: its name as the heads of the columns are written, and what it is. */
export function TableGroup({ label, hint, aside }: { label: string; hint?: ReactNode; aside?: ReactNode }) {
  return <><span className="truncate">{label}</span>{hint ? <InfoHint label={label}>{hint}</InfoHint> : null}{aside}</>
}

/** A name over its detail, in the first column of a table. */
export function TableName({ name, detail, tag }: { name: ReactNode; detail?: ReactNode; tag?: ReactNode }) {
  return (
    <span className="desk-td-name">
      <span className="flex min-w-0 items-center gap-2"><span className="truncate">{name}</span>{tag}</span>
      {detail ? <span className="truncate">{detail}</span> : null}
    </span>
  )
}

/** The head of a column that sorts: the arrow says which one, and which way. */
export function SortHead({ label, on, up = false, onSort }: { label: string; on: boolean; up?: boolean; onSort: () => void }) {
  const t = useTranslate()
  return (
    <button type="button" className="desk-sort" data-on={on ? '' : undefined} aria-label={t('desk.table.sort', { column: label })} onClick={onSort}>
      <span className="truncate">{label}</span>
      <ArrowDown size={12} aria-hidden="true" data-up={up ? '' : undefined} />
    </button>
  )
}
