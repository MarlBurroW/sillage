import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useNavigationType, useSearchParams } from 'react-router-dom'
import {
  COMPARISON_VERDICT_KEYS,
  MAX_BENCHMARK_COMPARISON_VARIANTS,
  MAX_BENCHMARK_TOTAL_VARIANTS,
  benchmarkPath,
  compareVariants,
  eligibleRuns,
  passRate,
  verdictTally,
  type BenchmarkComparedKey,
  type BenchmarkDto,
  type BenchmarkRunDto,
  type BenchmarkVariantDto,
  type ComparisonRow,
  type VariantMeasure,
} from '@sillage/protocol'
import {
  benchmarkCsv, benchmarkJson, benchmarkSeries, isOpenRun, openSlides, readShareOptions, useBenchmarks, useBlindReview, useCancelBenchmark, useDeleteBenchmark,
  useRerunBenchmark, useWaitingRuns,
} from './benchmarks'
import { downloadText } from './download'
import { locale, useTranslate, type MessageKey } from './i18n'
import { useUnreadableNotice } from './unreadable'

export type BenchmarkTab = 'measures' | 'compare' | 'chart' | 'outputs' | 'history'
export const BENCHMARK_TABS: BenchmarkTab[] = ['measures', 'compare', 'chart', 'outputs', 'history']

/** Nothing picked, on purpose: without it, an address that names nobody means « as it opens ». */
const NOBODY = 'none'

/** The two parameters a benchmark's page keeps in the address, as one comparable value. */
const addressKey = (tab: string | null, vs: string | null) => `${tab ?? ''}|${vs ?? ''}`

/** The variants an address picks: known ids, once each, the reference first; null when it says nothing. */
export function pickedVariants(raw: string | null, variantIds: readonly string[]): string[] | null {
  if (raw === null) return null
  if (raw === NOBODY) return []
  const ids = [...new Set(raw.split(','))].filter((id) => variantIds.includes(id))
  return ids.length ? ids : null
}

export const writePicked = (ids: readonly string[] | null): string | null => (ids === null ? null : ids.length ? ids.join(',') : NOBODY)

/** Those compared side by side: what was picked, the first of the line-up otherwise, as many as fit. The reference leads. */
export function comparedVariants(picked: string[] | null, order: readonly string[]): string[] {
  return (picked ?? [...order]).slice(0, MAX_BENCHMARK_COMPARISON_VARIANTS)
}

/** Takes a variant out of what is shown, or puts it back: the reference stays first as long as it is there. */
export function togglePicked(shown: readonly string[], id: string): string[] {
  return shown.includes(id) ? shown.filter((entry) => entry !== id) : [...shown, id]
}

/**
 * The open tab and the picked variants, read from the address and written back to it, so that a
 * comparison can be reopened or sent as a link. Held here too because the router applies a new
 * address after the click: a ticked box would flicker back to empty until then. `pending` lists the
 * addresses this page asked for and has not seen land yet, oldest first: seeing one land drops it and
 * those before it. Any other address (a link, Back, Forward) is followed and empties the list, so a
 * navigation that overtakes the page's own write can never leave the page ignoring the address.
 */
