import { DndContext, closestCenter } from '@dnd-kit/core'
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowUpDown, BookmarkPlus, GripVertical, Lock, Plus, RotateCcw, Trash2, Undo2 } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import { MAX_BENCHMARK_TOTAL_VARIANTS, type AgentConfig, type BenchmarkDto } from '@sillage/protocol'
import { agentLabel } from '../../lib/agent-identities'
import type { LineupRow } from '../../lib/benchmark-lineup'
import { useBenchmarkPresets } from '../../lib/benchmarks'
import { DRAG_GRIP, useDragSensors } from '../../lib/drag-sensors'
import { upperFirst } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { modPressed } from '../../lib/keys'
import type { ContinuedLineup } from '../../lib/use-continued-lineup'
import { useLineup, type Lineup, type LineupSource } from '../../lib/use-lineup'
import { AgentIcon } from '../AgentIcon'
import { FormDialog } from '../settings/SettingsKit'
import { Button, ConfirmDialog, IconButton, Input, KeyTip, Menu, PageNotice, Tag, Tooltip } from '../ui'
import { AddModelsDialog } from './AddModelsDialog'
import { AddVariantItems, ArrangeMenu, AsksMark, useEffortWords, useVariantIssue } from './LineupMenus'
import { SavePresetDialog } from './PresetDialogs'
import { runsText } from './VariantRow'
import { VariantWindow } from './VariantWindow'

/**
 * The lineup of a benchmark that started, a line per variant. Nothing is written before « Enregistrer »:
 * the foot says what it will do, and asks before results are deleted.
 */
