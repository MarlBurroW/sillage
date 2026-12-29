import {
  AppWindow, ChartColumn, Columns3, CopyPlus, Eye, EyeOff, FlaskConical, Hand, History, ListOrdered, Plus, Presentation, Repeat, SearchX, Share2, SlidersHorizontal, Square, Table2, TextQuote,
  Trash2, TriangleAlert, X,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { MAX_BENCHMARK_COMPARISON_VARIANTS, MAX_BENCHMARK_TOTAL_VARIANTS, benchmarkPath, conversationPath, type BenchmarkComparedKey } from '@sillage/protocol'
import {
  BENCHMARK_TABS, comparedVariants, pickedVariants, singleRuns, togglePicked, writePicked, type BenchmarkPageState, type BenchmarkTab, type OpenBenchmark,
} from '../../lib/benchmark-page'
import { useRunOutputs } from '../../lib/benchmark-outputs'
import { benchmarkProgress, benchmarkState, progressText, visibleMetricKeys, type MetricKey } from '../../lib/benchmarks'
import { formatDateTime, formatListDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import {
  BarPiece, Bone, Button, IconButton, InfoHint, KeyTip, Menu, MenuCheckboxItem, MenuItem, MenuSeparator, Page, PageBar, PageBody, PageNotice, PageState, PageStrip, Segmented, StateTile, StripButton, StripSpace,
  Tooltip, buttonClass, type BarKey, type PageTab,
} from '../ui'
import { BenchmarkExports } from './BenchmarkMenu'
import { BenchmarkSign } from './BenchmarksDesk'
import { ChartsDesk } from './ChartsDesk'
import { CompareDesk, comparisonOf } from './CompareDesk'
import { MeasuresDesk } from './MeasuresDesk'
import { variantBlocks, type Sort } from './MeasuresTable'
import { FullOutput, OutputsDesk, OutputsDisplay, ViewportPicker } from './OutputsDesk'
import { RunBeads, VariantLetter, VariantMark } from './RunParts'
import { SavedComparisons } from './SavedComparisons'
import { SeriesDesk, SeriesMeasure } from './SeriesDesk'

/** Entrants each have their chip up to here; past it, one list holds them all. */
const CHIPS = 6
/** Answers given a key of their own, when several runs wait. */
const ANSWERS = 3

/** A benchmark, on larger screens: who does best at what, then what each figure rests on. */
export function BenchmarkDesk({ page }: { page: BenchmarkPageState }) {
  const t = useTranslate()
  const { benchmark, query } = page
  if (benchmark) return <Opened key={benchmark.id} page={{ ...page, benchmark }} />
  const missing = query.data !== undefined
  // Written by a newer Sillage, perhaps: then nothing says that it is gone.
  const gone = missing && !page.unreadable
  return (
    <Page>
      <PageBar back={{ to: '/benchmarks', label: t('benchmark.back') }} mark={<FlaskConical size={20} />} context={gone || (!missing && !query.isError) ? <BarPiece to="/benchmarks">{t('benchmark.title')}</BarPiece> : undefined} belongs={t('benchmark.title')} title={t(gone ? 'benchmark.notFound' : 'benchmark.title')}
        heading={missing || query.isError ? undefined : <Bone className="h-3 w-56" />} />
      <PageBody width="survey">
        {missing ? (
          <StateTile icon={<SearchX size={22} />} title={page.unreadable ?? t('benchmark.notFound')} action={<Link to="/benchmarks" className={buttonClass({ variant: 'secondary', size: 'sm' })}>{t('benchmark.back')}</Link>} />
        ) : <PageState query={query} failed={t('benchmark.loadError')} icon={<FlaskConical size={22} />} bones={<RunBones />}>{null}</PageState>}
      </PageBody>
    </Page>
  )
}

function RunBones() {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-4 gap-4 @max-[56.25rem]/desk-body:grid-cols-2">{[0, 1, 2, 3].map((index) => <div key={index} className="desk-card flex h-28 flex-col gap-3 p-5"><Bone className="h-3 w-24" /><Bone className="h-4 w-32" /></div>)}</div>
      <div className="desk-card h-80 p-5"><Bone className="h-3 w-40" /></div>
    </div>
  )
}

function Opened({ page }: { page: OpenBenchmark }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const { benchmark, blind, series, view, variantIds, runName, waiting, actions, error, open, write } = page
  const [sort, setSort] = useState<Sort | null>(null)
  const [measure, setMeasure] = useState<BenchmarkComparedKey>('durationMs')
  const [full, setFull] = useState<string | null>(null)
  const outputs = useRunOutputs(benchmark)
  const blocks = useMemo(() => variantBlocks(benchmark, sort), [benchmark, sort])
  const metricKeys = useMemo(() => visibleMetricKeys(benchmark), [benchmark])

  const state = benchmarkState(benchmark)
  const progress = benchmarkProgress(benchmark)
  const comparable = benchmark.variants.length >= 2
  const past = series.length > 1

  // Decided once: a run that ends must not take the reader somewhere else.
  const [opening] = useState<BenchmarkTab>(() => (comparable && progress.done > 0 ? 'compare' : 'measures'))
  const there = (tab: BenchmarkTab) => (tab !== 'compare' || comparable) && (tab !== 'history' || past)
  const asked = BENCHMARK_TABS.find((tab) => tab === view.tab)
  const tab = asked && there(asked) ? asked : there(opening) ? opening : 'measures'
  const hidden = blind.active && tab !== 'compare' && tab !== 'outputs'

  // Side by side from the first four; one at a time for the others, all of them.
  const picked = useMemo(() => pickedVariants(view.vs, variantIds), [view.vs, variantIds])
  const compared = comparedVariants(picked, blind.order)
  const reference = compared[0]
  const inOrder = (ids: readonly string[]) => blind.order.filter((id) => ids.includes(id))
  const side = inOrder(compared)
  const shown = inOrder(picked ?? blind.order)
  const rows = useMemo(() => comparisonOf(page, side, metricKeys), [page, side, metricKeys])
  const single = singleRuns(benchmark, side, rows)
  const pick = (ids: readonly string[] | null) => write({ vs: writePicked(ids) })
  const from = tab === 'compare' ? compared : picked ?? blind.order
  const toggle = (id: string) => pick(togglePicked(from, id))
  const emphasis = useMemo(() => new Set(picked && picked.length > 0 && picked.length < variantIds.length ? picked : []), [picked, variantIds])
  const sortBy = (key: MetricKey) => setSort((current) => (current?.key === key ? (current.direction === 'asc' ? { key, direction: 'desc' } : null) : { key, direction: 'asc' }))

  const tabs: PageTab<BenchmarkTab>[] = [
    { value: 'compare' as const, label: t('benchmark.tab.compare'), icon: <Columns3 size={16} /> },
    { value: 'measures' as const, label: t('benchmark.tab.measures'), icon: <Table2 size={16} /> },
    { value: 'chart' as const, label: t('benchmark.tab.chart'), icon: <ChartColumn size={16} /> },
    { value: 'outputs' as const, label: t('benchmark.tab.outputs'), icon: <AppWindow size={16} /> },
    { value: 'history' as const, label: t('benchmark.tab.past'), icon: <History size={16} />, count: series.length },
  ].filter((entry) => there(entry.value))
  // Nothing to show before a first run settles.
  const keys: BarKey[] = progress.done > 0 ? [
    { id: 'present', icon: <Presentation size={18} />, label: t('benchmark.page.present'), onSelect: () => actions.present(benchmark), data: { 'data-benchmark-present': '' } },
    { id: 'share', icon: <Share2 size={18} />, label: t('benchmark.share.action'), onSelect: () => open({ kind: 'share' }), data: { 'data-benchmark-share-open': '' } },
  ] : []
  const more = <>
    {blind.active ? <MenuItem icon={<Eye size={16} />} onSelect={() => blind.reveal()}>{t('benchmark.blind.reveal')}</MenuItem>
      : <MenuItem icon={<EyeOff size={16} />} onSelect={() => { blind.start(); if (tab !== 'compare') write({ tab: 'outputs' }) }}>{t(blind.revealed ? 'benchmark.blind.restart' : 'benchmark.blind.start')}</MenuItem>}
    {blind.revealed ? <MenuItem icon={<X size={16} />} onSelect={() => blind.reset()}>{t('benchmark.blind.forget')}</MenuItem> : null}
    <MenuItem icon={<CopyPlus size={16} />} onSelect={() => actions.copy(benchmark.id)}>{t('benchmark.page.newFrom')}</MenuItem>
    <MenuSeparator />
    <MenuItem icon={<ListOrdered size={16} />} onSelect={() => open({ kind: 'lineup', intent: 'edit' })}>{t('benchmark.page.lineup')}</MenuItem>
    <MenuItem icon={<SlidersHorizontal size={16} />} onSelect={() => open({ kind: 'settings' })}>{t('benchmark.page.runSettings')}</MenuItem>
    <MenuSeparator />
    <BenchmarkExports variant="dropdown" benchmark={benchmark} actions={actions} />
    <MenuSeparator />
    <MenuItem tone="critical" icon={<Trash2 size={16} />} onSelect={() => open({ kind: 'delete' })}>{t('benchmark.delete')}</MenuItem>
  </>
  const running = state === 'running'
  const answer = (id: string) => conversationPath({ id, projectId: null })
  const anyFile = shown.some((id) => outputs.of(id)?.files.length)
  const anyPage = shown.some((id) => outputs.of(id)?.file?.kind === 'page')
  const entrants = <Entrants page={page} on={from} limit={tab === 'compare' ? MAX_BENCHMARK_COMPARISON_VARIANTS : null} onToggle={toggle} />

  return (
    <Page data-benchmark={benchmark.id}>
      <PageBar<BenchmarkTab>
        back={{ to: '/benchmarks', label: t('benchmark.back') }}
        mark={<FlaskConical size={20} />}
        context={<>
          <BarPiece to="/benchmarks" data-benchmark-back="">{t('benchmark.title')}</BarPiece>
          <BarPiece><span className="inline-flex items-center gap-1.5 tabular-nums" data-benchmark-state={state}>
            <BenchmarkSign state={state} waits={waiting.length > 0} size={14} />
            {running ? <span className="w-16"><RunBeads done={progress.done} total={progress.total} /></span> : null}
            {progressText(t, progress.done, progress.total)}
          </span></BarPiece>
          <BarPiece secondary><Tooltip label={formatDateTime(benchmark.createdAt)}><time dateTime={new Date(benchmark.createdAt).toISOString()} className="tabular-nums">{formatListDate(benchmark.createdAt)}</time></Tooltip></BarPiece>
        </>}
        belongs={t('benchmark.title')} title={benchmark.name} tabs={tabs} tab={tab} onTab={(next) => write({ tab: next })} keys={keys} more={more}
        primary={running
          ? { variant: 'secondary', icon: <Square size={16} />, label: t('benchmark.cancel'), busy: actions.cancel.isPending, onSelect: () => actions.cancel.mutate(benchmark.id), data: { 'data-benchmark-stop': '' } }
          : { variant: 'secondary', icon: <Repeat size={16} />, label: t('benchmark.rerun'), hint: t('benchmark.rerun.hint'), busy: actions.rerun.isPending, onSelect: () => actions.again(benchmark.id, { replace: true }), data: { 'data-benchmark-rerun': '' } }} />
      {error ? <PageNotice tone="critical">{error.message}</PageNotice> : null}
      {/* The one thing here that needs somebody. */}
      {waiting.length ? (
        <PageNotice icon={<Hand size={16} aria-hidden="true" className="text-caution" />} data-benchmark-waiting-banner="" action={waiting.length === 1
          ? <Link to={answer(waiting[0]!.run.conversationId)} className={buttonClass({ variant: 'secondary', size: 'low' })}>{t('benchmark.waiting.answer')}</Link>
          : <span className="flex min-w-0 flex-wrap items-center gap-2">
              {waiting.slice(0, ANSWERS).map(({ run }) => <Link key={run.id} to={answer(run.conversationId)} className={buttonClass({ variant: 'secondary', size: 'low', className: 'max-w-52' })}><span className="truncate">{runName(run)}</span></Link>)}
              {waiting.length > ANSWERS ? (
                <Menu scrollable trigger={<Button variant="ghost" size="low">{t('benchmark.waiting.others', { count: waiting.length - ANSWERS })}</Button>}>
                  {waiting.slice(ANSWERS).map(({ run }) => <MenuItem key={run.id} onSelect={() => navigate(answer(run.conversationId))}>{runName(run)}</MenuItem>)}
                </Menu>
              ) : null}
            </span>}>
          {waiting.length === 1 ? t('benchmark.waiting.one', { run: runName(waiting[0]!.run) }) : t('benchmark.waiting.many', { count: waiting.length })}
        </PageNotice>
      ) : null}
      <PageStrip key={tab} label={t('benchmark.outputs.toolbar')}>
        {tab === 'compare' || tab === 'outputs' ? <>
          {entrants}
          {blind.active ? null : page.full
            ? <Tooltip label={t('benchmark.page.variantsFull', { max: MAX_BENCHMARK_TOTAL_VARIANTS })}><span className="inline-flex"><IconButton size="sm" label={t('benchmark.page.addVariant')} disabled><Plus size={16} /></IconButton></span></Tooltip>
            : <IconButton size="sm" label={t('benchmark.page.addVariant')} onClick={() => open({ kind: 'lineup', intent: 'add' })} data-benchmark-add-variant=""><Plus size={16} /></IconButton>}
          {tab === 'compare' && !blind.active ? <InfoHint label={t('benchmark.compare.reading')}>{t('benchmark.compare.legend')}<br /><br />{t('benchmark.compare.gapLegend')}<br /><br />{t('benchmark.compare.trophyLegend')}</InfoHint> : null}
        </> : tab === 'measures' && !hidden ? <span className="bench-legend">
          <span>{running && benchmark.repetitions > 1 ? t('benchmark.table.medianLive') : benchmark.repetitions > 1 ? t('benchmark.table.medianOf', { count: benchmark.repetitions }) : t('benchmark.table.onePer')}
            <InfoHint label={t('benchmark.tab.measures')}>{t('benchmark.table.reading')} {t('benchmark.table.legend')}<br /><br />{t('benchmark.measures.explanation')}</InfoHint></span>
        </span> : tab === 'chart' && !hidden ? <span className="bench-legend">
          <span><i />{t('benchmark.table.median')}</span><span><span className="bench-dot" />{t('benchmark.chart.oneRun')}</span><span><span className="bench-dot" data-off="" />{t('benchmark.chart.failedRun')}</span>
        </span> : tab === 'history' && !hidden ? <>
          <SeriesMeasure value={measure} onChange={setMeasure} />
          <InfoHint label={t('benchmark.series.about')}>{t('benchmark.series.description', { count: series.length })}</InfoHint>
        </> : null}
        <StripSpace />
        {tab === 'compare' && !blind.active ? <>
          {single ? <Tooltip label={<KeyTip label={t('benchmark.compare.single')} detail={t('benchmark.compare.singleRun')} />}><button type="button" data-ghost="low" className="desk-strip-button bench-alert" onClick={() => open({ kind: 'settings' })} data-compare-single="">
            <TriangleAlert size={14} aria-hidden="true" /><span className="desk-strip-words">{t('benchmark.compare.single')}</span></button></Tooltip> : null}
          <SavedComparisons page={page} ids={side} reference={reference} onOpen={pick} />
        </> : tab === 'measures' && !hidden && comparable ? <OpenCompare total={variantIds.length} picked={compared.length} explicit={picked !== null} onOpen={() => write({ tab: 'compare' })} onClear={() => pick([])} />
          : tab === 'outputs' ? <>
            {anyFile ? <Segmented low label={t('benchmark.outputs.show')} value={outputs.layout.show} onChange={outputs.showAll} options={[
              { value: 'outputs', label: t('benchmark.outputs.show.outputs') }, { value: 'responses', label: t('benchmark.outputs.show.responses') },
            ]} /> : shown.length && !running ? <span className="desk-strip-say">{t('benchmark.outputs.noFile')}</span> : null}
            {anyPage ? <ViewportPicker outputs={outputs} /> : null}
            <OutputsDisplay outputs={outputs} ids={shown} repetitions={benchmark.repetitions} icon={<SlidersHorizontal size={14} />} />
          </> : null}
        {blind.active ? <>
          <span className="bench-word flex items-center gap-1.5 text-caution" data-benchmark-blind=""><EyeOff size={14} aria-hidden="true" className="shrink-0" />{t('benchmark.blind.hidden')}</span>
          <Button variant="secondary" size="low" onClick={() => blind.reveal()} data-benchmark-reveal="">{t('benchmark.blind.reveal')}</Button>
        </> : <StripButton icon={<TextQuote size={14} />} label={t('benchmark.brief')} onClick={() => open({ kind: 'brief' })} data-benchmark-brief-open="" />}
      </PageStrip>
      <PageBody width="survey" memory={`${benchmarkPath(benchmark.id)}:${tab}`}>
        {hidden ? (
          <StateTile icon={<EyeOff size={22} />} title={t('benchmark.blind.hiddenTitle')} text={t('benchmark.blind.hiddenText')} action={<Button variant="secondary" size="sm" onClick={() => blind.reveal()}>{t('benchmark.blind.reveal')}</Button>} />
        ) : tab === 'compare' ? (
          <CompareDesk page={page} outputs={outputs} ids={side} reference={reference} rows={rows} onFull={setFull}
            onReference={(id) => pick([id, ...compared.filter((entry) => entry !== id)])} onReplace={(id, by) => pick(compared.map((entry) => (entry === id ? by : entry)))}
            onRemove={(id) => pick(compared.filter((entry) => entry !== id))} onAll={() => pick(null)} />
        ) : tab === 'measures' ? (
          <MeasuresDesk page={page} blocks={blocks} metricKeys={metricKeys} sort={sort} onSort={sortBy} picked={variantIds.length > 2 ? compared : null} onPick={(id) => pick(togglePicked(compared, id))} />
        ) : tab === 'chart' ? <ChartsDesk page={page} metricKeys={metricKeys} emphasis={emphasis} />
          : tab === 'outputs' ? <OutputsDesk page={page} outputs={outputs} ids={shown} onShowAll={() => pick(null)} onFull={setFull} />
          : <SeriesDesk page={page} metric={measure} />}
      </PageBody>
      <FullOutput id={full} ids={tab === 'compare' ? side : shown} page={page} outputs={outputs} onShow={setFull} />
    </Page>
  )
}

/** Who is shown: a chip each, or a list where they are too many for the line. */
function Entrants({ page, on, limit, onToggle }: { page: OpenBenchmark; on: readonly string[]; limit: number | null; onToggle: (id: string) => void }) {
  const t = useTranslate()
  const { benchmark, blind, nameOf } = page
  const full = limit !== null && on.length >= limit
  const variants = blind.order.flatMap((id) => benchmark.variants.find((variant) => variant.id === id) ?? [])
  if (variants.length > CHIPS) return (
    <Menu align="start" scrollable trigger={<StripButton icon={<ListOrdered size={14} />} label={t('benchmark.outputs.visible', { shown: on.length, total: variants.length })} opens data-compare-picker="" />}>
      {variants.map((variant) => (
        <MenuCheckboxItem key={variant.id} checked={on.includes(variant.id)} disabled={full && !on.includes(variant.id)} onCheckedChange={() => onToggle(variant.id)}>
          <span className="flex min-w-0 items-center gap-2" data-compare-chip={variant.id}><VariantMark variant={variant} letter={blind.active ? blind.letterOf(variant.id) : null} /><span className="truncate">{nameOf(variant.id)}</span></span>
        </MenuCheckboxItem>
      ))}
    </Menu>
  )
  return (
    <span role="group" aria-label={t(limit ? 'benchmark.compare.pick' : 'benchmark.outputs.variants')} className="bench-chips" data-compare-picker="">
      {variants.map((variant) => {
        const checked = on.includes(variant.id)
        const off = full && !checked
        return (
          <Tooltip key={variant.id} label={<KeyTip label={nameOf(variant.id)} detail={off ? t('benchmark.compare.full', { max: limit }) : t(checked ? 'benchmark.compare.shown' : 'benchmark.compare.hidden')} />}>
            <button type="button" className="bench-chip" aria-pressed={checked} aria-disabled={off || undefined} onClick={() => { if (!off) onToggle(variant.id) }} data-compare-chip={variant.id}>
              <VariantMark variant={variant} letter={blind.active ? blind.letterOf(variant.id) : null} /><span className="bench-chip-name truncate">{blind.active ? nameOf(variant.id) : variant.label}</span><VariantLetter page={page} id={variant.id} />
            </button>
          </Tooltip>
        )
      })}
    </span>
  )
}

/** From the table to those ticked in it. */
function OpenCompare({ total, picked, explicit, onOpen, onClear }: { total: number; picked: number; explicit: boolean; onOpen: () => void; onClear: () => void }) {
  const t = useTranslate()
  if (picked < 2) return null
  const label = picked === total ? t('benchmark.compare.openAll', { count: picked }) : t(explicit ? 'benchmark.compare.openThese' : 'benchmark.compare.openFirst', { count: picked })
  return <>
    {explicit && total > 2 ? <Button variant="ghost" size="low" onClick={onClear} data-compare-clear="">{t('benchmark.compare.clear')}</Button> : null}
    <Button variant="ghost" size="low" icon={<Columns3 size={14} />} onClick={onOpen} data-compare-open="">{label}</Button>
  </>
}
