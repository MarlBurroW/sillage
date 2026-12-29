import { ChevronDown, CopyPlus, Ellipsis, Eye, EyeOff, FileText, ListOrdered, ListPlus, MessageSquareReply, MonitorPlay, RotateCcw, Share2, SlidersHorizontal, Square, Trash2 } from 'lucide-react'
import { Fragment, Suspense, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  MAX_BENCHMARK_COMPARISON_VARIANTS,
  benchmarkInputIsImage,
  benchmarkInputUrl,
  benchmarkPath,
  conversationPath,
  variantAgent,
  type BenchmarkDto,
} from '@sillage/protocol'
import { BENCHMARK_STATE_LABELS, benchmarkProgress, benchmarkState, visibleMetricKeys, type MetricKey } from '../../lib/benchmarks'
import { BENCHMARK_TABS, pickedVariants, type BenchmarkPageState, type BenchmarkTab, type OpenBenchmark } from '../../lib/benchmark-page'
import { formatBytes, formatMinutes } from '../../lib/format'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { lazyWithReload } from '../../lib/lazy-reload'
import { AgentIcon } from '../AgentIcon'
import { ImageGallery } from '../chat/ImageGallery'
import { PageLoadError, PageLoading, PageNotFound } from '../PageLoading'
import { PhoneScreen } from '../phone/PhoneScreen'
import { Banner, Button, InfoHint, Menu, MenuItem, MenuSeparator, ScreenButton, Tabs, cx } from '../ui'
import { BenchmarkChart } from './BenchmarkChart'
import { ComparisonPicker } from './ComparisonPicker'
import { MeasuresTable, variantBlocks, type Sort } from './MeasuresTable'
import { OutputsViewer } from './OutputsViewer'
import { SeriesComparison } from './SeriesComparison'

const ComparisonView = lazyWithReload(() => import('./ComparisonView'))

/**
 * A benchmark on a phone: one block per variant, one row per run, a median row when a variant
 * ran several times. Sorting reorders variants by their median so the question “which is fastest”
 * has a one-click answer; rows inside a variant stay in repetition order. It opens on the measures.
 */
export function BenchmarkPhone({ page }: { page: BenchmarkPageState }) {
  const t = useTranslate()
  const { benchmark, query } = page
  if (benchmark) return <Opened page={{ ...page, benchmark }} />
  if (query.isPending) return <PageLoading />
  if (query.isError) return <PageLoadError retry={() => query.refetch()} />
  return <PageNotFound title={page.unreadable ?? t('benchmark.notFound')} back={{ to: '/benchmarks', label: t('benchmark.back') }} />
}