export function LineupWindow({ benchmark, lineup: edit, adding, onClose }: {
  benchmark: BenchmarkDto
  lineup: ContinuedLineup
  /** Opened to add: on the models there are. */
  adding: boolean
  onClose: () => void
}) {
  const t = useTranslate()
  const presets = useBenchmarkPresets()
  const { source, rows, openKey, setOpenKey, save, submit, stale, blind, changed, problem, kept, added, removing, launches, moved, confirming, setConfirming, needsConfirmation, undo } = edit
  const [models, setModels] = useState(adding)
  const [preset, setPreset] = useState(false)
  const lineup = useLineup({ ...source, onOpen: setOpenKey })
  const sensors = useDragSensors({ keyboard: sortableKeyboardCoordinates })
  const open = rows.find((row): row is LineupRow & { config: AgentConfig } => row.key === openKey && row.config !== null && !row.variantId)
  const count = (total: number, one: 'benchmark.lineup.dialog.new.one' | 'benchmark.lineup.dialog.launch.one' | 'benchmark.lineup.dialog.removing.one', many: 'benchmark.lineup.dialog.new' | 'benchmark.lineup.dialog.launch' | 'benchmark.lineup.dialog.removing') => (total ? t(total === 1 ? one : many, { count: total }) : null)
  const renamed = kept.some((row) => row.variantId && (row.label?.trim() || null) !== (benchmark.variants.find((variant) => variant.id === row.variantId && variant.labelIsCustom)?.label ?? null))
  const words = [
    count(added.length, 'benchmark.lineup.dialog.new.one', 'benchmark.lineup.dialog.new'),
    count(launches, 'benchmark.lineup.dialog.launch.one', 'benchmark.lineup.dialog.launch'),
    count(removing.length, 'benchmark.lineup.dialog.removing.one', 'benchmark.lineup.dialog.removing'),
    moved ? t('benchmark.lineup.reordered') : null,
    renamed ? t('benchmark.lineup.renamed') : null,
  ].filter(Boolean).join(', ')
  const summary = words ? upperFirst(words) : t('benchmark.lineup.dialog.unchanged')

  return <>
    <FormDialog open width="parts" onOpenChange={(next) => { if (!next && !save.isPending) onClose() }} title={t('benchmark.lineup.dialog.title', { name: benchmark.name })}
      hint={<><span className="mb-2 block">{t('benchmark.lineup.dialog.description')}</span>{t('benchmark.lineup.frozen')}</>}
      submitLabel={t('benchmark.lineup.dialog.save')} busy={save.isPending && !confirming} submitDisabled={!changed || problem !== null || stale} dirty={changed}
      onSubmit={() => (needsConfirmation ? setConfirming(true) : submit(false))}>
      {/* Saving may launch runs: a plain Enter in a name must not do it. */}
      <div className="flex flex-col gap-4" data-benchmark-lineup-dialog="" onKeyDown={(event) => { if (event.key === 'Enter' && event.target instanceof HTMLInputElement && !modPressed(event)) event.preventDefault() }}>
        {stale ? (
          <PageNotice box action={<Button type="button" size="low" variant="secondary" icon={<RotateCcw size={14} />} busy={!edit.reloadable} onClick={edit.reload} data-lineup-reload="">{t('benchmark.lineup.dialog.reload')}</Button>}>
            <span data-lineup-stale="">{t('benchmark.lineup.dialog.changed')}</span>
          </PageNotice>
        ) : null}
        {blind ? <PageNotice box>{t('benchmark.lineup.dialog.blind')}</PageNotice> : null}
        <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis, restrictToParentElement]} onDragEnd={lineup.onDragEnd} accessibility={lineup.accessibility}>
          <SortableContext items={rows.map((row) => row.key)} strategy={verticalListSortingStrategy}>
            <ul className="bench-lines" data-lineup="">
              {rows.map((row, index) => <VariantLine key={row.key} row={row} index={index} source={source} lineup={lineup} />)}
            </ul>
          </SortableContext>
        </DndContext>
        <p className="sr-only" aria-live="polite">{lineup.announcement}</p>
        <div className="bench-line-keys">
          <Menu align="start" scrollable trigger={<Button type="button" size="low" variant="ghost" icon={<Plus size={14} />} disabled={!source.canAdd} title={source.canAdd ? undefined : edit.limit} data-lineup-add="">{t('benchmark.form.addVariant')}</Button>}>
            <AddVariantItems copies source={source} lineup={lineup} onModels={() => setModels(true)} />
          </Menu>
          <ArrangeMenu lineup={lineup} trigger={<Button type="button" size="low" variant="ghost" icon={<ArrowUpDown size={14} />} disabled={rows.length < 2} data-lineup-arrange="">{t('benchmark.lineup.sort')}</Button>} />
          <Button type="button" size="low" variant="ghost" icon={<BookmarkPlus size={14} />} onClick={() => setPreset(true)} data-lineup-as-preset="">{t('benchmark.lineup.asPreset')}</Button>
          <span className="ml-auto text-xs text-ink-faint tabular-nums" data-lineup-count="">{t('benchmark.lineup.count', { count: kept.length, max: MAX_BENCHMARK_TOTAL_VARIANTS })}</span>
        </div>
        <p role="status" className="flex min-h-5 items-center gap-2 text-13 text-ink-soft">
          <span className={problem ? 'text-caution' : undefined} data-lineup-summary="">{problem ?? summary}</span>
          {undo ? <button type="button" className="bench-undo" onClick={undo.onUndo} data-lineup-undo="">{t('benchmark.lineup.undo')}</button> : null}
        </p>
        {save.error && !stale ? <PageNotice box tone="critical"><span data-lineup-error="">{save.error.message}</span></PageNotice> : null}
      </div>
    </FormDialog>

    {open ? <VariantWindow key={open.key} row={open} lineup={lineup} source={source} onClose={() => setOpenKey(null)} /> : null}
    {models ? <AddModelsDialog rows={rows} availability={source.availability?.agents} remaining={source.remaining} defaults={source.defaults} onAdd={(more) => { source.onRowsChange([...rows, ...more]); setModels(false) }} onClose={() => setModels(false)} /> : null}
    {preset ? (
      <SavePresetDialog open onOpenChange={(next) => { if (!next) setPreset(false) }} presets={presets.data} defaultName={benchmark.name} prompt={benchmark.prompt} checkScript={benchmark.checkScript} variantCount={kept.length} blocked={null} build={edit.preset} />
    ) : null}
    <ConfirmDialog open={confirming} onOpenChange={(next) => { if (!next && !save.isPending) setConfirming(false) }} tone="critical" busy={save.isPending}
      title={t(removing.length === 1 ? 'benchmark.lineup.dialog.confirmTitle.one' : 'benchmark.lineup.dialog.confirmTitle', { count: removing.length })}
      confirmLabel={t('benchmark.lineup.dialog.confirm')} onConfirm={() => submit(true)}>
      <p>{t('benchmark.lineup.dialog.confirmBody')}</p>
    </ConfirmDialog>
  </>
}

