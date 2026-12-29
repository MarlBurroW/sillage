import { pointerWithin, rectIntersection, type CollisionDetection } from '@dnd-kit/core'
import { CARD_COLUMNS, type BoardOrder, type CardColumn, type CardDto } from '@sillage/protocol'
import type { CardColumnOrder } from '../../lib/cards'

/** Which cards the board shows, in which order, and what a held one hovers. No rendering here. */

/** Card ordering per column, the representation used during dragging. */
export type Layout = Map<CardColumn, string[]>

/** Sort a column by the chosen order, with card number breaking ties. */
const ORDERINGS: Record<BoardOrder, (a: CardDto, b: CardDto) => number> = {
  manual: (a, b) => a.position - b.position,
  recent: (a, b) => b.columnEnteredAt - a.columnEnteredAt || b.number - a.number,
  oldest: (a, b) => a.columnEnteredAt - b.columnEnteredAt || a.number - b.number,
}

export function layoutOf(cards: CardDto[], order: BoardOrder): Layout {
  const grouped: Layout = new Map(CARD_COLUMNS.map((column) => [column, []]))
  for (const card of [...cards].sort(ORDERINGS[order])) {
    grouped.get(card.column)?.push(card.id)
  }
  return grouped
}

export function columnOf(layout: Layout, cardId: string): CardColumn | undefined {
  for (const [column, ids] of layout) {
    if (ids.includes(cardId)) return column
  }
  return undefined
}

/** Drop targets on the column tabs of a phone, where only one column is on the screen. */
const TAB_PREFIX = 'tab:'
export const tabId = (column: CardColumn) => `${TAB_PREFIX}${column}`
export const tabColumn = (overId: string) => (overId.startsWith(TAB_PREFIX) ? (overId.slice(TAB_PREFIX.length) as CardColumn) : undefined)

/**
 * What the pointer hovers over, falling back to rectangle overlap.
 *
 * `pointerWithin` is most accurate over a target but returns nothing between columns, making
 * dragging feel dead in gutters. The fallback retains a target in those gaps. On a phone the
 * columns pass under the bar: from the tabs up, only a tab takes the card, and one let go beside
 * them returns to its place.
 */
export const collisionDetection: CollisionDetection = (args) => {
  const { droppableContainers, droppableRects, pointerCoordinates } = args
  const tabs = droppableContainers.filter(({ id }) => tabColumn(String(id)))
  if (pointerCoordinates && tabs.some(({ id }) => pointerCoordinates.y < (droppableRects.get(id)?.bottom ?? 0))) {
    return pointerWithin({ ...args, droppableContainers: tabs })
  }
  const under = pointerWithin(args)
  if (under.length > 0) return under
  return rectIntersection({ ...args, droppableContainers: droppableContainers.filter((entry) => !tabs.includes(entry)) })
}

/** Column targeted by a hover: a card, the column background or, on a phone, a tab. */
export function targetColumn(layout: Layout, overId: string): CardColumn | undefined {
  const tab = tabColumn(overId)
  if (tab) return tab
  if (CARD_COLUMNS.includes(overId as CardColumn)) return overId as CardColumn
  return columnOf(layout, overId)
}

/** Card origin for connected-board filtering. Detached cards are local. */
export type CardSource = 'all' | 'local' | 'github'
export const isGitHubCard = (card: CardDto) => card.external !== null && !card.external.detached

/** Selected tags narrow the board to cards carrying any of them. */
export const matchesTags = (card: CardDto, tags: Set<string>) => tags.size === 0 || card.tags.some((tag) => tags.has(tag.id))

/** `query` is trimmed and in lower case. */
export function matchesCard(card: CardDto, query: string): boolean {
  // `#18` finds card 18 and, on connected boards, issue 18: both numbers are cited.
  if (query.startsWith('#')) {
    const digits = query.slice(1)
    return String(card.number).startsWith(digits) || (card.external !== null && String(card.external.number).startsWith(digits))
  }
  return `${card.number} ${card.title} ${card.description} ${card.tags.map((tag) => tag.name).join(' ')}`.toLocaleLowerCase().includes(query)
}

/** What a board is narrowed to. `topic` is an id, or `none` for the cards without one. */
export interface BoardFilters {
  /** Trimmed and in lower case. */
  search: string
  source: CardSource
  tags: Set<string>
  topic: string | null
}

