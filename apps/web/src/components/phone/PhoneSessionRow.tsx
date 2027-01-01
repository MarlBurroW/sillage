import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { conversationPath, worktreeDisplayState, type ConversationDto, type ProjectDto } from '@sillage/protocol'
import { RefreshCw, Star } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useRenameConversation } from '../../lib/conversations'
import { formatDateTime, formatListDate } from '../../lib/dates'
import { formatClock } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { useNow } from '../../lib/now'
import { isUnread } from '../../lib/reads'
import { useSessionDoing } from '../../lib/session-doing'
import { useLiveMetrics } from '../../lib/conversation-status'
import { presentSignal, type Signal } from '../../lib/signals'
import { typingIndicator } from '../../lib/typing-indicator'
import { useConversationWorktree } from '../../lib/worktrees'
import { AgentIcon } from '../AgentIcon'
import { TypingIndicator } from '../chat/TypingIndicator'
import { ConversationMenuItems, type FavoriteMutation } from '../nav/SessionRow'
import { useSessionState } from '../nav/session-state'
import { RenameInput } from '../nav/shared'
import { SessionDetails } from '../SessionPreview'
import { SessionOriginBadge } from '../SessionOriginBadge'
import { WorktreeStateIcon } from '../WorktreeTag'
import { ContextMenu, cx } from '../ui'
import * as Sheet from '../ui/Sheet'

/**
 * A session in a list of the phone: which CLI, its title, the state of its tree and the one thing
 * worth knowing now, and at the end when, or that it is at work. A tap opens it, a held finger gives
 * its menu, and moving on from there carries it (lib/drag-sensors.ts).
 */
export function PhoneSessionRow({ conversation, toggleFavorite, project, current = false, sortable = false, marked = true, menu }: {
  conversation: ConversationDto
  toggleFavorite: FavoriteMutation
  /**
   * In a list that spans projects, named first on the second line; `null` stands for a personal
   * discussion. How long it has worked then stands at the end, and one at rest says how it ended.
   */
  project?: ProjectDto | null
  /** The one last opened here: found again at a glance on the way back. */
  current?: boolean
  sortable?: boolean
  /** Off in a list of nothing but unread sessions, where the mark would say nothing. */
  marked?: boolean
  /** Entries of the list's own, before those every session has. */
  menu?: ReactNode
}) {
  const t = useTranslate()
  const rename = useRenameConversation()
  const { signals, metrics } = useSessionState(conversation)
  const [editing, setEditing] = useState(false)
  const [details, setDetails] = useState(false)
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: conversation.id, disabled: !sortable || editing })
  const style = { transform: CSS.Transform.toString(transform), transition }

  if (editing) {
    return (
      <li ref={setNodeRef} style={style} className="list-line" data-phone-session={conversation.id}>
        <AgentIcon agent={conversation.agent} size={24} />
        <RenameInput value={conversation.title} onCancel={() => setEditing(false)} onCommit={(draft) => {
          setEditing(false)
          const title = draft.trim()
          if (title && title !== conversation.title) rename.mutate({ id: conversation.id, title })
        }} className="phone-rename" />
      </li>
    )
  }

  return (
    <>
      <ContextMenu title={conversation.title} trigger={
        <li ref={setNodeRef} style={style} {...listeners} data-phone-session={conversation.id} className={cx(isDragging && 'phone-left')}>
          <PhoneSessionLine conversation={conversation} project={project} current={current} marked={marked} />
        </li>
      }>
        {menu}
        <ConversationMenuItems variant="context" conversation={conversation} toggleFavorite={toggleFavorite} onRename={() => setEditing(true)} onDetails={() => setDetails(true)} />
      </ContextMenu>
      <Sheet.Root open={details} onOpenChange={setDetails}>
        <Sheet.Content aria-label={conversation.title} data-session-details-sheet
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            document.querySelector<HTMLElement>(`[data-phone-session="${conversation.id}"] a`)?.focus({ preventScroll: true })
          }}>
          <Sheet.Header title={t('shell.conversation.details')} />
          <Sheet.Body><SessionDetails conversation={conversation} metrics={metrics} signals={signals} /></Sheet.Body>
        </Sheet.Content>
      </Sheet.Root>
    </>
  )
}

