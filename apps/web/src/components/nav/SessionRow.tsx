import { conversationPath, newConversationPath, sessionReference } from '@sillage/protocol'
import type { ConversationDto, ProjectDto } from '@sillage/protocol'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Archive, ArchiveRestore, Check, FolderInput, FolderPlus, Link2, Minus, MoreHorizontal, Pencil, Star, Trash2 } from 'lucide-react'
import { useContext, useMemo, useState } from 'react'
import { NavLink, useMatch, useNavigate } from 'react-router-dom'
import { opensHere } from '../../lib/activity'
import { useCopy } from '../../lib/clipboard'
import {
  useArchiveConversation,
  useDeleteConversation,
  useRenameConversation,
  type useToggleFavorite,
} from '../../lib/conversations'
import { useLiveBackground, useLiveLoops, useLiveMetrics, useLiveSeq, useLiveStatus } from '../../lib/conversation-status'
import { compactRelativeDate, relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { projectViewPath, useProjectView } from '../../lib/project-view'
import { isUnread } from '../../lib/reads'
import { buildSidebarSignals, presentSignal } from '../../lib/signals'
import { AgentIcon } from '../AgentIcon'
import { SignalDot } from '../chat/Signals'
import { ProjectAvatar } from '../ProjectAvatar'
import { SessionPreview } from '../SessionPreview'
import { ContextMenu, ContextMenuItem, ContextMenuSeparator, ContextMenuSub, Menu, MenuItem, MenuLabel, MenuSeparator, MenuSub, cx } from '../ui'
import { useMediaQuery } from '../../lib/viewport'
import { useSetConversationTopic, useTopics } from '../../lib/topics'
import { TopicMark } from '../TopicMark'
import { RenameInput, useContextMenuEnabled } from './shared'
import { TopicCreationContext } from './topic-creation'
import { SESSION_ROW_FIELDS, sessionRowFields, sessionRowLines, useSessionRows } from '../../lib/session-rows'
import { SessionRowLines } from './SessionRowLines'

export type FavoriteMutation = ReturnType<typeof useToggleFavorite>

/**
 * One session, wherever it is listed. Lists spanning projects pass `project` so the row names where
 * the session lives; a project's own list leaves it out.
 */
export function SessionRow({
  conversation,
  toggleFavorite,
  onNavigate,
  draggable = true,
  project,
  to,
  onOpen,
  current,
}: {
  conversation: ConversationDto
  toggleFavorite: FavoriteMutation
  onNavigate: () => void
  /** Named under the title in lists that span projects; `null` stands for a personal discussion. */
  project?: ProjectDto | null
  /**
   * False in Favorites, outside drag contexts: order follows the list and a draggable row would
   * have no drop container.
   */
  draggable?: boolean
  /** Where the row leads when not to the conversation's own page: Activity opens it over its wall. */
  to?: string
  /** What a click does in place of following that link. */
  onOpen?: () => void
  /** Marks the row when `to` decides what is open; the conversation route decides otherwise. */
  current?: boolean
}) {
  const t = useTranslate()
  const rename = useRenameConversation()
  const isArchived = conversation.archivedAt !== null
  const projectMatch = useMatch('/p/:projectId/c/:conversationId')
  const personalMatch = useMatch('/discussions/:conversationId')
  const openMatch = projectMatch ?? personalMatch
  const contextMenu = useContextMenuEnabled()
  const [editing, setEditing] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [contextOpen, setContextOpen] = useState(false)
  // Socket status takes precedence over the load-time list snapshot.
  const status = useLiveStatus(conversation.id) ?? conversation.status
  const background = useLiveBackground(conversation.id)
  const loops = useLiveLoops(conversation.id)
  const pushedSeq = useLiveSeq(conversation.id)
  // Same precedence as status: pushed values override the load-time list. Cold threads have no
  // pushes yet, so list readings remain correct.
  const metrics = useLiveMetrics(conversation.id) ?? conversation.metrics
  const signals = useMemo(
    () => buildSidebarSignals({ status, background, loops }),
    [status, background, loops],
  )
  const present = presentSignal(signals)
  const loop = signals.find((signal) => signal.kind === 'loop') ?? null
  const sortable = draggable && !isArchived
  // What the reader chose rows to say (Settings › Appearance): fields on the title's line, and the
  // lines under it when the preset has any.
  const [preset] = useSessionRows()
  const fields = sessionRowFields(preset)
  const multiLine = sessionRowLines(SESSION_ROW_FIELDS[preset]) > 1

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: conversation.id,
    // Renaming adds an input, so disable dragging to permit text selection. Archived and favorite
    // rows are outside drag contexts and register nothing.
    disabled: !sortable || editing,
  })

  const commit = (draft: string) => {
    setEditing(false)
    const value = draft.trim()
    if (value && value !== conversation.title) {
      rename.mutate({ id: conversation.id, title: value })
    }
  }

  const style = { transform: CSS.Transform.toString(transform), transition }

  if (editing) {
    return (
      <li ref={setNodeRef} style={style}>
        <RenameInput
          value={conversation.title}
          onCommit={commit}
          onCancel={() => setEditing(false)}
          className="h-9 w-full rounded-md border border-accent bg-sunken px-2 text-sm text-ink outline-none"
        />
      </li>
    )
  }

  const isActive = current ?? openMatch?.params.conversationId === conversation.id
  /*
   * Convey unread through ink and weight rather than a third dot: rows hold at most two, and
   * another would compete with current-state signals. New content simply promotes muted text to
   * full ink. Exclude the open thread immediately without awaiting the server because its read
   * cursor is sent later.
   */
  const unread = !isActive && isUnread(conversation, pushedSeq)
  const title = <span className="sidebar-session-title">{conversation.title}</span>
  const marks = (
    <>
      {/* The card number stays visible: it tells which board work a session carries. The preview names it. */}
      {fields.has('card') && conversation.card && <span className="sidebar-session-card" aria-label={t('shell.conversation.card', { number: conversation.card.number, title: conversation.card.title })}>#{conversation.card.number}</span>}
      {fields.has('star') && conversation.favorite && <Star size={10} aria-label={t('shell.favorites.heading')} className="shrink-0 text-ink-faint" />}
      {/* State in words under the title replaces the dots. */}
      {fields.has('state') ? null : <span className="sidebar-session-signals">{present && <SignalDot signal={present} />}{loop && <SignalDot signal={loop} />}</span>}
    </>
  )

  return (
    <ContextMenu disabled={!contextMenu} onOpenChange={setContextOpen} trigger={
      <li ref={setNodeRef} style={style} {...(sortable ? attributes : {})} {...(sortable ? listeners : {})}
        data-sidebar-session={conversation.id}
        data-session-rows={preset}
        className={cx('group/row sidebar-session', project !== undefined && !multiLine && 'sidebar-session-wide', multiLine && 'sidebar-session-multiline', isDragging && 'relative z-10 bg-surface-high opacity-90', isActive && 'sidebar-current', unread && 'sidebar-unread')}>
        <SessionPreview conversation={conversation} metrics={metrics} signals={signals} disabled={menuOpen || contextOpen} treeInRow={fields.has('branch')} trigger={
          <NavLink to={to ?? conversationPath(conversation)} onClick={(event) => {
              onNavigate()
              if (!onOpen || !opensHere(event)) return
              event.preventDefault()
              onOpen()
            }}
            // The router compares paths only, and over the wall every row shares the same one.
            aria-current={isActive ? 'page' : 'false'}
            onDoubleClick={event => { event.preventDefault(); if (conversation.isOwner) setEditing(true) }}
            className="sidebar-session-link">
            <AgentIcon agent={conversation.agent} size={16} />
            {multiLine ? (
              <span className="sidebar-session-text">
                <span className="sidebar-session-line">
                  {title}
                  {/* Across projects, the project's mark beside the title: the lines below are the session's. */}
                  {project ? <span className="sidebar-session-place" aria-label={project.name}><ProjectAvatar project={project} className="size-3" /></span> : null}
                  {marks}
                </span>
                <SessionRowLines conversation={conversation} fields={fields} signals={signals} metrics={metrics} unread={unread} />
              </span>
            ) : (
              <>
                {project === undefined ? title : (
                  <span className="sidebar-session-text">
                    {title}
                    <span className="sidebar-session-project">{project ? <ProjectAvatar project={project} className="size-3" /> : null}<span>{project?.name ?? t('discussions.title')}</span></span>
                  </span>
                )}
                {marks}
              </>
            )}
          </NavLink>}>
          <span className="sidebar-session-actions">
            {fields.has('age') ? <time className="sidebar-session-age" dateTime={new Date(conversation.updatedAt).toISOString()} title={relativeDate(conversation.updatedAt)}>{compactRelativeDate(conversation.updatedAt)}</time> : null}
            <Menu onOpenChange={setMenuOpen} trigger={<button type="button" aria-label={t('shell.conversation.actions')} className="sidebar-session-menu" onPointerDown={event => event.stopPropagation()}><MoreHorizontal size={15} /></button>}>
              <ConversationMenuItems variant="dropdown" conversation={conversation} toggleFavorite={toggleFavorite} onRename={() => setEditing(true)} />
            </Menu>
          </span>
        </SessionPreview>
      </li>}>
      <ConversationMenuItems variant="context" conversation={conversation} toggleFavorite={toggleFavorite} onRename={() => setEditing(true)} />
    </ContextMenu>
  )
}

