import { DndContext, closestCenter, useDroppable } from '@dnd-kit/core'
import { restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { newConversationPath, type ConversationDto, type TopicDto } from '@sillage/protocol'
import { ChevronRight, MoreHorizontal, Plus } from 'lucide-react'
import { NavLink, useMatch } from 'react-router-dom'
import { activityTone, type ActivityCounts } from '../../lib/activity'
import { dragSurface } from '../../lib/drag-sensors'
import { useTranslate } from '../../lib/i18n'
import { useFoldedTopics } from '../../lib/topics'
import { useMediaQuery } from '../../lib/viewport'
import { TopicMark } from '../TopicMark'
import { ContextMenu, Menu, cx } from '../ui'
import { Tooltip } from '../ui/Tooltip'
import { SessionRow, type FavoriteMutation } from './SessionRow'
import { countsLabel } from './shared'
import { CONTEXT, DROPDOWN, GROUP_PREFIX, TopicCreation, useTopicActions, useTopicGroups } from './topic-groups'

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
  const { folded, setFolded } = useFoldedTopics()
  const openId = useMatch('/p/:projectId/c/:conversationId')?.params.conversationId
  const { topics, loose, groups, countsOf, dragging, overGroup, drag } = useTopicGroups(projectId, active, openId)

  const row = (conversation: ConversationDto) => (
    <SessionRow key={conversation.id} conversation={conversation} toggleFavorite={toggleFavorite} draggable={!filtering} />
  )
  const shownLoose = loose.filter(matches)

  return (
    <DndContext {...drag} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis]}>
      <ul ref={dragSurface} className="flex flex-col gap-px">
        <SortableContext items={shownLoose.map((entry) => entry.id)} strategy={verticalListSortingStrategy}>
          {shownLoose.map(row)}
        </SortableContext>
        {/* While a row is dragged and nothing is loose, a zone takes it out of every topic. */}
        {dragging && loose.length === 0 && topics.length > 0 ? <LooseZone over={overGroup === null} /> : null}
      </ul>
      <TopicCreation projectId={projectId} creating={creating} onCreated={onCreated} className="nav-topic nav-topic-head nav-topic-naming" />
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
              topics={topics} droppable={dragging} over={overGroup === topic.id}
              onToggle={() => setFolded(topic.id, !isFolded)} />
            {visible.length > 0 ? (
              <ul ref={dragSurface} className="flex flex-col gap-px">
                <SortableContext items={visible.map((entry) => entry.id)} strategy={verticalListSortingStrategy}>
                  {visible.map(row)}
                </SortableContext>
              </ul>
            ) : !isFolded && !filtering ? (
              <NavLink to={newConversationPath(projectId, { topic: topic.id })} className="nav-topic-empty">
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
  const actions = useTopicActions({ projectId, topic, topics, first, last })
  const renaming = actions.renaming !== null
  const { setNodeRef } = useDroppable({ id: `${GROUP_PREFIX}${topic.id}`, disabled: !droppable })
  const tone = activityTone(counts)
  const touch = useMediaQuery('(pointer: coarse)')

  return (
    <>
      <ContextMenu disabled={!touch || renaming} trigger={
        <div ref={setNodeRef} className={cx('nav-topic-head', over && 'nav-topic-drop')} data-folded={folded}>
          {actions.renaming ?? (
            <button type="button" className="nav-topic-toggle" aria-expanded={!folded} onClick={onToggle}
              onDoubleClick={(event) => { event.preventDefault(); actions.startRenaming() }}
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
                <NavLink to={newConversationPath(projectId, { topic: topic.id })} aria-label={t('shell.topics.newSessionIn', { name: topic.name })} className="nav-topic-action nav-topic-new">
                  <Plus size={13} />
                </NavLink>
              </Tooltip>
              <Menu trigger={<button type="button" className="nav-topic-action" aria-label={t('shell.topics.actions', { name: topic.name })}><MoreHorizontal size={14} /></button>}>
                {actions.items(DROPDOWN)}
              </Menu>
            </span>
          )}
        </div>
      }>{actions.items(CONTEXT)}</ContextMenu>
      {actions.confirm}
    </>
  )
}
