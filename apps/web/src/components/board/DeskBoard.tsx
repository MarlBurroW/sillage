import '../../styles/board.css'
import { DndContext, DragOverlay } from '@dnd-kit/core'
import { FilterX, MessageSquarePlus, Play, Plus, SquareKanban, Tag, Zap } from 'lucide-react'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CARD_COLUMNS, newConversationPath, type CardColumn, type CardDto } from '@sillage/protocol'
import { useActionsSummary } from '../../lib/actions'
import { useBoardFolds } from '../../lib/board-folds'
import { useDeleteCard, useUpdateCard } from '../../lib/cards'
import { DRAG_UNSAID } from '../../lib/drag-said'
import { dragSurface, useDragSensors } from '../../lib/drag-sensors'
import { giveFocus } from '../../lib/focus-ring'
import { formatAgo } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { isPanelOpen, lendPanel, PANEL_LINGER_MS, returnPanel, setPanelOpen, setPanelTab, usePanelOpen, usePanelTab } from '../../lib/panel'
import { useRovingFocus } from '../../lib/roving-focus'
import { PHONE_LAYOUT } from '../../lib/viewport'
import { ActionsLauncher } from '../actions/ActionsLauncher'
import { BarPiece, Bone, Button, MenuItem, NoMatch, Page, PageBar, PageNotice, PageState, StateTile, cx, type BarKey } from '../ui'
import { collisionDetection } from './board-layout'
import { BoardLane, type LaneActs } from './BoardLane'
import { BoardLinkDialog } from './BoardLinkDialog'
import { BoardStrip } from './BoardStrip'
import { CardLaunchWindow } from './CardLaunchWindow'
import { CardTagsDialog } from './CardTagsDialog'
import { CardGhost } from './CardTile'
import { GitHubMark } from './GitHubMark'
import { NewCardDialog } from './NewCardDialog'
import { useBoard, useBoardWindows, type BoardSieve } from './use-board'
import { askRemoveCard, copyCardLink } from './use-card-details'
import { useCardDrag } from './use-card-drag'

const NO_SIEVE: BoardSieve = { query: '', source: 'all', tags: [] }
/** Near its edges only: at the width of three lanes, the usual fifth of the board scrolled from anywhere. */
const SCROLL_NEAR = { threshold: { x: 0.06, y: 0.1 } }
const STOPS = { items: '[data-card-open], [data-lane-key]', axis: 'space' } as const

/** Empty board space: cards, controls and menus have their own say. */
function isEmptyBoardClick(target: EventTarget): boolean {
  return target instanceof Element && !target.closest('button, a, input, textarea, select, label, [data-card-tile], [role="menu"]')
}

/**
 * A project's board on every screen but a phone's: its lanes side by side, and the card one opens
 * beside them, in the Card tool of the panel that BoardPage holds. The address holds that card (`carte`) and the topic.
 */
