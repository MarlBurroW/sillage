import { DndContext, DragOverlay, closestCenter, useDndContext, useDroppable } from '@dnd-kit/core'
import { restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { newConversationPath, type ConversationDto, type TopicDto } from '@sillage/protocol'
import { ChevronDown, Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { activityTone, type ActivityCounts } from '../../lib/activity'
import { dragSurface } from '../../lib/drag-sensors'
import { useTranslate } from '../../lib/i18n'
import { useFoldedTopics } from '../../lib/topics'
import { useViewMemory } from '../../lib/view-memory'
import { useMediaQuery } from '../../lib/viewport'
import { useNavModel } from '../nav/nav-model'
import type { useProjectSessions } from '../nav/project-sessions'
import type { FavoriteMutation } from '../nav/SessionRow'
import { countsLabel } from '../nav/shared'
import { CONTEXT, GROUP_PREFIX, TopicCreation, useTopicActions, useTopicGroups } from '../nav/topic-groups'
import { TopicMark } from '../TopicMark'
import { ContextMenu, CountDot, cx } from '../ui'
import { PhoneSessionLine, PhoneSessionRow } from './PhoneSessionRow'

/**
 * The sessions of a project by topic, those of none at the end. Topics fold per account, as beside
 * the page of a computer; a held row moves, from one topic to another as well.
 */
export function SessionGroups({ projectId, sessions: { active, matches, filtering }, toggleFavorite, creating, onCreated }: {
  projectId: string
  sessions: ReturnType<typeof useProjectSessions>
  toggleFavorite: FavoriteMutation
  creating: { conversationId: string | null } | null
  onCreated: () => void
}) {
  const t = useTranslate()
  const { visits } = useNavModel()
  const { folded, setFolded } = useFoldedTopics()
  const [{ looseFolded }, setView] = useViewMemory(`project-loose:${projectId}`, { looseFolded: false as boolean })
  const { topics, loose, groups, countsOf, dragging, overGroup, drag } = useTopicGroups(projectId, active)
  // The one last opened here, found again at a glance on the way back.
  const opened = visits.find((visit) => visit.projectId === projectId)?.path?.match(/\/c\/([\w-]+)$/)?.[1]

  const rows = (entries: ConversationDto[]) => (
    <ul ref={dragSurface}>
      <SortableContext items={entries.map((entry) => entry.id)} strategy={verticalListSortingStrategy}>
        {entries.map((conversation) => (
          <PhoneSessionRow key={conversation.id} conversation={conversation} toggleFavorite={toggleFavorite} sortable={!filtering} current={conversation.id === opened} />
        ))}
      </SortableContext>
    </ul>
  )
  const shownLoose = loose.filter(matches)

  return (
    <DndContext {...drag} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis]}>
      <TopicCreation projectId={projectId} creating={creating} onCreated={onCreated} className="list-heading" />
      {groups.map(({ topic, rows: entries }, index) => {
        const shown = entries.filter(matches)
        if (filtering && shown.length === 0) return null
        const isFolded = !filtering && folded.has(topic.id)
        return (
          <section key={topic.id} aria-label={topic.name} data-topic={topic.id}>
            <TopicHeading projectId={projectId} topic={topic} topics={topics} first={index === 0} last={index === groups.length - 1}
              folded={isFolded} count={entries.length} counts={countsOf(topic.id)} droppable={dragging} over={overGroup === topic.id} onToggle={() => setFolded(topic.id, !isFolded)} />
            {isFolded ? null : shown.length > 0 ? rows(shown) : (
              <Link to={newConversationPath(projectId, { topic: topic.id })} className="phone-topic-empty"><Plus size={16} aria-hidden />{t('shell.project.newSession')}</Link>
            )}
          </section>
        )
      })}
      {topics.length === 0 ? rows(shownLoose)
        : shownLoose.length > 0 || dragging ? (
          <section aria-label={t('shell.topics.none')} data-topic="">
            <Heading id={GROUP_PREFIX} name={t('shell.topics.none')} mark={<i aria-hidden className="phone-topic-none" />} count={loose.length} counts={countsOf(null)}
              folded={!filtering && looseFolded} droppable={dragging} over={overGroup === null} onToggle={() => setView({ looseFolded: !looseFolded })} />
            {!filtering && looseFolded ? null : rows(shownLoose)}
          </section>
        ) : null}
      <Carried conversations={active} />
    </DndContext>
  )
}

