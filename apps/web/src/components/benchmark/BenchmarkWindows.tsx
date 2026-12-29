import { Suspense, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { benchmarkInputIsImage, benchmarkInputUrl, startedRepetitions, type BenchmarkDto, type UpdateBenchmarkSettingsBody } from '@sillage/protocol'
import { CopyPlus, FileText, ListOrdered, SlidersHorizontal } from 'lucide-react'
import { useDeleteBenchmark, useUpdateBenchmarkSettings } from '../../lib/benchmarks'
import type { OpenBenchmark } from '../../lib/benchmark-page'
import { formatBytes, formatMinutes } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { lazyWithReload } from '../../lib/lazy-reload'
import { usePhoneLayout } from '../../lib/viewport'
import { ImageGallery } from '../chat/ImageGallery'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, Button, CodeBlock, ConfirmDialog, FieldLabel, PageNotice } from '../ui'
import * as Sheet from '../ui/Sheet'
import { FollowUpDialog } from './FollowUps'
import { RunNumbers, RunSettingsFields, parseRunSettings, runSettingsDraft, type RunSettingsDraft } from './RunSettingsFields'

// Only people who share or continue pay for these: they stay out of the page's chunk.
const BenchmarkShareDialog = lazyWithReload(() => import('./BenchmarkShareDialog'))
const LineupDialog = lazyWithReload(() => import('./LineupDialog'))

/**
 * What a benchmark's page has open, beside the page rather than in it: a tablet's window made narrow
 * changes the page, and what is being written stays.
 */
export function BenchmarkWindows({ page }: { page: OpenBenchmark }) {
  const navigate = useNavigate()
  const { benchmark, window, close } = page
  return <>
    <SettingsWindow benchmark={benchmark} open={window?.kind === 'settings'} onClose={close} />
    <BriefWindow page={page} />
    {window?.kind === 'share' ? <Suspense fallback={null}><BenchmarkShareDialog benchmark={benchmark} onClose={close} /></Suspense> : null}
    {window?.kind === 'follow-up' ? <FollowUpDialog benchmark={benchmark} initial={window.runs} nameOf={page.nameOf} onClose={close} /> : null}
    {window?.kind === 'lineup' ? <Suspense fallback={null}><LineupDialog benchmark={benchmark} intent={window.intent} onClose={close} /></Suspense> : null}
    <DeleteBenchmark benchmark={window?.kind === 'delete' ? benchmark : null} onClose={close} onDeleted={() => navigate('/benchmarks', { replace: true })} />
  </>
}

