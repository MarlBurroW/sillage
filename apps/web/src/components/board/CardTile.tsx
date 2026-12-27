import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Check, Clock, GitBranch, GripVertical, Link2, MessageSquare, Paperclip } from 'lucide-react'
import { useSyncExternalStore, type KeyboardEventHandler, type MouseEvent, type MouseEventHandler, type ReactNode, type TouchEventHandler } from 'react'
import { worktreeDisplayState, type CardDto, type WorktreeStatusDto } from '@sillage/protocol'
import { liveStatus, subscribeStatus } from '../../lib/conversation-status'
import { relativeDate } from '../../lib/dates'
import { DRAG_GRIP } from '../../lib/drag-sensors'
import { useTranslate } from '../../lib/i18n'
import { useCardWorktrees } from '../../lib/worktrees'
import { useTopics } from '../../lib/topics'
import { TopicLabel } from '../TopicMark'
import { AgentIcon } from '../AgentIcon'
import { WorktreeStateIcon, WorktreeStateLine } from '../WorktreeTag'
import { ContextMenu, cx } from '../ui'
import { Tooltip } from '../ui/Tooltip'
import { GitHubMark } from './GitHubMark'
import { TagChip } from './CardTags'

/** Content fitting beneath titles without turning tiles into detail sheets. */
const EXCERPT_MAX = 120

interface CardTileProps {
  card: CardDto
  selected?: boolean
  /** Drag-overlay rendering: appearance only, no sorting or clicks. */
  disabled?: boolean
  overlay?: boolean
  /** Arrival-sorted boards show how long cards have occupied their column. */
  showArrival?: boolean
  /** Picked for a grouped launch: the tile shows a check where its launch button sits. */
  picked?: boolean
  /** Controls beside the drag handle, such as the launch button. Hidden while picking. An overlay only keeps their room. */
  actions?: ReactNode
  /** Entries of the menu a held finger opens. */
  menu?: ReactNode
  /** False while the board shows a single topic: every card there carries the same one. */
  showTopic?: boolean
  onOpen?: (event: MouseEvent) => void
}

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
      <span data-card-worktree={shown} className="inline-flex min-w-0 items-center gap-1">
        <span role="img" aria-label={t(`worktrees.state.${shown}`)} className="inline-flex shrink-0">
          <WorktreeStateIcon state={shown} size={13} />
        </span>
        <span className="max-w-28 truncate font-mono">{tree.name}</span>
        {others.length > 0 ? <span className="shrink-0">+{others.length}</span> : null}
      </span>
    </Tooltip>
  )
}

/**
 * Board card. Pointer users grab the whole body: small handles were awkward, and sensor thresholds
 * (6px mouse, touch long-press then a move) distinguish clicks. A finger that rests without moving
 * opens the card's menu. Keyboard uses Space for both actions, so the body remains an open button
 * and only the handle starts dragging, preserving mouse-free access.
 */