function Opened({ page }: { page: OpenBenchmark }) {
  const t = useTranslate()
  const { benchmark, blind, series, view, variantIds, runName, waiting: waitingRuns, actions, error, open } = page
  const [sort, setSort] = useState<Sort | null>(null)
  const blocks = useMemo(() => variantBlocks(benchmark, sort), [benchmark, sort])
  const metricKeys = useMemo(() => visibleMetricKeys(benchmark), [benchmark])
  const selection = useMemo(() => (pickedVariants(view.vs, variantIds) ?? []).slice(0, MAX_BENCHMARK_COMPARISON_VARIANTS), [view.vs, variantIds])
  // With two variants nothing is picked (both are compared): a leftover address must not mute a bar.
  const emphasis = useMemo(() => new Set(variantIds.length > 2 ? selection : []), [selection, variantIds])
  const nameOf = (variantId: string) => ({ label: page.nameOf(variantId), text: page.nameOf(variantId) })

  const state = benchmarkState(benchmark)
  const progress = benchmarkProgress(benchmark)

  // With two variants there is nothing to pick: comparing means both, and the address only says
  // which side is the baseline. So it counts as no selection: no count, no selection line.
  const pickable = benchmark.variants.length > 2
  const compared = pickable ? selection : selection.length === 2 ? selection : variantIds
  const picked = pickable ? selection : []
  const tabs: { value: BenchmarkTab; label: string }[] = [
    { value: 'measures', label: t('benchmark.tab.measures') },
    ...(benchmark.variants.length >= 2
      ? [{ value: 'compare' as const, label: picked.length > 0 ? t('benchmark.tab.compareCount', { count: picked.length }) : t('benchmark.tab.compare') }]
      : []),
    { value: 'chart', label: t('benchmark.tab.chart') },
    { value: 'outputs', label: t('benchmark.tab.outputs') },
    // History only exists once the benchmark has been rerun.
    ...(series.length > 1 ? [{ value: 'history' as const, label: t('benchmark.tab.history', { count: series.length }) }] : []),
  ]
  const requested = BENCHMARK_TABS.find((value) => value === view.tab) ?? 'measures'
  const shown: BenchmarkTab = tabs.some((entry) => entry.value === requested) ? requested : 'measures'

  const navigateTo = (change: { tab?: BenchmarkTab; vs?: string[] }) => page.write({
    ...(change.tab === undefined ? {} : { tab: change.tab === 'measures' ? null : change.tab }),
    ...(change.vs === undefined ? {} : { vs: change.vs.length > 0 ? change.vs.join(',') : null }),
  })
  const toggleCompared = (variantId: string) => navigateTo({
    vs: selection.includes(variantId)
      ? selection.filter((entry) => entry !== variantId)
      : selection.length >= MAX_BENCHMARK_COMPARISON_VARIANTS ? selection : [...selection, variantId],
  })
  const toggleSort = (key: MetricKey) =>
    setSort((current) => (current?.key === key ? (current.direction === 'asc' ? { key, direction: 'desc' } : null) : { key, direction: 'asc' }))
  const followUp = (runId: string) => open({ kind: 'follow-up', runs: [runId] })

  const summary = t('benchmark.summary', { variants: benchmark.variants.length, done: progress.done, total: progress.total })
  // What was asked, and how it runs: with the measures, not above every tab.
  const brief = (
    <section className="rounded-[14px] bg-surface px-3.5 py-3" data-benchmark-brief>
      <Prompt text={benchmark.prompt} />
      <InputFiles benchmark={benchmark} />
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3">
        <RunFacts benchmark={benchmark} />
        {/* Each button names what it changes: one pencil beside the duration used to edit three settings. */}
        <div className="flex gap-1.5">
          <Button size="sm" variant="secondary" icon={<ListOrdered size={14} />} title={t('benchmark.page.editLineup')} onClick={() => open({ kind: 'lineup', intent: 'edit' })} data-benchmark-lineup-edit>
            {t('benchmark.page.variants')}
          </Button>
          <Button size="sm" variant="secondary" icon={<SlidersHorizontal size={14} />} title={t('benchmark.settings.edit')} onClick={() => open({ kind: 'settings' })} data-benchmark-settings-edit>
            {t('benchmark.settings.action')}
          </Button>
        </div>
      </div>
      {benchmark.checkScript ? (
        <details className="mt-3 border-t border-line pt-2">
          <summary className="cursor-pointer text-xs text-ink-faint hover:text-ink">{t('benchmark.form.check')}</summary>
          <pre className="mt-2 overflow-x-auto rounded bg-sunken px-3 py-2 font-mono text-xs text-ink-soft">{benchmark.checkScript}</pre>
        </details>
      ) : null}
    </section>
  )

  // The one thing to do next stays in the bar, the rest is behind « ⋯ ».
  return (
    <PhoneScreen title={benchmark.name} detail={<><span className={cx('shrink-0', state === 'failed' && 'text-critical', state === 'running' && 'text-accent')}>{t(BENCHMARK_STATE_LABELS[state])} ·</span><span className="truncate">{summary}</span></>}
      tabs={!blind.active} memory={`${benchmarkPath(benchmark.id)}:${shown}`} restore="always" contentClassName="px-3 pt-3 pb-4" data-benchmark={benchmark.id}
      actions={<>
        {state === 'running'
          ? <ScreenButton label={t('benchmark.cancel')} disabled={actions.cancel.isPending} onClick={() => actions.cancel.mutate(benchmark.id)}><Square /></ScreenButton>
          : <ScreenButton label={t('benchmark.rerun')} disabled={actions.rerun.isPending} onClick={() => actions.again(benchmark.id, { replace: true })}><RotateCcw /></ScreenButton>}
        <Menu trigger={<ScreenButton label={t('toolbar.more')} data-benchmark-more><Ellipsis /></ScreenButton>}>
          {/* Nothing to show before a first run settles. */}
          {progress.done > 0 ? <>
            <MenuItem icon={<MonitorPlay size={16} />} onSelect={() => actions.present(benchmark)}>{t('benchmark.page.present')}</MenuItem>
            <MenuItem icon={<Share2 size={16} />} onSelect={() => open({ kind: 'share' })}>{t('benchmark.share.action')}</MenuItem>
          </> : null}
          <MenuItem icon={<ListPlus size={16} />} disabled={page.full} onSelect={() => open({ kind: 'lineup', intent: 'add' })}>{t('benchmark.page.addVariant')}</MenuItem>
          <MenuItem icon={<CopyPlus size={16} />} onSelect={() => actions.copy(benchmark.id)}>{t('benchmark.page.newFrom')}</MenuItem>
          <MenuSeparator />
          <MenuItem icon={<FileText size={14} />} onSelect={() => actions.csv(benchmark)}>{t('benchmark.export.csv')}</MenuItem>
          <MenuItem icon={<FileText size={14} />} onSelect={() => actions.json(benchmark)}>{t('benchmark.export.json')}</MenuItem>
          <MenuSeparator />
          <MenuItem tone="critical" icon={<Trash2 size={16} />} onSelect={() => open({ kind: 'delete' })}>{t('benchmark.delete')}</MenuItem>
        </Menu>
      </>}
    >
      <div className="flex flex-col gap-5">
        {error ? <Banner>{error.message}</Banner> : null}
        {/* Above everything: a run that asked is the one thing here that needs the viewer. */}
        {waitingRuns.length ? (
          <Banner tone="caution">
            <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1" data-benchmark-waiting-banner>
              <span>{waitingRuns.length === 1
                ? t('benchmark.waiting.one', { run: runName(waitingRuns[0]!.run) })
                : t('benchmark.waiting.many', { count: waitingRuns.length })}</span>
              {waitingRuns.map(({ run }) => (
                <Link key={run.id} to={conversationPath({ id: run.conversationId, projectId: null })} className="font-medium underline underline-offset-2 hover:no-underline">
                  {waitingRuns.length === 1 ? t('benchmark.waiting.answer') : runName(run)}
                </Link>
              ))}
            </span>
          </Banner>
        ) : null}

        {blind.active ? (
          // Blind review shows outputs only: measures, costs and CLI names would give variants away.
          <section className="flex flex-col gap-4" data-benchmark-blind>
            <Banner tone="info">{t('benchmark.blind.active')}</Banner>
            <div>
              <Button size="sm" icon={<Eye size={14} />} onClick={() => blind.reveal()}>{t('benchmark.blind.reveal')}</Button>
            </div>
            <OutputsViewer benchmark={benchmark} order={blind.order} nameOf={nameOf} blind />
          </section>
        ) : (
        <Tabs label={t('benchmark.title')} value={shown} onChange={(tab) => navigateTo({ tab })} tabs={tabs} pinned>
        {shown === 'outputs' ? <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" icon={<EyeOff size={14} />} onClick={() => blind.start()}>
              {t(blind.revealed ? 'benchmark.blind.restart' : 'benchmark.blind.start')}
            </Button>
            {blind.revealed ? <Button size="sm" variant="ghost" onClick={() => blind.reset()}>{t('benchmark.blind.forget')}</Button> : null}
            <InfoHint label={t('common.about', { name: t('benchmark.blind.start') })}>{t('benchmark.blind.hint')}</InfoHint>
          </div>
          <OutputsViewer benchmark={benchmark} order={blind.order} nameOf={nameOf} blind={false} onFollowUp={followUp} />
        </div> : shown === 'compare' ? (
          <div className="flex flex-col gap-5">
            {/* Two variants leave nothing to pick, but their saved comparisons still live here. */}
            <ComparisonPicker benchmark={benchmark} selected={compared} onChange={(vs) => navigateTo({ vs })} nameOf={nameOf} pickable={pickable} />
            {compared.length >= 2 ? (
              <Suspense fallback={<p role="status" className="text-sm text-ink-faint">{t('schedule.loading')}</p>}>
                <ComparisonView
                  benchmark={benchmark}
                  ids={compared}
                  nameOf={nameOf}
                  metricKeys={metricKeys}
                  onBaseline={(variantId) => navigateTo({ vs: [variantId, ...compared.filter((entry) => entry !== variantId)] })}
                  onRemove={pickable ? (variantId) => navigateTo({ vs: compared.filter((entry) => entry !== variantId) }) : undefined}
                  onRunSettings={() => open({ kind: 'settings' })}
                />
              </Suspense>
            ) : (
              <p className="rounded-lg border border-dashed border-line px-4 py-8 text-center text-sm text-ink-faint" data-compare-empty>{t('benchmark.compare.empty')}</p>
            )}
          </div>
        ) : shown === 'chart' ? (
          <BenchmarkChart
            metrics={metricKeys}
            emphasis={emphasis}
            checkScript={benchmark.checkScript}
            rows={blind.order.flatMap((variantId) => {
              const variant = benchmark.variants.find((entry) => entry.id === variantId)
              if (!variant) return []
              const name = nameOf(variantId)
              const followUps = benchmark.runs.reduce((total, run) => total + (run.variantId === variantId ? run.followUps.length : 0), 0)
              return [{
                id: variantId,
                text: name.text,
                label: (
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <AgentIcon agent={variantAgent(variant)} size={13} />
                    <span className="truncate">{name.label}</span>
                    {followUps > 0 ? (
                      <span className="inline-flex shrink-0 items-center gap-0.5 text-[0.6875rem] font-medium text-caution" title={t(followUps === 1 ? 'benchmark.followUp.count.one' : 'benchmark.followUp.count', { count: followUps })}>
                        <MessageSquareReply size={11} aria-hidden />{followUps}
                      </span>
                    ) : null}
                  </span>
                ),
                runs: benchmark.runs.filter((run) => run.variantId === variantId),
              }]
            })}
          />
        ) : shown === 'history' ? (
          <SeriesComparison series={series} current={benchmark.id} />
        ) : <>

          {brief}
          <h2 className="list-heading mt-3 -mb-1 px-1">
            {t('benchmark.tab.measures')}
            <InfoHint label={t('benchmark.tab.measures')}>{t('benchmark.table.legend')}<br /><br />{t('benchmark.measures.explanation')}</InfoHint>
          </h2>
        {picked.length > 0 ? (
          // Inline rather than sticky: this page's tabs were unpinned so nothing covers the table.
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-compare-selection>
            <span className="text-ink-soft">{t(picked.length === 1 ? 'benchmark.compare.selected.one' : 'benchmark.compare.selected', { count: picked.length })}</span>
            <Button size="sm" variant="ghost" disabled={picked.length < 2} onClick={() => navigateTo({ tab: 'compare' })}>{t('benchmark.compare.open')}</Button>
            <Button size="sm" variant="ghost" onClick={() => navigateTo({ vs: [] })}>{t('benchmark.compare.clear')}</Button>
          </div>
        ) : null}
        <MeasuresTable
          benchmark={benchmark}
          blocks={blocks}
          metricKeys={metricKeys}
          sort={sort}
          onSort={toggleSort}
          selection={selection}
          onToggleCompared={toggleCompared}
          nameOf={nameOf}
          onFollowUp={followUp}
        />
        </>}
        </Tabs>
        )}
      </div>
    </PhoneScreen>
  )
}

