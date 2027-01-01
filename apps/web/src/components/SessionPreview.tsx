import { Info, KeyRound, Star, X } from 'lucide-react'
import { useRef, useState, type ReactElement, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { worktreeDisplayState, type CardLinkDto, type ConversationDto, type ConversationMetrics, type ConversationStatsDto, type WorktreeStatusDto } from '@sillage/protocol'
import { useSessionAccountName } from '../lib/account-name'
import { agentLabel } from '../lib/agent-identities'
import { cardHref } from '../lib/card-refs'
import { useConversationStats } from '../lib/conversation-stats'
import { COLUMN_DOTS, columnLabel } from './board/columns'
import { formatDateTime, relativeDate } from '../lib/dates'
import { translate, useLocale, useTranslate, type Locale } from '../lib/i18n'
import { toolLabel } from '../lib/tool-presentation'
import { CRITICAL_RATIO, GaugeRingArcs, WARN_RATIO, contextDetail } from './chat/ContextMeter'
import { readContext, type ContextReading } from '../lib/context-usage'
import { useProjects } from '../lib/projects'
import { sessionOriginLabel } from '../lib/session-rows'
import type { Signal } from '../lib/signals'
import { formatBytes, formatCompactCount, formatTokens, formatUsd } from '../lib/format'
import { useConversationWorktree } from '../lib/worktrees'
import { AgentIcon } from './AgentIcon'
import { SignalRow } from './chat/Signals'
import { cx, IconButton, LineTooltip, Popover } from './ui'
import { WORKTREE_STATE_TEXT, WorktreeStateIcon, type WorktreePreviewState } from './WorktreeTag'
import { WorktreePullRequest } from './WorktreePullRequest'

/** How long the pointer rests on a row before its details come. */
const READ_MS = 400
/** Between the column and the panel. */
const BESIDE_PX = 8

/** The end of the list a row stands in: its details open past it rather than over it. */
const endOfList = (row: Element) => (row.closest('.nav-column') ?? row).getBoundingClientRect().right

/**
 * What a row of the navigation has to say of its session, beside the list: under the pointer after a
 * while, and kept by a click on the key that wears the state of its worktree. Everything goes to the row:
 * `around` it, `details` among its keys, `open` for its menu.
 */
export function useSessionDetails({ conversation, metrics, signals, disabled = false, treeInRow = false }: {
  conversation: ConversationDto
  metrics: ConversationMetrics
  signals: Signal[]
  /** While a menu of the row is open, or a row on its way elsewhere. */
  disabled?: boolean
  /** The row already shows the worktree's glyph with its branch: the key turns to ⓘ rather than repeat it. */
  treeInRow?: boolean
}): { details: ReactElement; around: (row: ReactElement) => ReactElement; open: () => void } {
  const t = useTranslate()
  const tree = useConversationWorktree(conversation)
  const git: WorktreePreviewState | null = tree ? worktreeDisplayState(tree) : conversation.worktreeId ? 'unknown' : null
  const [pinned, setPinned] = useState(false)
  const key = useRef<HTMLButtonElement>(null)
  const place = useRef({
    getBoundingClientRect: () => {
      const row = key.current!.closest('li')!
      const { left, top, height } = row.getBoundingClientRect()
      return new DOMRect(left, top - BESIDE_PX, endOfList(row) - left, height + BESIDE_PX)
    },
  })
  const label = t('shell.preview.open', { title: conversation.title })
  const content = <SessionDetails conversation={conversation} metrics={metrics} signals={signals} />
  return {
    around: (row) => (
      <LineTooltip label={content} delay={READ_MS} side="right" away={(line) => endOfList(line) - line.getBoundingClientRect().right + BESIDE_PX} align="start" alignOffset={-BESIDE_PX}
        className="session-preview-tooltip" disabled={pinned || disabled}>{row}</LineTooltip>
    ),
    details: (
      <Popover open={pinned} onOpenChange={setPinned} label={label} side="right" align="start" place={place} className="session-preview-popover"
        onEscapeKeyDown={(event) => event.stopPropagation()}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          // Where nothing hovers the key is not there, and the row has the menu that opened this.
          const row = key.current?.closest('li')
          const heir = key.current?.checkVisibility() ? key.current : row?.querySelector<HTMLElement>('.desk-open')
          if (!heir || (document.activeElement !== document.body && !document.activeElement?.closest('.session-preview-popover'))) return
          heir.focus({ preventScroll: true })
        }}
        trigger={<IconButton ref={key} size="sm" tooltipDisabled data-details="" data-session-details={conversation.id} data-worktree-state={git ?? undefined}
          label={git ? `${label}. ${t(`worktrees.state.${git}`)}` : label}>
          {git && !treeInRow ? <WorktreeStateIcon state={git} size={16} /> : <Info size={16} />}
        </IconButton>}>
        <div className="session-preview-close"><IconButton size="sm" label={t('common.close')} onClick={() => setPinned(false)}><X size={16} /></IconButton></div>
        {content}
      </Popover>
    ),
    open: () => setPinned(true),
  }
}

