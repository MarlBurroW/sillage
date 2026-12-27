import type { DragEndEvent, DragOverEvent } from '@dnd-kit/core'
import { arrayMove } from '@dnd-kit/sortable'
import { newConversationPath, TOPIC_COLORS, type ConversationDto, type TopicDto } from '@sillage/protocol'
import { ArrowDown, ArrowUp, Pencil, Plus, SquareKanban, Trash2 } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useActivity, type ActivityCounts } from '../../lib/activity'
import { useReorderConversations } from '../../lib/conversations'
import { useDragSensors } from '../../lib/drag-sensors'
import { useTranslate } from '../../lib/i18n'
import { swallowNextClick } from '../../lib/long-press'
import { useCreateTopic, useDeleteTopic, useReorderTopics, useSetConversationTopic, useTopics, useUpdateTopic } from '../../lib/topics'
import { ConfirmDialog, ContextMenuItem, ContextMenuSeparator, ContextMenuSwatch, MenuItem, MenuLabel, MenuSeparator, MenuSwatch, MenuSwatchRow } from '../ui'
import { RenameInput } from './shared'

/**
 * A project's sessions by topic, and what dragging one does. The column and the phone's list draw
 * them their own way.
 */

/** Drop targets that stand for a whole group rather than a row: a heading, or "no topic". */
export const GROUP_PREFIX = 'topic:'

/** `active`: the project's followed sessions, in their manual order. */
export function useTopicGroups(projectId: string, active: ConversationDto[], openId?: string) {
  const { data: topics = [] } = useTopics(projectId)
  const reorder = useReorderConversations(projectId)
  const setTopic = useSetConversationTopic()
  const sensors = useDragSensors()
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
  const countsOf = (topicId: string | null): ActivityCounts => {
    const hidden = (entry: { conversation: ConversationDto }) => topicOf(entry.conversation) === topicId && entry.conversation.id !== openId
    return {
      awaiting: activity.awaiting.filter(hidden).length,
      running: activity.running.filter(hidden).length,
      unread: activity.unread.filter(hidden).length,
    }
  }

  const groupOf = (id: string): string | null =>
    id.startsWith(GROUP_PREFIX) ? id.slice(GROUP_PREFIX.length) || null : (byId.get(id) ? topicOf(byId.get(id)!) : null)

  const end = () => {
    // Dragging ends with mouseup on the link, causing a click: suppress it or moving opens the conversation.
    swallowNextClick()
    setDragging(false)
    setOverGroup(undefined)
  }
  const onDragEnd = (event: DragEndEvent) => {
    end()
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

  return {
    topics, loose, groups, countsOf, dragging,
    /** The group under what is dragged; undefined while there is none. */
    overGroup: dragging ? overGroup : undefined,
    /** For the `DndContext` around the groups. */
    drag: {
      sensors,
      onDragStart: () => setDragging(true),
      onDragOver: (event: DragOverEvent) => setOverGroup(event.over ? groupOf(String(event.over.id)) : undefined),
      onDragEnd,
      onDragCancel: end,
    },
  }
}

/** The name of a topic to come, typed in place; `conversationId` is filed in it once it exists. */
export function TopicCreation({ projectId, creating, onCreated, className }: {
  projectId: string
  /** Opened by the heading's button, or by a row's "New topic…" for that row. */
  creating: { conversationId: string | null } | null
  onCreated: () => void
  className: string
}) {
  const setTopic = useSetConversationTopic()
  const createTopic = useCreateTopic(projectId)
  return <>
    {creating ? (
      <div className={className}>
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
  </>
}

export const DROPDOWN = { Item: MenuItem, Separator: MenuSeparator, Swatch: MenuSwatch }
export const CONTEXT = { Item: ContextMenuItem, Separator: ContextMenuSeparator, Swatch: ContextMenuSwatch }

/** What can be done to a topic: the entries of its menus, and what they open. */
export function useTopicActions({ projectId, topic, topics, first, last }: {
  projectId: string
  topic: TopicDto
  topics: TopicDto[]
  first: boolean
  last: boolean
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const update = useUpdateTopic(projectId)
  const remove = useDeleteTopic(projectId)
  const reorder = useReorderTopics(projectId)
  const [renaming, setRenaming] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const move = (step: -1 | 1) => {
    const ids = topics.map((entry) => entry.id)
    const from = ids.indexOf(topic.id)
    reorder.mutate(arrayMove(ids, from, from + step))
  }
  /** The same entries behind « … » and a held heading. */
  const items = ({ Item, Separator, Swatch }: typeof DROPDOWN | typeof CONTEXT): ReactNode => (
    <>
      <Item icon={<Plus size={14} />} onSelect={() => navigate(newConversationPath(projectId, { topic: topic.id }))}>{t('shell.topics.newSession')}</Item>
      <Item icon={<SquareKanban size={14} />} onSelect={() => navigate(`/p/${projectId}/board?topic=${topic.id}`)}>{t('shell.topics.cards')}</Item>
      <Item icon={<Pencil size={14} />} onSelect={() => setRenaming(true)}>{t('shell.rename')}</Item>
      <Item icon={<ArrowUp size={14} />} disabled={first} onSelect={() => move(-1)}>{t('shell.topics.up')}</Item>
      <Item icon={<ArrowDown size={14} />} disabled={last} onSelect={() => move(1)}>{t('shell.topics.down')}</Item>
      <Separator />
      <MenuLabel>{t('shell.topics.color')}</MenuLabel>
      <MenuSwatchRow>
        {TOPIC_COLORS.map((color) => (
          <Swatch key={color} color={color} selected={topic.color.toUpperCase() === color} label={color}
            onSelect={() => update.mutate({ id: topic.id, color })} />
        ))}
      </MenuSwatchRow>
      <Separator />
      <Item icon={<Trash2 size={14} />} tone="critical" onSelect={() => setConfirming(true)}>{t('shell.topics.delete')}</Item>
    </>
  )
  return {
    items,
    startRenaming: () => setRenaming(true),
    /** Stands in place of the name while it is typed. */
    renaming: renaming ? (
      <RenameInput value={topic.name} onCancel={() => setRenaming(false)} onCommit={(name) => {
        setRenaming(false)
        if (name.trim() && name.trim() !== topic.name) update.mutate({ id: topic.id, name })
      }} className="nav-topic-input" />
    ) : null,
    confirm: (
      <ConfirmDialog open={confirming} onOpenChange={setConfirming} tone="critical" title={t('shell.topics.deleteTitle', { name: topic.name })}
        confirmLabel={t('shell.topics.delete')} busy={remove.isPending}
        onConfirm={() => remove.mutate(topic.id, { onSuccess: () => setConfirming(false) })}>
        <p className="text-sm text-ink-soft">{t('shell.topics.deleteBody')}</p>
      </ConfirmDialog>
    ),
  }
}