/** The row under the finger. A copy, since a sortable row falls back to its place once past its own topic. */
function Carried({ conversations }: { conversations: ConversationDto[] }) {
  const { active } = useDndContext()
  const still = useMediaQuery('(prefers-reduced-motion: reduce)')
  const conversation = conversations.find((entry) => entry.id === active?.id)
  return createPortal(
    <DragOverlay dropAnimation={still ? null : undefined}>
      {conversation ? <div className="phone-carried"><PhoneSessionLine conversation={conversation} /></div> : null}
    </DragOverlay>,
    document.body,
  )
}

function TopicHeading({ projectId, topic, topics, first, last, ...heading }: {
  projectId: string
  topic: TopicDto
  topics: TopicDto[]
  first: boolean
  last: boolean
} & Pick<Parameters<typeof Heading>[0], 'folded' | 'count' | 'counts' | 'droppable' | 'over' | 'onToggle'>) {
  const actions = useTopicActions({ projectId, topic, topics, first, last })
  return (
    <>
      {actions.renaming ? <div className="list-heading"><TopicMark topic={topic} size={10} />{actions.renaming}</div> : (
        <ContextMenu title={topic.name} trigger={<div><Heading id={`${GROUP_PREFIX}${topic.id}`} name={topic.name} mark={<TopicMark topic={topic} size={10} />} {...heading} /></div>}>
          {actions.items(CONTEXT)}
        </ContextMenu>
      )}
      {actions.confirm}
    </>
  )
}

/** Folded, it says what the rows it hides would: how many wait, or that something in there is new or at work. */
function Heading({ id, name, mark, count, counts, folded, droppable, over, onToggle }: {
  id: string
  name: string
  mark: ReactNode
  count: number
  counts: ActivityCounts
  folded: boolean
  droppable: boolean
  over: boolean
  onToggle: () => void
}) {
  const t = useTranslate()
  const { setNodeRef } = useDroppable({ id, disabled: !droppable })
  const tone = folded ? activityTone(counts) : null
  const state = folded ? countsLabel(counts, t) : ''
  return (
    <div ref={setNodeRef}>
      <button type="button" className={cx('list-heading phone-topic', over && 'phone-topic-over')} aria-expanded={!folded} onClick={onToggle}
        aria-label={[t(folded ? 'shell.topics.unfold' : 'shell.topics.fold', { name, count }), state].filter(Boolean).join(' · ')}>
        {mark}
        <span className="truncate">{name}</span>
        <span className="font-normal">{count}</span>
        {folded && counts.awaiting > 0 ? <CountDot count={counts.awaiting} className="static" /> : tone ? <i aria-hidden className="phone-topic-dot" data-tone={tone} /> : null}
        <ChevronDown size={16} aria-hidden className="ml-auto shrink-0" />
      </button>
    </div>
  )
}

/** Put away, at the bottom of a list: closed until asked for. */
export function Archives({ icon, conversations, open, onOpenChange, toggleFavorite }: {
  icon: ReactNode
  conversations: ConversationDto[]
  open: boolean
  onOpenChange: (open: boolean) => void
  toggleFavorite: FavoriteMutation
}) {
  const t = useTranslate()
  if (conversations.length === 0) return null
  return (
    <section data-phone-archives="">
      <button type="button" className="list-heading phone-topic" aria-expanded={open} onClick={() => onOpenChange(!open)}>
        {icon}
        <span className="truncate">{t('shell.conversations.archived', { count: String(conversations.length) })}</span>
        <ChevronDown size={16} aria-hidden className="ml-auto shrink-0" />
      </button>
      {open ? <ul>{conversations.map((conversation) => <PhoneSessionRow key={conversation.id} conversation={conversation} toggleFavorite={toggleFavorite} />)}</ul> : null}
    </section>
  )
}
