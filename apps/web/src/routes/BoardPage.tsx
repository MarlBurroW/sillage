import { PageLoading, PageLoadError, PageNotFound } from '../components/PageLoading'
import {
  DndContext,
  DragOverlay,
  defaultDropAnimationSideEffects,
  useDroppable,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type DropAnimation,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { getEventCoordinates } from '@dnd-kit/utilities'
import { ArrowDownUp, Check, ChevronDown, ChevronRight, Folder, LayoutGrid, ListChecks, Minus, PanelRight, Play, Plus, Search, Settings2, Tag, X } from 'lucide-react'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { lazyWithReload } from '../lib/lazy-reload'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { CARD_CLOSED_COLUMNS, CARD_COLUMNS, newConversationPath, type BoardLinkDto, type CardColumn, type CardDto } from '@sillage/protocol'
import { BoardLinkDialog } from '../components/board/BoardLinkDialog'
import { collisionDetection, columnOf, isGitHubCard, layoutOf, matchesCard, matchesTags, tabColumn, targetColumn, type CardSource, type Layout } from '../components/board/board-layout'
import { CardTagsDialog } from '../components/board/CardTagsDialog'
import { useCardTags } from '../lib/card-tags'
import { useTopics } from '../lib/topics'
import { TopicMark } from '../components/TopicMark'
import { GitHubMark } from '../components/board/GitHubMark'
import { NewCardDialog } from '../components/board/NewCardDialog'
import { CardPanel } from '../components/board/CardPanel'
import { BoardScreen } from '../components/phone/BoardScreen'
import { CardTile } from '../components/board/CardTile'
import { CardLaunch } from '../components/board/CardLaunch'
import { TooltipButton } from '../components/ui/Tooltip'
import { COLUMN_DOTS, columnLabel } from '../components/board/columns'
import { Button, ContextMenuItem, ContextMenuSeparator, IconButton, InfoHint, Menu, MenuCheckboxItem, MenuItem, MenuLabel, MenuSeparator, cx } from '../components/ui'
import { CardRefContext } from '../lib/card-refs'
import { useBoardOrder } from '../lib/user-settings'
import { useBoardLink } from '../lib/board-link'
import { useCards, useCreateCard, useReorderCards, type CardColumnOrder } from '../lib/cards'
import { dragSurface, useDragSensors } from '../lib/drag-sensors'
import { haptic } from '../lib/haptics'
import { translateError, useTranslate } from '../lib/i18n'
import { PANEL_LINGER_MS, usePanelPresence } from '../lib/panel'
import { useOverlayHistory } from '../lib/overlay-history'
import { useProjects } from '../lib/projects'
import { useRememberProjectView } from '../lib/project-view'
import { useScrollMemory } from '../lib/scroll-memory'
import { useViewMemory } from '../lib/view-memory'
import { keyboardIsOpen, useMediaQuery, usePhoneLayout } from '../lib/viewport'
import { fieldAttributes } from '../lib/field-kind'
import { ActionsLauncher } from '../components/actions/ActionsLauncher'
import { PanelToggle } from '../components/panel/PanelToggle'

const SidePanel = lazyWithReload(() =>
  import('../components/panel/SidePanel').then((m) => ({ default: m.SidePanel })),
)

/**
 * A click on empty board space closes the card drawer. Cards switch the drawer instead;
 * controls have their own actions.
 */
function isEmptyBoardClick(target: EventTarget): boolean {
  return target instanceof Element && !target.closest('button, a, input, textarea, select, label, [data-card-tile], [role="menu"]')
}

/** How long a held card rests on a tab before that column opens under it. */
const TAB_DWELL_MS = 500

/** A finger sees its card land where it goes; the mouse, which hides nothing, has it there at once. */
const LANDING: DropAnimation = {
  duration: 200,
  easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: '0' } }, className: { dragOverlay: 'sg-card-landing' } }),
}

