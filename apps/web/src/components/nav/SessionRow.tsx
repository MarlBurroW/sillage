import { useDraggable, useDroppable } from '@dnd-kit/core'
import { conversationPath, newConversationPath, sessionReference, worktreeDisplayState } from '@sillage/protocol'
import type { ConversationDto, ProjectDto } from '@sillage/protocol'
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, Check, FolderInput, FolderPlus, Info, Link2, Minus, MoreHorizontal, Pencil, Star, Trash2 } from 'lucide-react'
import { useContext, useState } from 'react'
import { useMatch, useNavigate } from 'react-router-dom'
import { opensHere } from '../../lib/activity'
import { ask } from '../../lib/ask'
import { useCopy } from '../../lib/clipboard'
import {
  useArchiveConversation,
  useDeleteConversation,
  useRenameConversation,
  type useToggleFavorite,
} from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { projectViewPath, useProjectView } from '../../lib/project-view'
import { isUnread } from '../../lib/reads'
import { presentSignal, type SignalFamily } from '../../lib/signals'
import { AgentIcon } from '../AgentIcon'
import { SessionOriginBadge } from '../SessionOriginBadge'
import { ProjectAvatar } from '../ProjectAvatar'
import { useSessionDetails } from '../SessionPreview'
import { ContextMenuItem, ContextMenuSeparator, ContextMenuSub, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, MenuSub, SideDot, SideRow, type SideRowProps } from '../ui'
import { useAfterMenu } from '../ui/Menu'
import { useMediaQuery, usePhoneLayout } from '../../lib/viewport'
import { useSetConversationTopic, useTopics } from '../../lib/topics'
import { useConversationWorktree } from '../../lib/worktrees'
import { TopicMark } from '../TopicMark'
import { WorktreeStateIcon } from '../WorktreeTag'
import { LandingContext } from './landing'
import { useSessionState } from './session-state'
import { RenameInput } from './shared'
import { TopicCreationContext } from './topic-creation'
import { SESSION_ROW_FIELDS, sessionRowFields, sessionRowLines, sessionRows } from '../../lib/session-rows'
import { SessionRowLines } from './SessionRowLines'

export type FavoriteMutation = ReturnType<typeof useToggleFavorite>

/** Up and down among the rows of its group, for who does not drag it; null at the end of them. */
export interface SessionMoves { up: (() => void) | null; down: (() => void) | null }

/** One meaning per colour, as everywhere a state is marked. */
const STATE_COLORS: Record<SignalFamily, string> = {
  working: 'var(--sg-accent)', scheduled: 'var(--sg-loop)', awaiting: 'var(--sg-caution)', broken: 'var(--sg-critical)',
}

/**
 * What a row says of its session: on its first line the title and a tail packed in one order, under it
 * what the reader's preset adds (Settings › Appearance). `project` names where it lives, in lists that
 * span projects; `null` stands for a personal discussion.
 */
