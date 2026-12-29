import { ChartColumn, HardDrive, MemoryStick } from 'lucide-react'
import type { ReactNode } from 'react'
import type { AgentKind, ConsumptionReport, QuotaSubject, ResourcesDto, StatusBarFormat, UsageWindow } from '@sillage/protocol'
import { AgentIcon } from '../AgentIcon'
import { cx } from '../ui'
import { agentLabel } from '../../lib/agent-identities'
import { totalTokens, useTodayConsumption } from '../../lib/consumption'
import { formatBytes, formatCompactCount, formatUsd } from '../../lib/format'
import { useLocale, useTranslate } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { useQuotas } from '../../lib/quotas'
import { useResourcesGlance } from '../../lib/resources'
import { shortWindowLabel } from '../../lib/usage'
import { useMediaQuery, usePhoneLayout } from '../../lib/viewport'
import type { WallIndicator } from '../../lib/wall-indicators'
import { readAge, untilReset } from '../chat/UsageBar'
import { ListGauge, Proportion, type PieceContext, type StatusPiece } from '../chat/status-bar/pieces'

/** Where an indicator leads: an account's usage panel, or the page that tells the whole story. */
export type IndicatorPlace =
  | { kind: 'usage'; agent: AgentKind; account: string | null; label: string | null }
  | { kind: 'page'; to: '/consumption' | '/resources' }

/** One figure of an indicator, as the band of larger screens draws it. */
export interface IndicatorGauge {
  id: string
  /** Which window of the quota it is. */
  label?: string
  ratio: number
  /** Said instead of the share, in figures. */
  text?: string
  format: StatusBarFormat
  /** Its window started over since it was read: the real use is lower. */
  outdated?: boolean
}

/** A piece of the band. `node` is what a phone's line holds; larger screens draw the parts themselves, and choose among them where there is no room for all. */
export interface IndicatorPiece extends StatusPiece<IndicatorPlace> {
  /** At 14 px. */
  icon: ReactNode
  label: string
  /** The busiest first. */
  gauges?: IndicatorGauge[]
  /** Said in words: a quota without figures says why, a day what it cost. */
  words?: ReactNode
  /** The figure a day is about. */
  figure?: string
  /** How used the quota is, 0 without a figure: the least used leave a narrow band first. */
  peak?: number
}

/** What the band knows at this moment; null while a source has not answered yet. */
export interface IndicatorData {
  quotas: QuotaSubject[] | null
  today: ConsumptionReport | null
  resources: ResourcesDto | null
}

type Measured = UsageWindow & { utilization: number }

/** The account's own name, or the CLI's for its login: the icon beside it already says which CLI. */
function subjectLabel(subject: QuotaSubject): string {
  return subject.label ?? agentLabel(subject.agent)
}

/** In the full list, which has no icons: the CLI alone is its login, an account adds its name. */
function subjectName(subject: QuotaSubject): string {
  return subject.label ? `${agentLabel(subject.agent)} · ${subject.label}` : agentLabel(subject.agent)
}

/** Heads the tooltip, saying in words which login it is. */
function subjectTitle(subject: QuotaSubject, t: PieceContext['t']): string {
  return `${agentLabel(subject.agent)} · ${subject.label ?? t('composer.account.cli')}`
}

/** Every line of a quota's hover detail: one per window, then where the figure comes from. */
function quotaDetail(subject: QuotaSubject, windows: Measured[], { t, now }: PieceContext): string {
  const lines: string[] = []
  for (const window of windows) {
    const reset = untilReset(window.resetsAt, now)
    const line = [t('statusBar.quota.detail', { window: shortWindowLabel(window), percent: Math.round(window.utilization * 100) }),
      reset ? t('statusBar.quota.reset', { reset }) : null].filter(Boolean).join(' · ')
    lines.push(window.resetsAt !== null && window.resetsAt < now ? `${line} · ${t('wall.quota.resetSince')}` : line)
  }
  if (subject.updatedAt !== null) {
    lines.push(subject.source === 'session'
      ? t('wall.quota.fromSession', { age: readAge(subject.updatedAt) })
      : t('usage.readAt', { age: readAge(subject.updatedAt) }))
  }
  return lines.join('\n')
}

const NO_FIGURE = '—'

/** Whether a piece has something to tell: a narrow band has no room for the ones still waiting for their figure. */
export const hasFigure = (piece: StatusPiece<IndicatorPlace>) => piece.value !== NO_FIGURE