/**
 * Conversation actions shared by ellipsis dropdown and row context menu: one list, two Radix
 * primitives with separate entries, like explorer actions.
 */
function ConversationMenuItems({
  variant,
  conversation,
  toggleFavorite,
  onRename,
}: {
  variant: 'context' | 'dropdown'
  conversation: ConversationDto
  toggleFavorite: FavoriteMutation
  onRename: () => void
}) {
  const t = useTranslate()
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

  return (
    <>
      <Item icon={<Star size={14} />} disabled={toggleFavorite.isPending} onSelect={() => toggleFavorite.mutate({ id: conversation.id, favorite: !conversation.favorite })}>
        {conversation.favorite ? t('shell.conversation.unfavorite') : t('shell.conversation.favorite')}
      </Item>
      <Item icon={<Link2 size={14} />} onSelect={event => { event.preventDefault(); copy(sessionReference(conversation.id)) }}>
        {t(copyState === 'copied' ? 'sessionRef.copied' : copyState === 'failed' ? 'sessionRef.copyFailed' : 'sessionRef.copy')}
      </Item>
      {conversation.projectId && !isArchived ? <TopicItems variant={variant} conversation={conversation} /> : null}
      {conversation.isOwner ? (
        <>
          <Separator />
          <Item icon={<Pencil size={14} />} onSelect={onRename}>
            {t('shell.rename')}
          </Item>
          <Item
            icon={isArchived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
            onSelect={() => setArchived.mutate({ id: conversation.id, archived: !isArchived })}
          >
            {isArchived ? t('shell.conversation.unarchive') : t('shell.conversation.archive')}
          </Item>
          <Separator />
          <Item
            icon={<Trash2 size={14} />}
            tone="critical"
            onSelect={() => {
              if (!confirm(t(conversation.projectId ? 'shell.conversation.deleteConfirm' : 'discussions.deleteConfirm', { title: conversation.title })))
                return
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
      ) : null}
    </>
  )
}

/**
 * "Move to": the project's topics, "no topic" and, in the project column, a new topic named in
 * place. Anyone who sees a shared project files its sessions, as anyone reorders them; the menu
 * appears without topics too, since it is where the first one is made from a row. On a narrow
 * screen a submenu has room on neither side of the menu, so the choices follow in the menu itself.
 */
function TopicItems({ variant, conversation }: { variant: 'context' | 'dropdown'; conversation: ConversationDto }) {
  const t = useTranslate()
  const { data: topics = [] } = useTopics(conversation.projectId)
  const setTopic = useSetConversationTopic()
  const requestTopic = useContext(TopicCreationContext)
  const current = topics.find((topic) => topic.id === conversation.topicId) ?? null
  const narrow = useMediaQuery('(max-width: 47.99rem)')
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
          {topic.id === current?.id ? <Check size={13} className="shrink-0 text-accent" aria-label={t('shell.topics.current')} /> : null}
        </Item>
      ))}
      <Item icon={<Minus size={14} />} onSelect={() => choose(null)}>
        <span className="min-w-0 flex-1 truncate">{t('shell.topics.none')}</span>
        {current === null ? <Check size={13} className="shrink-0 text-accent" aria-label={t('shell.topics.current')} /> : null}
      </Item>
      {requestTopic ? (
        <>
          <Separator />
          <Item icon={<FolderPlus size={14} />} onSelect={() => requestTopic(conversation.id)}>{t('shell.topics.newFor')}</Item>
        </>
      ) : null}
    </>
  )
  // The context menu never opens on touch screens, so only the dropdown needs the flat form.
  if (narrow && variant === 'dropdown') {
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
