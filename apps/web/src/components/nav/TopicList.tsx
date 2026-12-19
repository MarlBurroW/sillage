import { DndContext, closestCenter, useDroppable, type DragEndEvent, type DragOverEvent } from '@dnd-kit/core'
import { restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { SortableContext, arrayMove, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { newConversationPath, TOPIC_COLORS, type ConversationDto, type TopicDto } from '@sillage/protocol'
import { ArrowDown, ArrowUp, ChevronRight, MoreHorizontal, Pencil, Plus, SquareKanban, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { NavLink, useMatch, useNavigate } from 'react-router-dom'
import { activityTone, useActivity, type ActivityCounts } from '../../lib/activity'
import { useReorderConversations } from '../../lib/conversations'
import { useTranslate } from '../../lib/i18n'
import { useCreateTopic, useDeleteTopic, useFoldedTopics, useReorderTopics, useSetConversationTopic, useTopics, useUpdateTopic } from '../../lib/topics'
import { TopicMark } from '../TopicMark'
import { ConfirmDialog, Menu, MenuItem, MenuLabel, MenuSeparator, MenuSwatch, MenuSwatchRow, cx } from '../ui'
import { Tooltip } from '../ui/Tooltip'
import { useNavChrome } from './chrome'
import { SessionRow, type FavoriteMutation } from './SessionRow'
import { RenameInput, countsLabel, swallowNextClick, useDragSensors } from './shared'

/** Drop targets that stand for a whole group rather than a row: a heading, or "no topic". */
const GROUP_PREFIX = 'topic:'
const NO_COUNTS: ActivityCounts = { awaiting: 0, running: 0, unread: 0 }

/**
 * A project's sessions grouped by topic: those without one first and without a heading, so a
 * project without topics looks as it always did, then each topic under its heading. Rows move
 * between topics by dragging or from their menu; headings fold per account.
 */
export function TopicList({ projectId, active, matches, filtering, toggleFavorite, creating, onCreated }: {
  projectId: string
  /** The project's followed sessions, in their manual order. */
  active: ConversationDto[]
  matches: (conversation: ConversationDto) => boolean
  /** A filter is typed: every topic with a match opens, the others hide, nothing drags. */
  filtering: boolean
  toggleFavorite: FavoriteMutation
  /** A topic being named, opened by the heading's button or a row's "New topic…" for that row. */
  creating: { conversationId: string | null } | null
  onCreated: () => void
}) {
  const t = useTranslate()
  const { onNavigate } = useNavChrome()
  const { data: topics = [] } = useTopics(projectId)
  const { folded, setFolded } = useFoldedTopics()
  const reorder = useReorderConversations(projectId)
  const setTopic = useSetConversationTopic()
  const createTopic = useCreateTopic(projectId)
  const sensors = useDragSensors()
  const openId = useMatch('/p/:projectId/c/:conversationId')?.params.conversationId
  const activity = useActivity(active, openId)
  const [dragging, setDragging] = useState(false)
  const [overGroup, setOverGroup] = useState<string | null | undefined>(undefined)

  // A session whose topic is unknown here (deleted meanwhile, not loaded yet) sits with the loose ones.
  const known = useMemo(() => new Set(topics.map((topic) => topic.id)), [topics])
  const topicOf = (conversation: ConversationDto) => (conversation.topicId && known.has(conversation.topicId) ? conversation.topicId : null)
  const byId = useMemo(() => new Map(active.map((entry) => [entry.id, entry])), [active])
  const loose = active.filter((entry) => topicOf(entry) === null)
  const groups = topics.map((topic) => ({ topic, rows: active.filter((entry) => topicOf(entry) === topic.id) }))
  // What a folded heading still says: the strongest state among the rows it hides.
  const countsOf = (topicId: string): ActivityCounts => {
    const hidden = (entry: { conversation: ConversationDto }) => entry.conversation.topicId === topicId && entry.conversation.id !== openId
    return {
      awaiting: activity.awaiting.filter(hidden).length,
      running: activity.running.filter(hidden).length,
      unread: activity.unread.filter(hidden).length,
    }
  }

  const groupOf = (id: string): string | null =>
    id.startsWith(GROUP_PREFIX) ? id.slice(GROUP_PREFIX.length) || null : (byId.get(id) ? topicOf(byId.get(id)!) : null)

  const onDragOver = (event: DragOverEvent) => setOverGroup(event.over ? groupOf(String(event.over.id)) : undefined)
  const onDragEnd = (event: DragEndEvent) => {
    // Dragging ends with mouseup on the link, causing a click: suppress it or moving opens the conversation.
    swallowNextClick()
    setDragging(false)
    setOverGroup(undefined)
    const { active: dragged, over } = event
    if (!over || dragged.id === over.id) return
    const id = String(dragged.id)
    const overId = String(over.id)
    const from = groupOf(id)
    const to = groupOf(overId)
    if (from !== to) setTopic.mutate({ id, topicId: to })
    // The visual order, rows of each group together, is the order written back.
    const ids = [...loose, ...groups.flatMap((group) => group.rows)].map((entry) => entry.id)
    let next: string[]
    if (!overId.startsWith(GROUP_PREFIX) && from === to) {
      next = arrayMove(ids, ids.indexOf(id), ids.indexOf(overId))
    } else {
      next = ids.filter((entry) => entry !== id)
      // Onto a row: before it. Onto a heading: first in that topic.
      const at = overId.startsWith(GROUP_PREFIX) ? next.findIndex((entry) => groupOf(entry) === to) : next.indexOf(overId)
      next.splice(at === -1 ? next.length : at, 0, id)
    }
    if (next.some((entry, index) => entry !== ids[index])) reorder.mutate(next)
  }

  const row = (conversation: ConversationDto) => (
    <SessionRow key={conversation.id} conversation={conversation} toggleFavorite={toggleFavorite} draggable={!filtering} onNavigate={onNavigate} />
  )
  const shownLoose = loose.filter(matches)

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis]}
      onDragStart={() => setDragging(true)} onDragOver={onDragOver} onDragEnd={onDragEnd}
      onDragCancel={() => { swallowNextClick(); setDragging(false); setOverGroup(undefined) }}>
      <ul className="flex flex-col gap-px">
        <SortableContext items={shownLoose.map((entry) => entry.id)} strategy={verticalListSortingStrategy}>
          {shownLoose.map(row)}
        </SortableContext>
        {/* While a row is dragged and nothing is loose, a zone takes it out of every topic. */}
        {dragging && loose.length === 0 && topics.length > 0 ? <LooseZone over={overGroup === null} /> : null}
      </ul>
      {creating ? (
        <div className="nav-topic nav-topic-head nav-topic-naming">
          <RenameInput value="" onCancel={onCreated} onCommit={(name) => {
            onCreated()
            if (!name.trim()) return
            createTopic.mutate({ name }, {
              onSuccess: (topic) => {
                if (creating.conversationId) setTopic.mutate({ id: creating.conversationId, topicId: topic.id })
              },
            })
          }} className="nav-topic-input" />
        </div>
      ) : null}
      {createTopic.isError ? <p role="alert" className="px-3 pt-1 text-xs text-critical">{createTopic.error.message}</p> : null}
      {groups.map(({ topic, rows }, index) => {
        const shown = rows.filter(matches)
        if (filtering && shown.length === 0) return null
        const isFolded = !filtering && folded.has(topic.id)
        // The open session stays in sight under its folded heading.
        const visible = isFolded ? shown.filter((entry) => entry.id === openId) : shown
        return (
          <section key={topic.id} className="nav-topic" aria-label={topic.name} data-topic={topic.id}>
            <TopicHeading projectId={projectId} topic={topic} count={rows.length} folded={isFolded}
              counts={isFolded ? countsOf(topic.id) : NO_COUNTS} first={index === 0} last={index === groups.length - 1}
              topics={topics} droppable={dragging} over={dragging && overGroup === topic.id}
              onToggle={() => setFolded(topic.id, !isFolded)} />
            {visible.length > 0 ? (
              <ul className="flex flex-col gap-px">
                <SortableContext items={visible.map((entry) => entry.id)} strategy={verticalListSortingStrategy}>
                  {visible.map(row)}
                </SortableContext>
              </ul>
            ) : !isFolded && !filtering ? (
              <NavLink to={newConversationPath(projectId, { topic: topic.id })} onClick={onNavigate} className="nav-topic-empty">
                <Plus size={13} />{t('shell.project.newSession')}
              </NavLink>
            ) : null}
          </section>
        )
      })}
    </DndContext>
  )
}