export const isNarrowed = ({ search, source, tags, topic }: BoardFilters) => Boolean(search) || source !== 'all' || tags.size > 0 || topic !== null

/** `but` leaves one filter out: a menu counts its choices among what the others keep. */
export function passes(card: CardDto, { search, source, tags, topic }: BoardFilters, but?: 'source' | 'tags' | 'topic'): boolean {
  return matchesCard(card, search)
    && (but === 'source' || source === 'all' || (source === 'github') === isGitHubCard(card))
    && (but === 'tags' || matchesTags(card, tags))
    && (but === 'topic' || topic === null || (topic === 'none' ? card.topicId === null : card.topicId === topic))
}

/** The layout with a card taken from where it is and put in `column`, before another one or at the end. */
export function putCard(layout: Layout, cardId: string, column: CardColumn, before: string | null): Layout {
  const next: Layout = new Map(layout)
  const from = columnOf(layout, cardId)
  if (from) next.set(from, layout.get(from)!.filter((id) => id !== cardId))
  const ids = [...(next.get(column) ?? [])]
  const at = before === null ? -1 : ids.indexOf(before)
  ids.splice(at === -1 ? ids.length : at, 0, cardId)
  next.set(column, ids)
  return next
}

/** The card a new arrival stands before, in an order the reader does not set: first or last, as its date says. */
export const arrivesBefore = (layout: Layout, column: CardColumn, order: BoardOrder) => (order === 'recent' ? layout.get(column)?.[0] : undefined) ?? null

/**
 * Where an arrow carries a card: one place up or down, or to the next lane shown, at the height it
 * had. Null when there is nothing on that side, or when the order is not the reader's to change.
 */
export function carryCard(layout: Layout, cardId: string, key: string, { lanes, order }: { lanes: readonly CardColumn[]; order: BoardOrder }): Layout | null {
  const manual = order === 'manual'
  const column = columnOf(layout, cardId)
  if (!column) return null
  const ids = layout.get(column)!
  const at = ids.indexOf(cardId)
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    const to = at + (key === 'ArrowUp' ? -1 : 1)
    if (!manual || to < 0 || to >= ids.length) return null
    // Going down, it is the one after next that it stands before.
    return putCard(layout, cardId, column, ids[key === 'ArrowUp' ? to : to + 1] ?? null)
  }
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null
  const target = lanes[lanes.indexOf(column) + (key === 'ArrowLeft' ? -1 : 1)]
  if (!lanes.includes(column) || !target) return null
  return putCard(layout, cardId, target, manual ? layout.get(target)?.[at] ?? null : arrivesBefore(layout, target, order))
}

/** Where a held card stands: its lane, and the cards that come after it there, nearest first. */
export interface Standing { column: CardColumn; after: readonly string[] }

export function standingOf(layout: Layout, cardId: string): Standing | null {
  const column = columnOf(layout, cardId)
  if (!column) return null
  const ids = layout.get(column)!
  return { column, after: ids.slice(ids.indexOf(cardId) + 1) }
}

/**
 * The card put back where it stands, in the order as it is now: an agent may have moved others since
 * it was taken, and the order of that moment would put them back. It stands before the nearest of
 * those that followed it and are still there.
 */
export function standIn(layout: Layout, cardId: string, { column, after }: Standing): Layout {
  const there = layout.get(column) ?? []
  return putCard(layout, cardId, column, after.find((id) => id !== cardId && there.includes(id)) ?? null)
}

/** The columns a move changed, each in full: the server refuses a part of one, which would leave the others in no order. */
export function changedColumns(before: Layout, after: Layout): CardColumnOrder[] {
  return [...after].flatMap(([column, ids]) => {
    const was = before.get(column) ?? []
    return was.length !== ids.length || was.some((id, index) => id !== ids[index]) ? [{ column, ids }] : []
  })
}

/** A move told from whatever the cards are when it is written (`useReorderCards`). Nothing for one deleted meanwhile. */
export const moveOf = (cardId: string, at: Standing) => (cards: CardDto[]): CardColumnOrder[] => {
  const now = layoutOf(cards, 'manual')
  return columnOf(now, cardId) ? changedColumns(now, standIn(now, cardId, at)) : []
}
