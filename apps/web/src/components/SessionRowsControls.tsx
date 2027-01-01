import { worktreeDisplayState, type ConversationDto } from '@sillage/protocol'
import { Info, Star } from 'lucide-react'
import { useMemo } from 'react'
import { useAllConversations } from '../lib/conversations'
import { compactRelativeDate } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import { isUnread } from '../lib/reads'
import { SESSION_ROW_FIELDS, SESSION_ROW_HINTS, SESSION_ROW_LABELS, SESSION_ROW_PRESETS, sessionRowFields, sessionRowLines, sessionRows } from '../lib/session-rows'
import { presentSignal } from '../lib/signals'
import { useConversationWorktree } from '../lib/worktrees'
import { AgentIcon } from './AgentIcon'
import { SessionOriginBadge } from './SessionOriginBadge'
import { SignalDot } from './chat/Signals'
import { useSessionState } from './nav/session-state'
import { SessionRowLines } from './nav/SessionRowLines'
import { cx } from './ui'
import { WorktreeStateIcon } from './WorktreeTag'

/** Enough rows to see how one session parts from the next. */
const PREVIEW_ROWS = 3

/**
 * On a phone: the presets for session rows, from the least to the most information, then the reader's
 * own latest sessions as the list of a wider screen draws them. Settings on such a screen have their own
 * preview (settings/AppearancePreview).
 */
export function SessionRowsControls() {
  const preset = sessionRows.use()
  const t = useTranslate()
  const { data: conversations } = useAllConversations()
  const sample = useMemo(() => (conversations ?? [])
    .filter((entry) => entry.archivedAt === null && entry.scheduleId === null && entry.benchmarkId === null)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, PREVIEW_ROWS), [conversations])

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="group" aria-label={t('sessionRows.title')}>
        {SESSION_ROW_PRESETS.map((option) => {
          const lines = sessionRowLines(SESSION_ROW_FIELDS[option])
          return (
            <button key={option} type="button" aria-pressed={preset === option} data-session-rows-option={option}
              onClick={() => sessionRows.apply(option)}
              className={cx('flex min-h-11 flex-col gap-0.5 rounded-md border px-3 py-2 text-left', preset === option ? 'border-accent bg-accent-wash' : 'border-line hover:border-line-strong')}>
              <span className="flex items-baseline gap-2 text-xs font-medium">
                <span className="min-w-0 flex-1 truncate">{t(SESSION_ROW_LABELS[option])}</span>
                <span className="shrink-0 text-[0.625rem] font-normal text-ink-faint">{t(lines > 1 ? 'sessionRows.lines.many' : 'sessionRows.lines.one', { count: lines })}</span>
              </span>
              <span className="text-[0.6875rem] text-ink-faint">{t(SESSION_ROW_HINTS[option])}</span>
            </button>
          )
        })}
      </div>
      {sample.length ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-ink-faint">{t('sessionRows.preview')}</p>
          {/* Inert: a preview, not a second way into the sessions. */}
          <div className="sidebar-rows-preview" inert data-session-rows-preview>
            <ul className="flex flex-col gap-px">
              {sample.map((conversation) => <RowSample key={conversation.id} conversation={conversation} />)}
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function RowSample({ conversation }: { conversation: ConversationDto }) {
  const t = useTranslate()
  const { signals, metrics, pushedSeq } = useSessionState(conversation)
  const preset = sessionRows.use()
  const fields = sessionRowFields(preset)
  const multiLine = sessionRowLines(SESSION_ROW_FIELDS[preset]) > 1
  const worktree = useConversationWorktree(conversation)
  const tree = worktree ? worktreeDisplayState(worktree) : conversation.worktreeId ? 'unknown' : null
  const treeShown = tree !== null && !fields.has('branch')
  const present = presentSignal(signals)
  const loop = signals.find((signal) => signal.kind === 'loop') ?? null
  const unread = isUnread(conversation, pushedSeq)
  const title = <span className="sidebar-session-title">{conversation.title}</span>
  const marks = <>
    {fields.has('card') && conversation.card ? <span className="sidebar-session-card">#{conversation.card.number}</span> : null}
    {fields.has('star') && conversation.favorite ? <Star size={10} aria-label={t('shell.favorites.heading')} className="shrink-0 text-ink-faint" /> : null}
    {fields.has('state') ? null : <span className="sidebar-session-signals">{present ? <SignalDot signal={present} /> : null}{loop ? <SignalDot signal={loop} /> : null}</span>}
  </>
  return (
    <li data-session-rows={preset} className={cx('sidebar-session', multiLine && 'sidebar-session-multiline', unread && 'sidebar-unread')}>
      <span className="sidebar-session-link">
        <AgentIcon agent={conversation.agent} size={16} />
        {multiLine ? (
          <span className="sidebar-session-text">
            <span className="sidebar-session-line">{title}{marks}</span>
            <SessionRowLines conversation={conversation} fields={fields} signals={signals} metrics={metrics} unread={unread} />
          </span>
        ) : <>{title}{marks}</>}
      </span>
      <span className="sidebar-session-actions">
        {fields.has('age') ? <time className="sidebar-session-age">{compactRelativeDate(conversation.updatedAt)}</time> : null}
      </span>
      <span className={cx('sidebar-session-details', !treeShown && 'sidebar-session-info')}>
        {treeShown ? <WorktreeStateIcon state={tree} className="roomy:size-4" /> : <Info size={14} />}
      </span>
      {conversation.origin ? <SessionOriginBadge origin={conversation.origin} /> : null}
    </li>
  )
}
