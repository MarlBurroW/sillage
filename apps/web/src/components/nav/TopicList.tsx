import { DndContext, useDroppable } from '@dnd-kit/core'
import { newConversationPath, type ConversationDto, type TopicDto } from '@sillage/protocol'
import { ChevronRight, MoreHorizontal, Plus } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { NavLink, useMatch } from 'react-router-dom'
import { activityTone, type ActivityCounts } from '../../lib/activity'
import { dragSurface } from '../../lib/drag-sensors'
import { giveFocus, lastGestureWasKey } from '../../lib/focus-ring'
import { useTranslate } from '../../lib/i18n'
import { useFoldedTopics } from '../../lib/topics'
import { TopicMark } from '../TopicMark'
import { ContextMenu, IconButton, IconLink, Menu, SideList, Tooltip, cx } from '../ui'
import { Carried, LandingContext, landingBeside, orderAfter, useLanding, type Landing } from './landing'
import { CarriedSession, SessionRow, type FavoriteMutation, type SessionMoves } from './SessionRow'
import { countsLabel } from './shared'
import { CONTEXT, DROPDOWN, GROUP_PREFIX, TopicCreation, useTopicActions, useTopicGroups } from './topic-groups'

const NO_COUNTS: ActivityCounts = { awaiting: 0, running: 0, unread: 0 }
/** A heading that a session is held over receives it at the head of its topic. */
const INTO = { into: true }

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
  const { topics, loose, groups, countsOf, order, groupOf, place, said } = useTopicGroups(projectId, active, openId)
  const { dragged, landing, context } = useLanding({
    would: (id, at) => orderAfter(order, groupOf, id, at) !== null,
    land: (id, at) => {
      const next = orderAfter(order, groupOf, id, at)
      if (next) place(id, next)
    },
    ...said,
  })
  const step = (id: string, by: -1 | 1) => {
    const at = landingBeside(order, groupOf, id, by)
    const next = at && orderAfter(order, groupOf, id, at)
    if (next) place(id, next)
  }
  const movesOf = (rows: ConversationDto[], index: number): SessionMoves | undefined => filtering ? undefined : {
    up: index > 0 ? () => step(rows[index]!.id, -1) : null,
    down: index < rows.length - 1 ? () => step(rows[index]!.id, 1) : null,
  }
  const listed = (rows: ConversationDto[], shown: ConversationDto[]) => shown.map((conversation) => (
    <SessionRow key={conversation.id} conversation={conversation} toggleFavorite={toggleFavorite} draggable={!filtering} moves={movesOf(rows, rows.indexOf(conversation))} />
  ))

  const visibleOf = (id: string, rows: ConversationDto[]) => {
    const shown = rows.filter(matches)
    const isFolded = !filtering && folded.has(id)
    // The open session stays in sight under its folded heading.
    return { shown, isFolded, visible: isFolded ? shown.filter((entry) => entry.id === openId) : shown }
  }
  // Over the heading of an open topic, what is dragged goes before the first of its rows: the stroke says so there.
  const strokeAt = (at: Landing | null): Landing | null => {
    if (at?.side !== 'into') return at
    const { topic, rows } = groups.find((group) => `${GROUP_PREFIX}${group.topic.id}` === at.id) ?? {}
    const { isFolded, visible } = topic && rows ? visibleOf(topic.id, rows) : {}
    const first = isFolded ? undefined : visible?.find((entry) => entry.id !== dragged)
    return first ? { id: first.id, side: 'before' } : at
  }
  /** The group that would receive what is dragged, when it is not its own. */
  const receiving = dragged && landing && groupOf(landing.id) !== groupOf(dragged) ? groupOf(landing.id) : undefined
  const carried = dragged ? active.find((entry) => entry.id === dragged) : undefined
  const shownLoose = loose.filter(matches)

  // Named from the keyboard, a topic has the focus its name field had: the next key folds it, or goes to its « + ».
  const [made, setMade] = useState<string | null>(null)
  useEffect(() => {
    if (!made || !topics.some((topic) => topic.id === made)) return
    setMade(null)
    const at = document.activeElement
    if (lastGestureWasKey() && (!at || at === document.body || at.closest('[data-nav-column]'))) giveFocus(document.querySelector<HTMLElement>(`[data-nav-column] [data-topic="${made}"] .nav-topic-toggle`))
  }, [made, topics])

  return (
    <LandingContext value={{ dragged, landing: strokeAt(landing) }}>
      <DndContext {...context}>
        <div className={cx('nav-topic-none', receiving === null && loose.length > 0 && 'nav-topic-drop')}>
          <SideList ref={dragSurface}>
            {listed(loose, shownLoose)}
            {/* While a row is dragged and nothing is loose, a zone takes it out of every topic. */}
            {dragged && loose.length === 0 && topics.length > 0 ? <LooseZone over={receiving === null} /> : null}
          </SideList>
        </div>
        <TopicCreation projectId={projectId} creating={creating} onCreated={onCreated} onMade={setMade} className="nav-topic nav-topic-head nav-topic-naming" />
        {groups.map(({ topic, rows }, index) => {
          const { shown, isFolded, visible } = visibleOf(topic.id, rows)
          if (filtering && shown.length === 0) return null
          return (
            <Topic key={topic.id} projectId={projectId} topic={topic} count={rows.length} folded={isFolded}
              counts={isFolded ? countsOf(topic.id) : NO_COUNTS} first={index === 0} last={index === groups.length - 1}
              topics={topics} droppable={dragged !== null} bare={visible.length === 0} over={receiving === topic.id}
              onToggle={() => setFolded(topic.id, !isFolded)}>
              {visible.length > 0 ? (
                <SideList ref={dragSurface}>{listed(rows, visible)}</SideList>
              ) : !isFolded && !filtering ? (
                <NavLink to={newConversationPath(projectId, { topic: topic.id })} className="nav-topic-empty">
                  <Plus size={16} />{t('shell.project.newSession')}
                </NavLink>
              ) : null}
            </Topic>
          )
        })}
        <Carried>{carried ? <CarriedSession conversation={carried} /> : null}</Carried>
      </DndContext>
    </LandingContext>
  )
}

