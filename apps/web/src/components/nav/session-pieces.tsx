import { agentConfigSchema, effortOf, type ConversationDto, type ConversationMetrics, type WorktreeStatusDto } from '@sillage/protocol'
import { ArrowDown, ArrowRightLeft, ArrowUp, CalendarDays, CircleCheck, CircleX, Clock, GitFork, GitMerge, GitPullRequest, KeyRound, TriangleAlert, Zap } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { agentLabel } from '../../lib/agent-identities'
import { formatCompactCount, formatUsd } from '../../lib/format'
import { useAllConversations } from '../../lib/conversations'
import { formatShortDate } from '../../lib/dates'
import { EFFORT_KEYS } from '../../lib/effort-labels'
import { useLocale, useTranslate } from '../../lib/i18n'
import type { SessionRowField } from '../../lib/session-rows'
import { useSessionAccountName } from '../../lib/account-name'
import { CRITICAL_RATIO, WARN_RATIO } from '../chat/ContextMeter'
import { readContext } from '../../lib/context-usage'

/**
 * What can be said of a session in a few words, one piece per field asked for: its Git figures,
 * where it sits in the work, what runs it and what it used. A field without a value has no piece.
 * The session list and the Activity wall's cards each lay them out their own way.
 */
export function useSessionPieces(conversation: ConversationDto, metrics: ConversationMetrics, tree: WorktreeStatusDto | null, fields: ReadonlySet<SessionRowField>): Map<SessionRowField, ReactNode> {
  const t = useTranslate()
  const has = (field: SessionRowField) => fields.has(field)
  const account = useSessionAccountName(conversation, has('account'))
  const related = conversation.handoffFromId ?? conversation.forkedFromId
  const { data: all } = useAllConversations(has('origin') && related !== null)
  const source = related ? all?.find((entry) => entry.id === related) : undefined
  // Rows render on every status push: parse the configuration only when it changes.
  const wantsEffort = has('effort')
  const effort = useMemo(() => (wantsEffort ? configEffort(conversation.config) : null), [conversation.config, wantsEffort])
  const pieces = useMetricPieces(conversation.createdAt, metrics, fields)

  if (has('gitStats') && tree) {
    const files = tree.modified + tree.untracked
    const counts = [
      tree.ahead > 0 ? <span key="ahead" className="sidebar-session-item" aria-label={t(tree.ahead > 1 ? 'sessionRows.ahead.many' : 'sessionRows.ahead.one', { count: tree.ahead })}><ArrowUp size={11} className="roomy:size-3" aria-hidden />{tree.ahead}</span> : null,
      tree.behind > 0 ? <span key="behind" className="sidebar-session-item" aria-label={t(tree.behind > 1 ? 'sessionRows.behind.many' : 'sessionRows.behind.one', { count: tree.behind })}><ArrowDown size={11} className="roomy:size-3" aria-hidden />{tree.behind}</span> : null,
      files > 0 ? <span key="files" className="sidebar-session-item">{t(files > 1 ? 'sessionRows.files.many' : 'sessionRows.files.one', { count: files })}</span> : null,
      tree.conflicts ? <span key="conflict" className="sidebar-session-item" data-tone="critical"><TriangleAlert size={11} className="roomy:size-3" aria-hidden />{t('sessionRows.conflict')}</span> : null,
    ].filter(Boolean)
    if (counts.length) pieces.set('gitStats', <span className="sidebar-session-item sidebar-session-counts">{counts}</span>)
  }
  if (has('pr') && tree?.pullRequest) {
    const pull = tree.pullRequest
    const merged = pull.state === 'merged'
    const checks = merged || !pull.checks ? null : CHECKS[pull.checks]
    pieces.set('pr',
      <span className="sidebar-session-item" data-tone={merged ? 'positive' : undefined} aria-label={t('sessionRows.pr', { number: pull.number })}>
        {merged ? <GitMerge size={11} className="roomy:size-3" aria-hidden /> : <GitPullRequest size={11} className="roomy:size-3" aria-hidden />}#{pull.number}
        {pull.state === 'open' ? null : <span className="sidebar-session-since">{t(`sessionRows.pr.${pull.state}`)}</span>}
        {checks ? <span className="sidebar-session-item" data-tone={checks.tone} aria-label={t(checks.label)}><checks.Icon size={11} className="roomy:size-3" aria-hidden /></span> : null}
      </span>,
    )
  }

  if (has('cardTitle') && conversation.card) {
    pieces.set('cardTitle', <span className="sidebar-session-item sidebar-session-grow"><span className="sidebar-session-card">#{conversation.card.number}</span><span>{conversation.card.title}</span></span>)
  }
  if (has('origin')) {
    const origin = conversation.origin ? { Icon: Zap, text: t('shell.conversation.origin', { label: conversation.origin.label }) }
      : conversation.handoffFromId ? { Icon: ArrowRightLeft, text: source ? t('sessionRows.origin.handoff', { agent: agentLabel(source.agent) }) : t('sessionRows.origin.handoffElsewhere') }
        : conversation.forkedFromId ? { Icon: GitFork, text: source ? t('sessionRows.origin.fork', { title: source.title }) : t('sessionRows.origin.forkElsewhere') }
          : null
    if (origin) pieces.set('origin', <span className="sidebar-session-item sidebar-session-grow"><origin.Icon size={11} className="roomy:size-3" aria-hidden /><span>{origin.text}</span></span>)
  }
  if (has('owner') && !conversation.isOwner && conversation.ownerName) {
    pieces.set('owner', <span className="sidebar-session-item" aria-label={t('sessionRows.owner', { name: conversation.ownerName })}><span className="sidebar-session-owner" aria-hidden>{initials(conversation.ownerName)}</span>{conversation.ownerName}</span>)
  }
  if (effort) pieces.set('effort', <span className="sidebar-session-item">{t('sessionRows.effort', { level: EFFORT_KEYS[effort] ? t(EFFORT_KEYS[effort]!) : effort })}</span>)
  if (has('account') && account) pieces.set('account', <span className="sidebar-session-item sidebar-session-grow"><KeyRound size={11} className="roomy:size-3" aria-hidden /><span>{account}</span></span>)

  return pieces
}


type Summary = Pick<ConversationMetrics, 'turnCount' | 'costUsd' | 'tokens' | 'model' | 'context'>

/** The same units and thresholds on every machine. No local id lookup for a remote session. */
export function useMetricPieces(createdAt: number, metrics: Summary | undefined, fields: ReadonlySet<SessionRowField>) {
  const t = useTranslate()
  const locale = useLocale()
  const pieces = new Map<SessionRowField, ReactNode>()
  const has = (field: SessionRowField) => fields.has(field)
  if (has('created')) {
    pieces.set('created', <span className="sidebar-session-item"><CalendarDays size={11} className="roomy:size-3" aria-hidden />{t('sessionRows.created', { date: formatShortDate(createdAt) })}</span>)
  }

  if (!metrics) return pieces
  if (has('cost') && metrics.costUsd !== null) pieces.set('cost', <span className="sidebar-session-item" aria-label={t('sessionRows.cost', { cost: formatUsd(metrics.costUsd, locale) })}>{formatUsd(metrics.costUsd, locale)}</span>)
  const context = has('context') ? readContext(metrics.context) : null
  if (context) {
    // Same reading as the composer's gauge: the percentage counts up to compaction when known.
    const { ratio, fill, mark } = context
    const tone = ratio >= CRITICAL_RATIO ? 'critical' : ratio >= WARN_RATIO ? 'caution' : undefined
    const percent = Math.round(ratio * 100)
    pieces.set('context',
      <span className="sidebar-session-item" data-tone={tone} aria-label={t(mark === null ? 'sessionRows.context' : 'sessionRows.context.compact', { percent })}>
        <span className="sidebar-session-gauge" data-tone={tone} aria-hidden>
          <span style={{ width: `${Math.round(fill * 100)}%` }} />
          {mark === null ? null : <i style={{ left: `${mark * 100}%` }} />}
        </span>{percent} %
      </span>,
    )
  }
  if (has('turns')) pieces.set('turns', <span className="sidebar-session-item">{t(metrics.turnCount > 1 ? 'sessionRows.turns.many' : 'sessionRows.turns.one', { count: metrics.turnCount })}</span>)
  if (has('tokens') && metrics.tokens !== null) pieces.set('tokens', <span className="sidebar-session-item">{t('sessionRows.tokens', { count: formatCompactCount(metrics.tokens, locale) })}</span>)
  if (has('model') && metrics.model) pieces.set('model', <span className="sidebar-session-item sidebar-session-grow"><code>{metrics.model}</code></span>)
  return pieces
}

const CHECKS = {
  success: { Icon: CircleCheck, tone: 'positive', label: 'sessionRows.checks.success' },
  failure: { Icon: CircleX, tone: 'critical', label: 'sessionRows.checks.failure' },
  pending: { Icon: Clock, tone: 'caution', label: 'sessionRows.checks.pending' },
} as const

/** The effort a conversation runs at, as its CLI names it; null for the CLI's own default. */
function configEffort(config: unknown): string | null {
  const parsed = agentConfigSchema.safeParse(config)
  return parsed.success ? effortOf(parsed.data) || null : null
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join('')
}