export function SessionDetails({ conversation, metrics, signals }: {
  conversation: ConversationDto
  metrics: ConversationMetrics
  signals: Signal[]
}) {
  const t = useTranslate()
  const lang = useLocale()
  const tree = useConversationWorktree(conversation)
  const git: WorktreePreviewState | null = tree ? worktreeDisplayState(tree) : conversation.worktreeId ? 'unknown' : null
  const { data: projects } = useProjects()
  const { data: stats } = useConversationStats(conversation.id)
  const project = projects?.find(item => item.id === conversation.projectId)
  const timestamp = formatDateTime(conversation.updatedAt, { dateStyle: 'medium', timeStyle: 'short' })
  const context = readContext(metrics.context)
  const card = conversation.card
  const account = useSessionAccountName(conversation)
  return <div className="session-preview-content">
    <div className="session-preview-hero">
      <header className="session-preview-head">
        <div className="session-preview-cli">
          <AgentIcon agent={conversation.agent} size={14} /><span>{agentLabel(conversation.agent)}</span>
          {project && <><span aria-hidden className="session-preview-sep" /><span className="truncate">{project.name}</span></>}
          {conversation.favorite && <Star size={12} className="ml-auto shrink-0 fill-current text-caution" aria-label={t('shell.favorites.heading')} />}
        </div>
        <h3>{conversation.title}</h3>
        {account && <div className="session-preview-account" data-preview-account title={t('shell.preview.account')}><KeyRound size={11} className="roomy:size-3" aria-label={t('shell.preview.account')} /><span className="truncate">{account}</span></div>}
        <div className="session-preview-status">
          {signals.length ? <SignalRow signals={signals} /> : <span>{t('composer.status.cold.label')}</span>}
          <time dateTime={new Date(conversation.updatedAt).toISOString()} title={`${t('shell.preview.updated')} · ${timestamp}`}>{relativeDate(conversation.updatedAt)}</time>
        </div>
      </header>
      {context && <ContextGauge reading={context} />}
    </div>

    <dl className="session-preview-tiles">
      <Tile label={t('shell.preview.cost')} title={stats ? costTitle(stats, lang) : undefined}
        value={stats ? (stats.costUsd === null ? '—' : formatUsd(stats.costUsd, lang)) : null} />
      <Tile label={t('shell.preview.tools')} value={stats ? formatCompactCount(stats.toolCalls, lang) : null}
        detail={stats && stats.toolErrors > 0 ? <span className="text-critical">{t('shell.preview.toolErrors', { count: stats.toolErrors })}</span> : undefined} />
      <Tile label={t('shell.preview.turns')} value={formatCompactCount(metrics.turnCount, lang)} />
    </dl>

    {stats && stats.tools.length > 0 && <ToolBreakdown stats={stats} />}

    <div className="session-preview-end">
      {card && <CardChip card={card} projectId={conversation.projectId} />}
      <section className="session-preview-worktree">
        <h4>{t('shell.preview.worktree')}</h4>
        {git ? <>
          <div className="flex min-w-0 items-center gap-2">
            <span data-preview-git={git} className={cx('flex shrink-0 items-center gap-1.5 font-medium', WORKTREE_STATE_TEXT[git])}><WorktreeStateIcon state={git} /><span>{t(`worktrees.state.${git}`)}</span></span>
            {tree && <code className="truncate" title={tree.path}>{tree.branch || tree.name}</code>}
          </div>
          <p>{t(`shell.preview.git.${git}`)}</p>
          {tree && tree.state === 'leftovers' && tree.unpushed && <p>{t('shell.preview.git.unpushed')}</p>}
          {tree && tree.state === 'leftovers' && <LeftoverFiles tree={tree} />}
          {tree && tree.kept > 0 && <p>{translate(tree.kept > 1 ? 'worktrees.kept.many' : 'worktrees.kept.one', { count: tree.kept })}</p>}
        </> : <p className="text-ink-soft">{t('shell.preview.mainTree')}</p>}
      </section>
      <WorktreePullRequest pull={tree?.pullRequest} />

      <footer className="session-preview-foot">
        {metrics.model && <span className="font-mono">{metrics.model}</span>}
        <span>{formatBytes(metrics.journalBytes)}</span>
        {conversation.origin && <span className="wrap-anywhere">{sessionOriginLabel(t, conversation.origin)}</span>}
      </footer>
    </div>
  </div>
}