/**
 * The prompt, three lines of it: enough to recognise the task, short enough to leave the screen
 * to the results. The toggle only exists when something is actually cut.
 */
function Prompt({ text }: { text: string }) {
  const t = useTranslate()
  const ref = useRef<HTMLParagraphElement>(null)
  const [open, setOpen] = useState(false)
  const [clipped, setClipped] = useState(false)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element || open) return
    const measure = () => setClipped(element.scrollHeight > element.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [text, open])
  return (
    <div className="min-w-0">
      <h2 className="text-xs text-ink-faint">{t('benchmark.form.prompt')}</h2>
      <p ref={ref} className={cx('mt-1 max-w-[90ch] text-sm whitespace-pre-wrap text-ink-soft', open ? null : 'line-clamp-3')}>{text}</p>
      {clipped || open ? (
        <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="mt-1 inline-flex items-center gap-1 text-xs text-accent hover:underline">
          {t(open ? 'benchmark.prompt.less' : 'benchmark.prompt.more')}
          <ChevronDown size={12} className={cx('transition-transform', open && 'rotate-180')} />
        </button>
      ) : null}
    </div>
  )
}

/**
 * The prompt's starting files, as every variant received them: a reference picture is part of the
 * request, so pictures show as thumbnails; other files go by name, to download.
 */
