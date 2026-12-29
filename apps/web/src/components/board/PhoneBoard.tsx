import {
  defaultDropAnimationSideEffects,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type DropAnimation,
} from '@dnd-kit/core'
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import { getEventCoordinates } from '@dnd-kit/utilities'
import { ListChecks, PanelRight, Play, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { CARD_CLOSED_COLUMNS, CARD_COLUMNS, type CardColumn, type CardDto } from '@sillage/protocol'
import { CardRefContext } from '../../lib/card-refs'
import type { CardColumnOrder } from '../../lib/cards'
import { useDragSensors } from '../../lib/drag-sensors'
import { haptic } from '../../lib/haptics'
import { useTranslate } from '../../lib/i18n'
import { useOverlayHistory } from '../../lib/overlay-history'
import { PANEL_LINGER_MS } from '../../lib/panel'
import { useViewMemory } from '../../lib/view-memory'
import { useMediaQuery } from '../../lib/viewport'
import { PageLoadError, PageLoading, PageNotFound } from '../PageLoading'
import { BoardScreen } from '../phone/BoardScreen'
import { ContextMenuItem, ContextMenuSeparator, MenuLabel, cx } from '../ui'
import { BoardLinkDialog } from './BoardLinkDialog'
import { collisionDetection, columnOf, isGitHubCard, matchesCard, tabColumn, targetColumn, type CardSource, type Layout } from './board-layout'
import { PhoneCard } from './PhoneCard'
import { CardTagsDialog } from './CardTagsDialog'
import { COLUMN_DOTS, columnLabel } from './columns'
import { NewCardDialog } from './NewCardDialog'
import { useBoard, useBoardWindows } from './use-board'

/** How long a held card rests on a tab before that column opens under it. */
const TAB_DWELL_MS = 500

/** A finger sees its card land where it goes; the mouse, which hides nothing, has it there at once. */
const LANDING: DropAnimation = {
  duration: 200,
  easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: '0' } }, className: { dragOverlay: 'sg-card-landing' } }),
}

