import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Check, Clock } from 'lucide-react'
import type { MouseEventHandler, ReactNode, TouchEventHandler } from 'react'
import { worktreeDisplayState, type CardDto } from '@sillage/protocol'
import { relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { useTopics } from '../../lib/topics'
import { typingIndicator } from '../../lib/typing-indicator'
import { useCardWorktrees } from '../../lib/worktrees'
import { AgentIcon } from '../AgentIcon'
import { GitHubMark } from '../board/GitHubMark'
import { useCardActivity } from '../board/CardTile'
import { TypingIndicator } from '../chat/TypingIndicator'
import { TopicMark } from '../TopicMark'
import { WorktreeStateIcon } from '../WorktreeTag'
import { ContextMenu, cx } from '../ui'

/**
 * A card of the board on a phone: its title first, what classes it below, and what goes on there at
 * the end. Nothing to aim at besides the card itself: a tap opens it, holding it gives its menu, and
 * moving on from there carries it away. What a computer shows on the tile and has no room here
 * (counts, branch names) is on the card's page.
 */
export function PhoneCard({ card, disabled = false, overlay = false, picking = false, picked = false, showArrival = false, showTopic = true, menu, onOpen }: {
  card: CardDto
  /** Its place cannot change: the list is filtered. */
  disabled?: boolean
  /** The one that follows the finger: its looks alone. */
  overlay?: boolean
  /** Taps choose cards instead of opening them. */
  picking?: boolean
  picked?: boolean
  /** Since when it is in its column, on a board sorted by arrival. */
  showArrival?: boolean
  /** False while the board shows a single topic: every card there carries the same one. */
  showTopic?: boolean
  menu?: ReactNode
  onOpen?: () => void
}) {
  const t = useTranslate()
  const activity = useCardActivity(card)
  const wave = typingIndicator.use()
  const [tree] = useCardWorktrees(card)
  const { data: topics } = useTopics(card.topicId ? card.projectId : null)
  const topic = showTopic && card.topicId ? topics?.find((entry) => entry.id === card.topicId) : undefined
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({ id: card.id, disabled: overlay || disabled })
  // dnd-kit types listeners as Function; these come from its sensors.
  const gesture = listeners as { onMouseDown?: MouseEventHandler; onTouchStart?: TouchEventHandler } | undefined

  const agents = [...new Set(card.conversations.map((session) => session.agent))]
  const issue = card.external && !card.external.detached ? card.external : null
  const state = tree ? worktreeDisplayState(tree) : null
  const ends = agents.length > 0 || state !== null || activity !== 'idle'

  const body = (
    <>
      <span className="flex items-start gap-2.5">
        <span className="type-16 min-w-0 flex-1 leading-[1.3] font-semibold text-ink [overflow-wrap:anywhere]">{card.title}</span>
        {picking ? (
          <span aria-hidden className={cx('phone-check mt-px rounded-full', picked && 'phone-check-on')}>{picked ? <Check size={14} strokeWidth={3} /> : null}</span>
        ) : <span className="type-13 shrink-0 pt-0.5 text-ink-faint">#{card.number}</span>}
      </span>
      {card.description.trim() ? <span className="type-14 mt-1 line-clamp-2 leading-[1.4] text-ink-soft">{card.description.trim().replace(/\s+/g, ' ')}</span> : null}
      {topic || card.tags.length > 0 || issue || showArrival || ends ? (
        <span className="type-13 mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-faint">
          {topic ? <span className="flex max-w-44 min-w-0 items-center gap-1.5"><TopicMark topic={topic} size={10} /><span className="truncate">{topic.name}</span></span> : null}
          {card.tags.map((tag) => (
            <span key={tag.id} className="flex max-w-40 min-w-0 items-center gap-1.5">
              <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: tag.color }} />
              <span className="truncate">{tag.name}</span>
            </span>
          ))}
          {issue ? <span className="flex items-center gap-1" title={t('board.github.tile', { number: issue.number, author: issue.author ?? '?' })}><GitHubMark size={13} />{issue.number}</span> : null}
          {showArrival ? <span className="flex items-center gap-1" title={t('board.card.arrived', { when: relativeDate(card.columnEnteredAt) })}><Clock size={13} />{relativeDate(card.columnEnteredAt)}</span> : null}
          {ends ? (
            <span className="ml-auto flex h-[18px] shrink-0 items-center gap-2">
              {agents.map((agent) => <AgentIcon key={agent} agent={agent} size={15} />)}
              {state ? <span role="img" aria-label={t(`worktrees.state.${state}`)} data-card-worktree={state} className="flex"><WorktreeStateIcon state={state} size={15} /></span> : null}
              {activity === 'running' ? (
                <span role="img" aria-label={t('board.card.working')} data-card-working="" className="flex text-accent"><TypingIndicator variant={wave} size={18} /></span>
              ) : activity === 'waiting' ? <i role="img" aria-label={t('board.card.waiting')} data-waiting="" className="list-line-dot" /> : null}
            </span>
          ) : null}
        </span>
      ) : null}
    </>
  )

  const skin = cx('phone-card', picked && 'phone-card-picked')
  if (overlay) return <div className={cx(skin, 'sg-card-lifted rotate-2 px-3.5 py-3 shadow-float')}>{body}</div>
  const tile = (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      onMouseDown={gesture?.onMouseDown}
      onTouchStart={gesture?.onTouchStart}
      data-card-tile={card.number}
      className={cx(skin, isDragging && 'opacity-40')}
    >
      <button data-card-open={card.id} data-press="none" type="button" onClick={onOpen} aria-pressed={picking ? picked : undefined} className="block w-full px-3.5 py-3 text-left">
        {body}
      </button>
    </div>
  )
  return menu ? <ContextMenu trigger={tile} title={`#${card.number}`} disabled={picking}>{menu}</ContextMenu> : tile
}
