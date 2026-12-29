import type { CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { benchmarkPath, comparedDirection, variantAgent, variantMeasure, type BenchmarkComparedKey, type BenchmarkVariantDto } from '@sillage/protocol'
import { agentLabel } from '../../lib/agent-identities'
import { cliVersion, gapText, type OpenBenchmark } from '../../lib/benchmark-page'
import { METRIC_KEYS, METRIC_LABELS, formatMetric, isOpenRun, passRate } from '../../lib/benchmarks'
import { formatDayName, formatDayTime } from '../../lib/dates'
import { locale, useTranslate, type MessageKey } from '../../lib/i18n'
import { KeyTip, Menu, MenuChoices, Segmented, StripButton, Tooltip } from '../ui'
import { VariantMark } from './RunParts'

const MAIN: BenchmarkComparedKey[] = ['rating', 'durationMs', 'costUsd', 'passRate']
const labelOf = (key: BenchmarkComparedKey): MessageKey => (key === 'passRate' ? 'benchmark.table.check' : METRIC_LABELS[key])

/** Which measure is followed: four in sight, the others in a list. */
export function SeriesMeasure({ value, onChange }: { value: BenchmarkComparedKey; onChange: (key: BenchmarkComparedKey) => void }) {
  const t = useTranslate()
  const others = METRIC_KEYS.filter((key) => !MAIN.includes(key))
  const other = !MAIN.includes(value)
  return <>
    <Segmented low label={t('benchmark.chart.metric')} value={value} onChange={onChange} options={MAIN.map((key) => ({ value: key, label: t(labelOf(key)) }))} />
    <Menu align="start" scrollable trigger={<StripButton icon={null} label={t('benchmark.series.more')} value={other ? t(labelOf(value)) : null} opens data-series-more="" />}>
      <MenuChoices label={t('benchmark.series.more')} value={value} onChange={onChange} options={others.map((key) => ({ value: key, label: t(labelOf(key)) }))} />
    </Menu>
  </>
}

/**
 * The same benchmark over time: a column per launch, a line per variant, with how each median moved
 * since the launch before and the release of the CLI that made it. Variants line up by id: a rerun
 * copies them, and an id added to one launch is never given again.
 */
export function SeriesDesk({ page, metric }: { page: OpenBenchmark; metric: BenchmarkComparedKey }) {
  const t = useTranslate()
  const lang = locale()
  const { benchmark, series, nameOf } = page
  const variants: BenchmarkVariantDto[] = [...benchmark.variants]
  for (const member of series) for (const variant of member.variants) if (!variants.some((known) => known.id === variant.id)) variants.push(variant)
  const valueOf = (member: typeof benchmark, id: string) => variantMeasure(member, id, metric).median
  const most = Math.max(0, ...series.flatMap((member) => member.variants.map((variant) => valueOf(member, variant.id) ?? 0)))
  const direction = comparedDirection(metric)
  // The day alone, unless two launches share it.
  const days = series.map((member) => formatDayName(member.createdAt).text)
  const when = (index: number) => (days.indexOf(days[index]!) === days.lastIndexOf(days[index]!) ? days[index]! : formatDayTime(series[index]!.createdAt))
  return (
    <section className="desk-card bench-series" aria-label={t('benchmark.tab.past')} data-benchmark-series="" style={{ '--h': series.length } as CSSProperties}>
      <table>
        <colgroup><col />{series.map((member) => <col key={member.id} />)}</colgroup>
        <thead>
          <tr>
            <th scope="col">{t('benchmark.series.variant')}</th>
            {series.map((member, index) => (
              <th key={member.id} scope="col">
                {member.id === benchmark.id ? <span aria-current="true">{when(index)}</span>
                  : <Tooltip label={<KeyTip label={t('benchmark.series.open')} detail={formatDayTime(member.createdAt)} />}><Link to={benchmarkPath(member.id)}>{when(index)}</Link></Tooltip>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {variants.map((variant) => {
            let before: number | null = null
            return (
              <tr key={variant.id}>
                <th scope="row"><span className="bench-variant"><VariantMark variant={variant} letter={null} />
                  <Tooltip label={variant.technicalLabel}><span className="bench-variant-name"><b>{benchmark.variants.some((entry) => entry.id === variant.id) ? nameOf(variant.id) : variant.label}</b><small>{agentLabel(variantAgent(variant))}</small></span></Tooltip></span></th>
                {series.map((member) => {
                  const runs = member.runs.filter((run) => run.variantId === variant.id)
                  const now = member.id === benchmark.id ? '' : undefined
                  const value = valueOf(member, variant.id)
                  if (value === null) return <td key={member.id} data-series-cell={`${member.id}:${variant.id}`}><div className="bench-cell" data-now={now}><span data-none="">{runs.some(isOpenRun) ? t('benchmark.outputs.pending') : '—'}</span></div></td>
                  const rate = metric === 'passRate' ? passRate(member, runs) : null
                  const moved = before === null ? null : metric === 'passRate' ? value === before ? '=' : t(value > before ? 'benchmark.series.better' : 'benchmark.series.worse') : gapText(metric, value, before, lang)
                  const better = before !== null && value !== before && direction !== null && (direction === 'lower' ? value < before : value > before)
                  const worse = before !== null && value !== before && direction !== null && !better
                  before = value
                  const label = member.variants.find((entry) => entry.id === variant.id)?.label
                  const model = runs.map((run) => run.metrics?.model).find(Boolean)
                  const version = cliVersion(runs)
                  const made = [label && label !== variant.label ? label : null, version].filter(Boolean).join(', ')
                  return (
                    <td key={member.id} data-series-cell={`${member.id}:${variant.id}`}>
                      <div className="bench-cell" data-now={now}>
                        <span>
                          <b>{rate ? t('benchmark.of', { value: rate.passed, total: rate.checked }) : formatMetric(metric as Exclude<BenchmarkComparedKey, 'passRate'>, value, lang)}</b>
                          {moved ? <em data-up={better ? '' : undefined} data-down={worse ? '' : undefined}>{moved}</em> : null}
                          {made ? <Tooltip label={[version ? `v${version}` : null, model].filter(Boolean).join(', ')}><small>{made}</small></Tooltip> : null}
                        </span>
                        <i aria-hidden="true" className="bench-bar" style={{ width: `${most > 0 ? Math.max(1.5, (value / most) * 100) : 1.5}%` }} />
                      </div>
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </section>
  )
}
