import type { AgentKind, ConsumptionAmount, ConsumptionReport } from '@sillage/protocol'
import { conversationPath } from '@sillage/protocol'
import { ChartColumn, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AgentIcon } from '../components/AgentIcon'
import { ConsumptionChart, Swatch } from '../components/consumption/ConsumptionChart'
import { ConsumptionDesk } from '../components/consumption/ConsumptionDesk'
import { SupervisionPage } from '../components/supervision/SupervisionPage'
import { Banner, Button, Card, EmptyState, Segmented, Tabs, TabStrip, cx } from '../components/ui'
import { agentLabel } from '../lib/agent-identities'
import { BREAKDOWN_LABELS, CONSUMPTION_PERIODS, PERIOD_LABELS, consumptionValue, hasConsumption, seriesOf, totalTokens, useConsumptionPage, type Breakdown, type ChartMetric } from '../lib/consumption'
import { formatCompactCount, formatCount, formatCredits, formatUsd } from '../lib/format'
import { formatDate, formatDateTime } from '../lib/dates'
import { locale, useTranslate } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'
import { usePhoneLayout } from '../lib/viewport'
import '../styles/consumption.css'

/**
 * What the instance consumes and what it would cost at public API prices. A tool page like
 * Services: it keeps the full width and its own controls, a period above everything and one
 * breakdown at a time below the chart.
 */
export function ConsumptionPage() {
  return usePhoneLayout() ? <PhoneConsumption /> : <ConsumptionDesk />
}

function PhoneConsumption() {
  const t = useTranslate()
  const lang = locale()
  const { data: user } = useCurrentUser()
  const { period, setPeriod, metric, metrics, setMetric, breakdowns, breakdown: current, setBreakdown, query, report, refresh, prices, unpriced } = useConsumptionPage()

  const source = prices ? <>
    {t(prices.origin === 'bundled' ? 'consumption.prices.bundled' : 'consumption.prices.online', { date: formatDate(prices.updatedAt, { dateStyle: 'long' }) })}
    {prices.checkedAt ? ` ${t('consumption.prices.checked', { date: formatDateTime(prices.checkedAt, { dateStyle: 'medium', timeStyle: 'short' }) })}` : ''}
  </> : null
  const refreshPrices = user?.isAdmin ? (
    <Button variant="ghost" size="sm" icon={<RefreshCw size={14} />} busy={refresh.isPending} onClick={() => refresh.mutate()}>{t('consumption.prices.refresh')}</Button>
  ) : null

  return (
    <SupervisionPage current="consumption" data-consumption-page="" onRefresh={() => query.refetch()}
      info={{ label: t('consumption.method.title'), text: <><span className="block">{t('consumption.method')}</span>{source ? <span className="mt-2 block">{source}</span> : null}</> }}>
        <div className="mx-auto flex max-w-5xl flex-col gap-6 phone:gap-4">
          <TabStrip look="chips" label={t('consumption.period.label')} className="-mx-3 px-3" value={period} onChange={setPeriod} items={CONSUMPTION_PERIODS.map((value) => ({ value, label: t(PERIOD_LABELS[value]) }))} />
          {query.error ? <Banner>{t('consumption.loadError')} {query.error.message}</Banner> : null}
          {report && !report.historyReady ? <Banner tone="info">{t('consumption.history.reading')}</Banner> : null}
          {query.isPending ? <p role="status" className="text-sm text-ink-faint">{t('consumption.loading')}</p>
            : report && !hasConsumption(report.total)
              // Agents that report nothing did work: they are named, without a page of zeros around them.
              ? report.unreported?.length ? <BreakdownTable report={report} breakdown="agents" />
                : <EmptyState icon={<ChartColumn size={22} />} title={t('consumption.empty')} description={t('consumption.emptyHint')} />
              : report ? (
                <>
                  <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    {metric === 'credits' && report.total.aiCredits !== undefined
                      ? <Tile label={t('consumption.tile.credits')} value={formatCredits(report.total.aiCredits, lang)} detail={t('consumption.tile.credits.detail')} hero />
                      : <Tile label={t('consumption.tile.cost')} value={formatUsd(report.total.costUsd, lang)} detail={t('consumption.tile.cost.detail')} hero />}
                    <Tile label={t('consumption.tile.tokens')} value={formatCompactCount(totalTokens(report.total), lang)}
                      detail={t('consumption.tile.tokens.detail', { percent: Math.round((report.total.cacheReadTokens / Math.max(1, totalTokens(report.total))) * 100) })} />
                    <Tile label={t('consumption.tile.output')} value={formatCompactCount(report.total.outputTokens, lang)} detail={t('consumption.tile.output.detail', { input: formatCompactCount(report.total.inputTokens, lang) })} />
                    <Tile label={t('consumption.tile.sessions')} value={formatCount(report.sessions, lang)}
                      detail={report.sessions ? t('consumption.tile.sessions.detail', { cost: formatUsd(report.total.costUsd / report.sessions, lang) }) : ''} />
                  </dl>

                  <Card className="p-4 md:p-5">
                    <div className="mb-4 flex flex-wrap items-center gap-3">
                      <h2 className="text-sm font-semibold">{t(report.bucket === 'month' ? 'consumption.chart.byMonth' : 'consumption.chart.byDay')}</h2>
                      <Segmented className="ml-auto" label={t('consumption.metric.label')} value={metric} onChange={setMetric}
                        options={metrics.map(value => ({ value, label: t(`consumption.metric.${value}`), text: t(`consumption.metric.${value}`) }))} />
                    </div>
                    <ConsumptionChart series={report.series} metric={metric} />
                  </Card>

                  {unpriced.length && metric !== 'credits' ? (
                    <Banner tone="info">{t('consumption.unpriced', { models: unpriced.map((row) => row.model || t('consumption.model.unknown')).join(', ') })}</Banner>
                  ) : null}

                  <Tabs label={t('consumption.by.label')} value={current} onChange={setBreakdown} tabs={breakdowns.map((value) => ({ value, label: t(BREAKDOWN_LABELS[value]) }))}>
                    <BreakdownTable report={report} breakdown={current} metric={metric} />
                  </Tabs>
                </>
              ) : null}

          {prices && (refreshPrices || prices.error) ? (
            <footer className="flex flex-col gap-2 border-t border-line pt-4 text-xs leading-relaxed text-ink-faint">
              {refreshPrices}
              {refresh.error ? <p className="sg-notice sg-notice-critical sg-notice-message">{refresh.error.message}</p> : null}
              {prices.error ? <p className="sg-notice sg-notice-caution sg-notice-message">{t(prices.error === 'invalid' ? 'consumption.prices.error.invalid' : 'consumption.prices.error.network')}</p> : null}
            </footer>
          ) : null}
        </div>
    </SupervisionPage>
  )
}