function LooseZone({ over }: { over: boolean }) {
  const t = useTranslate()
  const { setNodeRef } = useDroppable({ id: GROUP_PREFIX })
  return <li ref={setNodeRef} className={cx('nav-topic-loose', over && 'nav-topic-drop')}>{t('shell.topics.none')}</li>
}

/**
 * A topic's heading: its mark, its name in small capitals and a rule, so it never reads as an
 * unread session. Folded, it keeps the one mark the rail would give its hidden rows.
 */
function TopicHeading({ projectId, topic, topics, count, folded, counts, first, last, droppable, over, onToggle }: {
  projectId: string
  topic: TopicDto
  topics: TopicDto[]
  count: number
  folded: boolean
  counts: ActivityCounts
  first: boolean
  last: boolean
  droppable: boolean
  over: boolean
  onToggle: () => void
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const { onNavigate } = useNavChrome()
  const update = useUpdateTopic(projectId)
  const remove = useDeleteTopic(projectId)
  const reorder = useReorderTopics(projectId)
  const [renaming, setRenaming] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const { setNodeRef } = useDroppable({ id: `${GROUP_PREFIX}${topic.id}`, disabled: !droppable })
  const tone = activityTone(counts)
  const move = (step: -1 | 1) => {
    const ids = topics.map((entry) => entry.id)
    const from = ids.indexOf(topic.id)
    reorder.mutate(arrayMove(ids, from, from + step))
  }
  const go = (path: string) => { navigate(path); onNavigate() }

  return (
    <div ref={setNodeRef} className={cx('nav-topic-head', over && 'nav-topic-drop')} data-folded={folded}>
      {renaming ? (
        <RenameInput value={topic.name} onCancel={() => setRenaming(false)} onCommit={(name) => {
          setRenaming(false)
          if (name.trim() && name.trim() !== topic.name) update.mutate({ id: topic.id, name })
        }} className="nav-topic-input" />
      ) : (
        <button type="button" className="nav-topic-toggle" aria-expanded={!folded} onClick={onToggle}
          onDoubleClick={(event) => { event.preventDefault(); setRenaming(true) }}
          aria-label={t(folded ? 'shell.topics.unfold' : 'shell.topics.fold', { name: topic.name, count })}>
          <TopicMark topic={topic} />
          <span className="nav-topic-name">{topic.name}</span>
          <span className="nav-topic-count">{count}</span>
          {tone ? (
            <Tooltip label={countsLabel(counts, t)}>
              <span className={cx('nav-inline-dot', `nav-tone-${tone}`)} role="img" aria-label={countsLabel(counts, t)} />
            </Tooltip>
          ) : null}
          <span className="nav-topic-rule" />
          <ChevronRight size={12} className="nav-topic-chevron" aria-hidden />
        </button>
      )}
      {renaming ? null : (
        <span className="nav-topic-actions">
          <Tooltip label={t('shell.topics.newSession')}>
            <NavLink to={newConversationPath(projectId, { topic: topic.id })} onClick={onNavigate} aria-label={t('shell.topics.newSessionIn', { name: topic.name })} className="nav-topic-action nav-topic-new">
              <Plus size={13} />
            </NavLink>
          </Tooltip>
          <Menu trigger={<button type="button" className="nav-topic-action" aria-label={t('shell.topics.actions', { name: topic.name })}><MoreHorizontal size={14} /></button>}>
            <MenuItem icon={<Plus size={14} />} onSelect={() => go(newConversationPath(projectId, { topic: topic.id }))}>{t('shell.topics.newSession')}</MenuItem>
            <MenuItem icon={<SquareKanban size={14} />} onSelect={() => go(`/p/${projectId}/board?topic=${topic.id}`)}>{t('shell.topics.cards')}</MenuItem>
            <MenuItem icon={<Pencil size={14} />} onSelect={() => setRenaming(true)}>{t('shell.rename')}</MenuItem>
            <MenuItem icon={<ArrowUp size={14} />} disabled={first} onSelect={() => move(-1)}>{t('shell.topics.up')}</MenuItem>
            <MenuItem icon={<ArrowDown size={14} />} disabled={last} onSelect={() => move(1)}>{t('shell.topics.down')}</MenuItem>
            <MenuSeparator />
            <MenuLabel>{t('shell.topics.color')}</MenuLabel>
            <MenuSwatchRow>
              {TOPIC_COLORS.map((color) => (
                <MenuSwatch key={color} color={color} selected={topic.color.toUpperCase() === color} label={color}
                  onSelect={() => update.mutate({ id: topic.id, color })} />
              ))}
            </MenuSwatchRow>
            <MenuSeparator />
            <MenuItem icon={<Trash2 size={14} />} tone="critical" onSelect={() => setConfirming(true)}>{t('shell.topics.delete')}</MenuItem>
          </Menu>
        </span>
      )}
      <ConfirmDialog open={confirming} onOpenChange={setConfirming} tone="critical" title={t('shell.topics.deleteTitle', { name: topic.name })}
        confirmLabel={t('shell.topics.delete')} busy={remove.isPending}
        onConfirm={() => remove.mutate(topic.id, { onSuccess: () => setConfirming(false) })}>
        <p className="text-sm text-ink-soft">{t('shell.topics.deleteBody')}</p>
      </ConfirmDialog>
    </div>
  )
}