function useSessionLine(conversation: ConversationDto, project: ProjectDto | null | undefined, current: boolean) {
  const t = useTranslate()
  const { signals, metrics, pushedSeq } = useSessionState(conversation)
  const preset = sessionRows.use()
  const fields = sessionRowFields(preset)
  const multiLine = sessionRowLines(SESSION_ROW_FIELDS[preset]) > 1
  const worktree = useConversationWorktree(conversation)
  const tree = worktree ? worktreeDisplayState(worktree) : conversation.worktreeId ? 'unknown' : null
  const present = presentSignal(signals)
  const loop = signals.find((signal) => signal.kind === 'loop') ?? null
  // The open one is being read: its own read mark comes back from the server a moment later.
  const unread = !current && isUnread(conversation, pushedSeq)
  // State in words under the title replaces the dots.
  const dots = !fields.has('state')
  const { card } = conversation
  const line = {
    icon: <AgentIcon agent={conversation.agent} size={16} />,
    title: conversation.title,
    current,
    unread,
    faded: conversation.archivedAt !== null,
    detail: project === undefined || multiLine ? undefined
      : <>{project ? <ProjectAvatar project={project} className="size-3" /> : null}<span className="truncate" data-session-project="">{project?.name ?? t('discussions.title')}</span></>,
    lines: multiLine ? <SessionRowLines conversation={conversation} fields={fields} signals={signals} metrics={metrics} unread={unread} /> : undefined,
    star: fields.has('star') && conversation.favorite ? <Star size={10} role="img" aria-label={t('shell.favorites.heading')} /> : null,
    card: <>
      {/* Across projects, the mark of its own beside the title: the lines below are the session's. */}
      {multiLine && project ? <span role="img" aria-label={project.name} data-session-project="" className="flex"><ProjectAvatar project={project} className="size-3" /></span> : null}
      {/* The number says which work of the board a session carries; its details name it. */}
      {fields.has('card') && card ? <span role="img" className="desk-side-card" aria-label={t('shell.conversation.card', { number: card.number, title: card.title })}>#{card.number}</span> : null}
    </>,
    state: dots && present ? <SideDot label={present.label} color={STATE_COLORS[present.family]} /> : null,
    loop: dots && loop ? <SideDot label={loop.label} color={STATE_COLORS[loop.family]} /> : null,
    // With its branch under the title, it is there already.
    tree: tree && !fields.has('branch') ? <span role="img" aria-label={t(`worktrees.state.${tree}`)} className="flex"><WorktreeStateIcon state={tree} size={16} /></span> : null,
    age: fields.has('age') ? conversation.updatedAt : undefined,
    tail: conversation.origin ? <SessionOriginBadge origin={conversation.origin} /> : null,
  } satisfies Partial<SideRowProps>
  return { line, signals, metrics, treeInRow: fields.has('branch'), preset }
}

/** The copy of a row that follows the pointer. */
export function CarriedSession({ conversation }: { conversation: ConversationDto }) {
  const { line } = useSessionLine(conversation, undefined, false)
  return <SideRow {...line} unread={false} className="nav-carried" />
}

/**
 * One session, wherever it is listed. Lists spanning projects pass `project` so the row names where
 * the session lives; a project's own list leaves it out.
 */
export function SessionRow({
  conversation,
  toggleFavorite,
  draggable = true,
  moves,
  project,
  to,
  onOpen,
  current,
}: {
  conversation: ConversationDto
  toggleFavorite: FavoriteMutation
  /** Named under the title in lists that span projects; `null` stands for a personal discussion. */
  project?: ProjectDto | null
  /** False in Favorites, whose order is not the reader's: nothing there says where a row would land. */
  draggable?: boolean
  /** What dragging does, for its menu. */
  moves?: SessionMoves
  /** Where the row leads when not to the conversation's own page: Activity opens it over its wall. */
  to?: string
  /** What a click does in place of following that link. */
  onOpen?: () => void
  /** Marks the row when `to` decides what is open; the conversation route decides otherwise. */
  current?: boolean
}) {
  const t = useTranslate()
  const rename = useRenameConversation()
  const projectMatch = useMatch('/p/:projectId/c/:conversationId')
  const personalMatch = useMatch('/discussions/:conversationId')
  const openMatch = projectMatch ?? personalMatch
  const isOpen = current ?? openMatch?.params.conversationId === conversation.id
  const { line, signals, metrics, treeInRow, preset } = useSessionLine(conversation, project, isOpen)
  const [editing, setEditing] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const { dragged, landing } = useContext(LandingContext)
  const details = useSessionDetails({ conversation, metrics, signals, treeInRow, disabled: menuOpen || dragged !== null })

  // Renaming adds an input, whose text is selected with the mouse. Archived rows have no place to land.
  const movable = draggable && conversation.archivedAt === null && !editing
  const { listeners, setNodeRef: carry } = useDraggable({ id: conversation.id, disabled: !movable })
  const { setNodeRef: receive } = useDroppable({ id: conversation.id, disabled: !movable })
  const row = (node: HTMLElement | null) => { carry(node); receive(node) }

  const menu = (variant: 'context' | 'dropdown') => (
    <ConversationMenuItems variant={variant} conversation={conversation} toggleFavorite={toggleFavorite} moves={moves} onRename={() => setEditing(true)} onDetails={details.open} />
  )
  return (
    <SideRow {...line} {...(movable ? listeners : {})} ref={row}
      to={to ?? conversationPath(conversation)}
      onClick={(event) => {
        if (!onOpen || !opensHere(event)) return
        event.preventDefault()
        onOpen()
      }}
      onDoubleClick={(event) => {
        if (!conversation.isOwner || !(event.target as Element).closest('.desk-open')) return
        event.preventDefault()
        setEditing(true)
      }}
      naming={editing ? (
        <RenameInput value={conversation.title} label={t('shell.rename')} onCancel={() => setEditing(false)} onCommit={(draft) => {
          setEditing(false)
          const title = draft.trim()
          if (title && title !== conversation.title) rename.mutate({ id: conversation.id, title })
        }} className="nav-rename" />
      ) : undefined}
      around={details.around}
      actions={<>
        {details.details}
        <Menu onOpenChange={setMenuOpen} trigger={<IconButton size="sm" label={t('shell.conversation.actions')} data-session-menu=""><MoreHorizontal size={16} /></IconButton>}>
          {menu('dropdown')}
        </Menu>
      </>}
      menu={menu('context')} onMenuChange={setMenuOpen}
      className="select-none"
      data-sidebar-session={conversation.id} data-session-rows={preset} data-sortable={movable ? '' : undefined}
      data-moving={dragged === conversation.id ? '' : undefined} data-land={landing?.id === conversation.id ? landing.side : undefined} />
  )
}

/**
 * Conversation actions shared by ellipsis dropdown and row context menu: one list, two Radix
 * primitives with separate entries, like explorer actions.
 */
export function ConversationMenuItems({
  variant,
  conversation,
  toggleFavorite,
  moves,
  onRename,
  onDetails,
}: {
  variant: 'context' | 'dropdown'
  conversation: ConversationDto
  toggleFavorite: FavoriteMutation
  moves?: SessionMoves
  onRename: () => void
  onDetails?: () => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const after = useAfterMenu()
  const { copy, state: copyState } = useCopy()
  const remove = useDeleteConversation()
  const setArchived = useArchiveConversation()
  const isArchived = conversation.archivedAt !== null
  const navigate = useNavigate()
  const projectMatch = useMatch('/p/:projectId/c/:conversationId')
  const personalMatch = useMatch('/discussions/:conversationId')
  const openMatch = projectMatch ?? personalMatch
  const projectView = useProjectView(conversation.projectId ?? '')
  const Item = variant === 'context' ? ContextMenuItem : MenuItem
  const Separator = variant === 'context' ? ContextMenuSeparator : MenuSeparator
  // A submenu has room on neither side of the menu there: its choices stand in the menu itself.
  const flat = useMediaQuery('(max-width: 47.99rem)')
  const topics = conversation.projectId && !isArchived ? <TopicItems variant={variant} conversation={conversation} flat={flat} /> : null

  return (
    <>
      {/* On larger screens a panel beside the row, which would take the focus coming back from the menu for a press outside. */}
      {onDetails ? <Item icon={<Info size={14} />} onSelect={() => phone ? onDetails() : after(onDetails)}>{t('shell.conversation.details')}</Item> : null}
      <Item icon={<Star size={14} />} disabled={toggleFavorite.isPending} onSelect={() => toggleFavorite.mutate({ id: conversation.id, favorite: !conversation.favorite })}>
        {conversation.favorite ? t('shell.conversation.unfavorite') : t('shell.conversation.favorite')}
      </Item>
      <Item icon={<Link2 size={14} />} onSelect={event => { event.preventDefault(); copy(sessionReference(conversation.id)) }}>
        {t(copyState === 'copied' ? 'sessionRef.copied' : copyState === 'failed' ? 'sessionRef.copyFailed' : 'sessionRef.copy')}
      </Item>
      {flat ? null : topics}
      {moves ? <>
        <Item icon={<ArrowUp size={14} />} disabled={!moves.up} onSelect={() => moves.up?.()}>{t('shell.topics.up')}</Item>
        <Item icon={<ArrowDown size={14} />} disabled={!moves.down} onSelect={() => moves.down?.()}>{t('shell.topics.down')}</Item>
      </> : null}
      {conversation.isOwner ? (
        <>
          <Separator />
          <Item icon={<Pencil size={14} />} opensField onSelect={onRename}>
            {t('shell.rename')}
          </Item>
          <Item
            icon={isArchived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
            onSelect={() => setArchived.mutate({ id: conversation.id, archived: !isArchived })}
          >
            {isArchived ? t('shell.conversation.unarchive') : t('shell.conversation.archive')}
          </Item>
          {/* As many lines as the project has topics: they must not push what the row itself does out of sight. */}
          {flat ? topics : null}
          <Separator />
          <Item
            icon={<Trash2 size={14} />}
            tone="critical"
            onSelect={async () => {
              const body = t(conversation.projectId ? 'shell.conversation.deleteConfirm.body' : 'discussions.deleteConfirm.body')
              if (!await ask({ title: t('shell.conversation.deleteConfirm', { title: conversation.title }), body, confirmLabel: t('shell.delete') })) return
              const wasOpen = openMatch?.params.conversationId === conversation.id
              remove.mutate(conversation.id, {
                // Leave the view only if it is the deleted conversation, falling back to the
                // project's usual landing view rather than choosing a new home preference.
                onSuccess: () => {
                  if (wasOpen) navigate(conversation.projectId ? projectViewPath(conversation.projectId, projectView) : newConversationPath(null))
                },
              })
            }}
          >
            {t('shell.delete')}
          </Item>
        </>
      ) : flat ? topics : null}
    </>
  )
}

/**
 * "Move to": the project's topics, "no topic" and, in the project column, a new topic named in
 * place. Anyone who sees a shared project files its sessions, as anyone reorders them; the menu
 * appears without topics too, since it is where the first one is made from a row.
 */
function TopicItems({ variant, conversation, flat }: { variant: 'context' | 'dropdown'; conversation: ConversationDto; flat: boolean }) {
  const t = useTranslate()
  const { data: topics = [] } = useTopics(conversation.projectId)
  const setTopic = useSetConversationTopic()
  const requestTopic = useContext(TopicCreationContext)
  const current = topics.find((topic) => topic.id === conversation.topicId) ?? null
  if (topics.length === 0 && !requestTopic) return null
  const Sub = variant === 'context' ? ContextMenuSub : MenuSub
  const Item = variant === 'context' ? ContextMenuItem : MenuItem
  const Separator = variant === 'context' ? ContextMenuSeparator : MenuSeparator
  const choose = (topicId: string | null) => { if (topicId !== (current?.id ?? null)) setTopic.mutate({ id: conversation.id, topicId }) }
  const choices = (
    <>
      {topics.map((topic) => (
        <Item key={topic.id} icon={<span className="grid size-[14px] place-items-center"><TopicMark topic={topic} /></span>} onSelect={() => choose(topic.id)}>
          <span className="min-w-0 flex-1 truncate">{topic.name}</span>
          {topic.id === current?.id ? <Check size={13} className="shrink-0 text-accent roomy:size-3.5" aria-label={t('shell.topics.current')} /> : null}
        </Item>
      ))}
      <Item icon={<Minus size={14} />} onSelect={() => choose(null)}>
        <span className="min-w-0 flex-1 truncate">{t('shell.topics.none')}</span>
        {current === null ? <Check size={13} className="shrink-0 text-accent roomy:size-3.5" aria-label={t('shell.topics.current')} /> : null}
      </Item>
      {requestTopic ? (
        <>
          <Separator />
          <Item icon={<FolderPlus size={14} />} onSelect={() => requestTopic(conversation.id)}>{t('shell.topics.newFor')}</Item>
        </>
      ) : null}
    </>
  )
  if (flat) {
    return (
      <>
        <Separator />
        <MenuLabel>{t('shell.topics.moveTo')}</MenuLabel>
        {choices}
      </>
    )
  }
  return (
    <Sub icon={<FolderInput size={14} />} label={t('shell.topics.moveTo')} hint={current?.name ?? t('shell.topics.none')}>
      {choices}
    </Sub>
  )
}
