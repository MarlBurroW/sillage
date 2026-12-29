import type { BenchmarkDto } from '@sillage/protocol'
import { CopyPlus, FileText, Repeat, Share2, Square, Trash2 } from 'lucide-react'
import { benchmarkProgress, benchmarkState } from '../../lib/benchmarks'
import type { useBenchmarkActions } from '../../lib/benchmark-page'
import { useTranslate } from '../../lib/i18n'
import { ContextMenuItem, ContextMenuSeparator, MenuItem, MenuSeparator } from '../ui'

/** What a line of the list does, from its key as from a right click. */
export function BenchmarkMenu({ variant, benchmark, actions, onShare, onDelete }: {
  variant: 'context' | 'dropdown'
  benchmark: BenchmarkDto
  actions: ReturnType<typeof useBenchmarkActions>
  onShare: () => void
  onDelete: () => void
}) {
  const t = useTranslate()
  const Item = variant === 'context' ? ContextMenuItem : MenuItem
  const Separator = variant === 'context' ? ContextMenuSeparator : MenuSeparator
  return <>
    {benchmarkState(benchmark) === 'running'
      ? <Item icon={<Square size={16} />} onSelect={() => actions.cancel.mutate(benchmark.id)}>{t('benchmark.cancel')}</Item>
      : <Item icon={<Repeat size={16} />} onSelect={() => actions.again(benchmark.id)}>{t('benchmark.rerun')}</Item>}
    <Item icon={<CopyPlus size={16} />} onSelect={() => actions.copy(benchmark.id)}>{t('benchmark.page.newFrom')}</Item>
    {/* Nothing to show before a first run settles. */}
    {benchmarkProgress(benchmark).done > 0 ? <Item icon={<Share2 size={16} />} onSelect={onShare}>{t('benchmark.share.short')}</Item> : null}
    <Separator />
    <BenchmarkExports variant={variant} benchmark={benchmark} actions={actions} />
    <Separator />
    <Item tone="critical" icon={<Trash2 size={16} />} onSelect={onDelete}>{t('benchmark.delete')}</Item>
  </>
}

export function BenchmarkExports({ variant, benchmark, actions }: { variant: 'context' | 'dropdown'; benchmark: BenchmarkDto; actions: ReturnType<typeof useBenchmarkActions> }) {
  const t = useTranslate()
  const Item = variant === 'context' ? ContextMenuItem : MenuItem
  return <>
    <Item icon={<FileText size={16} />} onSelect={() => actions.csv(benchmark)}>{t('benchmark.export.csv')}</Item>
    <Item icon={<FileText size={16} />} onSelect={() => actions.json(benchmark)}>{t('benchmark.export.json')}</Item>
  </>
}
