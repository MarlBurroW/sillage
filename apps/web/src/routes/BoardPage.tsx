import { PageLoading, PageLoadError, PageNotFound } from '../components/PageLoading'
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  rectIntersection,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { ArrowDownUp, Check, ChevronDown, ChevronRight, Folder, LayoutGrid, ListChecks, Minus, Play, Plus, Search, Settings2, Tag, X } from 'lucide-react'
import { Suspense, useEffect, useMemo, useState, type MouseEvent } from 'react'
import { lazyWithReload } from '../lib/lazy-reload'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { CARD_CLOSED_COLUMNS, CARD_COLUMNS, newConversationPath, type BoardLinkDto, type BoardOrder, type CardColumn, type CardDto } from '@sillage/protocol'
import { BoardLinkDialog } from '../components/board/BoardLinkDialog'
import { CardTagsDialog } from '../components/board/CardTagsDialog'
import { useCardTags } from '../lib/card-tags'
import { useTopics } from '../lib/topics'
import { TopicMark } from '../components/TopicMark'
import { GitHubMark } from '../components/board/GitHubMark'
import { NewCardDialog } from '../components/board/NewCardDialog'
import { CardPanel } from '../components/board/CardPanel'
import { MobileNavigationButton } from '../components/MobileNavigation'
import { CardTile } from '../components/board/CardTile'
import { CardLaunch } from '../components/board/CardLaunch'
import { TooltipButton } from '../components/ui/Tooltip'
import { COLUMN_DOTS, columnLabel } from '../components/board/columns'
import { Button, IconButton, InfoHint, Menu, MenuCheckboxItem, MenuItem, MenuSeparator, cx } from '../components/ui'
import { CardRefContext } from '../lib/card-refs'
import { useBoardOrder } from '../lib/user-settings'
import { useBoardLink } from '../lib/board-link'
import { useCards, useCreateCard, useReorderCards, type CardColumnOrder } from '../lib/cards'
import { translateError, useTranslate } from '../lib/i18n'
import { PANEL_TRANSITION_MS, usePanelPresence } from '../lib/panel'
import { useProjects } from '../lib/projects'
import { useRememberProjectView } from '../lib/project-view'
import { useMediaQuery } from '../lib/viewport'
import { ActionsLauncher } from '../components/actions/ActionsLauncher'
import { PanelToggle } from '../components/panel/PanelToggle'

/** Same breakpoint as the shell: beyond it, sidebar and columns fit side by side. */
const WIDE = '(min-width: 768px)'

const SidePanel = lazyWithReload(() =>
  import('../components/panel/SidePanel').then((m) => ({ default: m.SidePanel })),
)

/** Card ordering per column, the representation used during dragging. */
type Layout = Map<CardColumn, string[]>

/** Sort a column by the chosen order, with card number breaking ties. */
const ORDERINGS: Record<BoardOrder, (a: CardDto, b: CardDto) => number> = {
  manual: (a, b) => a.position - b.position,
  recent: (a, b) => b.columnEnteredAt - a.columnEnteredAt || b.number - a.number,
  oldest: (a, b) => a.columnEnteredAt - b.columnEnteredAt || a.number - b.number,
}

function layoutOf(cards: CardDto[], order: BoardOrder): Layout {
  const grouped: Layout = new Map(CARD_COLUMNS.map((column) => [column, []]))
  for (const card of [...cards].sort(ORDERINGS[order])) {
    grouped.get(card.column)?.push(card.id)
  }
  return grouped
}

/**
 * A click on empty board space closes the card drawer. Cards switch the drawer instead;
 * controls have their own actions.
 */
function isEmptyBoardClick(target: EventTarget): boolean {
  return target instanceof Element && !target.closest('button, a, input, textarea, select, label, [data-card-tile], [role="menu"]')
}

function columnOf(layout: Layout, cardId: string): CardColumn | undefined {
  for (const [column, ids] of layout) {
    if (ids.includes(cardId)) return column
  }
  return undefined
}

/**
 * What the pointer hovers over, falling back to rectangle overlap.
 *
 * `pointerWithin` is most accurate over a target but returns nothing between columns, making
 * dragging feel dead in gutters. The fallback retains a target in those gaps.
 */
const collisionDetection: CollisionDetection = (args) => {
  const under = pointerWithin(args)
  return under.length > 0 ? under : rectIntersection(args)
}

/** Column targeted by a hover: either a card or the column background. */
function targetColumn(layout: Layout, overId: string): CardColumn | undefined {
  if (CARD_COLUMNS.includes(overId as CardColumn)) return overId as CardColumn
  return columnOf(layout, overId)
}

/** Card origin for connected-board filtering. Detached cards are local. */
type CardSource = 'all' | 'local' | 'github'
const isGitHubCard = (card: CardDto) => card.external !== null && !card.external.detached

