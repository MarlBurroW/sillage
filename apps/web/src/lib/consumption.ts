import { conversationPath, zoneDay, zoneInstant, type AgentKind, type BuiltinAgent, type ConsumptionAmount, type ConsumptionReport, type PriceCatalogStatus } from '@sillage/protocol'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from './api'
import { homeTimeZone } from './dates'
import { formatCompactCount, formatCredits, formatUsd } from './format'
import type { Locale, MessageKey } from './i18n'

export const CONSUMPTION_PERIODS = ['7d', '30d', '90d', '12m', 'all'] as const
export type ConsumptionPeriod = typeof CONSUMPTION_PERIODS[number]

export const PERIOD_LABELS: Record<ConsumptionPeriod, MessageKey> = {
  '7d': 'consumption.period.7d',
  '30d': 'consumption.period.30d',
  '90d': 'consumption.period.90d',
  '12m': 'consumption.period.12m',
  all: 'consumption.period.all',
}

const SERIES_AGENTS: readonly BuiltinAgent[] = ['codex', 'claude', 'opencode', 'grok', 'antigravity', 'copilot']

/** One per built-in CLI, and one for every agent an administrator added: colors are few, they are not. */
export type ConsumptionSeries = BuiltinAgent | 'other'

/**
 * Stacking and color order of the series. Fixed: a CLI keeps its color whichever others consumed
 * during the period (`styles/consumption.css` holds the colors, validated in this order).
 */
export const CONSUMPTION_SERIES: readonly ConsumptionSeries[] = [...SERIES_AGENTS, 'other']

export const seriesOf = (agent: AgentKind): ConsumptionSeries => SERIES_AGENTS.find((entry) => entry === agent) ?? 'other'

/** Start of the period on the reader's calendar: whole days, today included; null for everything. */
export function periodStart(period: ConsumptionPeriod, now = new Date()): number | null {
  if (period === 'all') return null
  const zone = homeTimeZone()
  const today = zoneDay(now.getTime(), zone)
  if (period !== '12m') return zoneInstant(today - (Number.parseInt(period, 10) - 1), 0, zone)
  const date = new Date(today * 86_400_000)
  return zoneInstant(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 11, 1) / 86_400_000, 0, zone)
}

const CONSUMPTION_KEY = ['consumption'] as const

export function useConsumption(period: ConsumptionPeriod, credits = false) {
  return useQuery({
    queryKey: [...CONSUMPTION_KEY, period, homeTimeZone(), ...(credits ? ['credits'] : [])],
    placeholderData: (previous, query) => query?.queryKey[1] === period && query.queryKey[2] === homeTimeZone() ? previous : undefined,
    queryFn: () => {
      const query = new URLSearchParams({ tz: homeTimeZone() })
      if (credits) query.set('rankBy', 'credits')
      const from = periodStart(period)
      if (from !== null) query.set('from', String(from))
      return api.get<ConsumptionReport>(`/api/consumption?${query}`)
    },
    staleTime: 30_000,
    // Past sessions are read in the background after an update: follow them until they are in.
    refetchInterval: (query) => (query.state.data?.historyReady === false ? 3_000 : false),
  })
}

/**
 * Today's consumption on the reader's calendar, for a glance rather than the full page: refreshed
 * each minute while shown, the day rolling over by itself at midnight.
 */
export function useTodayConsumption(enabled = true) {
  const zone = homeTimeZone()
  const today = zoneDay(Date.now(), zone)
  return useQuery({
    queryKey: [...CONSUMPTION_KEY, 'today', zone, today],
    queryFn: () => api.get<ConsumptionReport>(`/api/consumption?${new URLSearchParams({ tz: zone, from: String(zoneInstant(today, 0, zone)) })}`),
    enabled,
    refetchInterval: enabled ? 60_000 : false,
  })
}

export function useRefreshPrices() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<PriceCatalogStatus>('/api/consumption/prices/refresh'),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: CONSUMPTION_KEY }) },
  })
}

export function totalTokens(amount: ConsumptionAmount): number {
  return amount.inputTokens + amount.outputTokens + amount.cacheReadTokens + amount.cacheWriteTokens
}

/** A bucket's date as an axis or tooltip label; `date` is `YYYY-MM-DD` or `YYYY-MM`. */
export function formatBucket(date: string, locale: Locale, long = false): string {
  const [year, month, day] = date.split('-').map(Number)
  const value = new Date(year!, (month ?? 1) - 1, day ?? 1)
  return day === undefined
    ? value.toLocaleDateString(locale, { month: long ? 'long' : 'short', year: long ? 'numeric' : '2-digit' })
    : value.toLocaleDateString(locale, long ? { weekday: 'short', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'short' })
}

// ── The page ──────────────────────────────────────────────────────────────────────────────────

export type ChartMetric = 'cost' | 'tokens' | 'credits'

export function consumptionValue(amount: ConsumptionAmount, metric: ChartMetric): number {
  return metric === 'credits' ? amount.aiCredits ?? 0 : metric === 'cost' ? amount.costUsd : totalTokens(amount)
}

export function formatConsumption(value: number, metric: ChartMetric, lang: string): string {
  return metric === 'credits' ? formatCredits(value, lang) : metric === 'cost' ? formatUsd(value, lang) : formatCompactCount(value, lang)
}

export const hasConsumption = (amount: ConsumptionAmount) => totalTokens(amount) > 0 || amount.aiCredits !== undefined

export type Breakdown = 'agents' | 'models' | 'projects' | 'accounts' | 'conversations'

export const BREAKDOWN_LABELS: Record<Breakdown, MessageKey> = {
  agents: 'consumption.by.agents',
  models: 'consumption.by.models',
  projects: 'consumption.by.projects',
  accounts: 'consumption.by.accounts',
  conversations: 'consumption.by.conversations',
}

