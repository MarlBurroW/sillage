import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { CardColumn, CardDto } from '@sillage/protocol'
import { useBoardLink } from '../../lib/board-link'
import { useCardTags } from '../../lib/card-tags'
import { useCards, useReorderCards } from '../../lib/cards'
import { useCarriedState } from '../../lib/carried-state'
import { useProjects } from '../../lib/projects'
import { useRememberProjectView } from '../../lib/project-view'
import { useTopics } from '../../lib/topics'
import { useBoardOrder } from '../../lib/user-settings'
import { isNarrowed, layoutOf, moveOf, passes, type BoardFilters, type CardSource } from './board-layout'

/** What a reader narrows the board to, besides its topic, which is in the address. */
export interface BoardSieve {
  query: string
  source: CardSource
  tags: readonly string[]
}

/** The card in the address (`carte`), for the board and for the panel beside it. */
export function useOpenCard(projectId: string) {
  const [params, setParams] = useSearchParams()
  const { data: linkState } = useBoardLink(projectId)
  const { data: cards } = useCards(projectId, Boolean(linkState?.link))
  const openNumber = Number(params.get('carte')) || null
  const openCard = (cards ?? []).find((card) => card.number === openNumber) ?? null
  const showCard = (number: number | null) => setParams((current) => {
    const next = new URLSearchParams(current)
    if (number === null) next.delete('carte')
    else next.set('carte', String(number))
    return next
  }, { replace: true })
  return { openNumber, openCard, showCard }
}

/** A tag being named, in either window that lists them. */
export const useNewTagName = () => useCarriedState('board.tag', '')

/** The windows both boards open. */
export function useBoardWindows(projectId: string) {
  const [creating, setCreating] = useCarriedState(`board.creating:${projectId}`, false)
  const [linking, setLinking] = useCarriedState(`board.linking:${projectId}`, false)
  const [managingTags, setManagingTags] = useCarriedState(`board.tags:${projectId}`, false)
  return { creating, setCreating, linking, setLinking, managingTags, setManagingTags }
}

/**
 * A project's board, whatever draws it: its cards, what narrows them, the one that is open and the
 * ones picked. The filters are the caller's to keep: a phone comes back to them, a computer does not.
 */
export function useBoard(projectId: string, sieve: BoardSieve) {
  const [params, setParams] = useSearchParams()
  const projects = useProjects()
  const { data: linkState } = useBoardLink(projectId)
  const link = linkState?.link ?? null
  const cardsQuery = useCards(projectId, link !== null)
  const cards = cardsQuery.data
  const reorder = useReorderCards(projectId)
  const [order, setOrder] = useBoardOrder(projectId)
  const { data: tagCatalog } = useCardTags(projectId)
  const { data: topics } = useTopics(projectId)
  const { openNumber, openCard, showCard } = useOpenCard(projectId)
  useRememberProjectView(projectId, 'board')

  // A tag deleted or merged meanwhile no longer filters.
  const activeTags = useMemo(
    () => new Set(sieve.tags.filter((id) => !tagCatalog || tagCatalog.tags.some((tag) => tag.id === id))),
    [sieve.tags, tagCatalog],
  )
  // One topic at a time, kept in the address: a topic's menu in the session list opens its cards here.
  const topicParam = params.get('topic')
  const activeTopic = topicParam === 'none' ? 'none' : topics?.some((topic) => topic.id === topicParam) ? topicParam : null
  const setTopic = (value: string | null) => setParams((current) => {
    const next = new URLSearchParams(current)
    if (value) next.set('topic', value)
    else next.delete('topic')
    return next
  }, { replace: true })
  const filters: BoardFilters = {
    search: sieve.query.trim().toLocaleLowerCase(),
    // Origin filtering only makes sense on connected boards; after unlinking, it must
    // not hide cards without any visible explanation.
    source: link ? sieve.source : 'all',
    tags: activeTags,
    topic: activeTopic,
  }

  const byId = useMemo(() => new Map((cards ?? []).map((card) => [card.id, card])), [cards])
  const settled = useMemo(() => layoutOf(cards ?? [], order), [cards, order])

  /** Same end of the column as a card dropped on its background. */
  const moveCard = (card: CardDto, column: CardColumn) => reorder.mutate(moveOf(card.id, { column, after: [] }))

  return {
    projects,
    project: projects.data?.find((entry) => entry.id === projectId),
    linkState,
    link,
    cardsQuery,
    cards,
    byId,
    settled,
    order,
    setOrder,
    reorder,
    moveCard,
    tags: tagCatalog?.tags ?? [],
    topics: topics ?? [],
    filters,
    filtering: isNarrowed(filters),
    /** One of the project's topics; the « none » filter has no topic to give. */
    shownTopic: activeTopic && activeTopic !== 'none' ? topics?.find((topic) => topic.id === activeTopic) : undefined,
    setTopic,
    matches: (card: CardDto) => passes(card, filters),
    openNumber,
    openCard,
    showCard,
    picking: usePicking(projectId, byId),
  }
}

export type Board = ReturnType<typeof useBoard>

/**
 * Cards picked for a grouped launch. Modifier clicks pick on desktop; the selection mode lets
 * touch screens, which have no modifiers, pick with plain taps.
 */
function usePicking(projectId: string, byId: Map<string, CardDto>) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const [selecting, setSelecting] = useState(false)
  useEffect(() => {
    setPicked(new Set())
    setSelecting(false)
  }, [projectId])
  // A card deleted meanwhile drops out of the selection rather than failing its launch.
  const cards = [...picked].flatMap((id) => byId.get(id) ?? [])
  const on = selecting || cards.length > 0
  const stop = () => {
    setPicked(new Set())
    setSelecting(false)
  }
  useEffect(() => {
    if (!on) return
    const onKey = (event: KeyboardEvent) => {
      // Escape inside a dialog or popover closes that first.
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[role="dialog"]')) stop()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [on])
  return {
    on,
    selecting,
    cards,
    ids: picked as ReadonlySet<string>,
    has: (card: CardDto) => picked.has(card.id),
    toggle: (card: CardDto) => setPicked((current) => {
      const next = new Set(current)
      if (next.has(card.id)) next.delete(card.id)
      else next.add(card.id)
      return next
    }),
    start: () => setSelecting(true),
    stop,
  }
}