/** Selected tags narrow the board to cards carrying any of them. */
const matchesTags = (card: CardDto, tags: Set<string>) => tags.size === 0 || card.tags.some((tag) => tags.has(tag.id))

function matchesCard(card: CardDto, query: string): boolean {
  // `#18` finds card 18 and, on connected boards, issue 18: both numbers are cited.
  if (query.startsWith('#')) {
    const digits = query.slice(1)
    return String(card.number).startsWith(digits) || (card.external !== null && String(card.external.number).startsWith(digits))
  }
  return `${card.number} ${card.title} ${card.description}`.toLocaleLowerCase().includes(query)
}

export function BoardPage() {
  const { projectId } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const t = useTranslate()
  const wide = useMediaQuery(WIDE)
  const panel = usePanelPresence()

  const { data: projects, isPending: projectsPending, refetch: reloadProjects } = useProjects()
  const { data: linkState } = useBoardLink(projectId)
  const link = linkState?.link ?? null
  const { data: cards, isPending, isError, refetch } = useCards(projectId, link !== null)
  const reorder = useReorderCards(projectId ?? '')
  const [order, setOrder] = useBoardOrder(projectId)

  useRememberProjectView(projectId, 'board')

  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [linking, setLinking] = useState(false)
  const [source, setSource] = useState<CardSource>('all')
  const [tagFilter, setTagFilter] = useState<Set<string>>(() => new Set())
  const [managingTags, setManagingTags] = useState(false)
  const { data: tagCatalog } = useCardTags(projectId)
  // The filter belongs to one board, and a tag deleted or merged meanwhile no longer filters.
  useEffect(() => setTagFilter(new Set()), [projectId])
  const activeTags = useMemo(
    () => new Set([...tagFilter].filter((id) => !tagCatalog || tagCatalog.tags.some((tag) => tag.id === id))),
    [tagFilter, tagCatalog],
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
  const [visibleColumn, setVisibleColumn] = useState<CardColumn>('todo')
  /**
   * Visible initially: the board shows project progress, and hiding completed work conceals
   * half the picture. Collapsing remains available when the graveyard grows long.
   */
  const [showClosed, setShowClosed] = useState(true)
  /**
   * Layout during dragging; null at rest.
   *
   * Dragging must be visible before release: without this state, cards remain invisible in the
   * target column until dropped, making the gesture blind.
   */
  const [dragging, setDragging] = useState<{ id: string; layout: Layout } | null>(null)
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
  const sensors = useSensors(
    // Movement threshold keeps a card click a click.
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Long press, otherwise dragging would steal column scrolling.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const byId = useMemo(
    () => new Map((cards ?? []).map((card) => [card.id, card])),
    [cards],
  )
  const settled = useMemo(() => layoutOf(cards ?? [], order), [cards, order])
  const layout = dragging?.layout ?? settled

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
    const timer = setTimeout(() => setLingering(null), PANEL_TRANSITION_MS)
    return () => clearTimeout(timer)
  }, [openCard])

  const showCard = (number: number | null) => {
    const next = new URLSearchParams(params)
    if (number === null) next.delete('carte')
    else next.set('carte', String(number))
    setParams(next, { replace: true })
  }

  const onDragStart = (event: DragStartEvent) => {
    setDragging({ id: String(event.active.id), layout: settled })
  }

  /**
   * Cross-column movement during dragging.
   *
   * Only column changes are handled here: reordering within one column on every hover would
   * make the list jitter under the pointer, while drop-time handling suffices.
   */
  const onDragOver = (event: DragOverEvent) => {
    const { active, over } = event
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
    setDragging({ id: cardId, layout: next })
  }

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    const snapshot = dragging
    setDragging(null)
    if (!snapshot || !over) return

    const cardId = String(active.id)
    const column = columnOf(snapshot.layout, cardId)
    if (!column) return

    const ids = snapshot.layout.get(column) ?? []
    const from = ids.indexOf(cardId)
    const to = CARD_COLUMNS.includes(String(over.id) as CardColumn)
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
    if (changed.length > 0) reorder.mutate(changed)
  }

  if (!projectId) return null
  if (projectsPending) return <PageLoading label={t('board.loading')} />
  if (!projects) return <PageLoadError retry={() => void reloadProjects()} />
  // Before the cards: a missing project's board answers 404, which no retry will fix.
  if (!project) return <PageNotFound title={t('project.notFound')} />
  if (isPending) return <PageLoading label={t('board.loading')} />
  if (isError && !cards) return <div role="alert" className="p-6"><p>{t('board.loadError')}</p><Button onClick={() => void refetch()}>{t('agent.install.retry')}</Button></div>

  const open = CARD_COLUMNS.filter((column) => !CARD_CLOSED_COLUMNS.includes(column))
  const hasClosed = CARD_CLOSED_COLUMNS.some((column) => (layout.get(column) ?? []).length > 0)
  const shown = wide ? [...open, ...(showClosed || filtering ? CARD_CLOSED_COLUMNS.filter((column) => column !== 'abandoned' || (layout.get(column)?.length ?? 0) > 0) : [])] : [visibleColumn]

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
            <MobileNavigationButton />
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
              <Button variant="ghost" size="sm" icon={<GitHubMark size={14} />} onClick={() => setLinking(true)}>
                <span className="hidden lg:inline">{t('board.github.connect')}</span>
              </Button>
            ) : null}
            {wide && hasClosed ? (
              <Button
                variant="ghost"
                size="sm"
                icon={showClosed ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                onClick={() => setShowClosed((value) => !value)}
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
            <input type="search" value={query} onChange={(event) => {
              const value = event.target.value
              setQuery(value)
              if (!wide && value.trim()) {
                const matching = (cards ?? []).filter((card) => matchesCard(card, value.trim().toLocaleLowerCase()))
                if (!matching.some((card) => card.column === visibleColumn) && matching[0]) setVisibleColumn(matching[0].column)
              }
            }} aria-label={t('board.search')}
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
                  onClick={() => setSource(value)}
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
              <MenuCheckboxItem key={tag.id} checked={activeTags.has(tag.id)} onCheckedChange={(checked) => setTagFilter((current) => {
                const next = new Set(current)
                if (checked) next.add(tag.id)
                else next.delete(tag.id)
                return next
              })}>
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
                <span className="min-w-0 flex-1 truncate">{tag.name}</span>
                <span className="text-xs text-ink-faint">{tag.cardCount}</span>
              </MenuCheckboxItem>
            ))}
            {(tagCatalog?.tags.length ?? 0) === 0 ? <p className="px-2.5 py-2 text-sm text-ink-faint">{t('board.tags.none')}</p> : null}
            <MenuSeparator />
            {activeTags.size > 0 ? <MenuItem icon={<X size={14} />} onSelect={() => setTagFilter(new Set())}>{t('board.tags.clearFilter')}</MenuItem> : null}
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
        {!wide ? (
          <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-line px-2 py-1.5">
            {CARD_COLUMNS.map((column) => {
              const count = (layout.get(column) ?? []).filter((id) => { const card = byId.get(id); return card && matches(card) }).length
              // On touch screens, offer exit columns only when they contain something:
              // three useful tabs are better than five.
              if (count === 0 && CARD_CLOSED_COLUMNS.includes(column)) return null
              return (
                <button
                  key={column}
                  type="button"
                  onClick={() => setVisibleColumn(column)}
                  aria-pressed={column === visibleColumn}
                  className={cx(
                    'flex min-h-11 shrink-0 items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                    column === visibleColumn
                      ? 'bg-accent-wash text-accent'
                      : 'text-ink-faint hover:text-ink',
                  )}
                >
                  {columnLabel(column)}
                  <span className="text-[0.6875rem] opacity-70">{count}</span>
                </button>
              )
            })}
          </nav>
        ) : null}

        <DndContext
          sensors={sensors}
          // Neither `closestCenter` nor `closestCorners`: columns are large targets and
          // cards small ones; comparing centers makes columns win even when the pointer
          // is directly over a card.
          collisionDetection={collisionDetection}
          onDragStart={onDragStart}
          onDragOver={onDragOver}
          onDragEnd={onDragEnd}
          onDragCancel={() => setDragging(null)}
        >
          <div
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
                cards={(layout.get(column) ?? [])
                  .map((id) => byId.get(id))
                  .filter((card): card is CardDto => card !== undefined && matches(card))}
                filtered={filtering}
                topicId={shownTopic?.id ?? null}
                projectId={projectId}
                link={link}
                openNumber={openCard?.number ?? null}
                showArrival={order !== 'manual'}
                picked={picked}
                picking={picking}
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
          <DragOverlay dropAnimation={null}>
            {held ? <CardTile card={held} overlay /> : null}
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

      <CardTagsDialog projectId={projectId} canConfigure={project.isOwner} open={managingTags} onClose={() => setManagingTags(false)} />
      {linkState ? (
        <BoardLinkDialog projectId={projectId} project={project} state={linkState} canEdit={project.isOwner} open={linking} onClose={() => setLinking(false)} />
      ) : null}
      <NewCardDialog projectId={projectId} link={link} topicId={shownTopic?.id ?? null} open={creating} onClose={() => setCreating(false)} onCreated={(card) => {
        setCreating(false); setQuery(''); setVisibleColumn(card.column); showCard(card.number)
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
        ref={setNodeRef}
        className={cx(
          // Minimum height even when empty: a two-pixel strip is not a target
          // that can be aimed at with a pointer.
          'flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto rounded-md px-2 pb-2 transition-colors',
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
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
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