function useBenchmarkAddress() {
  const [params, setParams] = useSearchParams()
  const [view, setView] = useState(() => ({ tab: params.get('tab'), vs: params.get('vs') }))
  const pending = useRef<string[]>([])
  const tab = params.get('tab')
  const vs = params.get('vs')
  const type = useNavigationType()
  // Read by the effect below without making every view change re-run it; declared first, so it is
  // current when that effect runs in the same commit.
  const viewRef = useRef(view)
  useEffect(() => { viewRef.current = view }, [view])
  useEffect(() => {
    const landed = pending.current.indexOf(addressKey(tab, vs))
    if (landed !== -1) {
      pending.current = pending.current.slice(landed + 1)
      return
    }
    pending.current = []
    // A link to the open benchmark pushes its bare address: it means "this benchmark", not "back to
    // how it opens". Keep what is open and put it back in the address. Back and Forward (POP) still
    // follow the address, whatever it holds.
    const current = viewRef.current
    if (type === 'PUSH' && tab === null && vs === null && (current.tab !== null || current.vs !== null)) {
      pending.current = [addressKey(current.tab, current.vs)]
      setParams((address) => {
        const next = new URLSearchParams(address)
        if (current.tab) next.set('tab', current.tab)
        if (current.vs) next.set('vs', current.vs)
        return next
      }, { replace: true })
      return
    }
    setView((existing) => (existing.tab === tab && existing.vs === vs ? existing : { tab, vs }))
  }, [tab, vs, type, setParams])

  /** Changes either, and the address with them without stacking history entries. */
  const write = (change: { tab?: string | null; vs?: string | null }) => {
    const next = { tab: change.tab === undefined ? view.tab : change.tab, vs: change.vs === undefined ? view.vs : change.vs }
    setView(next)
    // An address equal to the current one never lands as a change: nothing to wait for.
    const target = addressKey(next.tab, next.vs)
    if (target !== addressKey(tab, vs)) pending.current = [...pending.current, target]
    setParams((current) => {
      const address = new URLSearchParams(current)
      for (const [key, value] of Object.entries(next)) {
        if (value) address.set(key, value)
        else address.delete(key)
      }
      return address
    }, { replace: true })
  }
  return { view, write }
}

/** What a benchmark's page has open over it: one window at a time. */
export type BenchmarkWindow =
  | { kind: 'settings' | 'share' | 'delete' | 'brief' }
  | { kind: 'lineup'; intent: 'edit' | 'add' }
  | { kind: 'follow-up'; runs: string[] }

/** What can be done with a benchmark from its page as from its line in the list. */
export function useBenchmarkActions() {
  const navigate = useNavigate()
  const rerun = useRerunBenchmark()
  const cancel = useCancelBenchmark()
  return {
    rerun, cancel,
    again: (id: string, options?: { replace?: boolean }) => rerun.mutate(id, { onSuccess: (created) => navigate(benchmarkPath(created.id), options) }),
    copy: (id: string) => navigate(`/benchmarks/new?from=${encodeURIComponent(id)}`),
    present: (benchmark: BenchmarkDto) => openSlides(benchmark.id, readShareOptions(benchmark, locale())),
    csv: (benchmark: BenchmarkDto) => { const file = benchmarkCsv(benchmark); downloadText(file.filename, file.content, 'text/csv') },
    json: (benchmark: BenchmarkDto) => { const file = benchmarkJson(benchmark); downloadText(file.filename, file.content, 'application/json') },
  }
}

/** All a benchmark's page knows and does, however it is laid out. */
export function useBenchmarkPage(id: string) {
  const t = useTranslate()
  const query = useBenchmarks()
  const unreadable = useUnreadableNotice('benchmarks')
  const { view, write } = useBenchmarkAddress()
  const actions = useBenchmarkActions()
  const remove = useDeleteBenchmark()
  const [window, setWindow] = useState<BenchmarkWindow | null>(null)
  const benchmarks = query.data
  const benchmark = benchmarks?.find((entry) => entry.id === id)
  const variantIds = useMemo(() => benchmark?.variants.map((variant) => variant.id) ?? [], [benchmark])
  const blind = useBlindReview(id, variantIds)
  const series = useMemo(() => (benchmark && benchmarks ? benchmarkSeries(benchmarks, benchmark) : []), [benchmark, benchmarks])
  const waiting = useWaitingRuns(benchmarks).filter((entry) => entry.benchmark.id === id)

  // A variant's heading: its letter while blind, the letter beside the name once revealed.
  const nameOf = (variantId: string) => {
    const letter = blind.letterOf(variantId)
    if (blind.active) return t('benchmark.blind.variant', { letter: letter ?? '?' })
    const label = benchmark?.variants.find((entry) => entry.id === variantId)?.label ?? variantId
    return letter ? `${letter} · ${label}` : label
  }
  const runName = (run: BenchmarkRunDto) => ((benchmark?.repetitions ?? 1) > 1 ? `${nameOf(run.variantId)} · ${run.repetition}` : nameOf(run.variantId))
  const close = useCallback(() => setWindow(null), [])

  return {
    id, query, benchmark, unreadable, view, write, variantIds, blind, series, waiting, nameOf, runName, actions, remove,
    window, open: setWindow, close,
    full: (benchmark?.variants.length ?? 0) >= MAX_BENCHMARK_TOTAL_VARIANTS,
    error: actions.cancel.error ?? remove.error ?? actions.rerun.error,
  }
}

