import type { ConsumptionAmount, ConsumptionReport, ProjectDto } from '@sillage/protocol'
import { ChartColumn, Coins, Layers, LoaderCircle, MessageSquare, PenLine, RefreshCw, UserRound } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { agentLabel } from '../../lib/agent-identities'
import {
  BREAKDOWN_LABELS, CONSUMPTION_PERIODS, PERIOD_LABELS, breakdownRows, hasConsumption, seriesOf, shareRows, totalTokens, useConsumptionPage,
  type Breakdown, type BreakdownRow, type BreakdownSort,
} from '../../lib/consumption'
import { formatDate, formatDateTime } from '../../lib/dates'
import { formatCompactCount, formatCount, formatCredits, formatUsd } from '../../lib/format'
import { locale, useTranslate } from '../../lib/i18n'
import { useProjects } from '../../lib/projects'
import { useCurrentUser } from '../../lib/session'
import { AgentIcon } from '../AgentIcon'
import { ProjectMark } from '../ProjectMark'
import { FormDialog } from '../settings/SettingsKit'
import { SupervisionDesk } from '../supervision/SupervisionDesk'
import { SurveyBones, SurveyCard, SurveyFigure } from '../supervision/Survey'
import { Button, DataTable, InfoHint, PageState, RowCause, Segmented, StripSpace, TableName, Tooltip, type TableColumn, type TableSort } from '../ui'
import { ConsumptionBars } from './ConsumptionBars'
import '../../styles/consumption.css'

type Row = ReturnType<typeof shareRows>[number]
type Column = 'icon' | 'name' | BreakdownSort

const AMOUNTS: { id: Exclude<BreakdownSort, 'part' | 'costUsd'>; label: 'consumption.col.input' | 'consumption.col.output' | 'consumption.col.cacheRead' | 'consumption.col.cacheWrite'; from: number }[] = [
  { id: 'inputTokens', label: 'consumption.col.input', from: 640 },
  { id: 'outputTokens', label: 'consumption.col.output', from: 560 },
  { id: 'cacheReadTokens', label: 'consumption.col.cacheRead', from: 780 },
  { id: 'cacheWriteTokens', label: 'consumption.col.cacheWrite', from: 900 },
]

/** What the sessions consumed, on larger screens: the period and the measure rule the whole page. */
export function ConsumptionDesk() {
  const t = useTranslate()
  const page = useConsumptionPage()
  const { period, setPeriod, metric, metrics, setMetric, report } = page
  const silent = report && !hasConsumption(report.total)
  // The year only where the period is not within one.
  const day = (at: number, otherYear: boolean) => formatDate(at, { day: 'numeric', month: 'long', ...(otherYear ? { year: 'numeric' as const } : {}) })
  const crosses = report ? new Date(report.from).getFullYear() !== new Date(report.to).getFullYear() : false
  return (
    <SupervisionDesk current="consumption" data-consumption-page="" strip={<>
      <Segmented low label={t('consumption.period.label')} value={period} onChange={setPeriod} options={CONSUMPTION_PERIODS.map((value) => ({ value, label: t(PERIOD_LABELS[value]) }))} />
      {report && !silent ? <span className="survey-say ml-2 tabular-nums"><span className="truncate">{t('consumption.range', { from: day(report.from, crosses), to: day(report.to, crosses) })}</span></span> : null}
      {report && !report.historyReady ? (
        <Tooltip label={t('consumption.history.reading')}>
          <span role="status" tabIndex={0} className="survey-say ml-2"><LoaderCircle size={14} aria-hidden="true" className="shrink-0 text-accent motion-safe:animate-spin" /><span className="truncate">{t('consumption.history.short')}</span></span>
        </Tooltip>
      ) : null}
      <StripSpace />
      <span aria-hidden="true" className="desk-strip-say">{t('consumption.metric.label')}</span>
      <Segmented low label={t('consumption.metric.label')} value={metric} onChange={setMetric} options={metrics.map(value => ({ value, label: t(`consumption.metric.${value}`) }))} />
    </>}>
      <ConsumptionReading page={page} />
    </SupervisionDesk>
  )
}

