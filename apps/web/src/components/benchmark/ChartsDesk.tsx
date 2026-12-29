import { ChartColumn } from 'lucide-react'
import { BENCHMARK_METRIC_DIRECTIONS, MAX_BENCHMARK_RATING, compareVariants, eligibleRuns, variantMeasure } from '@sillage/protocol'
import type { OpenBenchmark } from '../../lib/benchmark-page'
import { METRIC_LABELS, formatMetric, metricValue, type MetricKey } from '../../lib/benchmarks'
import { locale, useTranslate } from '../../lib/i18n'
import { KeyTip, StateTile, Tooltip, cx } from '../ui'
import { compactValue } from './MeasuresTable'
import { VariantMark } from './RunParts'

/** The order a reader asks in; the rest of what this benchmark measured comes after. */
const ORDER: MetricKey[] = ['rating', 'durationMs', 'costUsd', 'firstTextMs', 'outputTokens', 'inputTokens', 'toolCalls', 'toolErrors', 'outputChars']

/**
 * One chart per measure, all at once: a bar at the median of each variant, a dot per run so that the
 * spread shows. A run left out of its median stays as a hollow dot: a fast crash is seen, and does not
 * make its variant look fast.
 */
export function ChartsDesk({ page, metricKeys, emphasis }: { page: OpenBenchmark; metricKeys: MetricKey[]; emphasis: ReadonlySet<string> }) {
  const t = useTranslate()
  const { benchmark } = page
  const keys = [...ORDER, ...metricKeys.filter((key) => !ORDER.includes(key))].filter((key) => metricKeys.includes(key) && benchmark.runs.some((run) => metricValue(run, key) !== null))
  if (keys.length === 0) return <StateTile icon={<ChartColumn size={22} />} title={t('benchmark.chart.empty')} />
  return <div className="bench-graphs" data-benchmark-chart="">{keys.map((key) => <Chart key={key} page={page} metric={key} emphasis={emphasis} />)}</div>
}

function Chart({ page, metric, emphasis }: { page: OpenBenchmark; metric: MetricKey; emphasis: ReadonlySet<string> }) {
  const t = useTranslate()
  const lang = locale()
  const { benchmark, blind, nameOf } = page
  const winner = compareVariants(benchmark, benchmark.variants.map((variant) => variant.id), [metric])[0]?.winner
  const values = benchmark.runs.flatMap((run) => metricValue(run, metric) ?? [])
  // Out of five, whatever the best one got: three stars must not fill the line.
  const top = metric === 'rating' ? MAX_BENCHMARK_RATING : Math.max(...values) || 1
  const at = (value: number) => `${(value / top) * 100}%`
  return (
    <section className="desk-card bench-graph" aria-label={t(METRIC_LABELS[metric])} data-chart-metric={metric}>
      <h2>{t(METRIC_LABELS[metric])}{BENCHMARK_METRIC_DIRECTIONS[metric] === 'lower' ? <span>{t('benchmark.chart.lowest')}</span> : null}</h2>
      <ul>
        {blind.order.map((id) => {
          const variant = benchmark.variants.find((entry) => entry.id === id)
          if (!variant) return null
          const runs = benchmark.runs.filter((run) => run.variantId === id)
          const counted = new Set(eligibleRuns(benchmark, runs).map((run) => run.id))
          const measure = variantMeasure(benchmark, id, metric)
          const dots = runs.flatMap((run) => {
            const value = metricValue(run, metric)
            return value === null ? [] : [{ id: run.id, value, off: counted.size > 0 ? !counted.has(run.id) : metric !== 'rating' }]
          })
          const out = !measure.eligible && measure.median !== null && metric !== 'rating'
          const said = formatMetric(metric, measure.median, lang)
          const each = dots.length ? `${t('benchmark.chart.runs', { count: dots.map((dot) => formatMetric(metric, dot.value, lang)).join(', ') })}` : t('benchmark.chart.none')
          return (
            <Tooltip key={id} label={<KeyTip label={`${nameOf(id)}, ${said}`} detail={out ? `${t('benchmark.chart.failedMedian')}. ${each}` : each} />}>
              <li tabIndex={0} aria-label={`${nameOf(id)}, ${said}${out ? `, ${t('benchmark.compare.failedOnly')}` : ''}`} className="bench-bars" data-chart-row={nameOf(id)}
                data-win={winner === id ? '' : undefined} data-out={out ? '' : undefined} data-chart-failed-only={out || undefined} data-muted={emphasis.size > 0 && !emphasis.has(id) ? '' : undefined}>
                <span><VariantMark variant={variant} letter={null} /><span className="truncate">{variant.label}</span></span>
                <span className="bench-track" aria-hidden="true">
                  {measure.median === null ? null : <i style={{ width: `max(2px, ${at(measure.median)})` }} />}
                  {dots.map((dot) => <span key={dot.id} className="bench-dot" data-off={dot.off ? '' : undefined} data-chart-dot={dot.off ? 'left-out' : 'counted'} style={{ left: at(dot.value) }} />)}
                </span>
                <b className={cx(measure.median === null && 'text-ink-faint')}>{compactValue(metric, measure.median, lang)}</b>
              </li>
            </Tooltip>
          )
        })}
      </ul>
    </section>
  )
}