/** A quota without figures: still a place to read it, saying why it is empty. */
function emptyQuota(subject: QuotaSubject, t: PieceContext['t']): IndicatorPiece {
  const label = subjectLabel(subject)
  const reason = subject.usage?.limitsUnread
    ? t('usage.limitsUnread')
    : subject.failedAt !== null
      ? t('wall.quota.failed', { age: readAge(subject.failedAt) })
      : subject.readCost === 'turn' ? t('wall.quota.unknownTurn') : t('wall.quota.reading')
  return {
    id: `quota:${subject.agent}:${subject.account ?? ''}`,
    node: (
      <span className="flex items-center gap-1.5" data-wall-quota={`${subject.agent}:${subject.account ?? ''}`}>
        <AgentIcon agent={subject.agent} size={12} />
        <span className="text-ink-soft">{label}</span>
        <span className="tabular-nums">{NO_FIGURE}</span>
      </span>
    ),
    name: subjectName(subject),
    title: subjectTitle(subject, t),
    value: NO_FIGURE,
    detail: reason,
    icon: <AgentIcon agent={subject.agent} size={14} />,
    label,
    words: t(subject.usage?.limitsUnread ? 'wall.quota.short.unread' : subject.failedAt !== null ? 'wall.quota.short.failed' : subject.readCost === 'turn' ? 'wall.quota.short.unread' : 'wall.quota.reading'),
    peak: 0,
    opens: { kind: 'usage', agent: subject.agent, account: subject.account, label: subject.label },
  }
}

function quotaPiece(subject: QuotaSubject, item: WallIndicator, context: PieceContext): IndicatorPiece | null {
  const usage = subject.usage
  // A login billed by the token (an API key) has no plan to watch: nothing to say about it.
  if (usage && !usage.limitsAvailable && !usage.limitsUnread) return null
  const windows = (usage?.windows ?? [])
    .filter((window): window is Measured => window.utilization !== null)
    .sort((a, b) => b.utilization - a.utilization)
  if (windows.length === 0) return emptyQuota(subject, context.t)

  const { compact, now } = context
  const shown = item.windows === 'all' ? windows : windows.slice(0, 1)
  const busiest = windows[0]!
  const outdated = (window: Measured) => window.resetsAt !== null && window.resetsAt < now
  return {
    id: `quota:${subject.agent}:${subject.account ?? ''}`,
    node: (
      <span className="flex items-center gap-1.5" data-wall-quota={`${subject.agent}:${subject.account ?? ''}`}>
        <AgentIcon agent={subject.agent} size={12} />
        <span className="text-ink-soft">{subjectLabel(subject)}</span>
        {shown.map((window) => (
          // A window that started over since the figure shows faded: its real use is lower.
          <span key={window.id} className={cx('flex', outdated(window) && 'opacity-50')}>
            <Proportion ratio={window.utilization} label={shortWindowLabel(window)} format={item.format ?? 'bar'} compact={compact} />
          </span>
        ))}
      </span>
    ),
    name: subjectName(subject),
    title: subjectTitle(subject, context.t),
    value: (
      <span className="flex items-center gap-2">
        <span className="text-ink-faint">{shortWindowLabel(busiest)}</span>
        <ListGauge ratio={busiest.utilization} />
      </span>
    ),
    detail: quotaDetail(subject, windows, context),
    icon: <AgentIcon agent={subject.agent} size={14} />,
    label: subjectLabel(subject),
    gauges: shown.map((window) => ({ id: window.id, label: shortWindowLabel(window), ratio: window.utilization, format: item.format ?? 'bar', outdated: outdated(window) })),
    peak: busiest.utilization,
    opens: { kind: 'usage', agent: subject.agent, account: subject.account, label: subject.label },
  }
}