/** The line itself, without what one does with it: also the copy that follows the finger. */
export function PhoneSessionLine({ conversation, project, current = false, marked = true }: Pick<Parameters<typeof PhoneSessionRow>[0], 'conversation' | 'project' | 'current' | 'marked'>) {
  const t = useTranslate()
  const { signals, metrics, pushedSeq, status } = useSessionState(conversation)
  const signal = presentSignal(signals)
  const unread = marked && isUnread(conversation, pushedSeq)
  const waiting = status === 'awaiting_input'
  const working = signal?.family === 'working'
  const wave = typingIndicator.use()
  return (
    <Link to={conversationPath(conversation)} className="list-line" data-unread={unread || waiting || (working && project !== undefined) || undefined} data-current={current || undefined}>
      <AgentIcon agent={conversation.agent} size={24} />
      <span className="list-line-text">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="list-line-title">{conversation.title}</span>
          {conversation.favorite ? <Star size={12} aria-label={t('shell.favorites.heading')} className="shrink-0 fill-current text-ink-faint" /> : null}
        </span>
        <Detail conversation={conversation} signals={signals} unread={unread} project={project} />
      </span>
      <span className="list-line-end">
        {working && project !== undefined ? <Elapsed since={metrics.statusChangedAt ?? conversation.updatedAt} bare /> : null}
        {working
          ? <span role="img" aria-label={signal.label} className="flex text-accent"><TypingIndicator variant={wave} size={17} /></span>
          : <time dateTime={new Date(conversation.updatedAt).toISOString()} title={formatDateTime(conversation.updatedAt)}>{formatListDate(conversation.updatedAt)}</time>}
        {waiting ? <i role="img" aria-label={t('signal.awaiting')} className="list-line-dot" data-waiting="" />
          : unread && !working ? <i role="img" aria-label={t('sessionRows.unread')} className="list-line-dot" /> : null}
      </span>
      {conversation.origin ? <SessionOriginBadge origin={conversation.origin} /> : null}
    </Link>
  )
}

/** Shorter than this, a call is over before one has read how long it takes. */
const WORTH_COUNTING_MS = 5_000

/** « · 2:14 », counted while it is on screen; `bare`, the clock alone. */
function Elapsed({ since, bare = false }: { since: number; bare?: boolean }) {
  const spent = Math.max(0, useNow(1_000) - since)
  if (bare) return <span>{formatClock(spent)}</span>
  return spent >= WORTH_COUNTING_MS ? <span className="-ml-0.5 shrink-0 tabular-nums">· {formatClock(spent)}</span> : null
}

/**
 * The state of its tree, always, then the first of these there is to say: what it waits for, what it
 * is doing and since when, what went wrong, what its branch still needs, the branch itself.
 */
function Detail({ conversation, signals, unread, project }: { conversation: ConversationDto; signals: Signal[]; unread: boolean; project: ProjectDto | null | undefined }) {
  const t = useTranslate()
  const tree = useConversationWorktree(conversation)
  const git = tree ? worktreeDisplayState(tree) : conversation.worktreeId ? 'unknown' : null
  const signal = presentSignal(signals)
  const loop = signals.find((entry) => entry.kind === 'loop')
  const doing = useSessionDoing(conversation)
  const card = conversation.card
  const metrics = useLiveMetrics(conversation.id) ?? conversation.metrics
  const place = project === undefined ? null : project?.name ?? t('discussions.title')
  // Among several projects, what it came to says more than its branch.
  const outcome = place !== null && metrics.lastMessage?.role === 'assistant' ? metrics.lastMessage.text : null

  const said = doing ? <span className="truncate">{doing.text}</span>
    : signal ? <span className={cx('truncate', signal.family === 'broken' && 'text-critical')}>{signal.label}</span>
      : <span className="truncate">{outcome ? outcome :
        // Merged one way or another: the state is the news, the branch is on its way out.
        git && ['missing', 'leftovers', 'unpushed', 'merged'].includes(git) ? t(`worktrees.state.${git}`)
          : tree ? [tree.branch || tree.name, card ? `#${card.number}` : null].filter(Boolean).join(' · ')
            : card ? `#${card.number} · ${card.title}`
              : t(unread ? 'sessionRows.unread' : 'phoneNav.session.done')}</span>
  return (
    <span className="list-line-detail">
      {git ? <span role="img" aria-label={t(`worktrees.state.${git}`)} className="flex"><WorktreeStateIcon state={git} size={13} /></span> : null}
      {place === null ? null : <span className="max-w-[45%] shrink-0 truncate">{place}</span>}
      {place === null ? null : <span aria-hidden>·</span>}
      {said}
      {/* Beside the text rather than in it: a long command must not cut the clock. */}
      {doing && !doing.asks && place === null ? <Elapsed since={doing.since} /> : null}
      {loop ? <RefreshCw size={12} aria-label={loop.label} className="shrink-0" /> : null}
    </span>
  )
}