/** Asked wherever a benchmark can be deleted: its runs' conversations go with it. */
export function DeleteBenchmark({ benchmark, onClose, onDeleted }: { benchmark: BenchmarkDto | null; onClose: () => void; onDeleted?: () => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const remove = useDeleteBenchmark()
  // The name stays while the window leaves.
  const [last, setLast] = useState(benchmark)
  useEffect(() => { if (benchmark) setLast(benchmark) }, [benchmark])
  const named = benchmark ?? last
  return (
    <ConfirmDialog open={benchmark !== null} onOpenChange={(open) => { if (!open) onClose() }} title={t('benchmark.delete.title', { name: named?.name ?? '' })}
      confirmLabel={t('shell.delete')} tone="critical" busy={remove.isPending}
      onConfirm={() => named && remove.mutate(named.id, { onSuccess: () => { onClose(); onDeleted?.() } })}>
      <p>{t('benchmark.delete.body')}</p>
      {remove.error ? phone ? <Banner>{remove.error.message}</Banner> : <PageNotice box tone="critical">{remove.error.message}</PageNotice> : null}
    </ConfirmDialog>
  )
}

/** How many times each variant runs, how many at once, and for how long at most, also while it runs. */
function SettingsWindow({ benchmark, open, onClose }: { benchmark: BenchmarkDto; open: boolean; onClose: () => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const update = useUpdateBenchmarkSettings()
  // Taken from the benchmark each time it opens, then left alone: a run that ends must not undo what is typed.
  const [draft, setDraft] = useState<RunSettingsDraft | null>(null)
  const [opened, setOpened] = useState(false)
  if (open !== opened) {
    setOpened(open)
    if (open) setDraft(runSettingsDraft(benchmark))
  }
  const reset = update.reset
  useEffect(() => { if (open) reset() }, [open, reset])
  const least = Math.max(1, startedRepetitions(benchmark.runs))
  const parsed = draft ? parseRunSettings(draft, least) : null
  const save = (settings: UpdateBenchmarkSettingsBody | null) => { if (settings) update.mutate({ id: benchmark.id, settings }, { onSuccess: onClose }) }
  if (phone) return (
    <ConfirmDialog open={open} onOpenChange={(next) => { if (!next) onClose() }} title={t('benchmark.settings.edit')} confirmLabel={t('benchmark.settings.save')}
      busy={update.isPending} confirmDisabled={!parsed} onConfirm={() => save(parsed)}>
      <div className="flex flex-col gap-4">
        {draft ? <RunSettingsFields draft={draft} onChange={setDraft} minRepetitions={least} /> : null}
        <p className="text-sm text-ink-soft">{t('benchmark.settings.liveHint')}</p>
        {update.error ? <Banner>{update.error.message}</Banner> : null}
      </div>
    </ConfirmDialog>
  )
  const change = parsed ? (parsed.repetitions - benchmark.repetitions) * benchmark.variants.length : 0
  const same = parsed !== null && parsed.repetitions === benchmark.repetitions && parsed.concurrency === benchmark.concurrency && parsed.maxDurationMinutes === benchmark.maxDurationMinutes
  return (
    <FormDialog open={open} onOpenChange={(next) => { if (!next) onClose() }} width="question" title={t('benchmark.settings.edit')} hint={t('benchmark.settings.liveHint')} submitLabel={t('benchmark.settings.save')}
      busy={update.isPending} submitDisabled={!parsed || same} dirty={same ? undefined : true} onSubmit={() => save(parsed)}>
      {draft ? <div className="flex flex-col gap-4" data-benchmark-settings=""><RunNumbers draft={draft} onChange={setDraft} minRepetitions={least} /></div> : null}
      <p role="status" className="min-h-5 text-13 text-ink-soft">
        {change > 0 ? t(change === 1 ? 'benchmark.lineup.dialog.launch.one' : 'benchmark.lineup.dialog.launch', { count: change })
          : change < 0 ? t(change === -1 ? 'benchmark.settings.dropped.one' : 'benchmark.settings.dropped', { count: -change })
          : least > 1 ? t('benchmark.settings.repetitionsStarted', { count: least }) : null}
      </p>
      {update.error ? <PageNotice box tone="critical">{update.error.message}</PageNotice> : null}
    </FormDialog>
  )
}

/** What was asked, and how it runs. On a phone it stands with the measures. */
function BriefWindow({ page }: { page: OpenBenchmark }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { benchmark, open, close } = page
  if (phone) return null
  const files = benchmark.inputs.map((input, index) => ({ input, src: benchmarkInputUrl(benchmark.id, index) }))
  const images = files.flatMap(({ input, src }) => (benchmarkInputIsImage(input) ? [{ src, alt: input.filename }] : []))
  const count = (value: number, one: 'benchmark.page.fact.variants.one' | 'benchmark.page.fact.repetitions.one' | 'benchmark.page.fact.concurrency.one', many: 'benchmark.page.fact.variants.other' | 'benchmark.page.fact.repetitions.other' | 'benchmark.page.fact.concurrency.other') =>
    ({ value: String(value), label: t(value === 1 ? one : many) })
  const facts = [
    count(benchmark.variants.length, 'benchmark.page.fact.variants.one', 'benchmark.page.fact.variants.other'),
    count(benchmark.repetitions, 'benchmark.page.fact.repetitions.one', 'benchmark.page.fact.repetitions.other'),
    count(benchmark.concurrency, 'benchmark.page.fact.concurrency.one', 'benchmark.page.fact.concurrency.other'),
    { value: formatMinutes(benchmark.maxDurationMinutes), label: t('benchmark.page.fact.duration') },
  ]
  return (
    <FormDialog open={page.window?.kind === 'brief'} onOpenChange={(next) => { if (!next) close() }} width="parts" title={t('benchmark.brief')} dirty={false} footer={(
      <Sheet.Footer>
        <Button type="button" size="sm" variant="ghost" icon={<CopyPlus size={16} />} className="mr-auto -ml-3" onClick={() => page.actions.copy(benchmark.id)} data-benchmark-new-from="">{t('benchmark.page.newFrom')}</Button>
        <Button type="button" size="sm" variant="secondary" icon={<ListOrdered size={16} />} onClick={() => open({ kind: 'lineup', intent: 'edit' })} data-benchmark-lineup-edit="">{t('benchmark.page.variants')}</Button>
        <Button type="button" size="sm" variant="secondary" icon={<SlidersHorizontal size={16} />} onClick={() => open({ kind: 'settings' })} data-benchmark-settings-edit="">{t('benchmark.settings.action')}</Button>
      </Sheet.Footer>
    )}>
      <div data-benchmark-brief="" className="contents">
        <CodeBlock wrap className="bench-prompt" code={benchmark.prompt} label={t('benchmark.form.prompt')} />
        {files.length ? (
          <div className="flex flex-col" data-benchmark-inputs="">
            <FieldLabel>{t('benchmark.form.inputs')}</FieldLabel>
            <div className="flex flex-wrap items-end gap-2">
              <ImageGallery images={images} maxHeight={80} className="h-20 w-auto max-w-48 rounded-md border border-line object-cover" />
              {files.filter(({ input }) => !benchmarkInputIsImage(input)).map(({ input, src }) => (
                <a key={src} href={src} download={input.filename} className="bench-gone max-w-72" data-benchmark-input-file="">
                  <FileText size={14} aria-hidden="true" className="shrink-0" /><span className="truncate">{input.filename}</span><span className="shrink-0 text-ink-faint tabular-nums">{formatBytes(input.sizeBytes)}</span>
                </a>
              ))}
            </div>
          </div>
        ) : null}
        {benchmark.checkScript ? (
          <div className="flex flex-col"><FieldLabel hint={t('benchmark.form.checkHint')}>{t('benchmark.form.check')}</FieldLabel><CodeBlock code={benchmark.checkScript} label={t('benchmark.form.check')} /></div>
        ) : null}
        <div className="flex flex-col">
          <FieldLabel hint={t('benchmark.form.isolation')}>{t('benchmark.brief.runs')}</FieldLabel>
          <p className="flex flex-wrap gap-x-5 gap-y-1 text-13 text-ink-soft tabular-nums" data-benchmark-facts="">
            {facts.map((fact) => <span key={fact.label} className="whitespace-nowrap"><b className="font-medium text-ink">{fact.value}</b> {fact.label}</span>)}
          </p>
        </div>
      </div>
    </FormDialog>
  )
}
