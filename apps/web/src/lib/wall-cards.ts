import type { StatusBarItem } from '@sillage/protocol'
import type { SessionRowField } from './session-rows'
import { useLineSetting, type LineItem, type LineItemSpec } from './status-bar'

/**
 * What each card of the Activity wall says of its session under the thread, and the account's
 * choice. Same stored form and rules as the status line; the fields and their drawing are those of
 * the session list. Its state, project and tree are always on the card, so they are not listed.
 */
const WALL_CARD_KEYS = [
  'model', 'effort', 'account', 'cost', 'tokens', 'context', 'turns',
  'gitStats', 'pr', 'cardTitle', 'origin', 'owner', 'created',
] as const satisfies readonly SessionRowField[]
export type WallCardKey = (typeof WALL_CARD_KEYS)[number]

export const WALL_CARD_FIELDS: LineItemSpec<WallCardKey>[] = WALL_CARD_KEYS.map((key) => ({ key }))

/** What runs the session and what it uses; the account hides by itself where there is only one. */
const SHOWN = new Set<WallCardKey>(['model', 'account', 'cost', 'tokens'])
export const DEFAULT_WALL_CARDS: StatusBarItem[] = WALL_CARD_KEYS.map((key) => ({ key, on: SHOWN.has(key) }))

export type WallCardItem = LineItem<WallCardKey>

export function useWallCards() {
  return useLineSetting('wallCards', WALL_CARD_FIELDS, DEFAULT_WALL_CARDS)
}