function LooseZone({ over }: { over: boolean }) {
  const t = useTranslate()
  const { setNodeRef } = useDroppable({ id: GROUP_PREFIX, data: INTO })
  return <li ref={setNodeRef} className={cx('nav-topic-loose', over && 'nav-topic-drop')}>{t('shell.topics.none')}</li>
}

/**
 * A topic: its heading, then its rows. The heading is its mark, its name in small capitals and a rule, so
 * it never reads as an unread session. Folded, it keeps the one mark the rail would give its hidden rows.
 */
function Topic({ projectId, topic, topics, count, folded, counts, first, last, droppable, bare, over, onToggle, children }: {
  projectId: string
  topic: TopicDto
  topics: TopicDto[]
  count: number
  folded: boolean
  counts: ActivityCounts
  first: boolean
  last: boolean
  droppable: boolean
  /** No row of its own is in sight to be dropped beside: all of it receives. */
  bare: boolean
  over: boolean
  onToggle: () => void
  children: ReactNode
}) {
  const t = useTranslate()
  const actions = useTopicActions({ projectId, topic, topics, first, last })
  const renaming = actions.renaming !== null
  const { setNodeRef } = useDroppable({ id: `${GROUP_PREFIX}${topic.id}`, disabled: !droppable, data: INTO })
  const tone = activityTone(counts)
  const press = folded ? count === 1 ? 'shell.topics.unfold.one' : 'shell.topics.unfold' : count === 1 ? 'shell.topics.fold.one' : 'shell.topics.fold'

  return (
    <section ref={bare ? setNodeRef : undefined} className={cx('nav-topic', over && 'nav-topic-drop')} aria-label={topic.name} data-topic={topic.id}>
      <ContextMenu disabled={renaming} trigger={
        <div ref={bare ? undefined : setNodeRef} className={cx('nav-topic-head', renaming && 'nav-topic-naming')} data-folded={folded}>
          {actions.renaming ?? <>
            <button type="button" className="nav-topic-toggle" aria-expanded={!folded} onClick={onToggle}
              onDoubleClick={(event) => { event.preventDefault(); actions.startRenaming() }}
              aria-label={t(press, { name: topic.name, count })}>
              <span className="nav-topic-words">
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
              </span>
            </button>
            <span className="nav-topic-actions">
              <IconLink size="sm" to={newConversationPath(projectId, { topic: topic.id })} label={t('shell.topics.newSessionIn', { name: topic.name })} className="nav-topic-new"><Plus size={14} /></IconLink>
              <Menu trigger={<IconButton size="sm" label={t('shell.topics.actions', { name: topic.name })}><MoreHorizontal size={14} /></IconButton>}>
                {actions.items(DROPDOWN)}
              </Menu>
            </span>
          </>}
        </div>
      }>{actions.items(CONTEXT)}</ContextMenu>
      {actions.confirm}
      {children}
    </section>
  )
}
