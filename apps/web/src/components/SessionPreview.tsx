import { Info, KeyRound, Star, X } from 'lucide-react'
import { useRef, useState, type ComponentPropsWithRef, type CSSProperties, type ReactElement, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { worktreeDisplayState, type CardLinkDto, type ConversationDto, type ConversationMetrics, type ConversationStatsDto, type WorktreeStatusDto } from '@sillage/protocol'
import { useSessionAccountName } from '../lib/account-name'
import { formatBytes } from '../lib/attachments'
import { cardHref } from '../lib/card-refs'
import { formatCount, formatUsd } from '../lib/consumption'
import { useConversationStats } from '../lib/conversation-stats'
import { COLUMN_DOTS, columnLabel } from './board/columns'
import { formatDateTime, relativeDate } from '../lib/dates'
import { translate, useLocale, useTranslate, type Locale } from '../lib/i18n'
import { toolLabel } from '../lib/tool-presentation'
import { CRITICAL_RATIO, WARN_RATIO, contextDetail } from './chat/ContextMeter'
import { readContext, type ContextReading } from '../lib/context-usage'
import { useProjects } from '../lib/projects'
import type { Signal } from '../lib/signals'
import { formatTokens } from '../lib/tokens'
import { useConversationWorktree } from '../lib/worktrees'
import { useMediaQuery } from '../lib/viewport'
import { AgentIcon, AGENT_LABELS } from './AgentIcon'
import { SignalRow } from './chat/Signals'
import { cx, IconButton, Popover } from './ui'
import { Tooltip } from './ui/Tooltip'
import { WORKTREE_STATE_TEXT, WorktreeStateIcon, type WorktreePreviewState } from './WorktreeTag'
import { WorktreePullRequest } from './WorktreePullRequest'

/** Keep Git details independent of navigation, including when opening them on a touch device. */
export function SessionPreview({ conversation, metrics, signals, trigger, children, disabled = false, treeInRow = false }: {
  conversation: ConversationDto
  metrics: ConversationMetrics
  signals: Signal[]
  trigger: ReactElement
  children?: ReactNode
  disabled?: boolean
  /** The row already shows the worktree's glyph with its branch: the details button turns to ⓘ rather than repeat it. */
  treeInRow?: boolean
}) {
  const t = useTranslate()
  const narrow = useMediaQuery('(max-width: 767px)')
  const tree = useConversationWorktree(conversation)
  const git: WorktreePreviewState | null = tree ? worktreeDisplayState(tree) : conversation.worktreeId ? 'unknown' : null
  const [pinned, setPinned] = useState(false)
  const detailsButton = useRef<HTMLButtonElement>(null)
  const returningFocus = useRef(false)
  const label = t('shell.preview.open', { title: conversation.title })
  const details = <SessionDetails conversation={conversation} metrics={metrics} signals={signals} />
  return <>
    <Tooltip label={details} side="right" sideOffset={72} className="session-preview-tooltip" disabled={pinned || disabled}>{trigger}</Tooltip>
    {children}
    <Popover open={pinned} onOpenChange={setPinned} label={label} side={narrow ? 'bottom' : 'right'} align={narrow ? 'end' : 'start'}
      className="session-preview-popover"
      onEscapeKeyDown={(event) => event.stopPropagation()}
      onCloseAutoFocus={(event) => {
        event.preventDefault()
        returningFocus.current = true
        detailsButton.current?.focus({ preventScroll: true })
        returningFocus.current = false
      }}
      trigger={<DetailsTrigger details={details} pinned={pinned || disabled} type="button" data-session-details={conversation.id}
        data-worktree-state={git ?? undefined}
        ref={detailsButton}
        onFocus={(event) => { if (returningFocus.current) event.preventDefault() }}
        aria-label={git ? `${label}. ${t(`worktrees.state.${git}`)}` : label}
        onPointerDown={(event) => event.stopPropagation()}
        className={cx('sidebar-session-details', (!git || treeInRow) && 'sidebar-session-info')}>
        {git && !treeInRow ? <WorktreeStateIcon state={git} /> : <Info size={15} />}
      </DetailsTrigger>}>
      <div className="session-preview-close"><IconButton label={t('common.close')} onClick={() => setPinned(false)}><X size={15} /></IconButton></div>
      {details}
    </Popover>
  </>
}

/** Forward Radix's trigger handlers and ref through the optional hover preview. */
function DetailsTrigger({ details, pinned, ...props }: ComponentPropsWithRef<'button'> & { details: ReactNode; pinned: boolean }) {
  return <Tooltip label={details} side="right" className="session-preview-tooltip" disabled={pinned}><button {...props} /></Tooltip>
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
          <AgentIcon agent={conversation.agent} size={14} /><span>{AGENT_LABELS[conversation.agent]}</span>
          {project && <><span aria-hidden className="session-preview-sep" /><span className="truncate">{project.name}</span></>}
          {conversation.favorite && <Star size={12} className="ml-auto shrink-0 fill-current text-caution" aria-label={t('shell.favorites.heading')} />}
        </div>
        <h3>{conversation.title}</h3>
        {account && <div className="session-preview-account" data-preview-account title={t('shell.preview.account')}><KeyRound size={11} aria-label={t('shell.preview.account')} /><span className="truncate">{account}</span></div>}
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
      <Tile label={t('shell.preview.tools')} value={stats ? formatCount(stats.toolCalls, lang) : null}
        detail={stats && stats.toolErrors > 0 ? <span className="text-critical">{t('shell.preview.toolErrors', { count: stats.toolErrors })}</span> : undefined} />
      <Tile label={t('shell.preview.turns')} value={formatCount(metrics.turnCount, lang)} />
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
        {conversation.origin && <span>{t('shell.conversation.origin', { label: conversation.origin.label })}</span>}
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
    translate('shell.preview.tokens.input', { count: formatCount(stats.tokens.input, lang) }),
    translate('shell.preview.tokens.output', { count: formatCount(stats.tokens.output, lang) }),
    translate('shell.preview.tokens.cache', { count: formatCount(stats.tokens.cacheRead + stats.tokens.cacheWrite, lang) }),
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

const CONTEXT_INTERVALS = 12
const CONTEXT_TICKS = Array.from({ length: CONTEXT_INTERVALS + 1 }, (_, index) => CONTEXT_INTERVALS - index)

/**
 * Same thresholds and percentage as the composer ring, so a session reads the same in both places.
 *
 * With a compaction threshold the ruler runs from empty to that threshold, not to the window: a
 * ruler a third full under "75 %", with the threshold as one more line among the ticks, read as
 * two different measures. The figures under the percentage say what it counts up to; the window
 * stays in the hover title.
 */
function ContextGauge({ reading }: { reading: ContextReading }) {
  const t = useTranslate()
  const { ratio, maxTokens, thresholdTokens } = reading
  const tone = ratio >= CRITICAL_RATIO ? 'critical' : ratio >= WARN_RATIO ? 'caution' : 'accent'
  const label = t('shell.preview.context')
  const ceiling = thresholdTokens ?? maxTokens
  return <div className="session-preview-gauge" data-tone={tone} title={contextDetail(reading, t, formatTokens)}>
    <div>
      <span className="session-preview-label">{label}</span>
      <div className="tabular-nums">
        <strong className="session-preview-percentage">{Math.round(ratio * 100)}<span>%</span></strong>
        <span>{formatTokens(reading.usedTokens)} / {formatTokens(ceiling)}</span>
        {thresholdTokens === null ? null : <span>{t('shell.preview.context.untilCompact')}</span>}
      </div>
    </div>
    <div className="session-preview-bar" role="meter" aria-valuemin={0} aria-valuemax={ceiling}
      aria-valuenow={Math.min(reading.usedTokens, ceiling)} aria-label={label} style={{ '--level': `${ratio * 100}%` } as CSSProperties}>
      {CONTEXT_TICKS.map(tick => <i key={tick} aria-hidden className={cx(tick % 3 === 0 && 'is-major', tick / CONTEXT_INTERVALS <= ratio && 'is-used')} />)}
      <i aria-hidden className="session-preview-ruler-marker" />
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
        <span className="tabular-nums text-ink-faint">{formatCount(row.count, lang)}</span>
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
