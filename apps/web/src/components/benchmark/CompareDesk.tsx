import { ArrowLeftRight, BadgeCheck, Coins, Columns3, CornerDownLeft, Crosshair, Ellipsis, ExternalLink, Star, Timer, Trophy, X } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import '../../styles/supervision.css'
import {
  COMPARISON_VERDICT_KEYS, canFollowUp, compareVariants, conversationPath, passRate, verdictTally,
  type BenchmarkComparedKey, type BenchmarkVariantDto, type ComparisonRow, type VariantMeasure,
} from '@sillage/protocol'
import { formatListRates } from '../../lib/benchmark-lineup'
import { aheadOf, cliVersion, gapText, marginText, runnerUp, startsApart, type OpenBenchmark } from '../../lib/benchmark-page'
import type { RunOutputs } from '../../lib/benchmark-outputs'
import { METRIC_LABELS, formatMetric, isOpenRun, type MetricKey } from '../../lib/benchmarks'
import { formatDate } from '../../lib/dates'
import { locale, useTranslate, type MessageKey } from '../../lib/i18n'
import { Button, IconButton, KeyTip, Menu, MenuItem, MenuSeparator, MenuSub, StateTile, Tag, Tooltip } from '../ui'
import { SurveyFigure } from '../supervision/Survey'
import { FollowUpTag } from './FollowUps'
import { Shot } from './OutputsDesk'
import { compactValue } from './MeasuresTable'
import { CommentKey, RunPicker, Stars, VariantLetter, VariantMark, useVariantDetail } from './RunParts'

/** The questions a reader asks first, then the amounts that only say how a variant worked. */
const COMPARED: BenchmarkComparedKey[] = [
  'rating', 'passRate', 'durationMs', 'costUsd', 'firstTextMs', 'outputTokens', 'inputTokens', 'toolCalls', 'toolErrors', 'toolDurationMs', 'assistantMessages', 'outputChars',
]

/** What a comparison reads: the measures this benchmark has, over those side by side. */
export function comparisonOf({ benchmark }: OpenBenchmark, ids: readonly string[], metricKeys: readonly MetricKey[]): ComparisonRow[] {
  const keys = COMPARED.filter((key) => (key === 'passRate' ? !!benchmark.checkScript : metricKeys.includes(key)))
  return compareVariants(benchmark, [...ids], keys).filter((row) => row.measures.some((measure) => measure.median !== null))
}

/**
 * Two to four variants side by side: what each one made and what the reader thinks of it, then each
 * measure with its gap to the reference. Winners come from the shared rules: only runs that succeeded
 * (and passed the check) compete, equal medians tie, and a measure without a better side names nobody.
 */
