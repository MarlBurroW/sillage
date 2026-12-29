import { DndContext, DragOverlay, useDroppable, type DndContextProps, type DropAnimation } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { ArrowDownUp, Check, Clock, Ellipsis, FileCode, Folder, GitCompare, ListChecks, MessageSquarePlus, Minus, Play, Search, SquareKanban, SquareTerminal, Tag, X, Zap } from 'lucide-react'
import { useDeferredValue, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { newConversationPath, type BoardLinkDto, type BoardLinkStateDto, type BoardOrder, type CardColumn, type CardDto, type CardTagDto, type ProjectDto, type TopicDto } from '@sillage/protocol'
import { useActionsSummary } from '../../lib/actions'
import { useFeatures } from '../../lib/features'
import { dragSurface } from '../../lib/drag-sensors'
import { edgeFade } from '../../lib/edge-fade'
import { haptic } from '../../lib/haptics'
import { useTranslate } from '../../lib/i18n'
import { lessMotion } from '../../lib/less-motion'
import { useOverlayHistory } from '../../lib/overlay-history'
import { setPanelOpen, setPanelTab, type PanelTab } from '../../lib/panel'
import { usePhoneBack, useWaitingElsewhere } from '../../lib/phone-nav'
import { tabId, type CardSource } from '../board/board-layout'
import { CardLaunch, CardLaunchSheet } from '../board/CardLaunch'
import { columnLabel } from '../board/columns'
import { GitHubMark } from '../board/GitHubMark'
import { ProjectMark } from '../ProjectMark'
import { TopicMark } from '../TopicMark'
import { tourAnchor } from '../tour/anchors'
import { EmptyState, ListGroup, ListRow, RoundButton, Screen, ScreenButton, ScreenHeader, ScrollArea, TabStrip, Tile, TileGrid, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { BarSearch } from './BarSearch'
import { PhoneCard } from './PhoneCard'

/** What the board is narrowed to, and how to change it. */
export interface BoardFilters {
  query: string
  search: (query: string) => void
  source: CardSource
  setSource: (source: CardSource) => void
  tags: ReadonlySet<string>
  setTags: (tags: string[]) => void
  /** The id of the topic shown, `none` for cards without one, null for all. */
  topic: string | null
  setTopic: (topic: string | null) => void
  on: boolean
}

/** Cards chosen to be launched together. */
export interface BoardPicking {
  on: boolean
  cards: CardDto[]
  has: (card: CardDto) => boolean
  toggle: (card: CardDto) => void
  start: () => void
  stop: () => void
}

/**
 * The board on a phone: one column at a time under the tabs that name them all, and a swipe to the
 * next. State, drag and windows stay with BoardPage, which draws the same board on larger screens.
 */
export function BoardScreen({ project, link, linkState, columns, column, onColumn, counts, filters, tags, topics, order, setOrder, picking, held, landing, overTab, heldAt, dnd, menuOf, moveFailed, onOpenCard, onCreate, onLink, onManageTags, onRefresh }: {
  project: ProjectDto
  link: BoardLinkDto | null
  linkState: BoardLinkStateDto | undefined
  /** The columns with a tab, each with the cards it shows. */
  columns: { column: CardColumn; cards: CardDto[] }[]
  column: CardColumn
  onColumn: (column: CardColumn) => void
  /** Of the whole board, whatever it is narrowed to. */
  counts: { source: (source: CardSource) => number; topic: (topic: string | null) => number }
  filters: BoardFilters
  tags: CardTagDto[]
  topics: TopicDto[]
  order: BoardOrder
  setOrder: (order: BoardOrder) => void
  picking: BoardPicking
  /** The card under the finger, and what it does once let go. */
  held: CardDto | null
  landing: DropAnimation | null
  overTab: CardColumn | null
  heldAt: string
  dnd: DndContextProps
  menuOf: (card: CardDto, launch: () => void) => ReactNode
  moveFailed: boolean
  onOpenCard: (card: CardDto) => void
  onCreate: () => void
  onLink: () => void
  onManageTags: () => void
  onRefresh: () => Promise<unknown>
}) {
  const t = useTranslate()
  const back = usePhoneBack()
  const waiting = useWaitingElsewhere()
  const [searching, setSearching] = useState(false)
  const [options, setOptions] = useState(false)
  const [launching, setLaunching] = useState<CardDto | null>(null)
  const pager = useRef<HTMLDivElement>(null)
  // A search left on stays in sight, with the field that takes it off.
  const search = searching || filters.query !== ''
  const showTopic = filters.topic === null || filters.topic === 'none'
  useOverlayHistory(picking.on, picking.stop)

  return (
    <Screen style={picking.on ? { '--screen-float': '72px' } as React.CSSProperties : undefined}>
      <DndContext {...dnd} autoScroll={{ canScroll: (element) => element !== pager.current && overTab === null }}>
        <ScreenHeader
          title={picking.on ? (picking.cards.length > 0 ? t('board.select.count', { count: picking.cards.length }) : t('board.select.empty')) : t('project.board.title')}
          mark={picking.on ? undefined : <ProjectMark project={project} size={26} />}
          back={picking.on ? null : back}
          waiting={waiting}
          actions={picking.on ? (
            <button type="button" className="sg-sheet-action type-16" onClick={picking.stop}>{t('board.select.done')}</button>
          ) : <>
            <ScreenButton label={t('board.search.short')} onClick={() => setSearching(true)}><Search /></ScreenButton>
            <ScreenButton label={t(filters.on ? 'board.options.filtered' : 'board.options')} {...tourAnchor('panel')} onClick={() => setOptions(true)}>
              <Ellipsis />
              {filters.on ? <i aria-hidden className="absolute top-2.5 right-2 size-2 rounded-full bg-accent" /> : null}
            </ScreenButton>
          </>}
        >
          {search && !picking.on ? <BarSearch label={t('board.search.short')} value={filters.query} focus={searching} onChange={filters.search} onClose={() => { filters.search(''); setSearching(false) }} /> : null}
          <TabStrip
            look="segments"
            label={t('project.board.title')}
            className="mx-3 mt-1 mb-3"
            value={column}
            onChange={onColumn}
            droppable={filters.on ? undefined : tabId}
            items={columns.map((entry) => ({ value: entry.column, label: columnLabel(entry.column), count: entry.cards.length }))}
          />
          <ActiveFilters filters={filters} tags={tags} topics={topics} />
          {moveFailed ? <p role="alert" className="type-14 mx-3 mb-3 sg-notice sg-notice-critical sg-notice-message">{t('board.moveError')}</p> : null}
        </ScreenHeader>

        <Pager ref={pager} pages={columns.map((entry) => entry.column)} page={column} onPage={onColumn}>
          {(shown) => {
            const cards = columns.find((entry) => entry.column === shown)!.cards
            return (
              <Column column={shown} projectId={project.id} disabled={filters.on} onRefresh={onRefresh}>
                <SortableContext items={cards.map((card) => card.id)} strategy={verticalListSortingStrategy}>
                  {cards.map((card) => (
                    <PhoneCard
                      key={card.id}
                      card={card}
                      disabled={filters.on || picking.on}
                      picking={picking.on}
                      picked={picking.has(card)}
                      showArrival={order !== 'manual'}
                      showTopic={showTopic}
                      menu={menuOf(card, () => setLaunching(card))}
                      onOpen={() => (picking.on ? picking.toggle(card) : onOpenCard(card))}
                    />
                  ))}
                </SortableContext>
                {cards.length > 0 ? null : filters.on ? <EmptyState alone icon={<Search />} title={t('board.noResults')} />
                  : <EmptyState alone icon={<SquareKanban />} title={t('board.column.empty')} description={t('board.column.empty.hint')} />}
              </Column>
            )
          }}
        </Pager>

        <DragOverlay dropAnimation={landing}>
          {held ? (
            // As wide as the screen, it would hide the tabs: over them it shrinks and hangs below the strip.
            <div className={cx('transition-[scale,translate] duration-200 ease-out', overTab && 'translate-y-12 scale-40')} style={{ transformOrigin: heldAt }}>
              <PhoneCard card={held} overlay showArrival={order !== 'manual'} showTopic={showTopic} />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {picking.on ? (
        <div role="toolbar" aria-label={t('board.select.bar')} className="phone-dock">
          <CardLaunch
            projectId={project.id}
            cards={picking.cards}
            side="top"
            onLaunched={picking.stop}
            trigger={<button type="button" disabled={picking.cards.length === 0} className="phone-primary w-full"><Play aria-hidden size={18} />{picking.cards.length > 1 ? t('board.launch.titleMany', { count: picking.cards.length }) : t('board.select.launch')}</button>}
          />
        </div>
      ) : <RoundButton label={t('board.create.title')} onClick={onCreate} />}

      <CardLaunchSheet projectId={project.id} cards={launching ? [launching] : []} open={launching !== null} onClose={() => setLaunching(null)} />
      <BoardOptions
        open={options}
        onClose={() => setOptions(false)}
        project={project}
        link={link}
        linkable={linkState !== undefined && project.isOwner}
        counts={counts}
        filters={filters}
        tags={tags}
        topics={topics}
        order={order}
        setOrder={setOrder}
        onPick={picking.start}
        onLink={onLink}
        onManageTags={onManageTags}
      />
    </Screen>
  )
}

/** Each filter that hides something, outside the menu that set it: a tap takes it off. */
function ActiveFilters({ filters, tags, topics }: { filters: BoardFilters; tags: CardTagDto[]; topics: TopicDto[] }) {
  const t = useTranslate()
  const topic = topics.find((entry) => entry.id === filters.topic)
  const chips = [
    ...(filters.topic === null ? [] : [{
      key: 'topic', name: topic?.name ?? t('shell.topics.none'), mark: topic ? <TopicMark topic={topic} /> : <Minus size={14} />, clear: () => filters.setTopic(null),
    }]),
    ...(filters.source === 'all' ? [] : [{
      key: 'source', name: t(`board.github.filter.${filters.source}`), mark: filters.source === 'github' ? <GitHubMark size={14} /> : null, clear: () => filters.setSource('all'),
    }]),
    ...tags.filter((tag) => filters.tags.has(tag.id)).map((tag) => ({
      key: tag.id, name: tag.name, mark: <span className="size-2.5 rounded-[3px]" style={{ background: tag.color }} />, clear: () => filters.setTags([...filters.tags].filter((id) => id !== tag.id)),
    })),
  ]
  if (chips.length === 0) return null
  return (
    <div className="mb-3">
      <div ref={edgeFade} className="tab-chips edge-fade flex gap-2 px-3" data-board-filters>
        {chips.map(({ key, name, mark, clear }) => (
          <button key={key} type="button" data-tab-active="" className="tab-chip" aria-label={t('board.filter.remove', { name })} onClick={clear}>
            {mark ? <span aria-hidden className="flex shrink-0">{mark}</span> : null}
            <span className="max-w-44 truncate">{name}</span>
            <X aria-hidden size={14} className="-mr-0.5 shrink-0 text-ink-faint" />
          </button>
        ))}
      </div>
    </div>
  )
}

/** One column: the only scroller under the finger, and the whole of it takes a card dropped there. */
function Column({ column, projectId, disabled, onRefresh, children }: { column: CardColumn; projectId: string; disabled: boolean; onRefresh: () => Promise<unknown>; children: ReactNode }) {
  const { setNodeRef } = useDroppable({ id: column, disabled })
  return (
    <ScrollArea ref={setNodeRef} as="section" aria-label={columnLabel(column)} memory={`board:${projectId}:${column}`} restore="always" onRefresh={onRefresh} contentClassName="flex flex-col gap-2 px-3">
      {children}
    </ScrollArea>
  )
}

/**
 * Pages side by side, which the browser itself slides from one to the next (scroll snap): it tells a
 * swipe across from a scroll down by itself, and a held card, which holds the scroll back, from both.
 * Only the page in sight and its neighbours are drawn.
 */
function Pager({ ref, pages, page, onPage, children }: {
  ref: React.RefObject<HTMLDivElement | null>
  pages: CardColumn[]
  page: CardColumn
  onPage: (page: CardColumn) => void
  children: (page: CardColumn) => ReactNode
}) {
  const index = Math.max(0, pages.indexOf(page))
  // The neighbours can wait for the finger to have what it asked for.
  const near = useDeferredValue(index)
  /** Where a tab sends it: the pages crossed on the way are not chosen. */
  const bound = useRef<number | null>(null)
  const shown = useRef(index)
  const latest = useRef({ pages, onPage })
  useLayoutEffect(() => { latest.current = { pages, onPage } })

  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const left = index * node.clientWidth
    const step = Math.abs(index - shown.current)
    shown.current = index
    // Already there, or on its way under the finger that chose it.
    if (Math.abs(node.scrollLeft - left) < node.clientWidth / 2) return
    bound.current = index
    node.scrollTo({ left, behavior: step === 1 && !lessMotion() ? 'smooth' : 'instant' })
  }, [index, ref])

  useEffect(() => {
    const node = ref.current
    if (!node) return
    const onScroll = () => {
      const at = node.scrollLeft / Math.max(1, node.clientWidth)
      if (bound.current !== null) {
        if (Math.abs(at - bound.current) < 0.02) bound.current = null
        return
      }
      const next = latest.current.pages[Math.round(at)]
      if (next === undefined || Math.round(at) === shown.current) return
      shown.current = Math.round(at)
      haptic('select')
      latest.current.onPage(next)
    }
    // The finger takes over wherever a tab was leading.
    const onTouch = () => { bound.current = null }
    // Turned sideways, the same page stays in sight.
    const observer = new ResizeObserver(() => { node.scrollTo({ left: shown.current * node.clientWidth, behavior: 'instant' }) })
    node.addEventListener('scroll', onScroll, { passive: true })
    node.addEventListener('touchstart', onTouch, { passive: true })
    observer.observe(node)
    const release = dragSurface(node)
    return () => {
      node.removeEventListener('scroll', onScroll)
      node.removeEventListener('touchstart', onTouch)
      observer.disconnect()
      release?.()
    }
  }, [ref])

  return (
    <div ref={ref} className="phone-pager" data-board-pager>
      {pages.map((entry, at) => (
        <div key={entry} inert={at !== index} className="flex min-w-0 flex-col">
          {at === index || Math.abs(at - near) <= 1 ? children(entry) : null}
        </div>
      ))}
    </div>
  )
}

type OptionsPage = 'all' | 'order' | 'topic' | 'tags' | 'source'

/** What « ⋯ » holds: the project's tools, what narrows and sorts the board, and the board's own settings. */
function BoardOptions({ open, onClose, project, link, linkable, counts, filters, tags, topics, order, setOrder, onPick, onLink, onManageTags }: {
  open: boolean
  onClose: () => void
  project: ProjectDto
  link: BoardLinkDto | null
  linkable: boolean
  counts: { source: (source: CardSource) => number; topic: (topic: string | null) => number }
  filters: BoardFilters
  tags: CardTagDto[]
  topics: TopicDto[]
  order: BoardOrder
  setOrder: (order: BoardOrder) => void
  onPick: () => void
  onLink: () => void
  onManageTags: () => void
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const features = useFeatures()
  const { running, proposed } = useActionsSummary(project.id)
  const [page, setPage] = useState<OptionsPage>('all')
  useEffect(() => { if (open) setPage('all') }, [open])

  const tool = (tab: PanelTab) => { onClose(); setPanelTab(tab); setPanelOpen(true) }
  /** Leaves the menu for a window of its own. */
  const go = (then: () => void) => () => { onClose(); then() }
  const choose = (then: () => void) => () => { then(); setPage('all') }
  const topic = topics.find((entry) => entry.id === filters.topic)
  const chosenTags = tags.filter((tag) => filters.tags.has(tag.id))

  return (
    <Sheet.Root open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <Sheet.Content dirty={false}>
        {page === 'all' ? <>
          <Sheet.Header title={t('project.board.title')} detail={project.name} hint={t(filters.query ? 'board.searchHint' : order === 'manual' ? 'board.hint.phone' : 'board.hint.arrival')} />
          <Sheet.Body className="flex flex-col gap-3">
            <TileGrid>
              <Tile icon={<FileCode />} label={t('panel.tab.files')} onClick={() => tool('files')} />
              {features('git') ? <Tile icon={<GitCompare />} label={t('panel.tab.git')} onClick={() => tool('git')} /> : null}
              {features('terminals') ? <>
                <Tile icon={<SquareTerminal />} label={t('panel.tab.terminals')} onClick={() => tool('terminals')} />
                <Tile icon={<Zap />} label={t('panel.tab.actions')} count={running || (proposed ? 1 : 0)} onClick={() => tool('actions')} />
              </> : null}
            </TileGrid>
            <ListGroup>
              <ListRow icon={<ArrowDownUp />} title={t('board.options.sort')} value={t(`board.order.${order}`)} chevron onClick={() => setPage('order')} />
              {topics.length > 0 ? <ListRow icon={<Folder />} title={t('board.card.topic')} value={topic?.name ?? t(filters.topic === 'none' ? 'shell.topics.none' : 'board.topics.all')} chevron onClick={() => setPage('topic')} /> : null}
              <ListRow icon={<Tag />} title={t('board.tags.title')} value={chosenTags.length > 0 ? chosenTags.map((tag) => tag.name).join(', ') : t('board.github.filter.all')} chevron onClick={() => setPage('tags')} />
              {link ? <ListRow icon={<GitHubMark size={20} />} title={t('board.options.source')} value={t(`board.github.filter.${filters.source}`)} chevron onClick={() => setPage('source')} /> : null}
            </ListGroup>
            <ListGroup>
              <ListRow icon={<ListChecks />} title={t('board.select.toggle')} onClick={go(onPick)} />
              {/* `from`: a conversation opened from here must not make its draft the project's home page. */}
              <ListRow icon={<MessageSquarePlus />} title={t('board.newConversation')} onClick={go(() => navigate(newConversationPath(project.id), { state: { from: 'board' } }))} />
              {link || linkable ? <ListRow icon={<GitHubMark size={20} />} title={t('board.options.github')} value={link?.repo ?? t('board.options.github.off')} chevron onClick={go(onLink)}
                trailing={link?.lastError ? <i className="list-line-dot" data-waiting="" /> : undefined} /> : null}
            </ListGroup>
          </Sheet.Body>
        </> : null}

        {page === 'order' ? <>
          <Sheet.Header title={t('board.options.sort')} onBack={() => setPage('all')} />
          <Sheet.Body>
            <ListGroup>
              {(['manual', 'recent', 'oldest'] as const).map((value) => (
                <Choice key={value} icon={value === 'manual' ? <ArrowDownUp /> : <Clock />} title={t(`board.order.${value}`)} on={value === order} onClick={choose(() => setOrder(value))} />
              ))}
            </ListGroup>
          </Sheet.Body>
        </> : null}

        {page === 'topic' ? <>
          <Sheet.Header title={t('board.topics.filter')} onBack={() => setPage('all')} />
          <Sheet.Body>
            <ListGroup>
              <Choice icon={<Folder />} title={t('board.topics.all')} count={counts.topic(null)} on={filters.topic === null} onClick={choose(() => filters.setTopic(null))} />
              {topics.map((entry) => (
                <Choice key={entry.id} icon={<TopicMark topic={entry} size={10} />} title={entry.name} count={counts.topic(entry.id)} on={filters.topic === entry.id} onClick={choose(() => filters.setTopic(entry.id))} />
              ))}
              <Choice icon={<Minus />} title={t('shell.topics.none')} count={counts.topic('none')} on={filters.topic === 'none'} onClick={choose(() => filters.setTopic('none'))} />
            </ListGroup>
          </Sheet.Body>
        </> : null}

        {page === 'source' ? <>
          <Sheet.Header title={t('board.github.filter')} onBack={() => setPage('all')} />
          <Sheet.Body>
            <ListGroup>
              {(['all', 'local', 'github'] as const).map((value) => (
                <Choice key={value} icon={value === 'github' ? <GitHubMark size={20} /> : value === 'local' ? <SquareKanban /> : <Folder />} title={t(`board.github.filter.${value}`)} count={counts.source(value)} on={filters.source === value} onClick={choose(() => filters.setSource(value))} />
              ))}
            </ListGroup>
          </Sheet.Body>
        </> : null}

        {/* Several at once: the page stays until one is done with it. */}
        {page === 'tags' ? <>
          <Sheet.Header title={t('board.tags.filter')} onBack={() => setPage('all')} />
          <Sheet.Body className="flex flex-col gap-3">
            {tags.length > 0 ? (
              <ListGroup>
                {tags.map((tag) => (
                  <Choice key={tag.id} icon={<span className="size-3 rounded-[4px]" style={{ background: tag.color }} />} title={tag.name} count={tag.cardCount} on={filters.tags.has(tag.id)}
                    onClick={() => filters.setTags(filters.tags.has(tag.id) ? [...filters.tags].filter((id) => id !== tag.id) : [...filters.tags, tag.id])} />
                ))}
              </ListGroup>
            ) : <p className="type-15 py-4 text-center text-ink-faint">{t('board.tags.none')}</p>}
            <ListGroup>
              {filters.tags.size > 0 ? <ListRow icon={<X />} title={t('board.tags.clearFilter')} onClick={() => filters.setTags([])} /> : null}
              <ListRow icon={<Tag />} title={t('board.tags.manage')} chevron onClick={go(onManageTags)} />
            </ListGroup>
          </Sheet.Body>
        </> : null}
      </Sheet.Content>
    </Sheet.Root>
  )
}

/** One answer among others, with the check of the one in force. */
function Choice({ icon, title, count, on, onClick }: { icon?: ReactNode; title: string; count?: number; on: boolean; onClick: () => void }) {
  return (
    <ListRow icon={icon} title={title} value={count} aria-pressed={on} onClick={onClick}
      trailing={<Check aria-hidden size={18} strokeWidth={2.4} className={cx('text-accent', !on && 'invisible')} />} />
  )
}
