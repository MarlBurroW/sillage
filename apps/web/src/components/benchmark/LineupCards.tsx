import { DndContext, closestCenter } from '@dnd-kit/core'
import { restrictToParentElement } from '@dnd-kit/modifiers'
import { SortableContext, rectSortingStrategy, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowLeft, ArrowRight, Copy, Ellipsis, Pencil, Plus, Trash2 } from 'lucide-react'
import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { formatListRates, type LineupRow } from '../../lib/benchmark-lineup'
import { useDragSensors } from '../../lib/drag-sensors'
import { locale, useTranslate } from '../../lib/i18n'
import { useRovingIn } from '../../lib/roving-focus'
import type { Lineup, LineupSource } from '../../lib/use-lineup'
import { AgentIcon } from '../AgentIcon'
import { IconButton, KeyTip, Menu, MenuItem, MenuSeparator, Tooltip } from '../ui'
import { AsksMark, useEffortWords, useVariantIssue } from './LineupMenus'

/**
 * Who receives the request, a card each, in the order they will be read and launched in. A card is
 * dragged to its place and opens its settings; the last one adds.
 */
export function LineupCards({ source, lineup, onEdit, adding }: { source: LineupSource; lineup: Lineup; onEdit: (key: string) => void; adding: ReactNode }) {
  const grid = useRef<HTMLUListElement>(null)
  // Tiles: an arrow goes to the nearest one on its side.
  useRovingIn(grid, { items: '.bench-card-open, .bench-card-more, .bench-card-add', axis: 'space' })
  const { rows } = source
  return (
    // A drag by the keyboard would take Enter from the card, which opens it: its menu moves it by one.
    <DndContext sensors={useDragSensors()} collisionDetection={closestCenter} modifiers={[restrictToParentElement]} onDragEnd={lineup.onDragEnd} accessibility={lineup.accessibility}>
      <SortableContext items={rows.map((row) => row.key)} strategy={rectSortingStrategy}>
        <ul ref={grid} className="bench-cards">
          {rows.map((row, index) => <VariantCard key={row.key} row={row} index={index} source={source} lineup={lineup} onEdit={() => onEdit(row.key)} />)}
          {adding}
        </ul>
      </SortableContext>
      <p className="sr-only" aria-live="polite">{lineup.announcement}</p>
    </DndContext>
  )
}

function VariantCard({ row, index, source, lineup, onEdit }: { row: LineupRow; index: number; source: LineupSource; lineup: Lineup; onEdit: () => void }) {
  const t = useTranslate()
  const { rows, canAdd } = source
  const effort = useEffortWords(lineup)
  const issue = useVariantIssue(source, lineup)(row)
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: row.key, disabled: rows.length < 2 })
  const facts = lineup.facts.get(row.key)
  const name = lineup.titles.get(row.key) ?? ''
  const last = rows.length - 1
  const keys = (event: KeyboardEvent) => {
    // Without a pointer to drag with, Alt and the arrows move the card from where one is.
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    event.preventDefault()
    event.stopPropagation()
    lineup.move(index, index + (event.key === 'ArrowUp' ? -1 : 1))
  }
  const card = (
    <button type="button" className="bench-card-open" onClick={row.config ? onEdit : undefined} onKeyDown={keys} aria-disabled={!row.config || undefined} aria-label={row.config ? t('benchmark.lineup.expand', { name }) : name} aria-describedby={`${row.key}-says`}>
      <span className="bench-card-top"><AgentIcon agent={row.agent} size={20} /><span>{index + 1}</span></span>
      <b data-lineup-title="">{lineup.shortOf(row)}</b>
      <span id={`${row.key}-says`} className="contents">
        <span className={issue ? issue.tone === 'critical' ? 'text-critical' : 'text-caution' : undefined}>{issue ? issue.word : effort(row)}</span>
        <span data-lineup-price={facts?.price ? `${facts.price.input}/${facts.price.output}` : 'none'}>{row.config ? facts?.price ? formatListRates(facts.price, locale()) : t('benchmark.lineup.price.unknown') : null}</span>
      </span>
    </button>
  )
  // What the card has no room for: the exact model, or what is wrong with it.
  const about = issue && issue.text !== issue.word ? issue.text : [facts?.modelId, facts?.price ? t('benchmark.lineup.price.hint') : null].filter(Boolean).join('\n')
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className="bench-card" {...listeners}
      data-lineup-row={row.key} data-benchmark-variant="" data-bad={issue?.tone === 'critical' ? '' : undefined} data-dragging={isDragging ? '' : undefined}>
      <Tooltip label={<KeyTip label={name} detail={about || undefined} />} disabled={isDragging}>{card}</Tooltip>
      {facts?.mayAsk ? <AsksMark className="bench-card-asks" /> : null}
      <Menu trigger={<IconButton type="button" size="sm" className="bench-card-more" label={t('toolbar.more')} data-lineup-menu=""><Ellipsis size={16} /></IconButton>}>
        {row.config ? <>
          <MenuItem icon={<Pencil size={16} />} onSelect={onEdit}>{t('benchmark.variant.edit')}</MenuItem>
          <MenuItem icon={<Copy size={16} />} disabled={!canAdd} hint={canAdd ? undefined : t('benchmark.lineup.count', { count: rows.length, max: rows.length })} onSelect={() => lineup.duplicate(index)}>{t('benchmark.lineup.duplicateShort')}</MenuItem>
        </> : null}
        <MenuItem icon={<ArrowLeft size={16} />} disabled={index === 0} onSelect={() => lineup.move(index, index - 1)}>{t('benchmark.variant.earlier')}</MenuItem>
        <MenuItem icon={<ArrowRight size={16} />} disabled={index === last} onSelect={() => lineup.move(index, index + 1)}>{t('benchmark.variant.later')}</MenuItem>
        <MenuSeparator />
        <MenuItem icon={<Trash2 size={16} />} tone="critical" disabled={row.config !== null && rows.length < 2} onSelect={() => lineup.remove(index)}>{t('benchmark.lineup.removeShort')}</MenuItem>
      </Menu>
    </li>
  )
}

/** The tile that adds: its menu holds the ways to. */
export function AddCard({ children }: { children: ReactNode }) {
  const t = useTranslate()
  return (
    <li className="contents">
      <Menu align="start" scrollable trigger={<button type="button" className="bench-card-add" data-lineup-add=""><Plus size={16} aria-hidden="true" />{t('benchmark.form.addVariant')}</button>}>{children}</Menu>
    </li>
  )
}
