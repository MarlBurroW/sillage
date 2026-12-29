import { CornerDownLeft } from 'lucide-react'
import { Fragment, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  BENCHMARK_METRIC_DIRECTIONS, MAX_BENCHMARK_COMPARISON_VARIANTS, canFollowUp, configAccount, conversationPath, variantAgent, type BenchmarkRunDto,
} from '@sillage/protocol'
import { agentLabel } from '../../lib/agent-identities'
import { checkSummary, cliVersion, toolBreakdown, type OpenBenchmark } from '../../lib/benchmark-page'
import { METRIC_LABELS, formatMetric, isOpenRun, metricValue, type MetricKey } from '../../lib/benchmarks'
import { formatDate } from '../../lib/dates'
import { locale, useTranslate, type MessageKey } from '../../lib/i18n'
import { useRovingIn } from '../../lib/roving-focus'
import { CheckBox, IconButton, KeyTip, SortHead, Tooltip } from '../ui'
import { FollowUpTag } from './FollowUps'
import { COMPACT, SHORT_LABELS, compactValue, type Sort, type VariantBlock } from './MeasuresTable'
import { CommentKey, RunMark, RunWord, VariantLetter, VariantMark } from './RunParts'

type Column = MetricKey | 'check'

/** Fifteen columns fit a laptop with words this short: the whole ones stand in the head's name. */
const HEADS: Partial<Record<Column, MessageKey>> = { ...SHORT_LABELS, firstTextMs: 'benchmark.table.short.firstText', check: 'benchmark.table.short.check' }