export function DeskBoard({ projectId }: { projectId: string }) {
  const t = useTranslate()
  const navigate = useNavigate()
  // They go when one leaves the board: found again days later, a filter hides cards nobody looks for.
  const [sieve, setSieve] = useState(NO_SIEVE)
  const narrow = useCallback((patch: Partial<BoardSieve>) => setSieve((now) => ({ ...now, ...patch })), [])
  const board = useBoard(projectId, sieve)
  const { project, link, linkState, cardsQuery, cards, byId, filters, filtering, order, shownTopic, openNumber, openCard, showCard, picking, reorder } = board
  const { folded, fold } = useBoardFolds(projectId)
  const updateCard = useUpdateCard(projectId)
  const deleteCard = useDeleteCard(projectId)
  const actions = useActionsSummary(projectId)
  const { creating, setCreating, linking, setLinking, managingTags, setManagingTags } = useBoardWindows(projectId)
  const [launching, setLaunching] = useState<{ cards: CardDto[]; open: boolean }>({ cards: [], open: false })
  const keysId = useId()

  // Given up on nothing yet: the lane comes with its first card.
  const lanes = useMemo(() => CARD_COLUMNS.filter((column) => column !== 'abandoned' || (cards ?? []).some((card) => card.column === column)), [cards])
  const drag = useCardDrag({ board, lanes, folded: (column) => isFolded(column), unfold: (column) => fold(column, false) })
  const { search, source, tags, topic } = filters
  const { matches } = board
  const shown = useMemo(() => new Map(lanes.map((column) => [column, (drag.layout.get(column) ?? []).flatMap((id) => {
    const card = byId.get(id)
    return card && matches(card) ? [card] : []
  })])), // `matches` is made of these.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [lanes, drag.layout, byId, search, source, tags, topic])
  /** A search opens the lanes that hold an answer, for as long as it lasts. */
  function isFolded(column: CardColumn) {
    return folded.includes(column) && !drag.opened.includes(column) && !(filtering && (shown.get(column)?.length ?? 0) > 0)
  }

  // The card in the address and the tool that shows it: opening one opens the other, and the panel
  // closed, no card is open any more.
  const panelOpen = usePanelOpen()
  const cardShown = usePanelTab() === 'card' && panelOpen ? openCard : null
  const openId = openCard?.id
  // Before the first image, for an address that brings one: the card is still to come, its place is not.
  useLayoutEffect(() => {
    if (openNumber) return lendPanel('card')
    if (isPanelOpen()) return returnPanel()
    // Closed by hand, it slides away with its card and takes its own tool back out of sight.
    const timer = setTimeout(returnPanel, PANEL_LINGER_MS)
    return () => clearTimeout(timer)
  }, [openNumber])
  useLayoutEffect(() => returnPanel, [])
  const lanesBox = useRef<HTMLDivElement | null>(null)
  const cardNode = (id: string | undefined) => id ? lanesBox.current?.querySelector<HTMLElement>(`[data-card-open="${id}"]`) : null
  const was = useRef({ panelOpen, openId })
  // Read before the panel goes: it gives the keyboard back to what opened it, a link of the column after « Back ».
  const fromPanel = useRef(false)
  if (was.current.panelOpen && !panelOpen && document.activeElement?.closest('[data-panel]')) fromPanel.current = true
  useEffect(() => {
    const before = was.current
    was.current = { panelOpen, openId }
    if (!before.panelOpen || panelOpen) return
    // Narrowed to a phone's width, the panel gives way to the page the card has there.
    if (window.matchMedia(PHONE_LAYOUT).matches) return
    if (openNumber) showCard(null)
    // Once the panel has given the focus back: to the card it showed, not to the first one it opened on.
    queueMicrotask(() => {
      const on = document.activeElement
      const left = fromPanel.current
      fromPanel.current = false
      if (before.openId && (left || on === document.body || on?.matches('[data-card-open], [data-panel-toggle]') || on?.closest('[data-panel]'))) giveFocus(cardNode(before.openId))
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelOpen, openId])
  // The board gets narrower with the panel beside it, a moment later: the card stays in sight of what shows it.
  const shownId = cardShown?.id
  const keepInSight = useRef<() => void>(() => {})
  keepInSight.current = () => cardNode(shownId)?.closest('[data-card-tile]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  useLayoutEffect(() => { keepInSight.current() }, [shownId])

  const open = (card: CardDto) => {
    lendPanel('card')
    showCard(card.number)
  }
  const pick = (card: CardDto) => {
    // Cards are picked across the whole board: the open one gives it its width back.
    if (!picking.on) setPanelOpen(false)
    picking.toggle(card)
  }
  /** A new card that the search or the filters would hide brings them down. */
  const reveal = (card: CardDto) => { if (!matches(card)) setSieve(NO_SIEVE) }
  const acts: LaneActs = {
    open,
    pick,
    press: (card, event) => (picking.on || event.shiftKey || event.metaKey || event.ctrlKey ? pick(card) : open(card)),
    launch: (card) => setLaunching({ cards: [card], open: true }),
    move: board.moveCard,
    setTopic: (card, topicId) => { if (topicId !== card.topicId) updateCard.mutate({ id: card.id, topicId }) },
    copyLink: (card) => copyCardLink(projectId, card.number),
    remove: (card) => void askRemoveCard(card).then((yes) => { if (yes) deleteCard.mutate(card.id, { onSuccess: () => { if (card.id === openId) setPanelOpen(false) } }) }),
    fold,
    created: reveal,
  }
  // The same functions from one render to the next: a lane is drawn again for its cards, not for them.
  const latest = useRef(acts)
  latest.current = acts
  const steady = useMemo(() => Object.fromEntries((Object.keys(latest.current) as (keyof LaneActs)[]).map((name) =>
    [name, (...args: never[]) => (latest.current[name] as (...given: never[]) => void)(...args)])) as unknown as LaneActs, [])

  const sensors = useDragSensors()
  const stops = useRovingFocus<HTMLDivElement>(STOPS)
  const { surface } = drag
  const lanesRef = useCallback((node: HTMLDivElement | null) => {
    lanesBox.current = node
    surface(node)
    if (!node) return undefined
    const size = new ResizeObserver(() => keepInSight.current())
    size.observe(node)
    const done = [dragSurface(node), stops(node), () => size.disconnect()]
    return () => { for (const undo of done) undo?.(); lanesBox.current = null; surface(null) }
  }, [stops, surface])

  const keys: BarKey[] = [
    // `from`: navigating from here to a conversation must not make its draft the project home page
    // when the user came from the board.
    { id: 'conversation', icon: <MessageSquarePlus size={18} />, label: t('board.newConversation'), onSelect: () => navigate(newConversationPath(projectId), { state: { from: 'board' } }) },
    ...(linkState && !link && project?.isOwner ? [{ id: 'github', icon: <GitHubMark size={18} />, label: t('board.github.connect'), onSelect: () => setLinking(true) }] : []),
    {
      id: 'actions', icon: <Zap size={18} />, label: t('actions.launcher.label'),
      count: actions.running || undefined, tone: actions.proposed ? 'caution' : actions.running > 0 ? 'positive' : undefined,
      state: [actions.running > 0 ? t('actions.badge.running') : null, actions.proposed ? t('actions.badge.proposed') : null].filter(Boolean).join(', ') || undefined,
      onSelect: () => { setPanelTab('actions'); setPanelOpen(true) },
      wrap: (trigger) => <ActionsLauncher projectId={projectId} trigger={trigger} />,
    },
  ]
  const count = picking.cards.length
  const failure = reorder.error ?? updateCard.error ?? deleteCard.error
  const nothing = filtering && cards !== undefined && ![...shown.values()].some((inside) => inside.length > 0)

  return (
    <>
      <Page className="flex-1" onKeyDown={(event) => {
        // From a card, or from any key of the board. A field has its own use for it, and so has a menu, already answered.
        if (event.key !== 'Escape' || event.defaultPrevented || !cardShown || !isPanelOpen() || (event.target as Element).closest('input, textarea')) return
        event.preventDefault()
        setPanelOpen(false)
      }}>
        <PageBar panel mark={<SquareKanban size={20} />} title={t('project.board.title')} belongs={project?.name} count={cards?.length}
          context={project ? <>
            <BarPiece to={`/p/${projectId}`} wide>{project.name}</BarPiece>
            {link ? (
              <BarPiece secondary icon={<GitHubMark size={12} />} onSelect={() => setLinking(true)} data-board-repo tone={link.lastError ? 'caution' : undefined}
                label={link.lastError ? t('board.desk.repoFailed', { repo: link.repo }) : link.lastSyncedAt ? t('board.desk.repoSynced', { repo: link.repo, ago: formatAgo(Date.now() - link.lastSyncedAt) }) : t('board.github.open', { repo: link.repo })}>
                {link.repo}
              </BarPiece>
            ) : null}
          </> : undefined}
          hint={t(order === 'manual' ? 'board.desk.hint' : 'board.hint.arrival')}
          keys={keys}
          more={<>
            {link ? <MenuItem icon={<GitHubMark size={14} />} onSelect={() => setLinking(true)}>{t('board.github.dialog.linkedTitle')}</MenuItem> : null}
            <MenuItem icon={<Tag size={14} />} onSelect={() => setManagingTags(true)}>{t('board.tags.manage')}</MenuItem>
          </>}
          // An open card and a choice of cards each bring their own main action: this one steps back meanwhile.
          primary={{ icon: <Plus size={16} />, label: t('board.create.title'), variant: cardShown || picking.on ? 'secondary' : 'primary', onSelect: () => setCreating(true) }} />
        <BoardStrip board={board} sieve={sieve} onSieve={narrow} onManageTags={() => setManagingTags(true)}
          onPick={() => { if (picking.on) picking.stop(); else { setPanelOpen(false); picking.start() } }} />
        {failure ? <PageNotice tone="critical">{t(failure === reorder.error ? 'board.moveError' : 'board.files.error')}</PageNotice> : null}

        {/* A folded lane is an eighth of a card: how much of it the card covers would never choose it. */}
        <DndContext sensors={sensors} collisionDetection={collisionDetection} autoScroll={SCROLL_NEAR} accessibility={DRAG_UNSAID} {...drag.dnd}>
          <PageState query={cardsQuery} failed={t('board.desk.failed')} icon={<SquareKanban size={22} />} bones={<div className="board-lanes"><LaneBones /></div>}>
            <div ref={lanesRef} className="board-lanes" {...drag.keys}
              // Clicking beside the cards closes the open one, as it closed the drawer that covered them.
              onClick={(event) => { if (cardShown && isEmptyBoardClick(event.target)) setPanelOpen(false) }}>
              {nothing ? <div className="flex-1">
                {search ? <NoMatch text={sieve.query.trim()} onClear={() => narrow({ query: '' })} /> : (
                  <StateTile icon={<FilterX size={22} />} title={t('board.desk.noFiltered')}
                    action={<Button variant="secondary" size="sm" onClick={() => { setSieve(NO_SIEVE); if (topic) board.setTopic(null) }}>{t('board.desk.showAll')}</Button>} />
                )}
              </div> : lanes.map((column) => (
                <BoardLane
                  key={column}
                  column={column}
                  cards={shown.get(column) ?? []}
                  folded={isFolded(column)}
                  filtering={filtering}
                  projectId={projectId}
                  link={link}
                  topicId={shownTopic?.id ?? null}
                  showArrival={order !== 'manual'}
                  openId={cardShown?.id ?? null}
                  picking={picking.on}
                  picked={picking.ids}
                  takenId={drag.held?.column === column ? drag.held.id : null}
                  mark={drag.place?.column === column ? drag.place : null}
                  liftedId={drag.lifted}
                  acts={steady}
                  describedBy={keysId}
                />
              ))}
            </div>
          </PageState>
          {/* The card follows the pointer rather than leaving a hole where it was. */}
          <DragOverlay dropAnimation={drag.landing}>
            {drag.held ? <CardGhost card={drag.held} showTopic={!shownTopic} showArrival={order !== 'manual'} /> : null}
          </DragOverlay>
        </DndContext>
        <p id={keysId} hidden>{t('board.carry.keys')}</p>
        <p role="status" className="sr-only">{drag.said}</p>

        {picking.on ? (
          <div role="toolbar" aria-label={t('board.select.bar')} className="board-foot">
            <span role="status" className="min-w-0 flex-1 truncate text-13 text-ink-soft tabular-nums">
              {count === 0 ? t('board.select.empty') : t(count === 1 ? 'board.select.picked.one' : 'board.select.picked.many', { count })}
            </span>
            <Button size="sm" variant="ghost" onClick={picking.stop}>{t('board.card.cancel')}</Button>
            <Button size="sm" icon={<Play size={16} />} disabled={count === 0} onClick={() => setLaunching({ cards: picking.cards, open: true })}>
              {count === 0 ? t('board.select.launch') : t(count === 1 ? 'board.select.launch.one' : 'board.select.launch.many', { count })}
            </Button>
          </div>
        ) : null}
      </Page>

      <CardTagsDialog projectId={projectId} canConfigure={project?.isOwner ?? false} open={managingTags} onClose={() => setManagingTags(false)} />
      {linkState && project ? (
        <BoardLinkDialog projectId={projectId} project={project} state={linkState} canEdit={project.isOwner} open={linking} onClose={() => setLinking(false)} />
      ) : null}
      <NewCardDialog projectId={projectId} link={link} topicId={shownTopic?.id ?? null} open={creating} onClose={() => setCreating(false)} onCreated={(card) => {
        setCreating(false)
        reveal(card)
        if (folded.includes(card.column)) fold(card.column, false)
        open(card)
      }} />
      <CardLaunchWindow projectId={projectId} cards={launching.cards} open={launching.open} onClose={() => setLaunching((now) => ({ ...now, open: false }))} onLaunched={picking.stop} />
    </>
  )
}

/** The lanes to come, at their own place: the cards arrive in them. */
function LaneBones() {
  return [3, 1, 2, 2].map((cards, lane) => (
    <div key={lane} className="board-lane">
      <header><Bone className="size-2 rounded-full" /><Bone className="h-3 w-20" /></header>
      <div className="board-cards">
        {Array.from({ length: cards }, (_, card) => (
          <div key={card} className="board-card">
            <div className="board-card-open">
              <span className="mb-1 flex h-5 items-center"><Bone className="h-3 w-4/5" /></span>
              {['w-full', 'w-3/5'].map((width) => <span key={width} className="flex h-4.5 items-center"><Bone className={cx('h-2.5', width)} /></span>)}
            </div>
          </div>
        ))}
      </div>
    </div>
  ))
}
