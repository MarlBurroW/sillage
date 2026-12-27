import { pointerWithin, rectIntersection, type CollisionDetection } from '@dnd-kit/core'
import { CARD_COLUMNS, type BoardOrder, type CardColumn, type CardDto } from '@sillage/protocol'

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
  return `${card.number} ${card.title} ${card.description}`.toLocaleLowerCase().includes(query)
}
