import { Bookmark, BookmarkPlus, Check, Pencil, Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import { MAX_BENCHMARK_COMPARISONS, MAX_BENCHMARK_COMPARISON_TITLE_CHARS, type BenchmarkComparison } from '@sillage/protocol'
import type { OpenBenchmark } from '../../lib/benchmark-page'
import { sameVariants, useUpdateBenchmarkComparisons } from '../../lib/benchmarks'
import { useTranslate } from '../../lib/i18n'
import { uuidv4 } from '../../lib/uuid'
import { FormDialog } from '../settings/SettingsKit'
import { FieldLabel, IconButton, Input, Menu, MenuItem, MenuSeparator, PageNotice, StripButton } from '../ui'
import { VariantMark } from './RunParts'

/**
 * The comparisons kept with a benchmark: opened in a click, put forward by its shared page and given
 * a slide. Saved from what is side by side now.
 */
export function SavedComparisons({ page, ids, reference, onOpen }: {
  page: OpenBenchmark
  ids: readonly string[]
  reference: string | undefined
  onOpen: (ids: string[]) => void
}) {
  const t = useTranslate()
  const { benchmark, nameOf } = page
  const [window, setWindow] = useState<'save' | 'manage' | null>(null)
  const saved = benchmark.comparisons
  const named = (comparison: BenchmarkComparison) => comparison.title || comparison.variantIds.map(nameOf).join(' vs ')
  // Two may hold the same variants from another reference: the one that starts from this one is open.
  const same = saved.filter((comparison) => sameVariants(comparison.variantIds, ids))
  const open = same.find((comparison) => comparison.variantIds[0] === reference) ?? same[0]
  const full = saved.length >= MAX_BENCHMARK_COMPARISONS
  // The first of a kept comparison is its reference: it is given back as it was.
  const kept = reference ? [reference, ...ids.filter((id) => id !== reference)] : [...ids]
  return <>
    <Menu scrollable trigger={<StripButton icon={<Bookmark size={14} />} opens data-compare-saved=""
      label={saved.length ? t(saved.length === 1 ? 'benchmark.compare.savedCount.one' : 'benchmark.compare.savedCount', { count: saved.length }) : t('benchmark.compare.savedNone')} />}>
      {saved.map((comparison) => (
        <MenuItem key={comparison.id} icon={comparison === open ? <Check size={16} /> : <Bookmark size={16} />} onSelect={() => onOpen(comparison.variantIds)}>
          <span className="max-w-72 truncate" data-compare-saved-chip={comparison.id} data-on={comparison === open ? '' : undefined}>{named(comparison)}</span>
        </MenuItem>
      ))}
      {saved.length ? <MenuSeparator /> : null}
      <MenuItem icon={<BookmarkPlus size={16} />} disabled={same.length > 0 || full || ids.length < 2} hint={full && !same.length ? t('benchmark.lineup.count', { count: saved.length, max: MAX_BENCHMARK_COMPARISONS }) : undefined} onSelect={() => setWindow('save')}>
        <span data-compare-save="">{t('benchmark.compare.saveThis')}</span>
      </MenuItem>
      {saved.length ? <MenuItem icon={<Pencil size={16} />} onSelect={() => setWindow('manage')}><span data-compare-manage="">{t('benchmark.compare.manage')}</span></MenuItem> : null}
    </Menu>
    <SaveWindow page={page} ids={kept} open={window === 'save'} onClose={() => setWindow(null)} />
    <ManageWindow page={page} open={window === 'manage'} onClose={() => setWindow(null)} />
  </>
}

function SaveWindow({ page, ids, open, onClose }: { page: OpenBenchmark; ids: string[]; open: boolean; onClose: () => void }) {
  const t = useTranslate()
  const field = useId()
  const save = useUpdateBenchmarkComparisons()
  const [title, setTitle] = useState('')
  const { benchmark, nameOf } = page
  const close = () => { onClose(); setTitle(''); save.reset() }
  return (
    <FormDialog open={open} onOpenChange={(next) => { if (!next) close() }} title={t('benchmark.compare.saveTitle')} hint={t('benchmark.compare.saveExplanation')} submitLabel={t('common.save')} busy={save.isPending}
      onSubmit={() => save.mutate({ id: benchmark.id, comparisons: [...benchmark.comparisons, { id: uuidv4(), title: title.trim() || null, variantIds: ids }] }, { onSuccess: close })}>
      <div className="flex flex-col">
        <FieldLabel htmlFor={field} optional={t('decision.dialog.optional')}>{t('benchmark.compare.titleLabel')}</FieldLabel>
        <Input id={field} autoFocus autoComplete="off" value={title} maxLength={MAX_BENCHMARK_COMPARISON_TITLE_CHARS} placeholder={ids.map(nameOf).join(' vs ')} onChange={(event) => setTitle(event.target.value)} />
      </div>
      {save.error ? <PageNotice box tone="critical">{save.error.message}</PageNotice> : null}
    </FormDialog>
  )
}

/** Renames and removals are kept until they are saved together. */
function ManageWindow({ page, open, onClose }: { page: OpenBenchmark; open: boolean; onClose: () => void }) {
  const t = useTranslate()
  const save = useUpdateBenchmarkComparisons()
  const { benchmark, nameOf } = page
  const [draft, setDraft] = useState<BenchmarkComparison[] | null>(null)
  if (open && !draft) setDraft(benchmark.comparisons)
  if (!open && draft) setDraft(null)
  const list = draft ?? []
  const changed = draft !== null && JSON.stringify(draft) !== JSON.stringify(benchmark.comparisons)
  const close = () => { onClose(); save.reset() }
  return (
    <FormDialog open={open} onOpenChange={(next) => { if (!next) close() }} title={t('benchmark.compare.savedTitle')} submitLabel={t('common.save')} busy={save.isPending} submitDisabled={!changed} dirty={changed}
      onSubmit={() => save.mutate({ id: benchmark.id, comparisons: list.map((comparison) => ({ ...comparison, title: comparison.title?.trim() || null })) }, { onSuccess: close })}>
      {list.length ? (
        <ul className="flex flex-col gap-2">
          {list.map((comparison, index) => (
            <li key={comparison.id} className="flex items-center gap-2">
              <Input aria-label={`${t('benchmark.compare.titleLabel')} ${index + 1}`} autoComplete="off" value={comparison.title ?? ''} maxLength={MAX_BENCHMARK_COMPARISON_TITLE_CHARS} placeholder={comparison.variantIds.map(nameOf).join(' vs ')}
                onChange={(event) => setDraft(list.map((entry) => (entry.id === comparison.id ? { ...entry, title: event.target.value } : entry)))} />
              <span className="flex shrink-0 items-center gap-1.5">{comparison.variantIds.map((id) => {
                const variant = benchmark.variants.find((entry) => entry.id === id)
                return variant ? <VariantMark key={id} variant={variant} letter={null} /> : null
              })}</span>
              <IconButton size="sm" label={t('benchmark.compare.delete')} onClick={() => setDraft(list.filter((entry) => entry.id !== comparison.id))}><Trash2 size={16} /></IconButton>
            </li>
          ))}
        </ul>
      ) : <p className="text-13 text-ink-soft">{t('benchmark.compare.savedEmpty')}</p>}
      {save.error ? <PageNotice box tone="critical">{save.error.message}</PageNotice> : null}
    </FormDialog>
  )
}