/** The pieces an indicator shows now; none while its source has nothing to say. */
export function indicatorPieces(item: WallIndicator, data: IndicatorData, context: PieceContext): IndicatorPiece[] {
  if (!item.on) return []
  const { t, locale, compact, phone } = context

  switch (item.key) {
    case 'quota':
      return (data.quotas ?? []).flatMap((subject) => quotaPiece(subject, item, context) ?? [])
    case 'today': {
      if (!data.today) return []
      const { total, sessions, unreported = [] } = data.today
      // Agents that report no tokens did work: they are named, and alone they leave no figure to show.
      const counted = totalTokens(total) > 0 || unreported.length === 0
      const notReported = t('acp.consumption.notReported')
      const tokens = t(phone ? 'usage.tokens.total' : 'usage.tokens.full', { count: formatCompactCount(totalTokens(total), locale) })
      const cost = formatUsd(total.costUsd, locale)
      const name = t('wall.indicator.today.name')
      return [{
        id: 'today',
        node: (
          <span className="flex items-center gap-1.5" data-wall-indicator="today">
            <ChartColumn size={12} aria-hidden />
            {compact ? null : <span className="text-ink-soft">{name}</span>}
            {counted ? <>
              <span className="tabular-nums">{tokens}</span>
              <span className="tabular-nums text-ink-faint">{cost}</span>
            </> : <span className="text-ink-faint">{notReported}</span>}
          </span>
        ),
        name,
        value: counted ? <span className="tabular-nums">{tokens} · {cost}</span> : notReported,
        detail: [
          counted ? t('wall.today.detail', { sessions, cost }) : null,
          unreported.length > 0 ? `${unreported.map(agentLabel).join(', ')} · ${notReported}` : null,
        ].filter(Boolean).join('\n'),
        icon: <ChartColumn size={14} aria-hidden />,
        label: name,
        figure: counted ? t('wall.today.tokens', { count: formatCompactCount(totalTokens(total), locale) }) : undefined,
        words: counted ? cost : notReported,
        opens: { kind: 'page', to: '/consumption' },
      }]
    }
    case 'memory': {
      const memory = data.resources?.memory
      if (!memory || memory.total <= 0) return []
      const ratio = memory.used / memory.total
      const name = t('resources.memory.title')
      return [{
        id: 'memory',
        node: (
          <span className="flex items-center gap-1.5" data-wall-indicator="memory">
            <MemoryStick size={12} aria-hidden />
            <Proportion ratio={ratio} label={compact ? undefined : name} text={`${formatBytes(memory.used)} / ${formatBytes(memory.total)}`} format={item.format ?? 'ring'} compact={compact} />
          </span>
        ),
        name,
        value: <ListGauge ratio={ratio} />,
        detail: `${formatBytes(memory.used)} ${t('resources.memory.sub', { total: formatBytes(memory.total), available: formatBytes(memory.total - memory.used) })}`,
        icon: <MemoryStick size={14} aria-hidden />,
        label: name,
        gauges: [{ id: 'memory', ratio, text: `${formatBytes(memory.used)} / ${formatBytes(memory.total)}`, format: item.format ?? 'ring' }],
        opens: { kind: 'page', to: '/resources' },
      }]
    }
    case 'disk': {
      const disk = data.resources?.disk
      if (!disk || disk.total <= 0) return []
      const ratio = (disk.total - disk.free) / disk.total
      const name = t('wall.indicator.disk.name')
      return [{
        id: 'disk',
        node: (
          <span className="flex items-center gap-1.5" data-wall-indicator="disk">
            <HardDrive size={12} aria-hidden />
            <Proportion ratio={ratio} label={compact ? undefined : name} text={t('resources.disk.free', { free: formatBytes(disk.free) })} format={item.format ?? 'ring'} compact={compact} />
          </span>
        ),
        name,
        value: <ListGauge ratio={ratio} />,
        detail: `${t('resources.disk.title', { mount: disk.mount })} · ${t('resources.disk.free', { free: formatBytes(disk.free) })}`,
        icon: <HardDrive size={14} aria-hidden />,
        label: name,
        gauges: [{ id: 'disk', ratio, text: t('resources.disk.free', { free: formatBytes(disk.free) }), format: item.format ?? 'ring' }],
        opens: { kind: 'page', to: '/resources' },
      }]
    }
  }
}

/**
 * The pieces of a band with these items, from live sources. Each source is only asked while one of
 * its indicators is on; the settings preview shares the band's sources rather than asking twice.
 */
export function useIndicatorPieces(items: WallIndicator[]): IndicatorPiece[] {
  const t = useTranslate()
  const locale = useLocale()
  const compact = useMediaQuery('(max-width: 639px)')
  const phone = usePhoneLayout()
  const on = (key: WallIndicator['key']) => items.some((item) => item.key === key && item.on)
  const quotas = useQuotas(on('quota'))
  const today = useTodayConsumption(on('today'))
  const resources = useResourcesGlance(on('memory') || on('disk'))
  // Resets and ages move with time even when no figure does.
  const now = useNow(60_000)
  const data = { quotas: quotas.data?.subjects ?? null, today: today.data ?? null, resources: resources.data ?? null }
  return items.flatMap((item) => indicatorPieces(item, data, { compact, phone, t, locale, now }))
}