export type BenchmarkPageState = ReturnType<typeof useBenchmarkPage>

/** Everything under one roof, a benchmark there: what the parts of its page are given. */
export type OpenBenchmark = BenchmarkPageState & { benchmark: BenchmarkDto }

// ---- What a comparison says ----

const DAY = 24 * 60 * 60 * 1000

/** Release of the CLI a variant ran on; the first one known when its runs differ. */
export function cliVersion(runs: readonly BenchmarkRunDto[]): string | null {
  return runs.map((run) => run.cliVersion).find((version) => version !== null) ?? null
}

/**
 * Medians resting on a single usable run each, and no more on the way: a gap can then be chance,
 * whether one run was asked for or failures left one. The pass rate counts every checked run, failed
 * ones included, so it says nothing about how many runs a median stands on.
 */
export function singleRuns(benchmark: BenchmarkDto, ids: readonly string[], rows: readonly ComparisonRow[]): boolean {
  const used = (variantId: string) => Math.max(0, ...rows.filter((row) => row.key !== 'passRate')
    .map((row) => row.measures.find((measure) => measure.variantId === variantId)?.count ?? 0))
  return rows.length > 0 && !benchmark.runs.some((run) => ids.includes(run.variantId) && isOpenRun(run)) && ids.every((id) => used(id) <= 1)
}

/** When each variant started, where they are more than a day apart: a CLI or a network may have changed in between. */
export function startsApart(benchmark: BenchmarkDto, ids: readonly string[]): Map<string, number> | null {
  const starts = new Map(ids.flatMap((id) => {
    const times = benchmark.runs.flatMap((run) => (run.variantId === id && run.startedAt !== null ? [run.startedAt] : []))
    return times.length ? [[id, Math.min(...times)] as const] : []
  }))
  const times = [...starts.values()]
  return times.length > 1 && Math.max(...times) - Math.min(...times) > DAY ? starts : null
}

/** The lead of a smaller amount over a larger one: a factor from twice, a share of the larger below. */
function lead(larger: number, smaller: number, lang: string): string {
  const factor = larger / smaller
  if (factor >= 2) return `${factor.toLocaleString(lang, { maximumFractionDigits: 1 })}×`
  return `${Math.round(((larger - smaller) / larger) * 100).toLocaleString(lang)} %`
}

const MARGINS: Partial<Record<BenchmarkComparedKey, MessageKey>> = {
  durationMs: 'benchmark.compare.margin.faster',
  firstTextMs: 'benchmark.compare.margin.sooner',
  costUsd: 'benchmark.compare.margin.cheaper',
}

/** The best of those a row's winner beat. */
export function runnerUp(row: ComparisonRow): VariantMeasure | undefined {
  return row.measures.filter((measure) => measure.eligible && measure.median !== null && measure.variantId !== row.winner)
    .sort((a, b) => (row.direction === 'lower' ? a.median! - b.median! : b.median! - a.median!))[0]
}

/** "2.3× cheaper", "18 % faster", "+1 point": the winner's lead over the runner-up, in the reader's words. */
export function marginText(t: ReturnType<typeof useTranslate>, row: ComparisonRow, second: VariantMeasure, benchmark: BenchmarkDto, lang: string): string | null {
  const other = second.median
  const best = row.best
  if (other === null || best === null) return null
  if (row.key === 'rating') return t('benchmark.compare.margin.rating', { amount: (best - other).toLocaleString(lang, { maximumFractionDigits: 1 }) })
  if (row.key === 'passRate') {
    const rate = (variantId: string) => passRate(benchmark, benchmark.runs.filter((run) => run.variantId === variantId))
    const winner = rate(row.winner!)
    const loser = rate(second.variantId)
    return winner && loser ? t('benchmark.compare.margin.passRate', { winner: `${winner.passed}/${winner.checked}`, other: `${loser.passed}/${loser.checked}` }) : null
  }
  const key = MARGINS[row.key]
  if (!key) return row.key === 'toolErrors' ? t(other - best === 1 ? 'benchmark.compare.margin.fewerErrors.one' : 'benchmark.compare.margin.fewerErrors', { count: other - best }) : null
  return best <= 0 || other <= 0 ? null : t(key, { amount: lead(other, best, lang) })
}