export function BoardPage() {
  const { projectId } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const t = useTranslate()
  const phone = usePhoneLayout()
  const touch = useMediaQuery('(pointer: coarse)')
  const still = useMediaQuery('(prefers-reduced-motion: reduce)')
  const panel = usePanelPresence()

  const { data: projects, isPending: projectsPending, refetch: reloadProjects } = useProjects()
  const { data: linkState } = useBoardLink(projectId)
  const link = linkState?.link ?? null
  const { data: cards, isPending, isError, refetch } = useCards(projectId, link !== null)
  const reorder = useReorderCards(projectId ?? '')
  const [order, setOrder] = useBoardOrder(projectId)

  useRememberProjectView(projectId, 'board')

  // The column on a phone, the search and the filters stay with the board: a card's session and back,
  // or the app closed in between, is the same review going on. Completed work shows at first, since
  // hiding it conceals half the picture; the graveyard can be collapsed when it grows long.
  const [view, setView] = useViewMemory(`board:${projectId ?? ''}`, {
    query: '', source: 'all' as CardSource, tags: [] as readonly string[], column: 'todo' as CardColumn, closedShown: true as boolean,
  })
  const { query, source, column: visibleColumn, closedShown: showClosed } = view
  const setVisibleColumn = (column: CardColumn) => setView({ column })
  const [creating, setCreating] = useState(false)
  const [linking, setLinking] = useState(false)
  const [managingTags, setManagingTags] = useState(false)
  const { data: tagCatalog } = useCardTags(projectId)
  // A tag deleted or merged meanwhile no longer filters.
  const activeTags = useMemo(
    () => new Set(view.tags.filter((id) => !tagCatalog || tagCatalog.tags.some((tag) => tag.id === id))),
    [view.tags, tagCatalog],
  )
  // One topic at a time, kept in the address: a topic's menu in the session list opens its cards here.
  const { data: topics } = useTopics(projectId)
  const topicParam = params.get('topic')
  const activeTopic = topicParam === 'none' ? 'none' : topics?.some((topic) => topic.id === topicParam) ? topicParam : null
  const shownTopic = activeTopic && activeTopic !== 'none' ? topics?.find((topic) => topic.id === activeTopic) : undefined
  const setTopicFilter = (value: string | null) => setParams((current) => {
    const next = new URLSearchParams(current)
    if (value) next.set('topic', value)
    else next.delete('topic')
    return next
  }, { replace: true })
  const matchesTopic = (card: CardDto) => activeTopic === null || (activeTopic === 'none' ? card.topicId === null : card.topicId === activeTopic)
  const search = query.trim().toLocaleLowerCase()
  // Origin filtering only makes sense on connected boards; after unlinking, it must
  // not hide cards without any visible explanation.
  const from: CardSource = link ? source : 'all'
  const matches = (card: CardDto) =>
    matchesCard(card, search) && (from === 'all' || (from === 'github') === isGitHubCard(card)) && matchesTags(card, activeTags) && matchesTopic(card)
  const filtering = Boolean(search) || from !== 'all' || activeTags.size > 0 || activeTopic !== null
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
  /**
   * Cards picked for a grouped launch. Modifier clicks pick on desktop; the selection mode lets
   * touch screens, which have no modifiers, pick with plain taps.
   */
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const [selecting, setSelecting] = useState(false)
  useEffect(() => {
    setPicked(new Set())
    setSelecting(false)
  }, [projectId])
  const sensors = useDragSensors({ keyboard: sortableKeyboardCoordinates })

  const byId = useMemo(
    () => new Map((cards ?? []).map((card) => [card.id, card])),
    [cards],
  )
  const settled = useMemo(() => layoutOf(cards ?? [], order), [cards, order])
  const layout = dragging?.layout ?? dropped ?? settled

  const project = projects?.find((entry) => entry.id === projectId)
  const held = dragging ? (byId.get(dragging.id) ?? null) : null
  // A card deleted meanwhile drops out of the selection rather than failing its launch.
  const pickedCards = [...picked].flatMap((id) => byId.get(id) ?? [])
  const picking = selecting || pickedCards.length > 0
  const stopPicking = () => {
    setPicked(new Set())
    setSelecting(false)
  }
  const togglePick = (card: CardDto) => setPicked((current) => {
    const next = new Set(current)
    if (next.has(card.id)) next.delete(card.id)
    else next.add(card.id)
    return next
  })
  useEffect(() => {
    if (!picking) return
    const onKey = (event: KeyboardEvent) => {
      // Escape inside a dialog or popover closes that first.
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[role="dialog"]')) stopPicking()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [picking])

  const openNumber = Number(params.get('carte'))
  const openCard = (cards ?? []).find((card) => card.number === openNumber) ?? null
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

  const showCard = (number: number | null) => {
    const next = new URLSearchParams(params)
    if (number === null) next.delete('carte')
    else next.set('carte', String(number))
    setParams(next, { replace: true })
  }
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

  /** Same end of the column as a card dropped on its background. */
  const moveCard = (card: CardDto, column: CardColumn) => {
    const manual = layoutOf(cards ?? [], 'manual')
    reorder.mutate([
      { column: card.column, ids: (manual.get(card.column) ?? []).filter((id) => id !== card.id) },
      { column, ids: [...(manual.get(column) ?? []), card.id] },
    ])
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

  if (!projectId) return null
  if (projectsPending) return <PageLoading label={t('board.loading')} />
  if (!projects) return <PageLoadError retry={() => reloadProjects()} />
  // Before the cards: a missing project's board answers 404, which no retry will fix.
  if (!project) return <PageNotFound title={t('project.notFound')} />
  if (isPending) return <PageLoading label={t('board.loading')} />
  if (isError && !cards) return <PageLoadError retry={() => refetch()} />

  const cardsOf = (column: CardColumn) => (layout.get(column) ?? [])
    .map((id) => byId.get(id))
    .filter((card): card is CardDto => card !== undefined && matches(card))
  const searchFor = (value: string) => {
    setView({ query: value })
    if (!phone || !value.trim()) return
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
      <ContextMenuItem icon={picked.has(card.id) ? <X size={14} /> : <ListChecks size={14} />} onSelect={() => togglePick(card)}>
        {t(picked.has(card.id) ? 'board.card.unselect' : 'board.select.toggle')}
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

  /** Windows and panels over the board, whatever its form. */
  const layers = (
    <>
      <CardTagsDialog projectId={projectId} canConfigure={project.isOwner} open={managingTags} onClose={() => setManagingTags(false)} />
      {linkState ? (
        <BoardLinkDialog projectId={projectId} project={project} state={linkState} canEdit={project.isOwner} open={linking} onClose={() => setLinking(false)} />
      ) : null}
      <NewCardDialog projectId={projectId} link={link} topicId={shownTopic?.id ?? null} column={phone ? visibleColumn : undefined} open={creating} onClose={() => setCreating(false)} onCreated={(card) => {
        setCreating(false); setView({ query: '', column: card.column }); showCard(card.number)
      }} />
      {lingering ? (
        <CardRefContext.Provider value={projectId}>
        <CardPanel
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

      {panel.mounted ? (
        <Suspense fallback={null}>
          <SidePanel projectId={projectId} open={panel.open} />
        </Suspense>
      ) : null}
    </>
  )

  if (phone) {
    return (
      <div className="relative h-full overflow-clip">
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
            query, search: searchFor, source: from, setSource: (value) => setView({ source: value }),
            tags: activeTags, setTags: (ids) => setView({ tags: ids }), topic: activeTopic, setTopic: setTopicFilter, on: filtering,
          }}
          tags={tagCatalog?.tags ?? []}
          topics={topics ?? []}
          order={order}
          setOrder={setOrder}
          picking={{ on: picking, cards: pickedCards, has: (card) => picked.has(card.id), toggle: togglePick, start: () => setSelecting(true), stop: stopPicking }}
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
          onRefresh={() => refetch()}
        />
        {layers}
      </div>
    )
  }

  const open = CARD_COLUMNS.filter((column) => !CARD_CLOSED_COLUMNS.includes(column))
  const hasClosed = CARD_CLOSED_COLUMNS.some((column) => (layout.get(column) ?? []).length > 0)
  const shown = [...open, ...(showClosed || filtering ? CARD_CLOSED_COLUMNS.filter((column) => column !== 'abandoned' || (layout.get(column)?.length ?? 0) > 0) : [])]

  return (
    // `h-full`, not `flex-1`: the shell container scrolls and therefore imposes
    // no height on children; columns stopped at their contents instead of reaching
    // the bottom. `relative` anchors the absolutely positioned drawer.
    <div className="relative flex h-full min-h-0 flex-col overflow-clip">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/*
         * Only the secondary actions wrap: the new card button and the panel toggle stay on the
         * first row, the toggle at the top right like on every other page, so the panel's own
         * toggle opens under the pointer that clicked it.
         */}
        <header className="flex shrink-0 items-start gap-3 border-b border-line py-4 pr-1 pl-5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
            <div className="min-w-0"><p className="truncate text-xs text-ink-faint">{project.name}</p><h1 className="text-xl font-semibold tracking-tight">{t('project.board.title')}</h1></div>
            <span className="rounded-full bg-surface-high px-1.5 py-0.5 text-[0.6875rem] text-ink-faint">
              {t('board.cardCount', { count: (cards ?? []).length })}
            </span>
            <div className="flex-1" />
            {link ? (
              <Button
                variant="secondary"
                size="sm"
                icon={<GitHubMark size={14} />}
                aria-label={t('board.github.open', { repo: link.repo })}
                title={link.lastError ? translateError(link.lastError, '') : t('board.github.open', { repo: link.repo })}
                onClick={() => setLinking(true)}
              >
                <span className="hidden max-w-40 truncate font-mono text-xs lg:inline">{link.repo}</span>
                {link.lastError ? <span className="size-1.5 rounded-full bg-caution" aria-hidden /> : null}
              </Button>
            ) : linkState && project.isOwner ? (
              <Button variant="ghost" size="sm" icon={<GitHubMark size={14} />} aria-label={t('board.github.connect')} onClick={() => setLinking(true)}>
                <span className="hidden lg:inline">{t('board.github.connect')}</span>
              </Button>
            ) : null}
            {hasClosed ? (
              <Button
                variant="ghost"
                size="sm"
                icon={showClosed ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                onClick={() => setView({ closedShown: !showClosed })}
              >
                {t('board.closed')}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              // `from`: navigating from here to a conversation must not make its draft the
              // project home page when the user came from the board.
              onClick={() => navigate(newConversationPath(projectId), { state: { from: 'board' } })}
            >
              <span className="hidden sm:inline">{t('board.newConversation')}</span>
              <span className="sm:hidden">{t('board.newConversation.short')}</span>
            </Button>
            {/*
             * The panel uses the project workspace: open terminals, files or diffs without
             * entering a session.
             */}
            <ActionsLauncher projectId={projectId} size="sm" />
          </div>
          {/* As tall as the title block, so both centre on the first row. */}
          <div className="flex h-11 shrink-0 items-center gap-2">
            <Button icon={<Plus size={16} />} aria-label={t('board.create.title')} onClick={() => setCreating(true)}>
              <span className="sm:hidden">{t('board.create.short')}</span>
              <span className="hidden sm:inline">{t('board.create.title')}</span>
            </Button>
            <PanelToggle page />
          </div>
        </header>

        <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-5 py-3">
          <div className="flex min-w-48 flex-1 items-center gap-2 rounded-lg border border-line bg-sunken px-3 sm:max-w-sm">
            <Search size={15} className="shrink-0 text-ink-faint" />
            <input {...fieldAttributes('search')} type="search" value={query} onChange={(event) => searchFor(event.target.value)} aria-label={t('board.search')}
              placeholder={t('board.search')} className="min-h-10 min-w-0 w-full bg-transparent text-sm outline-none placeholder:text-ink-faint" />
          </div>
          {link ? (
            <div role="radiogroup" aria-label={t('board.github.filter')} className="flex shrink-0 rounded-lg border border-line bg-sunken p-0.5">
              {(['all', 'local', 'github'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={source === value}
                  onClick={() => setView({ source: value })}
                  className={cx(
                    'flex min-h-9 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors pointer-coarse:min-h-11',
                    source === value ? 'surface text-ink shadow-sm' : 'text-ink-faint hover:text-ink',
                  )}
                >
                  {value === 'github' ? <GitHubMark size={12} /> : null}
                  {t(`board.github.filter.${value}`)}
                  <span className="opacity-60">
                    {(cards ?? []).filter((card) => value === 'all' || (value === 'github') === isGitHubCard(card)).length}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
          {(topics?.length ?? 0) > 0 ? (
            <Menu
              align="start"
              scrollable
              trigger={
                <Button variant={activeTopic ? 'secondary' : 'ghost'} size="sm" icon={shownTopic ? <TopicMark topic={shownTopic} /> : <Folder size={14} />} aria-label={t('board.topics.filter')}>
                  <span className="hidden max-w-40 truncate sm:inline">{shownTopic?.name ?? (activeTopic === 'none' ? t('shell.topics.none') : t('board.topics.title'))}</span>
                </Button>
              }
            >
              <MenuItem icon={<LayoutGrid size={14} />} onSelect={() => setTopicFilter(null)}>
                <span className="min-w-0 flex-1 truncate">{t('board.topics.all')}</span>
                <span className="text-xs text-ink-faint">{(cards ?? []).length}</span>
                {activeTopic === null ? <Check size={13} className="shrink-0 text-accent" /> : null}
              </MenuItem>
              <MenuSeparator />
              {(topics ?? []).map((topic) => (
                <MenuItem key={topic.id} icon={<span className="grid size-[14px] place-items-center"><TopicMark topic={topic} /></span>} onSelect={() => setTopicFilter(topic.id)}>
                  <span className="min-w-0 flex-1 truncate">{topic.name}</span>
                  <span className="text-xs text-ink-faint">{(cards ?? []).filter((card) => card.topicId === topic.id).length}</span>
                  {activeTopic === topic.id ? <Check size={13} className="shrink-0 text-accent" /> : null}
                </MenuItem>
              ))}
              <MenuItem icon={<Minus size={14} />} onSelect={() => setTopicFilter('none')}>
                <span className="min-w-0 flex-1 truncate">{t('shell.topics.none')}</span>
                <span className="text-xs text-ink-faint">{(cards ?? []).filter((card) => card.topicId === null).length}</span>
                {activeTopic === 'none' ? <Check size={13} className="shrink-0 text-accent" /> : null}
              </MenuItem>
            </Menu>
          ) : null}
          <Menu
            align="start"
            trigger={
              <Button variant={activeTags.size > 0 ? 'secondary' : 'ghost'} size="sm" icon={<Tag size={14} />} aria-label={t('board.tags.filter')}>
                <span className="hidden sm:inline">{activeTags.size > 0 ? t('board.tags.filtered', { count: activeTags.size }) : t('board.tags.title')}</span>
              </Button>
            }
          >
            {(tagCatalog?.tags ?? []).map((tag) => (
              <MenuCheckboxItem key={tag.id} checked={activeTags.has(tag.id)} onCheckedChange={(checked) => setView({ tags: [...[...activeTags].filter((id) => id !== tag.id), ...(checked ? [tag.id] : [])] })}>
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
                <span className="min-w-0 flex-1 truncate">{tag.name}</span>
                <span className="text-xs text-ink-faint">{tag.cardCount}</span>
              </MenuCheckboxItem>
            ))}
            {(tagCatalog?.tags.length ?? 0) === 0 ? <p className="px-2.5 py-2 text-sm text-ink-faint">{t('board.tags.none')}</p> : null}
            <MenuSeparator />
            {activeTags.size > 0 ? <MenuItem icon={<X size={14} />} onSelect={() => setView({ tags: [] })}>{t('board.tags.clearFilter')}</MenuItem> : null}
            <MenuItem icon={<Settings2 size={14} />} onSelect={() => setManagingTags(true)}>{t('board.tags.manage')}</MenuItem>
          </Menu>
          <Menu
            align="start"
            trigger={
              <Button variant="ghost" size="sm" icon={<ArrowDownUp size={14} />} aria-label={t('board.order.label')}>
                <span className="hidden sm:inline">{t(`board.order.${order}`)}</span>
              </Button>
            }
          >
            {(['manual', 'recent', 'oldest'] as const).map((value) => (
              <MenuItem key={value} icon={<Check size={14} className={value === order ? '' : 'invisible'} />} onSelect={() => setOrder(value)}>
                {t(`board.order.${value}`)}
              </MenuItem>
            ))}
          </Menu>
          <Button
            variant={selecting ? 'secondary' : 'ghost'}
            size="sm"
            icon={<ListChecks size={14} />}
            aria-pressed={selecting}
            aria-label={t('board.select.toggle')}
            title={t('board.select.hint')}
            onClick={() => (selecting ? stopPicking() : setSelecting(true))}
          >
            <span className="hidden sm:inline">{t('board.select.toggle')}</span>
          </Button>
          <InfoHint label={t('common.about', { name: t('project.board.title') })}>{t(search ? 'board.searchHint' : order === 'manual' ? 'board.hint' : 'board.hint.arrival')}</InfoHint>
          {reorder.isError ? <p role="alert" className="text-sm sg-notice sg-notice-critical sg-notice-message">{t('board.moveError')}</p> : null}
        </div>
        {filtering && !(cards ?? []).some(matches) ? <p role="status" className="px-5 pt-4 text-sm text-ink-faint">{t('board.noResults')}</p> : null}
        <DndContext {...dnd}>
          <div
            ref={dragSurface}
            className="flex min-h-0 flex-1 gap-4 overflow-x-auto p-3 md:p-5"
            // Clicking outside closes the drawer like leaving a window. The keyboard already
            // has Escape; on phones the drawer fills the screen.
            onClick={(event) => {
              if (openCard && isEmptyBoardClick(event.target)) showCard(null)
            }}
          >
            {shown.map((column) => (
              <BoardColumn
                key={column}
                column={column}
                cards={cardsOf(column)}
                filtered={filtering}
                topicId={shownTopic?.id ?? null}
                projectId={projectId}
                link={link}
                openNumber={openCard?.number ?? null}
                showArrival={order !== 'manual'}
                picked={picked}
                picking={picking}
                menuOf={touch ? cardMenu : undefined}
                onOpenCard={(card, event) => {
                  if (picking || (event && (event.shiftKey || event.metaKey || event.ctrlKey))) togglePick(card)
                  else showCard(card.number)
                }}
              />
            ))}
          </div>

          {/*
           * The card follows the pointer rather than deforming in place: without an overlay,
           * dragging shows only a hole at the origin, not the held card.
           */}
          <DragOverlay dropAnimation={landing}>
            {held ? <CardTile card={held} overlay actions={!picking && !CARD_CLOSED_COLUMNS.includes(held.column)} showTopic={!shownTopic} showArrival={order !== 'manual'} /> : null}
          </DragOverlay>
        </DndContext>

        {picking ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-[max(1rem,var(--sg-safe-bottom))] z-20 flex justify-center px-3">
            <div role="toolbar" aria-label={t('board.select.bar')} className="surface pointer-events-auto flex items-center gap-2 rounded-xl border border-line py-1.5 pr-1.5 pl-4 shadow-pop">
              <span className="text-sm text-ink-soft">
                {pickedCards.length > 0 ? t('board.select.count', { count: pickedCards.length }) : t('board.select.empty')}
              </span>
              <CardLaunch
                projectId={projectId}
                cards={pickedCards}
                side="top"
                onLaunched={stopPicking}
                trigger={<Button size="sm" icon={<Play size={14} />} disabled={pickedCards.length === 0}>{t('board.select.launch')}</Button>}
              />
              <IconButton label={t('board.select.clear')} size="sm" onClick={stopPicking}>
                <X size={14} />
              </IconButton>
            </div>
          </div>
        ) : null}
      </div>

      {layers}
    </div>
  )
}

function BoardColumn({
  column,
  cards,
  projectId,
  openNumber,
  onOpenCard,
  filtered,
  topicId,
  link,
  showArrival,
  picked,
  picking,
  menuOf,
}: {
  column: CardColumn
  filtered: boolean
  /** The topic the board shows, if one: new cards join it and tiles stop repeating it. */
  topicId: string | null
  showArrival: boolean
  link: BoardLinkDto | null
  cards: CardDto[]
  projectId: string
  openNumber: number | null
  picked: Set<string>
  picking: boolean
  /** Entries of a card's menu, on screens where it is held rather than clicked. */
  menuOf: ((card: CardDto) => ReactNode) | undefined
  /** The click event, absent for cards just created, tells a modifier click (pick) from an open. */
  onOpenCard: (card: CardDto, event?: MouseEvent) => void
}) {
  const t = useTranslate()
  const createCard = useCreateCard(projectId)
  const [title, setTitle] = useState('')
  const [adding, setAdding] = useState(false)
  // The column itself is a drop target: otherwise an empty column has no card
  // to hover over and cannot receive anything.
  const { setNodeRef, isOver } = useDroppable({ id: column, disabled: filtered })
  const list = useRef<HTMLDivElement | null>(null)
  const attach = useCallback((node: HTMLDivElement | null) => { list.current = node; setNodeRef(node) }, [setNodeRef])
  useScrollMemory(list, `board:${projectId}:${column}`, 'always')

  const submit = () => {
    const value = title.trim()
    if (!value || createCard.isPending) return
    createCard.mutate({ title: value, column, topicId }, { onSuccess: (card) => { setTitle(''); setAdding(false); onOpenCard(card) } })
  }

  return (
    <section
      className="flex h-full max-h-full w-full shrink-0 flex-col rounded-2xl border border-line/60 bg-sunken/60 md:w-72 md:min-w-64 md:flex-1"
      aria-label={columnLabel(column)}
    >
      <header className="flex shrink-0 items-center gap-2.5 px-3.5 pt-3 pb-2.5">
        <span className={cx('size-2 shrink-0 rounded-full', COLUMN_DOTS[column])} />
        <h2 className="text-sm font-semibold text-ink-soft">
          {columnLabel(column)}
        </h2>
        <span className="rounded-md bg-surface-high px-1.5 py-0.5 text-xs text-ink-faint">{cards.length}</span>
        <div className="flex-1" />
        <IconButton label={t('board.card.new')} size="sm" onClick={() => setAdding(true)}>
          <Plus size={14} />
        </IconButton>
      </header>

      <div
        ref={attach}
        className={cx(
          // Minimum height even when empty: a two-pixel strip is not a target
          // that can be aimed at with a pointer.
          'scroll-y flex min-h-24 flex-1 flex-col gap-2 rounded-md px-2 pb-2 transition-colors',
          isOver && 'bg-accent-wash/40',
        )}
      >
        {adding ? (
          <div className="surface flex flex-col gap-2 rounded-lg border border-line-strong p-2">
            <textarea
              value={title}
              autoFocus
              rows={2}
              maxLength={200}
              aria-label={t('board.card.title')}
              placeholder={t('board.card.new.placeholder')}
              onChange={(event) => setTitle(event.target.value)}
              enterKeyHint="done"
              onKeyDown={(event) => {
                // A title is one line: Return adds the card on touch too, where iOS reports Shift
                // whenever its keyboard is about to write a capital.
                if (event.key === 'Enter' && !event.nativeEvent.isComposing && (!event.shiftKey || keyboardIsOpen())) {
                  event.preventDefault()
                  submit()
                }
                if (event.key === 'Escape') setAdding(false)
              }}
              className="w-full resize-none bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint"
            />
            {/*
             * Quick add follows board settings: creating a public issue must be clear before
             * pressing Enter, not afterwards.
             */}
            {link?.newCards === 'github' ? (
              <p className="flex items-center gap-1.5 text-[0.6875rem] text-ink-faint">
                <GitHubMark size={11} />
                {t('board.github.quickAddHint', { repo: link.repo })}
              </p>
            ) : null}
            <div className="flex items-center gap-1.5">
              <Button size="sm" disabled={!title.trim() || createCard.isPending} onClick={submit}>
                {t('board.card.add')}
              </Button>
              <IconButton
                label={t('board.card.cancel')}
                size="sm"
                onClick={() => {
                  setAdding(false)
                  setTitle('')
                }}
              >
                <X size={14} />
              </IconButton>
            </div>
          </div>
        ) : null}

        {createCard.isError ? <p role="alert" className="px-2 text-xs sg-notice sg-notice-critical sg-notice-message">{createCard.error.message}</p> : null}
        <SortableContext
          items={cards.map((card) => card.id)}
          strategy={verticalListSortingStrategy}
        >
          {cards.map((card) => (
            <CardTile
              key={card.id}
              card={card}
              disabled={filtered}
              selected={card.number === openNumber}
              showArrival={showArrival}
              showTopic={topicId === null}
              picked={picked.has(card.id)}
              menu={menuOf?.(card)}
              // Closed work is rarely restarted from the board; the card's drawer still offers it.
              actions={picking || CARD_CLOSED_COLUMNS.includes(column) ? undefined : (
                <CardLaunch
                  projectId={projectId}
                  cards={[card]}
                  trigger={
                    <TooltipButton
                      type="button"
                      aria-label={t('board.launch.title', { number: card.number })}
                      className="flex size-11 items-center justify-center rounded text-ink-faint hover:bg-surface-high hover:text-accent focus-visible:outline-2 focus-visible:outline-accent data-[state=open]:text-accent md:size-6"
                    >
                      <Play size={14} />
                    </TooltipButton>
                  }
                />
              )}
              onOpen={(event) => onOpenCard(card, event)}
            />
          ))}
        </SortableContext>

        {cards.length === 0 && !adding ? (
          <button type="button" onClick={() => setAdding(true)} className="mx-1 flex min-h-24 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line p-4 text-xs text-ink-faint hover:border-line-strong hover:text-ink"><Plus size={18} />{t('board.card.new')}</button>
        ) : null}
      </div>
    </section>
  )
}
