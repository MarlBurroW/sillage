import type { ConsumptionReport } from '@sillage/protocol'
import { useId } from 'react'
import { agentLabel } from '../../lib/agent-identities'
import { chartOf, formatBucket, type ChartMetric, type ConsumptionSeries } from '../../lib/consumption'
import { formatCompactCount, formatUsd } from '../../lib/format'
import { locale, useTranslate } from '../../lib/i18n'
import { useReading } from '../../lib/reading'
import { SurveyCard, Swatch } from '../supervision/Survey'
import { NothingHere } from '../ui'

const inkOf = (series: ConsumptionSeries) => `var(--series-${series})`
const TICKS = [1, 0.5, 0]

/**
 * Consumption over time on larger screens: one bar a day or a month, stacked by CLI, each with its
 * own colour and place whatever the period holds. The totals are in the legend, the highest bar says
 * its own, and the others answer to the pointer or to ← →.
 */
export function ConsumptionBars({ series, bucket, metric }: { series: ConsumptionReport['series']; bucket: ConsumptionReport['bucket']; metric: ChartMetric }) {
  const t = useTranslate()
  const lang = locale()
  const hint = useId()
  const { buckets, totals, ceiling } = chartOf(series, metric)
  const count = buckets.length
  const { at, area, reading } = useReading<HTMLDivElement>(count, 'bars')
  const format = (value: number) => (metric === 'cost' ? formatUsd(value, lang) : formatCompactCount(value, lang))
  const axis = (value: number) => (value === 0 ? '0' : metric === 'cost' ? formatUsd(value, lang).replace(/[.,]00(?=\D|$)/, '') : formatCompactCount(value, lang))
  const nameOf = (key: ConsumptionSeries) => (key === 'other' ? t('acp.agents.others') : agentLabel(key))
  const highest = buckets.reduce((best, entry, index) => (entry.total > (buckets[best]?.total ?? 0) ? index : best), 0)
  // A label per bar would collide: a handful, evenly spread, the last one included.
  const every = Math.max(1, Math.round(count / 6))
  const read = at === null ? null : buckets[at]
  return (
    <SurveyCard title={t(bucket === 'month' ? 'consumption.chart.byMonth' : 'consumption.chart.byDay')} data-consumption-chart={metric} className="consumption-card"
      head={<ul aria-label={t('consumption.chart.legend')} className="consumption-legend">
        {[...totals].reverse().map((entry) => <li key={entry.series}><Swatch ink={inkOf(entry.series)}>{nameOf(entry.series)}</Swatch><b>{format(entry.value)}</b></li>)}
      </ul>}>
      {ceiling === 0 ? <NothingHere>{t('consumption.chart.empty')}</NothingHere> : (
        <div className="consumption-plot">
          <div aria-hidden="true" className="consumption-axis">{TICKS.map((tick) => <span key={tick} style={{ bottom: `${tick * 100}%` }}>{axis(ceiling * tick)}</span>)}</div>
          <div className="consumption-area">
            {TICKS.map((tick) => <i key={tick} aria-hidden="true" data-base={tick === 0 ? '' : undefined} style={{ bottom: `${tick * 100}%` }} />)}
            <div ref={area} role="group" tabIndex={0} aria-label={t('consumption.chart.aria')} aria-describedby={hint} className="consumption-bars" {...reading}>
              {buckets.map((entry, index) => (
                <div key={entry.date} data-bucket={entry.date} data-read={at === index ? '' : undefined}>
                  {entry.total > 0 ? (
                    <span style={{ height: `${(entry.total / ceiling) * 100}%` }}>
                      {index === highest && count > 3 && at === null ? <em>{format(entry.total)}</em> : null}
                      {/* The top of the stack first: it has the rounded end. */}
                      {[...entry.parts].reverse().map((part) => <b key={part.series} style={{ flexGrow: part.value, background: inkOf(part.series) }} />)}
                    </span>
                  ) : null}
                </div>
              ))}
              {read && at !== null ? (
                <div role="status" data-consumption-tooltip="" className="survey-read top-0" style={at < count / 2 ? { left: `calc(${((at + 1) / count) * 100}% + 6px)` } : { right: `calc(${((count - at) / count) * 100}% + 6px)` }}>
                  <p>{formatBucket(read.date, lang, true)}</p>
                  {read.parts.length > 0 ? <ul>
                    {[...read.parts].reverse().map((part) => <li key={part.series}><i style={{ background: inkOf(part.series) }} />{nameOf(part.series)}<b>{format(part.value)}</b></li>)}
                    {read.parts.length > 1 ? <li data-total=""><i />{t('consumption.total')}<b>{format(read.total)}</b></li> : null}
                  </ul> : <p>{t('consumption.chart.nothing')}</p>}
                </div>
              ) : null}
            </div>
            <div aria-hidden="true" className="consumption-dates">{buckets.map((entry, index) => ((count - 1 - index) % every === 0 ? <span key={entry.date} style={{ left: `${((index + 0.5) / count) * 100}%` }}>{formatBucket(entry.date, lang)}</span> : null))}</div>
          </div>
        </div>
      )}
      <p id={hint} className="sr-only">{t('consumption.chart.hint')}</p>
    </SurveyCard>
  )
}
