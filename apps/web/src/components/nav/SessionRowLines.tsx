import { worktreeDisplayState, type ConversationDto, type ConversationMetrics, type WorktreeStatusDto } from '@sillage/protocol'
import { Fragment, type ReactNode } from 'react'
import { compactRelativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import type { SessionRowField } from '../../lib/session-rows'
import { presentSignal, type Signal } from '../../lib/signals'
import { useConversationWorktree } from '../../lib/worktrees'
import { SignalChip } from '../chat/Signals'
import { cx } from '../ui'
import { WorktreeStateIcon } from '../WorktreeTag'
import { useSessionPieces } from './session-pieces'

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
  const has = (field: SessionRowField) => fields.has(field)
  const tree = useConversationWorktree(conversation)
  const pieces = useSessionPieces(conversation, metrics, tree, fields)
  const add = (line: ReactNode[], ...keys: SessionRowField[]) => {
    for (const key of keys) if (pieces.has(key)) line.push(pieces.get(key))
  }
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
  add(lineA, 'gitStats', 'pr')

  // B: where the session sits in the work.
  const lineB: ReactNode[] = []
  add(lineB, 'cardTitle', 'origin', 'owner', 'created')

  // C: what it has used, then what runs it. In a narrow column the end fades first: token totals
  // and the long model name, after the cost, the context and the turns.
  const lineC: ReactNode[] = []
  add(lineC, 'cost', 'context', 'turns', 'tokens', 'model', 'effort', 'account')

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