/** Read together: how good, how long, how much, with what, and what came out. A rule stands between two. */
const FAMILIES: { label: MessageKey | null; keys: Column[] }[] = [
  { label: 'benchmark.table.group.result', keys: ['rating', 'check'] },
  { label: 'benchmark.table.group.time', keys: ['durationMs', 'waitingMs', 'firstTextMs'] },
  { label: 'benchmark.table.group.tokens', keys: ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheCreationTokens'] },
  { label: null, keys: ['costUsd'] },
  { label: 'benchmark.table.group.tools', keys: ['toolCalls', 'toolErrors', 'toolDurationMs'] },
  { label: 'benchmark.table.group.output', keys: ['assistantMessages', 'outputChars', 'contextTokens'] },
]

/**
 * Every run of every variant, under the medians they make. A variant that ran once is one line: its
 * median would repeat it. The names stay while the figures scroll.
 */
export function MeasuresDesk({ page, blocks, metricKeys, sort, onSort, picked, onPick }: {
  page: OpenBenchmark
  blocks: VariantBlock[]
  metricKeys: MetricKey[]
  sort: Sort | null
  onSort: (key: MetricKey) => void
  /** Taken to « Comparer ». Absent where there is nothing to choose. */
  picked: readonly string[] | null
  onPick: (id: string) => void
}) {
  const t = useTranslate()
  const lang = locale()
  const table = useRef<HTMLDivElement>(null)
  useRovingIn(table, { rows: 'tbody tr' })
  const [folded, setFolded] = useState<readonly string[]>([])
  const { benchmark, blind, nameOf } = page
  const families = FAMILIES.map((family) => ({ ...family, keys: family.keys.filter((key) => (key === 'check' ? Boolean(benchmark.checkScript) : metricKeys.includes(key))) })).filter((family) => family.keys.length > 0)
  const columns = families.flatMap((family) => family.keys)
  const first = (key: Column) => (families.some((family) => family.keys[0] === key) ? '' : undefined)

  // The best median of each measure with a better side, among those that may rank; alone, one wins nothing.
  const best = new Map<Column, number>()
  for (const key of columns) {
    if (key === 'check') {
      const rates = blocks.flatMap(({ rate }) => (rate && rate.checked > 0 ? [rate.passed / rate.checked] : []))
      if (rates.length > 1 && new Set(rates).size > 1) best.set(key, Math.max(...rates))
      continue
    }
    const direction = BENCHMARK_METRIC_DIRECTIONS[key]
    const values = blocks.flatMap((block) => (block.eligible[key] && (block.medians[key] ?? null) !== null ? [block.medians[key]!] : []))
    if (!direction || values.length < 2 || new Set(values).size < 2) continue
    best.set(key, direction === 'lower' ? Math.min(...values) : Math.max(...values))
  }

  /** What a rounded figure stands for, read by pointing at it. */
  const exact = (key: MetricKey, value: number | null) => (COMPACT.has(key) && value !== null && Math.abs(value) >= 10_000 ? formatMetric(key, value, lang) : null)
  const cell = (key: Column, text: ReactNode, { win = false, out = false, zero = false, say = null as ReactNode } = {}) => {
    const drawn = <td key={key} data-metric={key} data-first={first(key)} data-win={win ? '' : undefined} data-out={out ? '' : undefined} data-zero={zero ? '' : undefined}>{win ? <span className="sr-only">{t('benchmark.table.best')} </span> : null}{text}</td>
    return say ? <Tooltip key={key} label={say}>{drawn}</Tooltip> : drawn
  }
  const checkCell = (run: BenchmarkRunDto, win = false) => {
    const { check } = run
    const why = check ? t(check.passed ? 'benchmark.check.passed' : check.timedOut ? 'benchmark.check.timedOut' : 'benchmark.check.failed', { code: check.exitCode ?? '?' }) : null
    return cell('check', check ? <span className={check.passed ? undefined : 'text-critical'} data-benchmark-check={check.passed ? 'passed' : 'failed'}>{t(check.passed ? 'benchmark.table.yes' : 'benchmark.table.no')}</span> : isOpenRun(run) ? null : '—', {
      win, zero: !check, say: check ? <KeyTip label={`${t('benchmark.table.check')} ${why}`} detail={checkSummary(run) ? <span className="block max-w-96 font-mono whitespace-pre-wrap break-words">{checkSummary(run)}</span> : undefined} /> : null,
    })
  }
  const runCells = (run: BenchmarkRunDto, block?: VariantBlock) => columns.map((key) => {
    if (key === 'check') return checkCell(run)
    const value = metricValue(run, key)
    // Nothing to say yet, rather than fifteen dashes that mean « not reported ».
    if (value === null && isOpenRun(run)) return cell(key, null)
    const win = block?.eligible[key] === true && best.has(key) && value === best.get(key)
    return cell(key, compactValue(key, value, lang), { win, zero: value === 0 || value === null, out: block !== undefined && key !== 'rating' && block.eligible[key] === false && value !== null, say: key === 'toolCalls' ? toolBreakdown(run) : exact(key, value) })
  })

  const words = ({ variant, runs }: VariantBlock) => <><b>{nameOf(variant.id)}</b><small>{[agentLabel(variantAgent(variant)), cliVersion(runs)].filter(Boolean).join(' ')}</small></>
  /** What a name stands for, exactly: the model asked, the account it ran under, the day it joined. */
  const about = ({ variant }: VariantBlock) => [
    variant.technicalLabel !== variant.label ? variant.technicalLabel : null,
    configAccount(variant.config) ? t('benchmark.table.account') : null,
    variant.addedAt ? t('benchmark.page.added', { date: formatDate(variant.addedAt, { dateStyle: 'medium' }) }) : null,
  ].filter(Boolean).join('\n')

  const box = (id: string) => {
    if (!picked) return null
    const on = picked.includes(id)
    const full = !on && picked.length >= MAX_BENCHMARK_COMPARISON_VARIANTS
    const drawn = <CheckBox checked={on} label={t('benchmark.compare.toggle', { name: nameOf(id) })} aria-disabled={full || undefined} className={full ? 'opacity-45' : undefined} onChange={() => { if (!full) onPick(id) }} data-compare-check={id} />
    return full ? <Tooltip label={t('benchmark.compare.full', { max: MAX_BENCHMARK_COMPARISON_VARIANTS })}>{drawn}</Tooltip> : drawn
  }
  /** What the reader or the agent left on a run, at the end of its name. */
  const marks = (run: BenchmarkRunDto) => <span data-end="" className="flex items-center gap-1">
    <FollowUpTag runs={[run]} />
    {run.ratingNote ? <CommentKey benchmarkId={benchmark.id} run={run} name={page.runName(run)} /> : null}
    {canFollowUp(run) ? <span className="bench-turn"><IconButton size="sm" label={t('benchmark.followUp.action')} onClick={() => page.open({ kind: 'follow-up', runs: [run.id] })} data-follow-up-open={run.id}><CornerDownLeft size={16} /></IconButton></span> : null}
  </span>

  return (
    <section className="desk-card" aria-label={t('benchmark.tab.measures')} data-benchmark-results="">
      <div ref={table} className="bench-measures" data-pick={picked ? '' : undefined}>
        <table>
          <thead>
            <tr>
              <td />
              {families.map((family) => family.label
                ? <th key={family.keys[0]} scope="colgroup" colSpan={family.keys.length} data-first="">{t(family.label)}</th>
                : <td key={family.keys[0]} colSpan={family.keys.length} data-first="" />)}
            </tr>
            <tr>
              <th scope="col">{t('benchmark.table.variant')}</th>
              {columns.map((key) => {
                if (key === 'check') return <th key={key} scope="col" data-first={first(key)}><Tooltip label={t('benchmark.table.check')}><span>{t(HEADS.check!)}</span></Tooltip></th>
                const on = sort?.key === key
                const head = <SortHead label={t(HEADS[key] ?? METRIC_LABELS[key])} on={on} up={on && sort.direction === 'asc'} onSort={() => onSort(key)} />
                return <th key={key} scope="col" data-first={first(key)} data-sort={key} aria-sort={on ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>{head}</th>
              })}
            </tr>
          </thead>
          <tbody>
            {blocks.map((block) => {
              const { variant, runs, medians, spreads, rate, pool } = block
              const single = runs.length === 1 ? runs[0]! : null
              const open = !folded.includes(variant.id)
              const mark = <VariantMark variant={variant} letter={null} />
              return (
                <Fragment key={variant.id}>
                  <tr data-variant="" data-benchmark-group={variant.id} data-benchmark-median={single ? undefined : ''} data-benchmark-run={single?.status} data-median-pool={pool ?? undefined}>
                    <th scope="row">
                      <span className="bench-variant">
                        {box(variant.id)}
                        {single && single.status !== 'succeeded' ? <RunMark run={single} size={16} /> : mark}
                        {single ? (
                          <Tooltip label={<KeyTip label={single.conversationId ? t('benchmark.table.openRun') : nameOf(variant.id)} detail={about(block) || undefined} />}>
                            {single.conversationId ? <Link to={conversationPath({ id: single.conversationId, projectId: null })} className="bench-variant-name" data-open-run={single.id}>{words(block)}</Link> : <span className="bench-variant-name">{words(block)}</span>}
                          </Tooltip>
                        ) : (
                          <Tooltip label={<KeyTip label={nameOf(variant.id)} detail={about(block)} />} disabled={!about(block)}>
                            <button type="button" className="bench-variant-name" aria-expanded={open} aria-label={t('benchmark.table.fold', { name: nameOf(variant.id) })} onClick={() => setFolded((ids) => (open ? [...ids, variant.id] : ids.filter((id) => id !== variant.id)))}>{words(block)}</button>
                          </Tooltip>
                        )}
                        {blind.revealed ? <VariantLetter page={page} id={variant.id} /> : null}
                        {single ? <><RunWord run={single} />{marks(single)}</> : null}
                      </span>
                    </th>
                    {single ? runCells(single, block) : columns.map((key) => {
                      if (key === 'check') return cell(key, rate && rate.checked > 0 ? `${rate.passed}/${rate.checked}` : '—', { win: best.has(key) && rate !== null && rate.passed / rate.checked === best.get(key), zero: !rate?.checked, out: rate?.passed === 0 })
                      const value = medians[key] ?? null
                      if (value === null && runs.some(isOpenRun)) return cell(key, null)
                      const range = spreads[key]
                      const out = pool === 'failed' && key !== 'rating' && value !== null
                      return cell(key, compactValue(key, value, lang), {
                        out, win: block.eligible[key] === true && best.has(key) && value === best.get(key), zero: value === 0 || value === null,
                        say: out ? <KeyTip label={t('benchmark.chart.failedMedian')} detail={t('benchmark.compare.unranked')} /> : range && range.min !== range.max ? t('benchmark.compare.range', { min: formatMetric(key, range.min, lang), max: formatMetric(key, range.max, lang) }) : exact(key, value),
                      })
                    })}
                  </tr>
                  {single || !open ? null : runs.map((run) => {
                    const name = t('benchmark.table.repetition', { n: run.repetition })
                    return (
                      <tr key={run.id} data-run="" data-benchmark-run={run.status}>
                        <th scope="row">
                          <span className="bench-run">
                            <RunMark run={run} />
                            {run.conversationId ? <Link to={conversationPath({ id: run.conversationId, projectId: null })} aria-label={`${name}, ${nameOf(variant.id)}`} data-open-run={run.id}>{name}</Link> : <span>{name}</span>}
                            <RunWord run={run} />
                            {marks(run)}
                          </span>
                        </th>
                        {runCells(run)}
                      </tr>
                    )
                  })}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