/**
 * A value against the reference: a signed share while they stay within a factor of two, a factor
 * beyond, a difference for scales whose zero means nothing. Null where there is nothing to say.
 */
export function gapText(key: BenchmarkComparedKey, value: number | null, reference: number | null, lang: string): string | null {
  if (value === null || reference === null) return null
  if (key === 'rating' || key === 'passRate') {
    const difference = key === 'passRate' ? Math.round((value - reference) * 100) : value - reference
    if (difference === 0) return '='
    const text = Math.abs(difference).toLocaleString(lang, { maximumFractionDigits: 1 })
    return `${difference > 0 ? '+' : '−'}${text}${key === 'passRate' ? ' pts' : ''}`
  }
  if (reference === 0 || value === 0) return value === reference ? '=' : null
  const ratio = value / reference
  if (ratio === 1) return '='
  if (ratio >= 2 || ratio <= 0.5) return `×${ratio.toLocaleString(lang, { maximumFractionDigits: ratio < 1 ? 2 : 1 })}`
  return `${ratio > 1 ? '+' : '−'}${Math.round(Math.abs(ratio - 1) * 100).toLocaleString(lang)} %`
}

/** The one ahead of the others over the measures that count, if there is only one. */
export function aheadOf(wins: ReadonlyMap<string, number>): string | null {
  const most = Math.max(0, ...wins.values())
  const holders = [...wins].filter(([, count]) => count === most)
  return most > 0 && holders.length === 1 ? holders[0]![0] : null
}

/** Whether a variant has anything measured, and only from runs that did not succeed. */
export function failedOnly(benchmark: BenchmarkDto, variant: BenchmarkVariantDto): boolean {
  const runs = benchmark.runs.filter((run) => run.variantId === variant.id)
  return eligibleRuns(benchmark, runs).length === 0 && runs.some((run) => run.metrics !== null)
}

// ---- Where a run stands ----

export type RunStanding = BenchmarkRunDto['status'] | 'waiting' | 'check_failed' | 'check_slow'

/** One word for a run: its state, what its check found once it is over, or that it waits for somebody. */
export function runStanding(run: Pick<BenchmarkRunDto, 'status' | 'check'>, waits: boolean): RunStanding {
  if (run.status === 'running' && waits) return 'waiting'
  if (run.status !== 'succeeded' || !run.check || run.check.passed) return run.status
  return run.check.timedOut ? 'check_slow' : 'check_failed'
}

export const RUN_STANDING_LABELS: Record<RunStanding, MessageKey> = {
  pending: 'benchmark.run.pending',
  running: 'benchmark.run.running',
  checking: 'benchmark.run.checking',
  waiting: 'benchmark.run.awaitingInput',
  succeeded: 'benchmark.run.succeeded',
  check_failed: 'benchmark.run.checkFailed',
  check_slow: 'benchmark.run.checkSlow',
  timed_out: 'benchmark.run.timedOut',
  cancelled: 'benchmark.run.cancelled',
  failed: 'benchmark.run.failed',
}

/** The first lines of what the script printed, to see why a run failed without opening it. */
export function checkSummary(run: BenchmarkRunDto): string | undefined {
  const text = [run.check?.stdout, run.check?.stderr].filter(Boolean).join('\n').trim()
  return text ? text.split('\n').slice(0, 8).join('\n') : undefined
}

/** The tools a run called, the most used first. */
export function toolBreakdown(run: BenchmarkRunDto): string | undefined {
  const entries = Object.entries(run.metrics?.toolsByName ?? {}).sort((a, b) => b[1] - a[1])
  return entries.length ? entries.map(([name, count]) => `${name} ${count}`).join(', ') : undefined
}

/** Who leads a benchmark that is over: the winner of the most measures that count, the reader's marks among them. */
export function benchmarkLeader(benchmark: BenchmarkDto): string | null {
  const rows = compareVariants(benchmark, benchmark.variants.map((variant) => variant.id), COMPARISON_VERDICT_KEYS)
  return aheadOf(verdictTally(rows, true))
}