/** One figure per tile; a null value is still loading and keeps the tile's height. */
function Tile({ label, value, detail, title }: { label: string; value: string | null; detail?: ReactNode; title?: string }) {
  return <div title={title}>
    <dt>{label}</dt>
    <dd>{value ?? <span aria-hidden className="session-preview-skeleton" />}</dd>
    {detail && <dd className="session-preview-tile-detail">{detail}</dd>}
  </div>
}

/** The cost alone hides what it is made of: cached reads dominate long sessions. */
function costTitle(stats: ConversationStatsDto, lang: Locale): string {
  const parts = [
    translate('shell.preview.tokens.input', { count: formatCompactCount(stats.tokens.input, lang) }),
    translate('shell.preview.tokens.output', { count: formatCompactCount(stats.tokens.output, lang) }),
    translate('shell.preview.tokens.cache', { count: formatCompactCount(stats.tokens.cacheRead + stats.tokens.cacheWrite, lang) }),
  ]
  return `${translate('shell.preview.cost.detail')}\n${parts.join(' · ')}`
}

function CardChip({ card, projectId }: { card: CardLinkDto; projectId: string | null }) {
  const body = <>
    <span className="session-preview-card-number">#{card.number}</span>
    <span className="min-w-0 flex-1 truncate text-ink">{card.title}</span>
    <span className="flex shrink-0 items-center gap-1.5"><span aria-hidden className={cx('size-1.5 rounded-full', COLUMN_DOTS[card.column])} />{columnLabel(card.column)}</span>
  </>
  return projectId
    ? <Link to={cardHref(projectId, card.number)} className="session-preview-card" title={card.title}>{body}</Link>
    : <div className="session-preview-card" title={card.title}>{body}</div>
}

/**
 * Same ring, thresholds and percentage as the composer's gauge, larger: a vertical ruler here made
 * users wonder whether it measured the same thing. The window stays in the hover title.
 */
function ContextGauge({ reading }: { reading: ContextReading }) {
  const t = useTranslate()
  const { ratio, fill, mark, maxTokens, thresholdTokens } = reading
  const tone = ratio >= CRITICAL_RATIO ? 'critical' : ratio >= WARN_RATIO ? 'caution' : 'accent'
  const label = t('shell.preview.context')
  const ceiling = thresholdTokens ?? maxTokens
  return <div className="session-preview-gauge" data-tone={tone} title={contextDetail(reading, t, formatTokens)}>
    <span className="session-preview-label">{label}</span>
    <div className="session-preview-ring" role="meter" aria-valuemin={0} aria-valuemax={ceiling}
      aria-valuenow={Math.min(reading.usedTokens, ceiling)} aria-label={label}>
      <svg width="72" height="72" viewBox="0 0 72 72" aria-hidden>
        <GaugeRingArcs center={36} radius={30} fill={fill} mark={mark} stroke={5} />
      </svg>
      <strong className="session-preview-percentage">{Math.round(ratio * 100)}<span>%</span></strong>
    </div>
    <div className="tabular-nums">
      <span>{formatTokens(reading.usedTokens)} / {formatTokens(ceiling)}</span>
      {thresholdTokens === null ? null : <span>{t('shell.preview.context.untilCompact')}</span>}
    </div>
  </div>
}

function ToolBreakdown({ stats }: { stats: ConversationStatsDto }) {
  const t = useTranslate()
  const lang = useLocale()
  const rest = stats.toolCalls - stats.tools.reduce((sum, tool) => sum + tool.count, 0)
  const rows = [
    ...stats.tools.map(tool => ({ key: tool.name, label: toolLabel(tool.name), count: tool.count, other: false })),
    ...(rest > 0 ? [{ key: '', label: t('shell.preview.tools.other'), count: rest, other: true }] : []),
  ]
  return <div className="session-preview-tools">
    <span className="session-preview-label">{t('shell.preview.toolsUsed')}</span>
    <ul>
      {rows.map(row => <li key={row.key}>
        <span aria-hidden className={cx('session-preview-swatch', row.other && 'is-other')} />
        <span className="min-w-0 flex-1 truncate" title={row.key || undefined}>{row.label}</span>
        <span className="tabular-nums text-ink-faint">{formatCompactCount(row.count, lang)}</span>
      </li>)}
    </ul>
  </div>
}

/** A few names are enough to tell a forgotten file from a demo leftover; the dialog lists the rest. */
function LeftoverFiles({ tree }: { tree: WorktreeStatusDto }) {
  const t = useTranslate()
  const shown = tree.files.slice(0, 3)
  const hidden = tree.modified + tree.untracked - shown.length
  return <ul className="mb-1 flex flex-col text-[0.6875rem]">
    {shown.map(file => <li key={file.path} className="truncate"><span className="text-ink-faint">{t(`worktrees.file.${file.kind}`)}</span> <span className="font-mono">{file.path}</span></li>)}
    {hidden > 0 && <li className="text-ink-faint">{t('worktrees.files.more', { count: hidden })}</li>}
  </ul>
}