export function CardTile({ card, selected = false, overlay = false, disabled = false, showArrival = false, picked = false, actions, menu, showTopic = true, onOpen }: CardTileProps) {
  const t = useTranslate()
  const activity = useCardActivity(card)
  const working = activity !== 'idle'
  const [tree, ...otherTrees] = useCardWorktrees(card)
  const { data: topics } = useTopics(card.topicId ? card.projectId : null)
  const topic = showTopic && card.topicId ? topics?.find((entry) => entry.id === card.topicId) : undefined
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } =
    useSortable({ id: card.id, disabled: overlay || disabled })
  // dnd-kit types listeners as Function; these come from its three sensors.
  const gesture = listeners as
    | { onMouseDown?: MouseEventHandler; onTouchStart?: TouchEventHandler; onKeyDown?: KeyboardEventHandler }
    | undefined

  const excerpt = card.description.trim().replace(/\s+/g, ' ')
  const sessions = card.conversations.length
  const links = card.references.length + card.referencedBy.length
  // Without Git state (tree removed, statuses still loading), the latest session's worktree still
  // names the branch the next session would reuse.
  const branch = card.conversations.findLast((session) => session.worktreeName)?.worktreeName
  const agents = [...new Set(card.conversations.map((session) => session.agent))]
  // Detached cards are local again and lose the linked mark.
  const issue = card.external && !card.external.detached ? card.external : null

  const body = (
    <>
      <div className={cx('flex items-baseline gap-1.5', actions || picked ? 'pr-[5.5rem] md:pr-14' : 'pr-9 md:pr-5')}>
        <span className="shrink-0 text-[0.6875rem] font-medium text-ink-faint">#{card.number}</span>
        <p className="min-w-0 flex-1 text-sm font-semibold leading-relaxed text-ink">{card.title}</p>
      </div>
      {issue ? (
        <p
          className="mt-1.5 flex min-w-0 items-center gap-1 text-[0.6875rem] text-ink-faint"
          title={t('board.github.tile', { number: issue.number, author: issue.author ?? '?' })}
        >
          <GitHubMark size={11} className="shrink-0" />
          <span className="shrink-0 font-medium">{issue.number}</span>
          {issue.author ? <span className="min-w-0 truncate">· @{issue.author}</span> : null}
        </p>
      ) : null}

      {card.tags.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {card.tags.map((tag) => <TagChip key={tag.id} tag={tag} />)}
        </div>
      ) : null}

      {excerpt ? (
        <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-ink-faint">
          {excerpt.length > EXCERPT_MAX ? `${excerpt.slice(0, EXCERPT_MAX)}...` : excerpt}
        </p>
      ) : null}

      {topic || sessions > 0 || links > 0 || tree || branch || card.attachmentCount > 0 || showArrival || working ? (
        <div className="mt-3 flex flex-wrap border-t border-line/60 pt-2.5 items-center gap-x-2.5 gap-y-1 text-[0.6875rem] text-ink-faint">
          {/* First in the foot: where the card lives, in the small capitals of its heading in the session list. */}
          {topic ? <TopicLabel topic={topic} /> : null}
          {showArrival ? (
            <span className="inline-flex items-center gap-1" title={t('board.card.arrived', { when: relativeDate(card.columnEnteredAt) })}>
              <Clock size={11} />
              {relativeDate(card.columnEnteredAt)}
            </span>
          ) : null}
          {working ? (
            <span className="inline-flex items-center" title={t('board.card.working')} role="img" aria-label={t('board.card.working')}>
              <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-accent" />
            </span>
          ) : null}
          {agents.map((agent) => (
            <AgentIcon key={agent} agent={agent} size={11} />
          ))}
          {sessions > 0 ? (
            <span
              className="inline-flex items-center gap-1"
              title={t('board.card.sessions', { count: sessions })}
            >
              <MessageSquare size={11} />
              {sessions}
            </span>
          ) : null}
          {card.attachmentCount > 0 ? <span className="inline-flex items-center gap-1" title={t('board.files.title')}><Paperclip size={12} />{card.attachmentCount}</span> : null}
          {links > 0 ? (
            <span
              className="inline-flex items-center gap-1"
              title={t('board.card.links', { count: links })}
            >
              <Link2 size={11} />
              {links}
            </span>
          ) : null}
          {tree ? (
            <CardTree tree={tree} others={otherTrees} />
          ) : branch ? (
            <span className="inline-flex min-w-0 items-center gap-1" title={branch}>
              <GitBranch size={11} className="shrink-0" />
              <span className="max-w-28 truncate font-mono">{branch}</span>
            </span>
          ) : null}
        </div>
      ) : null}
    </>
  )

  const skin = cx(
    'surface relative rounded-xl border shadow-sm',
    selected || picked ? 'border-accent' : 'border-line',
    picked && 'bg-accent-wash/40',
    activity === 'running' && 'sg-card-comet',
  )

  if (overlay) {
    // Padded like the tile it leaves, or its text would shift as it lifts.
    return <div className={cx(skin, 'sg-card-lifted shadow-float rotate-2 p-3.5')}>{body}</div>
  }

  const tile = (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      // Mouse and touch only; keyboard uses the handle as above.
      onMouseDown={gesture?.onMouseDown}
      onTouchStart={gesture?.onTouchStart}
      data-card-tile={card.number}
      className={cx(
        skin,
        'group/card transition-colors',
        // Placeholder left by the dragged card; its appearance lives in the overlay.
        isDragging ? 'opacity-40' : 'hover:border-line-strong',
        // The whole card gives under a finger, rather than its text dimming.
        'pointer-coarse:transition-[scale,border-color,opacity] pointer-coarse:duration-200 pointer-coarse:has-[[data-card-open]:active]:scale-[0.975]',
        'pointer-coarse:data-held:scale-[1.015] pointer-coarse:data-held:border-line-strong pointer-coarse:data-held:shadow-[var(--sg-shadow-md)]',
      )}
    >
      <button data-card-open={card.id} data-press="none" type="button" onClick={onOpen} aria-pressed={picked || undefined} className="w-full p-3.5 text-left">
        {body}
      </button>

      {/*
       * Touch has no hover: controls stay visible there. On desktop they appear with the pointer or
       * keyboard focus, so a resting board keeps its titles uncluttered.
       */}
      <div className="absolute top-0 right-0 flex items-center md:top-1.5 md:right-1">
      {picked ? (
        <span aria-hidden className="flex size-11 items-center justify-center text-accent md:size-6">
          <Check size={14} />
        </span>
      ) : actions ? (
        <div className="opacity-0 transition-opacity group-hover/card:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100 [@media(hover:none)]:opacity-100">
          {actions}
        </div>
      ) : null}
      {!disabled ? <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...DRAG_GRIP}
        onKeyDown={gesture?.onKeyDown}
        aria-label={t('board.card.drag', { number: card.number })}
        className={cx(
          'flex size-11 items-center justify-center cursor-grab touch-none rounded text-ink-faint md:size-6 pointer-coarse:active:text-ink',
          'opacity-0 transition-opacity group-hover/card:opacity-100 focus-visible:opacity-100',
          // Touch has no hover, so keep the handle visible.
          '[@media(hover:none)]:opacity-60',
        )}
      >
        <GripVertical size={14} />
      </button> : null}
      </div>
    </div>
  )
  return menu ? <ContextMenu trigger={tile}>{menu}</ContextMenu> : tile
}