/** The board of a phone: one column at a time, its tabs taking the card a finger carries. */
export function PhoneBoard({ projectId }: { projectId: string }) {
  const t = useTranslate()
  const touch = useMediaQuery('(pointer: coarse)')
  const still = useMediaQuery('(prefers-reduced-motion: reduce)')

  // The column on a phone, the search and the filters stay with the board: a card's session and back,
  // or the app closed in between, is the same review going on.
  const [view, setView] = useViewMemory(`board:${projectId}`, {
    query: '', source: 'all' as CardSource, tags: [] as readonly string[], column: 'todo' as CardColumn,
  })
  const { column: visibleColumn } = view
  const setVisibleColumn = (column: CardColumn) => setView({ column })
  const board = useBoard(projectId, view)
  const { project, projects, link, linkState, cards, byId, settled, order, setOrder, reorder, moveCard, topics, tags, filters, filtering, shownTopic, setTopic, matches, openCard, showCard, picking } = board
  const { creating, setCreating, linking, setLinking, managingTags, setManagingTags } = useBoardWindows(projectId)
  /**
   * Layout during dragging; null at rest.
   *
   * Dragging must be visible before release: without this state, cards remain invisible in the
   * target column until dropped, making the gesture blind.
   */
  const [dragging, setDragging] = useState<{ id: string; layout: Layout; from: CardColumn } | null>(null)
  /** The order just dropped, until the cards carry it: the card would flash back where it came from. */
  const [dropped, setDropped] = useState<Layout | null>(null)
  useEffect(() => setDropped(null), [cards])
  /** The tab a card is held over, and the point of the card the finger holds. */
  const [overTab, setOverTab] = useState<CardColumn | null>(null)
  const [heldAt, setHeldAt] = useState('center')
  // Resting on a tab opens its column, as folders do under a dragged file.
  useEffect(() => {
    if (!overTab) return
    const timer = setTimeout(() => {
      haptic('select')
      setView({ column: overTab })
    }, TAB_DWELL_MS)
    return () => clearTimeout(timer)
  }, [overTab, setView])
  const sensors = useDragSensors({ keyboard: sortableKeyboardCoordinates })
  const layout = dragging?.layout ?? dropped ?? settled
  const held = dragging ? (byId.get(dragging.id) ?? null) : null

  /**
   * Keep the drawer mounted while it slides out, like conversation tool panels: unmounting
   * immediately would make it disappear before the animation runs.
   */
  const [lingering, setLingering] = useState<CardDto | null>(openCard)
  useEffect(() => {
    if (openCard) {
      setLingering(openCard)
      return
    }
    const timer = setTimeout(() => setLingering(null), PANEL_LINGER_MS)
    return () => clearTimeout(timer)
  }, [openCard])

  useOverlayHistory(openCard !== null, () => showCard(null))

  const onDragStart = (event: DragStartEvent) => {
    const id = String(event.active.id)
    setDragging({ id, layout: settled, from: columnOf(settled, id) ?? visibleColumn })
  }

  /** Lets go of the card without moving it, from the column it was taken in. */
  const cancelDrag = () => {
    if (dragging) setVisibleColumn(dragging.from)
    setDragging(null)
    setOverTab(null)
  }

  /**
   * Cross-column movement during dragging.
   *
   * Only column changes are handled here: reordering within one column on every hover would
   * make the list jitter under the pointer, while drop-time handling suffices.
   */
  const onDragOver = (event: DragOverEvent) => {
    const { active, over } = event
    setOverTab((over && tabColumn(String(over.id))) ?? null)
    const box = active.rect.current.initial
    const finger = event.activatorEvent ? getEventCoordinates(event.activatorEvent) : null
    if (box && finger) setHeldAt(`${finger.x - box.left}px ${finger.y - box.top}px`)
    if (!over || !dragging) return

    const cardId = String(active.id)
    const from = columnOf(dragging.layout, cardId)
    const to = targetColumn(dragging.layout, String(over.id))
    if (!from || !to || from === to) return

    const next: Layout = new Map(dragging.layout)
    next.set(
      from,
      (next.get(from) ?? []).filter((id) => id !== cardId),
    )
    const target = [...(next.get(to) ?? [])]
    const at = target.indexOf(String(over.id))
    target.splice(at === -1 ? target.length : at, 0, cardId)
    next.set(to, target)
    setDragging({ ...dragging, layout: next })
  }

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    const snapshot = dragging
    // Out of the board, or on the tab of the column it never left.
    if (!snapshot || !over || tabColumn(String(over.id)) === snapshot.from) return cancelDrag()
    setDragging(null)
    setOverTab(null)

    const cardId = String(active.id)
    const column = columnOf(snapshot.layout, cardId)
    if (!column) return

    const ids = snapshot.layout.get(column) ?? []
    const from = ids.indexOf(cardId)
    const to = CARD_COLUMNS.includes(String(over.id) as CardColumn) || tabColumn(String(over.id))
      ? ids.length - 1
      : ids.indexOf(String(over.id))
    // Arrival-sorted columns cannot be manually reordered: only moves between
    // columns matter. Reordering in place would silently rewrite manual order,
    // leaving it scrambled when switching back.
    const ordered = from === -1 || to === -1 || from === to || order !== 'manual' ? ids : arrayMove(ids, from, to)

    // Only columns whose contents changed are rewritten, each in full:
    // the server rejects partial columns, which would leave cards
    // omitted cards randomly interspersed among the new ones.
    const changed: CardColumnOrder[] = []
    for (const [key, before] of settled) {
      const after = key === column ? ordered : (snapshot.layout.get(key) ?? [])
      if (before.length !== after.length || before.some((id, index) => id !== after[index])) {
        changed.push({ column: key, ids: after })
      }
    }
    if (changed.length === 0) return
    setDropped(new Map(snapshot.layout).set(column, ordered))
    reorder.mutate(changed)
  }

  if (projects.isPending) return <PageLoading label={t('board.loading')} />
  if (!projects.data) return <PageLoadError retry={() => projects.refetch()} />
  // Before the cards: a missing project's board answers 404, which no retry will fix.
  if (!project) return <PageNotFound title={t('project.notFound')} />
  if (board.cardsQuery.isPending) return <PageLoading label={t('board.loading')} />
  if (board.cardsQuery.isError && !cards) return <PageLoadError retry={() => board.cardsQuery.refetch()} />

  const cardsOf = (column: CardColumn) => (layout.get(column) ?? [])
    .map((id) => byId.get(id))
    .filter((card): card is CardDto => card !== undefined && matches(card))
  const searchFor = (value: string) => {
    setView({ query: value })
    if (!value.trim()) return
    // One column at a time: the first with an answer comes to the reader.
    const matching = (cards ?? []).filter((card) => matchesCard(card, value.trim().toLocaleLowerCase()))
    if (!matching.some((card) => card.column === visibleColumn) && matching[0]) setVisibleColumn(matching[0].column)
  }
  /** What holding a card offers, where there is no pointer. */
  const cardMenu = (card: CardDto, launch?: () => void) => (
    <>
      <ContextMenuItem icon={<PanelRight size={14} />} onSelect={() => showCard(card.number)}>{t('board.card.open')}</ContextMenuItem>
      {/* Closed work is rarely restarted from the board; its page still offers it. */}
      {launch && !CARD_CLOSED_COLUMNS.includes(card.column) ? <ContextMenuItem icon={<Play size={14} />} onSelect={launch}>{t('board.card.launch')}</ContextMenuItem> : null}
      <ContextMenuItem icon={picking.has(card) ? <X size={14} /> : <ListChecks size={14} />} onSelect={() => picking.toggle(card)}>
        {t(picking.has(card) ? 'board.card.unselect' : 'board.select.toggle')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <MenuLabel>{t('board.card.moveTo')}</MenuLabel>
      {CARD_COLUMNS.filter((column) => column !== card.column).map((column) => (
        <ContextMenuItem key={column} icon={<span className="grid size-[14px] place-items-center"><span className={cx('size-2 rounded-full', COLUMN_DOTS[column])} /></span>} onSelect={() => moveCard(card, column)}>
          {columnLabel(column)}
        </ContextMenuItem>
      ))}
    </>
  )
  const dnd = {
    sensors,
    // Neither `closestCenter` nor `closestCorners`: columns are large targets and
    // cards small ones; comparing centers makes columns win even when the pointer
    // is directly over a card.
    collisionDetection,
    onDragStart,
    onDragOver,
    onDragEnd,
    onDragCancel: cancelDrag,
  }
  const landing = touch && !still ? LANDING : null

  /** Windows and the card over the board. */
  const layers = (
    <>
      <CardTagsDialog projectId={projectId} canConfigure={project.isOwner} open={managingTags} onClose={() => setManagingTags(false)} />
      {linkState ? (
        <BoardLinkDialog projectId={projectId} project={project} state={linkState} canEdit={project.isOwner} open={linking} onClose={() => setLinking(false)} />
      ) : null}
      <NewCardDialog projectId={projectId} link={link} topicId={shownTopic?.id ?? null} column={visibleColumn} open={creating} onClose={() => setCreating(false)} onCreated={(card) => {
        setCreating(false); setView({ query: '', column: card.column }); showCard(card.number)
      }} />
      {lingering ? (
        <CardRefContext.Provider value={projectId}>
        <PhoneCard
          key={lingering.id}
          card={lingering}
          projectId={projectId}
          link={link}
          open={openCard !== null}
          onClose={() => showCard(null)}
          onSelectCard={showCard}
        />
        </CardRefContext.Provider>
      ) : null}
    </>
  )

  return (
    <div className="relative h-full min-w-0 flex-1 overflow-clip">
      <BoardScreen
        project={project}
        link={link}
        linkState={linkState}
        // Three useful tabs are better than five: the exit columns come once they hold something,
        // or while a card could go there.
        columns={CARD_COLUMNS.map((column) => ({ column, cards: cardsOf(column) }))
          .filter(({ column, cards: inside }) => inside.length > 0 || dragging || column === visibleColumn || !CARD_CLOSED_COLUMNS.includes(column))}
        column={visibleColumn}
        onColumn={setVisibleColumn}
        counts={{
          source: (value) => (cards ?? []).filter((card) => value === 'all' || (value === 'github') === isGitHubCard(card)).length,
          topic: (value) => (cards ?? []).filter((card) => value === null || (value === 'none' ? card.topicId === null : card.topicId === value)).length,
        }}
        filters={{
          query: view.query, search: searchFor, source: filters.source, setSource: (value) => setView({ source: value }),
          tags: filters.tags, setTags: (ids) => setView({ tags: ids }), topic: filters.topic, setTopic, on: filtering,
        }}
        tags={tags}
        topics={topics}
        order={order}
        setOrder={setOrder}
        picking={picking}
        held={held}
        landing={landing}
        overTab={overTab}
        heldAt={heldAt}
        dnd={dnd}
        menuOf={cardMenu}
        moveFailed={reorder.isError}
        onOpenCard={(card) => showCard(card.number)}
        onCreate={() => setCreating(true)}
        onLink={() => setLinking(true)}
        onManageTags={() => setManagingTags(true)}
        onRefresh={() => board.cardsQuery.refetch()}
      />
      {layers}
    </div>
  )
}