function InputFiles({ benchmark }: { benchmark: BenchmarkDto }) {
  const entries = benchmark.inputs.map((input, index) => ({ input, src: benchmarkInputUrl(benchmark.id, index) }))
  if (entries.length === 0) return null
  const images = entries.flatMap(({ input, src }) => (benchmarkInputIsImage(input) ? [{ src, alt: input.filename }] : []))
  return (
    <div className="mt-2 flex flex-wrap items-end gap-2" data-benchmark-inputs>
      <ImageGallery images={images} maxHeight={80} className="h-20 w-auto max-w-48 rounded border border-line object-cover" />
      {entries.filter(({ input }) => !benchmarkInputIsImage(input)).map(({ input, src }) => (
        <a
          key={src}
          href={src}
          download={input.filename}
          className="inline-flex max-w-72 items-center gap-1.5 rounded border border-line px-2 py-1 text-xs text-ink-soft hover:bg-surface-high hover:text-ink"
          data-benchmark-input-file
        >
          <FileText size={13} className="shrink-0" />
          <span className="truncate">{input.filename}</span>
          <span className="shrink-0 text-ink-faint">{formatBytes(input.sizeBytes)}</span>
        </a>
      ))}
    </div>
  )
}

/**
 * How the benchmark runs, read as one sentence: “4 variants · 2 runs each · 2 in parallel · 20 min
 * max per run”. Each part keeps its number and words together, so a narrow screen wraps between them.
 */
function RunFacts({ benchmark }: { benchmark: BenchmarkDto }) {
  const t = useTranslate()
  const count = (value: number, one: MessageKey, other: MessageKey) => ({ value: String(value), label: t(value === 1 ? one : other) })
  const facts = [
    count(benchmark.variants.length, 'benchmark.page.fact.variants.one', 'benchmark.page.fact.variants.other'),
    count(benchmark.repetitions, 'benchmark.page.fact.repetitions.one', 'benchmark.page.fact.repetitions.other'),
    count(benchmark.concurrency, 'benchmark.page.fact.concurrency.one', 'benchmark.page.fact.concurrency.other'),
    { value: formatMinutes(benchmark.maxDurationMinutes), label: t('benchmark.page.fact.duration') },
  ]
  return (
    <p className="min-w-56 flex-1 text-[0.8125rem] text-ink-soft tabular-nums" data-benchmark-facts>
      {facts.map((fact, index) => (
        <Fragment key={index}>
          {index ? <> <span aria-hidden className="mx-1 text-line-strong">·</span> </> : null}
          <span className="whitespace-nowrap"><b className="font-semibold text-ink">{fact.value}</b> {fact.label}</span>
        </Fragment>
      ))}
    </p>
  )
}