function Tile({ label, value, detail, hero }: { label: string; value: string; detail: string; hero?: boolean }) {
  return (
    <Card className="flex flex-col gap-1 p-4 phone:@container">
      <dt className="text-xs text-ink-faint">{label}</dt>
      {/* Two to a row on a phone: a cost in the thousands still fits, whatever the size of the text. */}
      <dd className={cx('text-2xl font-semibold tabular-nums phone:text-[length:min(1.5rem,15.5cqi)]', hero ? 'text-ink' : 'text-ink-soft')}>{value}</dd>
      <dd className="text-xs text-ink-faint">{detail}</dd>
    </Card>
  )
}

interface Row {
  key: string
  name: ReactNode
  /** Null when the agent does not report what it consumes, which is not zero. */
  amount: ConsumptionAmount | null
  detail?: ReactNode
  unpriced?: boolean
}

function BreakdownTable({ report, breakdown, metric = 'cost' }: { report: ConsumptionReport; breakdown: Breakdown; metric?: ChartMetric }) {
  const t = useTranslate()
  const lang = locale()
  const rate = (value: number) => formatUsd(value, lang)
  const agentName = (agent: AgentKind) => <span className="flex items-center gap-2"><Swatch series={seriesOf(agent)} /><AgentIcon agent={agent} size={15} /><span className="truncate">{agentLabel(agent)}</span></span>

  const rows: Row[] = breakdown === 'agents'
    ? [
        ...report.agents.map((row) => ({ key: row.agent, name: agentName(row.agent), amount: row })),
        ...(report.unreported ?? []).map((agent) => ({ key: agent, name: agentName(agent), amount: null, detail: t('acp.consumption.notReported') })),
      ]
    : breakdown === 'models'
      ? report.models.map((row) => ({
          amount: row,
          key: `${row.agent}:${row.model}`,
          name: <span className="flex items-center gap-2"><AgentIcon agent={row.agent} size={15} /><span className="truncate">{row.model || t('consumption.model.unknown')}</span></span>,
          detail: row.price ? t('consumption.model.rates', { input: rate(row.price.input), output: rate(row.price.output) }) : t('consumption.model.unpriced'),
          unpriced: row.price === null,
        }))
      : breakdown === 'projects'
        ? report.projects.map((row) => ({
            amount: row,
            key: row.projectId ?? '',
            name: row.projectId === null ? t('consumption.project.none')
              : row.name === null ? <span className="text-ink-faint">{t('consumption.project.deleted')}</span>
                : <Link to={`/p/${row.projectId}`} className="hover:text-accent hover:underline">{row.name}</Link>,
          }))
        : breakdown === 'accounts'
          ? report.accounts.map((row) => ({ amount: row, key: row.userId, name: row.name ?? <span className="text-ink-faint">{t('consumption.account.deleted')}</span> }))
          : report.conversations.map((row) => ({
              amount: row,
              key: row.conversationId,
              name: <span className="flex min-w-0 items-center gap-2"><AgentIcon agent={row.agent} size={15} />
                {row.title === null ? <span className="text-ink-faint">{t('consumption.conversation.deleted')}</span>
                  : <Link to={conversationPath({ id: row.conversationId, projectId: row.projectId })} className="truncate hover:text-accent hover:underline">{row.title}</Link>}
              </span>,
            }))

  const value = (row: Row) => row.amount ? consumptionValue(row.amount, metric) : 0
  if (metric === 'credits') rows.sort((a, b) => (b.amount?.aiCredits ?? -1) - (a.amount?.aiCredits ?? -1))
  const top = Math.max(0, ...rows.map(value))
  const unknown = <span className="font-normal text-ink-faint">—</span>
  const count = (value: number | undefined) => (value === undefined ? unknown : formatCompactCount(value, lang))
  const numeric = 'px-2 py-2.5 text-right tabular-nums whitespace-nowrap'
  const detail = `${numeric} hidden text-ink-soft md:table-cell`

  return (
    <div className="flex flex-col gap-2" data-consumption-breakdown={breakdown}>
      <table className="w-full table-fixed text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-faint">
            <th scope="col" className="py-2 pr-2 text-left font-normal">{t(BREAKDOWN_LABELS[breakdown])}</th>
            <th scope="col" className={`${detail} w-20 font-normal`}>{t('consumption.col.input')}</th>
            <th scope="col" className={`${detail} w-20 font-normal`}>{t('consumption.col.output')}</th>
            <th scope="col" className={`${detail} w-24 font-normal`}>{t('consumption.col.cacheRead')}</th>
            <th scope="col" className={`${detail} w-24 font-normal`}>{t('consumption.col.cacheWrite')}</th>
            <th scope="col" className={`${numeric} w-20 font-normal md:hidden`}>{t('consumption.col.tokens')}</th>
            <th scope="col" className={`${numeric} w-24 font-normal`}>{t(metric === 'credits' ? 'consumption.metric.credits' : 'consumption.col.cost')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-b border-line align-top">
              <th scope="row" className="min-w-0 py-2.5 pr-2 text-left font-normal">
                <div className="truncate text-ink">{row.name}</div>
                {row.detail ? <div className="mt-0.5 truncate text-xs text-ink-faint">{row.detail}</div> : null}
                {/* The bar follows the same measure as the chart. */}
                <div aria-hidden className="mt-1.5 h-1 rounded-full bg-accent/70" style={{ width: top > 0 && value(row) > 0 ? `max(2px, ${(value(row) / top) * 100}%)` : 0 }} />
              </th>
              <td className={detail}>{count(row.amount?.inputTokens)}</td>
              <td className={detail}>{count(row.amount?.outputTokens)}</td>
              <td className={detail}>{count(row.amount?.cacheReadTokens)}</td>
              <td className={detail}>{count(row.amount?.cacheWriteTokens)}</td>
              <td className={`${numeric} text-ink-soft md:hidden`}>{count(row.amount ? totalTokens(row.amount) : undefined)}</td>
              <td className={`${numeric} font-medium text-ink`}>{metric === 'credits'
                ? row.amount?.aiCredits === undefined ? unknown : formatCredits(row.amount.aiCredits, lang)
                : row.unpriced || !row.amount ? unknown : formatUsd(row.amount.costUsd, lang)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {breakdown === 'conversations' ? <p className="text-xs text-ink-faint">{t('consumption.conversations.hint', { count: report.conversations.length })}</p> : null}
    </div>
  )
}