/** What the page reads and what one chose on it, for the phone and for larger screens. */
export function useConsumptionPage() {
  const [params, setParams] = useSearchParams()
  const asked = params.get('period') as ConsumptionPeriod | null
  const period = asked && CONSUMPTION_PERIODS.includes(asked) ? asked : '30d'
  const [metric, setMetric] = useState<ChartMetric>('cost')
  const [breakdown, setBreakdown] = useState<Breakdown>('agents')
  const query = useConsumption(period, metric === 'credits')
  const refresh = useRefreshPrices()
  const report = query.data
  const metrics: ChartMetric[] = report?.total.aiCredits === undefined ? ['cost', 'tokens'] : ['cost', 'tokens', 'credits']
  // One account, as on a desktop install, has nothing to compare.
  const breakdowns = (Object.keys(BREAKDOWN_LABELS) as Breakdown[]).filter((key) => key !== 'accounts' || (report?.accounts.length ?? 0) > 1)
  return {
    period,
    setPeriod: (value: ConsumptionPeriod) => setParams(value === '30d' ? {} : { period: value }, { replace: true }),
    metrics, metric: metrics.includes(metric) ? metric : 'cost' as const, setMetric,
    breakdowns, breakdown: breakdowns.includes(breakdown) ? breakdown : 'agents' as const, setBreakdown,
    query, report, refresh,
    prices: refresh.data ?? report?.prices,
    unpriced: report?.models.filter((row) => row.price === null) ?? [],
  }
}

/** Axis ceiling on a round number, so the two gridlines read without arithmetic. */
export function niceCeiling(max: number): number {
  if (max <= 0) return 0
  const magnitude = 10 ** Math.floor(Math.log10(max))
  return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((step) => step * magnitude).find((step) => step >= max) ?? 10 * magnitude
}

/** The stacks of the chart, bucket by bucket, and what each series adds up to. */
export function chartOf(series: ConsumptionReport['series'], metric: ChartMetric) {
  const buckets = series.map((entry) => {
    const parts = CONSUMPTION_SERIES.flatMap((key) => {
      const value = entry.agents.filter((amount) => seriesOf(amount.agent) === key).reduce((sum, amount) => sum + consumptionValue(amount, metric), 0)
      return value > 0 ? [{ series: key, value }] : []
    })
    return { date: entry.date, parts, total: parts.reduce((sum, part) => sum + part.value, 0) }
  })
  const totals = CONSUMPTION_SERIES.flatMap((key) => {
    const value = buckets.reduce((sum, bucket) => sum + (bucket.parts.find((part) => part.series === key)?.value ?? 0), 0)
    return value > 0 ? [{ series: key, value }] : []
  })
  return { buckets, totals, ceiling: niceCeiling(Math.max(0, ...buckets.map((bucket) => bucket.total))) }
}

/** One line of a breakdown, before anyone draws it. */
export interface BreakdownRow {
  key: string
  /** Its CLI, where a line has one. */
  agent: AgentKind | null
  /** `null` for what is gone. */
  name: string | null
  to: string | null
  /** Null when the agent does not report what it consumes, which is not zero. */
  amount: ConsumptionAmount | null
  /** Of a model: `null` when no list knows it. */
  price?: { input: number; output: number } | null
  projectId?: string | null
}

export function breakdownRows(report: ConsumptionReport, breakdown: Breakdown): BreakdownRow[] {
  switch (breakdown) {
    case 'agents': return [
      ...report.agents.map((row) => ({ key: row.agent, agent: row.agent, name: row.agent, to: null, amount: row })),
      ...(report.unreported ?? []).map((agent) => ({ key: agent, agent, name: agent, to: null, amount: null })),
    ]
    case 'models': return report.models.map((row) => ({ key: `${row.agent}:${row.model}`, agent: row.agent, name: row.model, to: null, amount: row, price: row.price }))
    case 'projects': return report.projects.map((row) => ({ key: row.projectId ?? '', agent: null, name: row.name, to: row.projectId !== null && row.name !== null ? `/p/${row.projectId}` : null, amount: row, projectId: row.projectId }))
    case 'accounts': return report.accounts.map((row) => ({ key: row.userId, agent: null, name: row.name, to: null, amount: row }))
    case 'conversations': return report.conversations.map((row) => ({
      key: row.conversationId, agent: row.agent, name: row.title, amount: row, projectId: row.projectId,
      to: row.title === null ? null : conversationPath({ id: row.conversationId, projectId: row.projectId }),
    }))
  }
}

export type BreakdownSort = 'part' | 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens' | 'costUsd'

/** Sorted, each with its share of the whole; what reports nothing always comes last. */
export function shareRows(rows: readonly BreakdownRow[], metric: ChartMetric, by: BreakdownSort, up: boolean) {
  const size = (row: BreakdownRow) => row.amount ? consumptionValue(row.amount, metric) : 0
  const missing = (row: BreakdownRow) => row.amount === null || (metric === 'credits' && row.amount.aiCredits === undefined)
  const total = rows.reduce((sum, row) => sum + size(row), 0)
  const most = Math.max(0, ...rows.map(size))
  const value = (row: BreakdownRow) => (by === 'part' || (by === 'costUsd' && metric === 'credits') ? size(row) : row.amount?.[by] ?? 0)
  return rows
    .map((row) => ({ ...row, share: total > 0 ? size(row) / total : 0, bar: most > 0 ? size(row) / most : 0 }))
    .sort((a, b) => Number(missing(a)) - Number(missing(b)) || (value(a) - value(b)) * (up ? 1 : -1))
}