/** Under the strip: the report once it is read. */
export function ConsumptionReading({ page }: { page: ReturnType<typeof useConsumptionPage> }) {
  const t = useTranslate()
  const { metric, query, report } = page
  const silent = report && !hasConsumption(report.total)
  return (
    <PageState query={query} bones={<SurveyBones rows={6} />} failed={t('consumption.loadFailed')} icon={<ChartColumn size={22} />}
      empty={silent && !report.unreported?.length ? { title: t('consumption.empty'), text: t('consumption.emptyHint') } : null}>
      {report ? <div className="survey-page consumption-viz">
        {/* Agents that report nothing did work: they are named, without a page of zeros over them. */}
        {silent ? null : <>
          <Figures report={report} credits={metric === 'credits'} unpriced={page.unpriced.map((row) => row.model || t('consumption.model.unknown'))} lang={locale()} />
          <ConsumptionBars series={report.series} bucket={report.bucket} metric={metric} />
        </>}
        <Shares page={page} report={report} silent={Boolean(silent)} />
      </div> : null}
    </PageState>
  )
}

function Figures({ report, credits, unpriced, lang }: { report: ConsumptionReport; credits: boolean; unpriced: string[]; lang: ReturnType<typeof locale> }) {
  const t = useTranslate()
  const { total, sessions } = report
  const tokens = totalTokens(total)
  const [cost, unit] = splitUnit(formatUsd(total.costUsd, lang))
  return (
    <div className="survey-figures">
      {credits && total.aiCredits !== undefined ? (
        <SurveyFigure icon={<Coins size={16} aria-hidden="true" />} label={t('consumption.tile.credits')}
          value={formatCredits(total.aiCredits, lang)} foot={t('consumption.tile.credits.detail')} hint={t('consumption.credits.hint')} />
      ) : <SurveyFigure icon={<Coins size={16} aria-hidden="true" />} label={t('consumption.tile.cost')} value={cost} unit={unit}
        hint={unpriced.length > 0 ? t('consumption.unpriced', { models: unpriced.join(', ') }) : undefined}
        foot={<span className="truncate">{unpriced.length === 0 ? t('consumption.tile.cost.detail') : unpriced.length === 1 ? t('consumption.tile.cost.without', { model: unpriced[0]! }) : t('consumption.tile.cost.withoutMany', { count: unpriced.length })}</span>} />}
      <SurveyFigure icon={<Layers size={16} aria-hidden="true" />} label={t('consumption.tile.tokens')} value={formatCompactCount(tokens, lang)}
        foot={<span className="truncate">{t('consumption.tile.tokens.detail', { percent: Math.round((total.cacheReadTokens / Math.max(1, tokens)) * 100) })}</span>} />
      <SurveyFigure icon={<PenLine size={16} aria-hidden="true" />} label={t('consumption.tile.output')} value={formatCompactCount(total.outputTokens, lang)}
        foot={<span className="truncate">{t('consumption.tile.output.detail', { input: formatCompactCount(total.inputTokens, lang) })}</span>} />
      <SurveyFigure icon={<MessageSquare size={16} aria-hidden="true" />} label={t('consumption.tile.sessions')} value={formatCount(sessions, lang)}
        foot={sessions ? <span className="truncate">{t('consumption.tile.sessions.detail', { cost: formatUsd(total.costUsd / sessions, lang) })}</span> : null} />
    </div>
  )
}

/** « 150,37 $US »: the figure, and its unit in the small letters of one, where the language writes it after. */
function splitUnit(amount: string): [string, string | undefined] {
  const parts = /^(.*\d)\s(\D+)$/.exec(amount)
  return parts ? [parts[1]!, parts[2]] : [amount, undefined]
}

