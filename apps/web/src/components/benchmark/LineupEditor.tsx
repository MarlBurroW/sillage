import { DndContext, closestCenter } from '@dnd-kit/core'
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { ArrowUpDown, ListPlus, Plus, Undo2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { startRefusal } from '../../lib/agents'
import { useDragSensors } from '../../lib/drag-sensors'
import { useTranslate } from '../../lib/i18n'
import { ARRANGE_LABELS, useLineup, type LineupSource } from '../../lib/use-lineup'
import { Button, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator } from '../ui'
import { AddModelsDialog } from './AddModelsDialog'
import { BrokenVariantRow, VariantRow } from './VariantRow'

/**
 * A lineup as a sortable list of compact rows, one open at a time: on a phone, the creation form and
 * the dialog that continues a benchmark both edit it.
 */
export function LineupEditor({ expandedKey, onExpandedKeyChange, maxRows, addLimit, undo, heading, toolbar, ...source }: LineupSource & {
  expandedKey: string | null
  onExpandedKeyChange: (key: string | null) => void
  maxRows: number
  /** Why no other variant may be added. */
  addLimit?: string
  undo: { message: string; onUndo: () => void } | null
  heading: ReactNode
  toolbar?: ReactNode
}) {
  const t = useTranslate()
  const [addingModels, setAddingModels] = useState(false)
  const { rows, onRowsChange, canAdd, remaining, defaults, availability, locked, removed, onRestoreLocked } = source
  const lineup = useLineup({ ...source, onOpen: onExpandedKeyChange })
  const { facts, titles, sameAs, installed, announcement, move, add, duplicate, configure, rename, arrange, priced, measuredKey, live } = lineup
  const hasMeasures = measuredKey('rating') || measuredKey('durationMs') || measuredKey('costUsd')
  const sensors = useDragSensors({ keyboard: sortableKeyboardCoordinates })
  const remove = (index: number) => {
    const key = rows[index]!.key
    if (!locked?.has(key) && expandedKey === key) onExpandedKeyChange(null)
    lineup.remove(index)
  }

  return (
    <section className="flex min-w-0 flex-col gap-2" data-lineup>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {heading}
        <span className="text-xs text-ink-faint tabular-nums" data-lineup-count>{t('benchmark.lineup.count', { count: live, max: maxRows })}</span>
        <span className="flex-1" />
        {toolbar}
        <Menu
          align="end"
          trigger={<IconButton type="button" size="sm" label={t('benchmark.lineup.arrange')} disabled={rows.length < 2}><ArrowUpDown size={15} /></IconButton>}
        >
          <MenuLabel>{t('benchmark.lineup.arrange.price')}</MenuLabel>
          <MenuItem disabled={!priced} onSelect={() => arrange('priceAsc')}>{t(ARRANGE_LABELS.priceAsc)}</MenuItem>
          <MenuItem disabled={!priced} onSelect={() => arrange('priceDesc')}>{t(ARRANGE_LABELS.priceDesc)}</MenuItem>
          {!priced ? <p className="max-w-60 px-2.5 pb-1.5 text-xs text-ink-faint">{t('benchmark.lineup.arrange.noPrice')}</p> : null}
          <MenuSeparator />
          <MenuItem onSelect={() => arrange('effortAsc')}>{t(ARRANGE_LABELS.effortAsc)}</MenuItem>
          <MenuItem onSelect={() => arrange('cli')}>{t(ARRANGE_LABELS.cli)}</MenuItem>
          <MenuItem onSelect={() => arrange('name')}>{t(ARRANGE_LABELS.name)}</MenuItem>
          <MenuItem onSelect={() => arrange('reverse')}>{t(ARRANGE_LABELS.reverse)}</MenuItem>
          {hasMeasures ? <>
            <MenuSeparator />
            <MenuLabel>{t('benchmark.lineup.arrange.results')}</MenuLabel>
            {measuredKey('rating') ? <MenuItem onSelect={() => arrange('ratingAsc')}>{t(ARRANGE_LABELS.ratingAsc)}</MenuItem> : null}
            {measuredKey('durationMs') ? <MenuItem onSelect={() => arrange('durationAsc')}>{t(ARRANGE_LABELS.durationAsc)}</MenuItem> : null}
            {measuredKey('costUsd') ? <MenuItem onSelect={() => arrange('costAsc')}>{t(ARRANGE_LABELS.costAsc)}</MenuItem> : null}
          </> : null}
        </Menu>
      </div>

      {undo ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-accent-wash px-3 py-1 text-xs text-ink-soft" role="status" data-lineup-undo>
          <span className="min-w-0 flex-1">{undo.message}</span>
          <Button type="button" size="sm" variant="ghost" icon={<Undo2 size={14} />} onClick={undo.onUndo}>{t('benchmark.lineup.undo')}</Button>
        </div>
      ) : null}

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis, restrictToParentElement]}
        onDragStart={() => onExpandedKeyChange(null)}
        onDragEnd={lineup.onDragEnd}
        accessibility={lineup.accessibility}
      >
        <SortableContext items={rows.map((row) => row.key)} strategy={verticalListSortingStrategy}>
          <ul className="flex flex-col divide-y divide-line overflow-hidden rounded-lg border border-line">
            {rows.map((row, index) => {
              const shell = {
                rowKey: row.key,
                index,
                // Moves span every row, struck ones included; removal needs one live row left.
                total: rows.length,
                count: live,
                title: titles.get(row.key) ?? '',
                expanded: expandedKey === row.key,
                onToggle: () => onExpandedKeyChange(expandedKey === row.key ? null : row.key),
                onMove: (delta: -1 | 1) => move(index, index + delta),
                sortable: rows.length > 1,
              }
              if (!row.config) return <BrokenVariantRow key={row.key} shell={shell} agent={row.agent} label={row.label} onRemove={() => remove(index)} />
              const info = locked?.get(row.key)
              return (
                <VariantRow
                  key={row.key}
                  shell={shell}
                  config={row.config}
                  label={row.label}
                  facts={facts.get(row.key)}
                  unavailable={startRefusal(availability, row.agent)}
                  sameAs={sameAs.get(row.key) ?? null}
                  defaults={defaults}
                  probeModels={installed(row.agent)}
                  locked={info}
                  removed={removed?.has(row.key)}
                  onConfigChange={(config) => configure(row.key, config)}
                  onLabelChange={(label) => rename(row.key, label)}
                  onDuplicate={() => duplicate(index)}
                  duplicateLimit={canAdd ? null : (addLimit ?? null)}
                  onRemove={() => remove(index)}
                  onRestore={() => onRestoreLocked?.(row.key)}
                />
              )
            })}
          </ul>
        </SortableContext>
      </DndContext>
      <p className="sr-only" aria-live="polite">{announcement}</p>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" size="sm" icon={<Plus size={15} />} disabled={!canAdd} onClick={add}>
          {t('benchmark.form.addVariant')}
        </Button>
        <Button type="button" variant="ghost" size="sm" icon={<ListPlus size={15} />} disabled={!canAdd} onClick={() => setAddingModels(true)}>
          {t('benchmark.lineup.addModels')}
        </Button>
        {/* Written out rather than in a tooltip: disabled buttons take neither focus nor touch. */}
        {!canAdd && addLimit ? <p className="text-xs text-ink-faint" data-lineup-add-limit>{addLimit}</p> : null}
      </div>
      {addingModels ? (
        <AddModelsDialog
          rows={rows}
          availability={availability?.agents}
          remaining={remaining}
          defaults={defaults}
          onAdd={(added) => { onRowsChange([...rows, ...added]); setAddingModels(false) }}
          onClose={() => setAddingModels(false)}
        />
      ) : null}
    </section>
  )
}
