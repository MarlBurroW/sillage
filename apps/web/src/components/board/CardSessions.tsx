import { GitBranch, MessageSquare } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { conversationPath, worktreeDisplayState, type CardConversationDto, type CardDto } from '@sillage/protocol'
import { liveStatus, subscribeStatus } from '../../lib/conversation-status'
import { compactRelativeDate, formatMoment } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { useTopics } from '../../lib/topics'
import { conversationWorktree, useWorktreeStatuses } from '../../lib/worktrees'
import { AgentIcon } from '../AgentIcon'
import { TopicLabel } from '../TopicMark'
import { WorktreeStateIcon } from '../WorktreeTag'
import { CutText, RowLink, StateTile, Tooltip, cx } from '../ui'

/** The sessions that worked on a card, the latest first: who, where they stand, in which tree. */
export function CardSessions({ card, conversationId }: { card: CardDto; conversationId?: string }) {
  const t = useTranslate()
  if (card.conversations.length === 0) return <StateTile icon={<MessageSquare size={22} />} title={t('board.sessions.none')} text={t('board.sessions.none.text')} />
  return (
    <ul className="board-sessions" aria-label={t('board.card.sessions.title')}>
      {[...card.conversations].sort((a, b) => b.createdAt - a.createdAt).map((session) => <SessionLine key={session.id} session={session} card={card} current={session.id === conversationId} />)}
    </ul>
  )
}

function SessionLine({ session, card, current }: { session: CardConversationDto; card: CardDto; current: boolean }) {
  const t = useTranslate()
  const { data: trees } = useWorktreeStatuses(card.projectId)
  const { data: topics } = useTopics(card.projectId)
  const status = useSyncExternalStore(subscribeStatus, () => liveStatus(session.id) ?? session.status)
  // The tree this session shows in the session list; just the branch once the tree is gone.
  const tree = trees ? conversationWorktree(trees, session.id) : null
  const shown = tree ? worktreeDisplayState(tree) : null
  const live = session.archivedAt === null && (status === 'running' || status === 'awaiting_input') ? status : null
  return (
    <li className={cx('board-session', session.archivedAt !== null && 'text-ink-faint')}>
      <AgentIcon agent={session.agent} size={16} />
      <RowLink to={conversationPath({ projectId: card.projectId, id: session.id })} aria-current={current ? 'page' : undefined} className="min-w-0">
        <CutText text={session.title} className="block" />
      </RowLink>
      {live ? (
        <Tooltip label={t(live === 'running' ? 'board.card.working' : 'board.card.waiting')}>
          <span role="img" aria-label={t(live === 'running' ? 'board.card.working' : 'board.card.waiting')} className="grid size-4 shrink-0 place-items-center"><span className="board-card-live" data-waits={live === 'awaiting_input' ? '' : undefined} /></span>
        </Tooltip>
      ) : null}
      {/* A session moved to another topic keeps its card: say where it went. */}
      {session.topicId !== card.topicId && topics ? (() => {
        const elsewhere = topics.find((entry) => entry.id === session.topicId)
        return elsewhere ? <TopicLabel topic={elsewhere} className="max-w-[30%] shrink-0" /> : <span className="topic-label shrink-0">{t('shell.topics.none')}</span>
      })() : null}
      <span className="flex-1" />
      {tree && shown ? (
        <Tooltip label={t(`shell.preview.git.${shown}`)}>
          <span className="board-session-tree"><span role="img" aria-label={t(`worktrees.state.${shown}`)} className="inline-flex"><WorktreeStateIcon state={shown} size={14} /></span><span className="truncate">{tree.branch || tree.name}</span></span>
        </Tooltip>
      ) : session.worktreeName ? <span className="board-session-tree"><GitBranch size={14} className="shrink-0" /><span className="truncate">{session.worktreeName}</span></span> : null}
      <time title={formatMoment(session.createdAt)} className="shrink-0 text-xs text-ink-faint tabular-nums">{compactRelativeDate(session.createdAt)}</time>
    </li>
  )
}