function Shares({ page, report, silent }: { page: ReturnType<typeof useConsumptionPage>; report: ConsumptionReport; silent: boolean }) {
  const t = useTranslate()
  const lang = locale()
  const { metric, breakdowns, setBreakdown, refresh, prices } = page
  const breakdown = silent ? 'agents' : page.breakdown
  const { data: projects = [] } = useProjects()
  const { data: user } = useCurrentUser()
  const [sort, setSort] = useState<TableSort<Column>>({ by: 'part', up: false })
  const [method, setMethod] = useState(false)
  const rows = shareRows(breakdownRows(report, breakdown), metric, sort.by as BreakdownSort, sort.up)
  const free = unpricedOf(report)

  const columns: TableColumn<Row, Column>[] = [
    { id: 'icon', label: t('desk.table.kind'), silent: true, width: breakdown === 'agents' ? '2rem' : '1rem', cell: (row) => <RowMark row={row} breakdown={breakdown} project={projects.find((project) => project.id === row.projectId)} /> },
    { id: 'name', label: t(BREAKDOWN_LABELS[breakdown]), width: 'minmax(0, 1.4fr)', cell: (row) => <RowName row={row} breakdown={breakdown} projects={projects} rate={(value) => formatUsd(value, lang, { trim: true })} /> },
    {
      id: 'part', label: t('consumption.col.part'), width: 'minmax(8.125rem, 1.2fr)', sorts: true, figures: true,
      cell: (row) => (row.amount === null ? <span className="truncate text-ink-faint">{t('acp.consumption.notReported')}</span> : (
        <span className="consumption-part">
          <span aria-hidden="true"><i style={{ width: `${row.bar * 100}%`, background: breakdown === 'agents' && row.agent ? `var(--series-${seriesOf(row.agent)})` : 'var(--sg-accent)' }} /></span>
          {row.share > 0 ? <span>{sharePercent(row.share, lang)}</span> : <span />}
        </span>
      )),
    },
    ...AMOUNTS.map((amount): TableColumn<Row, Column> => ({
      id: amount.id, label: t(amount.label), width: 'minmax(6.75rem, 0.5fr)', sorts: true, align: 'end', figures: true, from: amount.from,
      cell: (row) => (row.amount ? formatCompactCount(row.amount[amount.id], lang) : null),
    })),
    {
      id: 'costUsd', label: t(metric === 'credits' ? 'consumption.metric.credits' : 'consumption.col.cost'), width: 'minmax(5.5rem, 0.5fr)', sorts: true, align: 'end', figures: true,
      cell: (row) => (!row.amount ? null : metric === 'credits'
        ? row.amount.aiCredits === undefined ? <span className="text-ink-faint">—</span> : <b className="text-13 font-medium text-ink">{formatCredits(row.amount.aiCredits, lang)}</b>
        : free(row, row.amount)
        ? <Tooltip label={t('consumption.model.unpricedHint')}><span className="text-ink-faint">{t('consumption.noPrice')}</span></Tooltip>
        : <b className="text-13 font-medium text-ink">{formatUsd(row.amount.costUsd, lang)}</b>),
    },
  ]

  return (
    <SurveyCard data-consumption-breakdown={breakdown} aria-label={t('consumption.by.label')}
      head={<>
        {silent ? <h2>{t('consumption.by.agents')}</h2> : <Segmented low label={t('consumption.by.label')} value={breakdown} onChange={setBreakdown} options={breakdowns.map((value) => ({ value, label: t(BREAKDOWN_LABELS[value]) }))} />}
        {breakdown === 'conversations' || breakdown === 'models' ? <span className="ml-auto truncate pr-1 text-xs text-ink-faint">{breakdown === 'models' ? t('consumption.model.perMillion') : t('consumption.conversations.hint', { count: report.conversations.length })}</span> : null}
      </>}
      under={prices ? <Prices prices={prices} error={refresh.error} onMethod={() => setMethod(true)}
        refresh={user?.isAdmin ? <Button variant="ghost" size="low" className="ml-auto" icon={<RefreshCw size={14} />} busy={refresh.isPending} onClick={() => refresh.mutate()}>{t('consumption.prices.refresh')}</Button> : null} /> : undefined}>
      <DataTable<Row, Column> label={t('consumption.by.label')} name="name" tall={breakdown === 'models' || breakdown === 'conversations'} rows={rows} rowKey={(row) => row.key} columns={columns} sort={sort} onSort={setSort}
        line={(row) => ({ to: row.to ?? undefined, data: { 'data-mute': row.amount === null ? '' : undefined } })} />
      <FormDialog open={method} onOpenChange={setMethod} title={t('consumption.method.title')} footer={null}><p className="text-sm text-ink-soft">{t('consumption.method')}</p></FormDialog>
    </SurveyCard>
  )
}

