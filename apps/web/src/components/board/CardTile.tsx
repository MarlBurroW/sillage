import { useDraggable } from '@dnd-kit/core'
import { Check, Clock, Ellipsis, GitBranch, Link2, MessageSquare, Paperclip, Play } from 'lucide-react'
import { memo, useMemo, useSyncExternalStore, type MouseEvent, type MouseEventHandler, type TouchEventHandler } from 'react'
import { CARD_CLOSED_COLUMNS, worktreeDisplayState, type CardDto, type WorktreeStatusDto } from '@sillage/protocol'
import { liveStatus, subscribeStatus } from '../../lib/conversation-status'
import { formatMoment, relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { markdownExcerpt } from '../../lib/markdown-excerpt'
import { useCardWorktrees } from '../../lib/worktrees'
import { useTopics } from '../../lib/topics'
import { TopicLabel } from '../TopicMark'
import { AgentIcon } from '../AgentIcon'
import { WorktreeStateIcon, WorktreeStateLine } from '../WorktreeTag'
import { ContextMenu, IconButton, KeyTip, Menu, Tooltip, cx } from '../ui'
import { CardActions, type CardActs } from './CardActions'
import { GitHubMark } from './GitHubMark'
import { TagChip } from './CardTags'

/** Content fitting beneath titles without turning tiles into detail sheets. */
const EXCERPT_MAX = 120

/**
 * A running session takes precedence when another session on the card is waiting for input.
 * The primitive snapshot only changes when the tile's visible state changes.
 */
export function useCardActivity(card: CardDto) {
  return useSyncExternalStore(subscribeStatus, () => {
    let waiting = false
    for (const session of card.conversations) {
      if (session.archivedAt !== null) continue
      const status = liveStatus(session.id) ?? session.status
      if (status === 'running') return 'running'
      if (status === 'awaiting_input') waiting = true
    }
    return waiting ? 'waiting' : 'idle'
  })
}

/**
 * The card's tree as the session list shows it: the same icon in the same color, in place of the
 * branch icon. Hovering gives what the session preview says: label, branch and explanation, then
 * the card's other trees. Touch users read the same lines in the card panel.
 */
function CardTree({ tree, others }: { tree: WorktreeStatusDto; others: WorktreeStatusDto[] }) {
  const t = useTranslate()
  const shown = worktreeDisplayState(tree)
  const details = (
    <span className="flex flex-col gap-1.5">
      <WorktreeStateLine tree={tree} />
      <span className="text-ink-soft">{t(`shell.preview.git.${shown}`)}</span>
      {others.map((other) => <WorktreeStateLine key={other.path} tree={other} />)}
    </span>
  )
  return (
    <Tooltip label={details}>
      <span data-card-worktree={shown} className="board-card-foot board-card-tree">
        <span role="img" aria-label={t(`worktrees.state.${shown}`)} className="inline-flex">
          <WorktreeStateIcon state={shown} size={14} />
        </span>
        <span className="board-card-branch">{tree.name}</span>
        {others.length > 0 ? <span>+{others.length}</span> : null}
      </span>
    </Tooltip>
  )
}

interface CardLooks {
  card: CardDto
  /** Arrival-sorted boards show how long cards have occupied their column. */
  showArrival: boolean
  /** False while the board shows a single topic: every card there carries the same one. */
  showTopic: boolean
}

/** What a card says of itself on the board, the same under the pointer that carries it. */
function CardWords({ card, showArrival, showTopic, activity }: CardLooks & { activity: ReturnType<typeof useCardActivity> }) {
  const t = useTranslate()
  const [tree, ...otherTrees] = useCardWorktrees(card)
  const { data: topics } = useTopics(card.topicId ? card.projectId : null)
  const topic = showTopic && card.topicId ? topics?.find((entry) => entry.id === card.topicId) : undefined
  const excerpt = useMemo(() => markdownExcerpt(card.description, EXCERPT_MAX), [card.description])
  const sessions = card.conversations.length
  const links = card.references.length + card.referencedBy.length
  // Without Git state (tree removed, statuses still loading), the latest session's worktree still
  // names the branch the next session would reuse.
  const branch = card.conversations.findLast((session) => session.worktreeName)?.worktreeName
  const agents = [...new Set(card.conversations.map((session) => session.agent))]
  // Detached cards are local again and lose the linked mark.
  const issue = card.external && !card.external.detached ? card.external : null

  return (
    <>
      {issue ? (
        <Tooltip label={t('board.github.tile', { number: issue.number, author: issue.author ?? '?' })}>
          <span className="board-card-issue">
            <GitHubMark size={12} className="shrink-0" />
            <span className="tabular-nums">#{issue.number}</span>
            {issue.author ? <span className="truncate">@{issue.author}</span> : null}
          </span>
        </Tooltip>
      ) : null}
      <span className="board-card-title"><span>#{card.number}</span><span>{card.title}</span></span>
      {excerpt ? <span className="board-card-text">{excerpt}</span> : null}
      {card.tags.length > 0 ? <span className="mt-2 flex flex-wrap gap-x-1.5 gap-y-1">{card.tags.map((tag) => <TagChip key={tag.id} tag={tag} />)}</span> : null}

      {topic || showArrival || activity !== 'idle' || sessions > 0 || links > 0 || card.attachmentCount > 0 ? (
        <span className="board-card-foot">
          {/* First in the foot: where the card lives, in the small capitals of its heading in the session list. */}
          {topic ? <TopicLabel topic={topic} /> : null}
          {showArrival ? (
            <Tooltip label={<KeyTip label={t('board.card.arrived', { when: relativeDate(card.columnEnteredAt) })} detail={formatMoment(card.columnEnteredAt)} />}>
              <span className="board-card-pair"><Clock size={12} />{relativeDate(card.columnEnteredAt)}</span>
            </Tooltip>
          ) : null}
          <span className="flex-1" />
          {activity !== 'idle' ? <Pair label={t(activity === 'running' ? 'board.card.working' : 'board.card.waiting')}><span className="board-card-live" data-waits={activity === 'waiting' ? '' : undefined} /></Pair> : null}
          {agents.map((agent) => <AgentIcon key={agent} agent={agent} size={12} />)}
          {sessions > 0 ? <Pair label={t('board.card.sessions', { count: sessions })}><MessageSquare size={12} />{sessions}</Pair> : null}
          {card.attachmentCount > 0 ? <Pair label={t('board.card.files', { count: card.attachmentCount })}><Paperclip size={12} />{card.attachmentCount}</Pair> : null}
          {links > 0 ? <Pair label={t('board.card.links', { count: links })}><Link2 size={12} />{links}</Pair> : null}
        </span>
      ) : null}
      {tree ? <CardTree tree={tree} others={otherTrees} /> : branch ? (
        <span className="board-card-foot board-card-tree"><GitBranch size={14} /><span className="board-card-branch">{branch}</span></span>
      ) : null}
    </>
  )
}

/** A small icon and its figure: their name under the pointer, and to a screen reader. */
function Pair({ label, children }: { label: string; children: React.ReactNode }) {
  return <Tooltip label={label}><span role="img" aria-label={label} className="board-card-pair">{children}</span></Tooltip>
}

interface CardTileProps extends CardLooks {
  /** Its page stands beside the board. */
  open: boolean
  picking: boolean
  picked: boolean
  /** Its picture follows the pointer: this is the place it left. */
  taken: boolean
  /** Carried with the keyboard, in the place it would have. */
  lifted: boolean
  acts: CardActs
  onOpen: (card: CardDto, event: MouseEvent) => void
  /** Id of the words that say what its keys do. */
  describedBy: string
}

/**
 * A card of the board. The whole of it is held by the mouse, or by a finger that rested on it: a
 * handle of its own was small, and a second stop for the keyboard. There, Enter opens and Space takes
 * it (use-card-drag.ts). One stop, then: what stands over its corner is also in its menu.
 */
export const CardTile = memo(function CardTile({ card, open, picking, picked, taken, lifted, acts, onOpen, describedBy, ...looks }: CardTileProps) {
  const t = useTranslate()
  const activity = useCardActivity(card)
  const { setNodeRef, listeners } = useDraggable({ id: card.id })
  // dnd-kit types listeners as Function; these come from its two sensors.
  const gesture = listeners as { onMouseDown?: MouseEventHandler; onTouchStart?: TouchEventHandler } | undefined

  const tile = (
    <div
      ref={setNodeRef}
      onMouseDown={gesture?.onMouseDown}
      onTouchStart={gesture?.onTouchStart}
      data-card-tile={card.number}
      data-open={open ? '' : undefined}
      data-picked={picked ? '' : undefined}
      data-run={activity === 'running' ? '' : undefined}
      data-taken={taken ? '' : undefined}
      data-lift={lifted ? '' : undefined}
      className="board-card"
    >
      <button data-card-open={card.id} data-press="none" type="button" onClick={(event) => onOpen(card, event)} aria-current={open || undefined}
        aria-pressed={picking ? picked : undefined} aria-describedby={picking ? undefined : describedBy} className="board-card-open">
        <CardWords card={card} {...looks} activity={activity} />
      </button>
      {activity === 'running' ? <span aria-hidden="true" className="board-card-light" /> : null}
      {picking ? <span aria-hidden="true" className="board-card-check">{picked ? <Check size={12} /> : null}</span> : (
        <span className="board-card-keys">
          {/* Closed work is rarely restarted from the board: there, only its menu and its page offer it. */}
          {CARD_CLOSED_COLUMNS.includes(card.column) ? null : (
            <IconButton size="sm" tabIndex={-1} data-launch="" label={t('board.launch.title', { number: card.number })} onClick={() => acts.launch(card)}><Play size={14} /></IconButton>
          )}
          <Menu trigger={<IconButton size="sm" tabIndex={-1} label={t('board.card.menu')}><Ellipsis size={16} /></IconButton>}>
            <CardActions card={card} acts={acts} picked={picked} kind="menu" />
          </Menu>
        </span>
      )}
    </div>
  )
  return <ContextMenu trigger={tile} title={`#${card.number} ${card.title}`}><CardActions card={card} acts={acts} picked={picked} kind="context" /></ContextMenu>
})

/** The card under the pointer that carries it. */
export function CardGhost(looks: CardLooks) {
  const activity = useCardActivity(looks.card)
  return <div className={cx('board-card board-ghost')}><div className="board-card-open"><CardWords {...looks} activity={activity} /></div></div>
}
