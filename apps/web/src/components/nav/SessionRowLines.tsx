import { agentConfigSchema, worktreeDisplayState, type ConversationDto, type ConversationMetrics, type WorktreeStatusDto } from '@sillage/protocol'
import { ArrowDown, ArrowRightLeft, ArrowUp, CalendarDays, CircleCheck, CircleX, Clock, GitFork, GitMerge, GitPullRequest, KeyRound, TriangleAlert, Zap } from 'lucide-react'
import { Fragment, useMemo, type ReactNode } from 'react'
import { formatCount, formatUsd } from '../../lib/consumption'
import { useAllConversations } from '../../lib/conversations'
import { compactRelativeDate } from '../../lib/dates'
import { EFFORT_KEYS } from '../../lib/effort-labels'
import { useLocale, useTranslate } from '../../lib/i18n'
import type { SessionRowField } from '../../lib/session-rows'
import { presentSignal, type Signal } from '../../lib/signals'
import { useConversationWorktree } from '../../lib/worktrees'
import { useSessionAccountName } from '../../lib/account-name'
import { AGENT_LABELS } from '../AgentIcon'
import { SignalChip } from '../chat/Signals'
import { CRITICAL_RATIO, WARN_RATIO } from '../chat/ContextMeter'
import { cx } from '../ui'
import { WorktreeStateIcon } from '../WorktreeTag'

/**
 * The lines a row shows under its title, from the fields of the reader's preset: A, what the
 * session does and its Git state; B, where it sits in the work; C, what runs it and what it used;
 * then the start of its last message. Every piece reuses the vocabulary of the session's details
 * (signal chips, worktree glyphs and colours, the context meter's thresholds), so a state reads the
 * same in the row and in its tooltip.
 */