export function CompareDesk({ page, outputs, ids, reference, rows, onReference, onReplace, onRemove, onAll, onFull }: {
  page: OpenBenchmark
  outputs: RunOutputs
  /** In the order of the line-up. */
  ids: string[]
  /** Where each gap starts from. */
  reference: string | undefined
  rows: ComparisonRow[]
  onReference: (id: string) => void
  onReplace: (id: string, by: string) => void
  onRemove: (id: string) => void
  onAll: () => void
  onFull: (id: string) => void
}) {
  const t = useTranslate()
  const lang = locale()
  const { benchmark, blind } = page
  if (ids.length < 2) return (
    <StateTile icon={<Columns3 size={22} />} title={t('benchmark.compare.needTwo')} text={t('benchmark.compare.needTwoText')}
      action={<Button variant="secondary" size="sm" onClick={onAll} data-compare-all="">{t('benchmark.compare.all')}</Button>} />
  )
  const variants = ids.flatMap((id) => benchmark.variants.find((variant) => variant.id === id) ?? [])
  const wins = verdictTally(rows, true)
  const first = blind.active ? null : aheadOf(wins)
  const lead = (id: string) => (id === first ? '' : undefined)
  const apart = startsApart(benchmark, ids)
  return (
    <div className="survey-page" data-benchmark-compare={blind.active ? 'blind' : 'columns'}>
      {blind.active ? null : <Verdicts page={page} rows={rows} lang={lang} />}
      <section className="desk-card bench-compare" aria-label={t('benchmark.tab.compare')} style={{ '--n': variants.length } as CSSProperties}>
        <table>
          <colgroup><col />{variants.map((variant) => <col key={variant.id} />)}</colgroup>
          <tbody>
            <tr>
              <td className="bench-side-cell"><span className="bench-side" aria-hidden="true"><span>{t('benchmark.compare.production')}</span><span>{t('benchmark.compare.yourMark')}</span></span></td>
              {variants.map((variant) => (
                <th key={variant.id} scope="col" data-lead={lead(variant.id)} data-compare-head={variant.id}>
                  <Entrant page={page} outputs={outputs} variant={variant} wins={wins.get(variant.id) ?? 0} reference={variant.id === reference} since={apart?.get(variant.id)}
                    onReference={() => onReference(variant.id)} onReplace={(by) => onReplace(variant.id, by)} onRemove={() => onRemove(variant.id)} onFull={() => onFull(variant.id)} compared={ids} />
                </th>
              ))}
            </tr>
            {blind.active ? null : rows.map((row) => (
              <tr key={row.key} data-compare-row={row.key}>
                <th scope="row">{t(row.key === 'passRate' ? 'benchmark.table.check' : row.key === 'toolDurationMs' ? 'benchmark.compare.toolTime' : METRIC_LABELS[row.key])}</th>
                {row.measures.map((measure) => (
                  <td key={measure.variantId} data-lead={lead(measure.variantId)} data-compare-cell={measure.variantId} data-compare-winner={row.winner === measure.variantId || undefined}>
                    <Cell page={page} row={row} measure={measure} from={measure.variantId === reference ? undefined : row.measures.find((entry) => entry.variantId === reference)} lang={lang} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}

/** The head of a column: who it is, what it made, and what the reader thinks of it. */
function Entrant({ page, outputs, variant, wins, reference, since, compared, onReference, onReplace, onRemove, onFull }: {
  page: OpenBenchmark
  outputs: RunOutputs
  variant: BenchmarkVariantDto
  wins: number
  reference: boolean
  /** When it started, where the others did not start with it. */
  since: number | undefined
  compared: readonly string[]
  onReference: () => void
  onReplace: (by: string) => void
  onRemove: () => void
  onFull: () => void
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const detailOf = useVariantDetail()
  const { benchmark, blind, nameOf, open } = page
  const output = outputs.of(variant.id)
  const run = output?.run ?? null
  const name = nameOf(variant.id)
  const others = benchmark.variants.filter((entry) => !compared.includes(entry.id))
  const version = cliVersion(output?.runs ?? [])
  const about = [
    variant.technicalLabel !== variant.label ? variant.technicalLabel : null,
    version ? `v${version}` : null,
    variant.listPrice ? t('benchmark.compare.listPricePair', { price: formatListRates(variant.listPrice, locale()) }) : null,
    since === undefined ? null : t('benchmark.compare.ranOn', { date: formatDate(since, { dateStyle: 'medium' }) }),
  ].filter(Boolean).join('\n')
  if (!output) return null
  return (
    <div className="bench-entrant">
      <header>
        <VariantMark variant={variant} letter={blind.active ? blind.letterOf(variant.id) : null} size={20} />
        <div>
          <Tooltip label={blind.active ? '' : <KeyTip label={variant.label} detail={about} />} disabled={blind.active || !about}>
            <span className="flex min-w-0 items-center gap-2"><b className="truncate">{blind.active ? name : variant.label}</b><VariantLetter page={page} id={variant.id} /></span>
          </Tooltip>
          <small className="truncate">{blind.active ? t('benchmark.blind.hiddenModel') : detailOf(variant)}</small>
        </div>
        {!blind.active && reference ? <Tooltip label={<KeyTip label={t('benchmark.compare.baseline')} detail={t('benchmark.compare.baselineHint')} />}><span className="contents" data-compare-baseline={variant.id}><Tag>{t('benchmark.compare.baselineTag')}</Tag></span></Tooltip> : null}
        {!blind.active && wins ? (
          <Tooltip label={<KeyTip label={t(wins === 1 ? 'benchmark.compare.wins.one' : 'benchmark.compare.wins', { count: wins })} detail={t('benchmark.compare.winsHint')} />}>
            <span className="bench-cup" data-compare-wins={wins}><Trophy size={14} aria-hidden="true" />{wins}</span>
          </Tooltip>
        ) : null}
        <Menu trigger={<IconButton size="sm" label={t('toolbar.more')} data-compare-menu={variant.id}><Ellipsis size={16} /></IconButton>}>
          {blind.active ? null : <>
            <MenuItem icon={<Crosshair size={16} />} disabled={reference} onSelect={onReference}>{t('benchmark.compare.makeBaseline')}</MenuItem>
            {others.length ? (
              <MenuSub icon={<ArrowLeftRight size={16} />} label={t('benchmark.compare.replace')}>
                {others.map((entry) => <MenuItem key={entry.id} icon={<VariantMark variant={entry} letter={null} />} onSelect={() => onReplace(entry.id)}>{nameOf(entry.id)}</MenuItem>)}
              </MenuSub>
            ) : null}
          </>}
          <MenuItem icon={<X size={16} />} onSelect={onRemove}>{t('benchmark.compare.takeOut')}</MenuItem>
          {!blind.active && run?.conversationId ? <>
            <MenuSeparator />
            <MenuItem icon={<ExternalLink size={16} />} onSelect={() => navigate(conversationPath({ id: run.conversationId!, projectId: null }))}>{t('benchmark.table.openRun')}</MenuItem>
            {canFollowUp(run) ? <MenuItem icon={<CornerDownLeft size={16} />} onSelect={() => open({ kind: 'follow-up', runs: [run.id] })}>{t('benchmark.followUp.action')}</MenuItem> : null}
          </> : null}
        </Menu>
      </header>
      <Shot output={output} viewport={outputs.layout.viewport} name={name} onOpen={onFull} />
      <footer>
        <RunPicker runs={output.runs} shown={run?.repetition ?? 1} onShow={(n) => outputs.showRun(variant.id, n)} blind={blind.active} />
        {blind.active ? null : <FollowUpTag runs={output.runs} />}
        {run ? <><Stars benchmarkId={benchmark.id} run={run} name={name} /><CommentKey benchmarkId={benchmark.id} run={run} name={name} /></> : null}
      </footer>
    </div>
  )
}

/** A median, its gap to the reference, and its share of the largest of the line. */
function Cell({ page, row, measure, from, lang }: { page: OpenBenchmark; row: ComparisonRow; measure: VariantMeasure; from: VariantMeasure | undefined; lang: string }) {
  const t = useTranslate()
  const { benchmark } = page
  const runs = benchmark.runs.filter((run) => run.variantId === measure.variantId)
  if (measure.median === null) return <div className="bench-cell"><span data-none="">{runs.some(isOpenRun) ? t('benchmark.outputs.pending') : '—'}</span></div>
  const checks = row.key === 'passRate' ? passRate(benchmark, runs) : null
  const won = row.winner === measure.variantId
  // Out of the ranking: nothing succeeded, and these are the figures of runs that failed.
  const out = checks ? checks.passed === 0 : !measure.eligible
  const most = Math.max(...row.measures.map((entry) => entry.median ?? 0))
  const gap = checks || !from ? null : gapText(row.key, measure.median, from.median, lang)
  const range = !checks && measure.count > 1 && measure.min !== null && measure.max !== null && measure.min !== measure.max
    ? t('benchmark.compare.range', { min: formatMetric(row.key as MetricKey, measure.min, lang), max: formatMetric(row.key as MetricKey, measure.max, lang) }) : null
  const exact = checks ? '' : formatMetric(row.key as MetricKey, measure.median, lang)
  const said = checks ? t('benchmark.of', { value: checks.passed, total: checks.checked }) : compactValue(row.key as MetricKey, measure.median, lang)
  const body = (
    <div className="bench-cell" data-win={won ? '' : undefined} data-out={out ? '' : undefined}>
      <span>
        <b>{said}</b>
        {won && COMPARISON_VERDICT_KEYS.includes(row.key) ? <Trophy size={14} role="img" aria-label={t('benchmark.compare.best')} /> : won ? <span className="sr-only">{t('benchmark.compare.best')}</span> : null}
        {gap && gap !== '=' ? <em>{gap}</em> : null}
        {out ? <span className="sr-only">{t('benchmark.compare.failedOnly')}</span> : null}
      </span>
      {checks && out ? <small className="text-xs text-critical">{t('benchmark.compare.failedOnly')}</small> : <i aria-hidden="true" className="bench-bar" style={{ width: `${most > 0 ? Math.max(1.5, (measure.median / most) * 100) : 1.5}%` }} />}
    </div>
  )
  if (out && !checks) return <Tooltip label={<KeyTip label={t('benchmark.chart.failedMedian')} detail={t('benchmark.compare.unranked')} />}>{body}</Tooltip>
  // A rounded figure gives its exact self, then what its runs spread over.
  const rounded = !checks && said !== exact
  return range || rounded ? <Tooltip label={rounded && range ? <KeyTip label={exact} detail={range} /> : range ?? exact}>{body}</Tooltip> : body
}

const FIGURES: { key: BenchmarkComparedKey; label: MessageKey; icon: ReactNode }[] = [
  { key: 'rating', label: 'benchmark.verdict.rating', icon: <Star size={16} /> },
  { key: 'durationMs', label: 'benchmark.verdict.duration', icon: <Timer size={16} /> },
  { key: 'costUsd', label: 'benchmark.verdict.cost', icon: <Coins size={16} /> },
]

/** The four answers a reader came for. */
function Verdicts({ page, rows, lang }: { page: OpenBenchmark; rows: ComparisonRow[]; lang: string }) {
  const t = useTranslate()
  const { benchmark, nameOf } = page
  return (
    <div className="survey-figures" data-compare-verdicts="">
      {FIGURES.map(({ key, label, icon }) => {
        const row = rows.find((entry) => entry.key === key)
        const competing = row?.measures.filter((measure) => measure.eligible && measure.median !== null) ?? []
        const said = (measure: VariantMeasure) => formatMetric(key as MetricKey, measure.median, lang)
        const second = row?.winner ? runnerUp(row) : undefined
        const margin = row && second ? marginText(t, row, second, benchmark, lang) : null
        // Alone in the race, it wins nothing, and is still the answer to the question.
        const holder = row?.winner ? competing.find((measure) => measure.variantId === row.winner)! : competing.length === 1 ? competing[0]! : null
        const tied = row && row.best !== null && !row.winner ? competing.filter((measure) => measure.median === row.best) : []
        return (
          <div key={key} className="contents" data-compare-verdict={key} data-winner={row?.winner ?? ''}>
            <SurveyFigure icon={icon} label={t(label)} value={<span className="truncate">{holder ? nameOf(holder.variantId) : tied.length ? t('benchmark.compare.tie') : '—'}</span>}
              foot={holder ? <><b className="font-medium text-ink-soft">{said(holder)}</b><span className="truncate">{
                  margin && second ? key === 'rating' ? margin : t('benchmark.verdict.than', { margin, name: nameOf(second.variantId) })
                    : t(key === 'rating' ? 'benchmark.verdict.aloneRated' : 'benchmark.verdict.alone')}</span></>
                : tied.length ? <><b className="font-medium text-ink-soft">{said(tied[0]!)}</b><span className="truncate">{tied.map((measure) => nameOf(measure.variantId)).join(', ')}</span></>
                : <span className="truncate">{t(key === 'rating' ? 'benchmark.verdict.unrated' : 'benchmark.verdict.noSuccess')}</span>} />
          </div>
        )
      })}
      <Checks page={page} ids={rows[0]?.measures.map((measure) => measure.variantId) ?? []} />
    </div>
  )
}

function Checks({ page, ids }: { page: OpenBenchmark; ids: string[] }) {
  const t = useTranslate()
  const { benchmark, nameOf } = page
  const rates = ids.map((id) => ({ id, rate: passRate(benchmark, benchmark.runs.filter((run) => run.variantId === id)) }))
  const sum = (pick: 'passed' | 'checked') => rates.reduce((total, { rate }) => total + (rate?.[pick] ?? 0), 0)
  const passed = sum('passed')
  const checked = sum('checked')
  const missing = rates.filter(({ rate }) => rate && rate.passed < rate.checked)
  const count = checked - passed
  const names = new Intl.ListFormat(locale(), { type: 'conjunction' }).format(missing.map(({ id }) => nameOf(id)))
  return (
    <div className="contents" data-compare-verdict="passRate">
      <SurveyFigure icon={<BadgeCheck size={16} />} label={t('benchmark.compare.passRate')} value={checked ? passed : '—'} unit={checked ? t('benchmark.verdict.total', { total: checked }) : undefined}
        foot={<span className="truncate">{!benchmark.checkScript ? t('benchmark.verdict.noScript') : !checked ? t('benchmark.verdict.unchecked') : missing.length === 0 ? t('benchmark.verdict.allPass')
          : missing.length > 1 ? t('benchmark.verdict.missedMany', { names, count }) : t(count === 1 ? 'benchmark.verdict.missedOne' : 'benchmark.verdict.missed', { names, count })}</span>} />
    </div>
  )
}