const sharePercent = (share: number, lang: string) => new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: share < 0.01 ? 1 : 0 }).format(share)

/** Whether nothing of a line has a public price: its tokens count, its cost is not zero. */
function unpricedOf(report: ConsumptionReport) {
  const unknown = report.models.filter((row) => row.price === null)
  return (row: BreakdownRow, amount: ConsumptionAmount) => row.price === null || (row.price === undefined && unknown.length > 0 && amount.costUsd === 0 && totalTokens(amount) > 0)
}

function RowMark({ row, breakdown, project }: { row: Row; breakdown: Breakdown; project: ProjectDto | undefined }) {
  if (breakdown === 'agents' && row.agent) return <><span aria-hidden="true" className="survey-swatch" style={{ background: row.amount ? `var(--series-${seriesOf(row.agent)})` : undefined }} /><AgentIcon agent={row.agent} size={16} /></>
  if (row.agent) return <AgentIcon agent={row.agent} size={16} />
  if (breakdown === 'projects') return project ? <ProjectMark project={project} size={16} /> : null
  return <UserRound size={16} aria-hidden="true" />
}

function RowName({ row, breakdown, projects, rate }: { row: Row; breakdown: Breakdown; projects: ProjectDto[]; rate: (value: number) => string }): ReactNode {
  const t = useTranslate()
  const gone = (words: string) => <TableName name={<span className="font-normal text-ink-faint">{words}</span>} detail={breakdown === 'conversations' ? projectOf(row, projects) : null} />
  switch (breakdown) {
    case 'agents': return <TableName name={<span className={row.amount ? undefined : 'text-ink-faint'}>{agentLabel(row.agent!)}</span>} />
    case 'models': return <TableName name={row.name || t('consumption.model.unknown')} detail={row.price ? t('consumption.model.ratesShort', { input: rate(row.price.input), output: rate(row.price.output) }) : t('consumption.model.unpriced')} />
    case 'projects': return row.projectId === null ? <TableName name={t('consumption.project.none')} /> : row.name === null ? gone(t('consumption.project.deleted')) : <TableName name={row.name} />
    case 'accounts': return row.name === null ? gone(t('consumption.account.deleted')) : <TableName name={row.name} />
    case 'conversations': return row.name === null ? gone(t('consumption.conversation.deleted')) : <TableName name={row.name} detail={projectOf(row, projects)} />
  }
}

const projectOf = (row: Row, projects: ProjectDto[]) => projects.find((project) => project.id === row.projectId)?.name

function Prices({ prices, error, refresh, onMethod }: { prices: ConsumptionReport['prices']; error: Error | null; refresh: ReactNode; onMethod: () => void }) {
  const t = useTranslate()
  const updated = formatDate(prices.updatedAt, { dateStyle: 'long' })
  const checked = prices.checkedAt ? formatDateTime(prices.checkedAt, { dateStyle: 'medium', timeStyle: 'short' }) : null
  const online = prices.origin === 'online'
  return <>
    <span className="min-w-0" data-consumption-prices={prices.origin}>{t(online ? 'consumption.prices.short' : 'consumption.prices.shortBundled', { date: updated })}{checked ? `, ${t('consumption.prices.shortChecked', { date: checked })}` : ''}</span>
    <InfoHint label={t('consumption.prices.about')}>{t(online ? 'consumption.prices.online' : 'consumption.prices.bundled', { date: updated })}</InfoHint>
    <Button variant="ghost" size="low" onClick={onMethod}>{t('consumption.method.title')}</Button>
    {refresh}
    {error || prices.error ? <div className="basis-full"><RowCause tone={error ? 'critical' : 'caution'} live>{error ? error.message : t(prices.error === 'invalid' ? 'consumption.prices.error.invalid' : 'consumption.prices.error.network')}</RowCause></div> : null}
  </>
}