export function SessionRowLines({ conversation, fields, signals, metrics, unread }: {
  conversation: ConversationDto
  fields: ReadonlySet<SessionRowField>
  signals: Signal[]
  metrics: ConversationMetrics
  unread: boolean
}) {
  const t = useTranslate()
  const locale = useLocale()
  const has = (field: SessionRowField) => fields.has(field)
  const tree = useConversationWorktree(conversation)
  const account = useSessionAccountName(conversation, has('account'))
  const related = conversation.handoffFromId ?? conversation.forkedFromId
  const { data: all } = useAllConversations(has('origin') && related !== null)
  const source = related ? all?.find((entry) => entry.id === related) : undefined
  // Rows render on every status push: parse the configuration only when it changes.
  const wantsEffort = has('effort')
  const effort = useMemo(() => (wantsEffort ? configEffort(conversation.config) : null), [conversation.config, wantsEffort])
  // The row's own priority (`presentSignal`), then an armed loop, which waits rather than works.
  const lead = presentSignal(signals) ?? signals.find((signal) => signal.kind === 'loop') ?? null

  // A: what the session does and since when, then its tree.
  const lineA: ReactNode[] = []
  if (has('state') || has('since')) {
    const changed = metrics.statusChangedAt ?? conversation.updatedAt
    const words = lead ? <SignalChip signal={lead} />
      : unread ? <span className="sidebar-session-item" data-tone="ink"><span className="sidebar-session-unread-dot" aria-hidden />{t('sessionRows.unread')}</span>
        : <span className="sidebar-session-item">{t('sessionRows.idle')}</span>
    const when = !has('since') ? null
      : lead?.family === 'broken' || (!lead && unread) ? t('sessionRows.ago', { time: compactRelativeDate(changed) })
        : t('sessionRows.since', { time: compactRelativeDate(changed) })
    lineA.push(<span key="state" className="sidebar-session-item">{has('state') ? words : null}{when ? <span className="sidebar-session-since">{when}</span> : null}</span>)
  }
  if (has('branch')) {
    if (tree) lineA.push(<TreeItem key="tree" tree={tree} />)
    else if (conversation.worktreeId === null && lineA.length === 0) lineA.push(<span key="tree" className="sidebar-session-item">{t('sessionRows.projectTree')}</span>)
  }
  if (has('gitStats') && tree) {
    const files = tree.modified + tree.untracked
    const counts = [
      tree.ahead > 0 ? <span key="ahead" className="sidebar-session-item" aria-label={t(tree.ahead > 1 ? 'sessionRows.ahead.many' : 'sessionRows.ahead.one', { count: tree.ahead })}><ArrowUp size={11} aria-hidden />{tree.ahead}</span> : null,
      tree.behind > 0 ? <span key="behind" className="sidebar-session-item" aria-label={t(tree.behind > 1 ? 'sessionRows.behind.many' : 'sessionRows.behind.one', { count: tree.behind })}><ArrowDown size={11} aria-hidden />{tree.behind}</span> : null,
      files > 0 ? <span key="files" className="sidebar-session-item">{t(files > 1 ? 'sessionRows.files.many' : 'sessionRows.files.one', { count: files })}</span> : null,
      tree.conflicts ? <span key="conflict" className="sidebar-session-item" data-tone="critical"><TriangleAlert size={11} aria-hidden />{t('sessionRows.conflict')}</span> : null,
    ].filter(Boolean)
    if (counts.length) lineA.push(<span key="counts" className="sidebar-session-item sidebar-session-counts">{counts}</span>)
  }
  if (has('pr') && tree?.pullRequest) {
    const pull = tree.pullRequest
    const merged = pull.state === 'merged'
    const checks = merged || !pull.checks ? null : CHECKS[pull.checks]
    lineA.push(
      <span key="pr" className="sidebar-session-item" data-tone={merged ? 'positive' : undefined} aria-label={t('sessionRows.pr', { number: pull.number })}>
        {merged ? <GitMerge size={11} aria-hidden /> : <GitPullRequest size={11} aria-hidden />}#{pull.number}
        {pull.state === 'open' ? null : <span className="sidebar-session-since">{t(`sessionRows.pr.${pull.state}`)}</span>}
        {checks ? <span className="sidebar-session-item" data-tone={checks.tone} aria-label={t(checks.label)}><checks.Icon size={11} aria-hidden /></span> : null}
      </span>,
    )
  }

  // B: where the session sits in the work.
  const lineB: ReactNode[] = []
  if (has('cardTitle') && conversation.card) {
    lineB.push(<span key="card" className="sidebar-session-item sidebar-session-grow"><span className="sidebar-session-card">#{conversation.card.number}</span><span>{conversation.card.title}</span></span>)
  }
  if (has('origin')) {
    const origin = conversation.origin ? { Icon: Zap, text: t('shell.conversation.origin', { label: conversation.origin.label }) }
      : conversation.handoffFromId ? { Icon: ArrowRightLeft, text: source ? t('sessionRows.origin.handoff', { agent: AGENT_LABELS[source.agent] }) : t('sessionRows.origin.handoffElsewhere') }
        : conversation.forkedFromId ? { Icon: GitFork, text: source ? t('sessionRows.origin.fork', { title: source.title }) : t('sessionRows.origin.forkElsewhere') }
          : null
    if (origin) lineB.push(<span key="origin" className="sidebar-session-item sidebar-session-grow"><origin.Icon size={11} aria-hidden /><span>{origin.text}</span></span>)
  }
  if (has('owner') && !conversation.isOwner && conversation.ownerName) {
    lineB.push(<span key="owner" className="sidebar-session-item" aria-label={t('sessionRows.owner', { name: conversation.ownerName })}><span className="sidebar-session-owner" aria-hidden>{initials(conversation.ownerName)}</span>{conversation.ownerName}</span>)
  }
  if (has('created')) {
    lineB.push(<span key="created" className="sidebar-session-item"><CalendarDays size={11} aria-hidden />{t('sessionRows.created', { date: shortDate(conversation.createdAt, locale) })}</span>)
  }

  // C: what it has used, then what runs it. In a narrow column the end fades first: token totals
  // and the long model name, after the cost, the context and the turns.
  const lineC: ReactNode[] = []
  if (has('cost') && metrics.costUsd !== null) lineC.push(<span key="cost" className="sidebar-session-item" aria-label={t('sessionRows.cost', { cost: formatUsd(metrics.costUsd, locale) })}>{formatUsd(metrics.costUsd, locale)}</span>)
  if (has('context') && metrics.context && metrics.context.maxTokens > 0) {
    const ratio = Math.min(1, metrics.context.usedTokens / metrics.context.maxTokens)
    const tone = ratio >= CRITICAL_RATIO ? 'critical' : ratio >= WARN_RATIO ? 'caution' : undefined
    const percent = Math.round(ratio * 100)
    lineC.push(
      <span key="context" className="sidebar-session-item" data-tone={tone} aria-label={t('sessionRows.context', { percent })}>
        <span className="sidebar-session-gauge" data-tone={tone} aria-hidden><span style={{ width: `${percent}%` }} /></span>{percent} %
      </span>,
    )
  }
  if (has('turns')) lineC.push(<span key="turns" className="sidebar-session-item">{t(metrics.turnCount > 1 ? 'sessionRows.turns.many' : 'sessionRows.turns.one', { count: metrics.turnCount })}</span>)
  if (has('tokens') && metrics.tokens !== null) lineC.push(<span key="tokens" className="sidebar-session-item">{t('sessionRows.tokens', { count: formatCount(metrics.tokens, locale) })}</span>)
  if (has('model') && metrics.model) lineC.push(<span key="model" className="sidebar-session-item sidebar-session-grow"><code>{metrics.model}</code></span>)
  if (effort) lineC.push(<span key="effort" className="sidebar-session-item">{t('sessionRows.effort', { level: EFFORT_KEYS[effort] ? t(EFFORT_KEYS[effort]!) : effort })}</span>)
  if (has('account') && account) lineC.push(<span key="account" className="sidebar-session-item sidebar-session-grow"><KeyRound size={11} aria-hidden /><span>{account}</span></span>)

  const excerpt = has('excerpt') && metrics.lastMessage ? (
    <span className="sidebar-session-excerpt">
      {lead && !has('state') ? <span className="sidebar-session-excerpt-lead"><SignalChip signal={lead} /></span> : null}
      {metrics.lastMessage.role === 'user' ? <span className="sidebar-session-you">{t('sessionRows.you')} </span> : null}
      {metrics.lastMessage.text}
    </span>
  ) : null

  return <>
    {[lineA, lineB, lineC].map((line, index) => line.length ? <Line key={index} items={line} /> : null)}
    {excerpt}
  </>
}

function Line({ items }: { items: ReactNode[] }) {
  return <span className="sidebar-session-meta">{items.map((item, index) => <Fragment key={index}>{index > 0 ? <span className="sidebar-session-sep" aria-hidden /> : null}{item}</Fragment>)}</span>
}

/** The worktree glyph and colour of the session's details, then its branch. */
function TreeItem({ tree }: { tree: WorktreeStatusDto }) {
  return <span className={cx('sidebar-session-item sidebar-session-grow')}><WorktreeStateIcon state={worktreeDisplayState(tree)} size={12} /><code>{tree.branch || tree.name}</code></span>
}

const CHECKS = {
  success: { Icon: CircleCheck, tone: 'positive', label: 'sessionRows.checks.success' },
  failure: { Icon: CircleX, tone: 'critical', label: 'sessionRows.checks.failure' },
  pending: { Icon: Clock, tone: 'caution', label: 'sessionRows.checks.pending' },
} as const

/** The effort a conversation runs at, as its CLI names it; null for the CLI's own default. */
function configEffort(config: unknown): string | null {
  const parsed = agentConfigSchema.safeParse(config)
  if (!parsed.success) return null
  const value = parsed.data
  const effort = value.agent === 'claude' ? value.effort : value.agent === 'opencode' ? value.variant : value.reasoningEffort
  return effort || null
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join('')
}

/** Day and month, the year only when it is not this one. */
function shortDate(ts: number, locale: string): string {
  const date = new Date(ts)
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }).format(date)
}