function VariantLine({ row, index, source, lineup }: { row: LineupRow; index: number; source: LineupSource; lineup: Lineup }) {
  const t = useTranslate()
  const { rows, locked, removed, onRestoreLocked } = source
  const effort = useEffortWords(lineup)
  const info = locked?.get(row.key)
  const cut = removed?.has(row.key) === true
  const issue = useVariantIssue(source, lineup)(row)
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: row.key, disabled: rows.length < 2 || cut })
  const facts = lineup.facts.get(row.key)
  const name = lineup.titles.get(row.key) ?? ''
  const model = facts?.modelId ?? t('composer.select.default')
  const says = info ? info.technicalLabel : [model, facts?.effort].filter(Boolean).join(' · ')
  // ↑ and ↓ move it by one, without the pick up and the drop a drag by the keyboard asks for.
  const keys = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (isDragging || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return listeners?.onKeyDown?.(event)
    event.preventDefault()
    lineup.move(index, index + (event.key === 'ArrowUp' ? -1 : 1))
  }
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className="bench-line" data-lineup-row={row.key} data-benchmark-variant="" data-cut={cut ? '' : undefined} data-dragging={isDragging ? '' : undefined}>
      <Tooltip label={<KeyTip label={t('benchmark.lineup.move', { name })} shortcut="↑ ↓" />} disabled={isDragging}>
        <button ref={setActivatorNodeRef} type="button" {...attributes} {...listeners} {...DRAG_GRIP} onKeyDown={keys} disabled={rows.length < 2 || cut} aria-label={t('benchmark.lineup.move', { name })} className="bench-line-grip"><GripVertical size={16} /></button>
      </Tooltip>
      <AgentIcon agent={row.agent} size={16} />
      <span className="min-w-0 flex-1"><Input value={row.label ?? ''} placeholder={name} maxLength={80} autoComplete="off" disabled={cut} aria-label={`${t('benchmark.lineup.displayName')}, ${name}`} data-lineup-title={name}
        onChange={(event) => lineup.rename(row.key, event.target.value.trim() ? event.target.value : null)} /></span>
      {info ? (
        <Tooltip label={<KeyTip label={`${agentLabel(row.agent)}${info.cliVersion ? ` ${info.cliVersion}` : ''}`} detail={<span className="block whitespace-pre-line">{[says, info.runs.length ? runsText(t, info.runs) : null].filter(Boolean).join('\n')}</span>} />}><span className="bench-line-says" data-lineup-locked="">{says}</span></Tooltip>
      ) : (
        <Tooltip label={<KeyTip label={t('benchmark.lineup.settingsOf', { name })} detail={`${model}, ${effort(row)}`} />}>
          <button type="button" className="bench-line-says" onClick={() => lineup.open(row.key)} data-lineup-settings="">{says}</button>
        </Tooltip>
      )}
      {!info && issue ? <Tooltip label={issue.text}><span role="img" aria-label={issue.text} className={issue.tone === 'critical' ? 'shrink-0 text-critical' : 'shrink-0 text-caution'}>{issue.icon}</span></Tooltip> : null}
      {!info && facts?.mayAsk ? <AsksMark className="shrink-0" /> : null}
      {info ? null : <Tag>{t('benchmark.lineup.new')}</Tag>}
      {cut ? <IconButton type="button" size="sm" label={t('benchmark.lineup.restoreNamed', { name })} title={t('benchmark.lineup.restore')} onClick={() => onRestoreLocked?.(row.key)} data-lineup-restore=""><Undo2 size={16} /></IconButton>
        : info?.removal === 'running' ? <Tooltip label={t('benchmark.lineup.removeRunning')}><span role="img" tabIndex={0} aria-label={t('benchmark.lineup.removeRunning')} className="bench-line-lock"><Lock size={14} aria-hidden="true" /></span></Tooltip>
        : <IconButton type="button" size="sm" label={t('benchmark.lineup.removeNamed', { name })} title={<KeyTip label={t('benchmark.lineup.removeShort')} detail={info && info.removal === 'confirm' ? t('benchmark.lineup.withResults') : undefined} />} disabled={lineup.live < 2} onClick={() => lineup.remove(index)} data-lineup-remove=""><Trash2 size={16} /></IconButton>}
    </li>
  )
}
