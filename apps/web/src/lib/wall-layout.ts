/* Pure placement and sizing for the session wall, kept free of imports so tests can load it. */

export interface WallPlacement {
  /** View and query the placement answers; another one starts from scratch. */
  key: string
  ids: string[]
  /** Placed tiles that no longer match, kept until read. */
  away: string[]
}

/**
 * Where each tile goes. A new question (another view or an edited query) gets its answer in query
 * order at once. Within one question, tiles keep their slots and newcomers take the end, so the
 * grid never reshuffles under the reader; a tile that stops matching on its own stays, marked,
 * while `keepAway` says it still deserves attention.
 */
export function placeTiles(previous: WallPlacement | null, key: string, wanted: readonly string[], keepAway: (id: string) => boolean): WallPlacement {
  if (!previous || previous.key !== key) return { key, ids: [...wanted], away: [] }
  const want = new Set(wanted)
  const away = previous.ids.filter((id) => !want.has(id) && keepAway(id))
  const kept = previous.ids.filter((id) => want.has(id) || away.includes(id))
  const placed = new Set(kept)
  return { key, ids: [...kept, ...wanted.filter((id) => !placed.has(id))], away }
}

export type WallLayoutMode = 'auto' | '2' | '3' | '4'

/** Smallest useful tile: below it the wall scrolls, and then each one may as well take a comfortable height. */
const MIN_TILE_HEIGHT = 300
const SCROLLING_TILE_HEIGHT = 340
const MIN_TILE_WIDTH = 300
const PHONE_WIDTH = 600
/** A conversation reads best in a box about as tall as it is wide; width past that is not worth much. */
const BEST_RATIO = 1.15

export interface WallLayout {
  /** Tiles each row holds, top to bottom. */
  rows: number[]
  rowHeight: number
  /** Columns of the CSS grid: a tile spans `tracks / tiles its row holds` of them. */
  tracks: number
}

/**
 * Grid that fills the screen like a video call: 4 tiles in 2×2, 5 in 3 + 2. The number of rows is
 * the one that gives each conversation the most room; rows of unequal tiles count for less, and
 * what has to be scrolled to for less still. A number of columns asked for is kept to the letter.
 */
export function wallLayout(count: number, width: number, height: number, mode: WallLayoutMode, gap = 12): WallLayout {
  const tiles = Math.max(count, 1)
  // Phones get one column of tall tiles: a grid of slivers would show nothing.
  if (width < PHONE_WIDTH) return share(tiles, tiles, Math.max(MIN_TILE_HEIGHT, Math.min(440, Math.floor(height * 0.75))))
  const heightIn = (rows: number) => {
    const fitting = Math.floor((height - gap * (rows - 1)) / rows)
    return fitting >= MIN_TILE_HEIGHT ? fitting : SCROLLING_TILE_HEIGHT
  }
  if (mode !== 'auto') {
    const columns = Math.min(Number(mode), tiles)
    const rows = Math.ceil(tiles / columns)
    return { rows: Array.from({ length: rows }, () => columns), rowHeight: heightIn(rows), tracks: columns }
  }
  let best = { rows: tiles, score: -1 }
  for (let rows = 1; rows <= tiles; rows += 1) {
    const widest = Math.ceil(tiles / rows)
    const tileWidth = (width - gap * (widest - 1)) / widest
    if (widest > 1 && tileWidth < MIN_TILE_WIDTH) continue
    const tileHeight = heightIn(rows)
    const seen = Math.min(1, height / (tileHeight * rows + gap * (rows - 1)))
    const evenness = Math.sqrt(Math.floor(tiles / rows) / widest)
    const score = Math.min(tileWidth, tileHeight * BEST_RATIO) * evenness * seen * seen
    if (score > best.score) best = { rows, score }
  }
  return share(tiles, best.rows, heightIn(best.rows))
}

/** Share `count` tiles between rows, the fuller ones first: no row ends on a hole. */
function share(count: number, rowCount: number, rowHeight: number): WallLayout {
  const base = Math.floor(count / rowCount)
  const fuller = count % rowCount
  const rows = Array.from({ length: rowCount }, (_, index) => base + (index < fuller ? 1 : 0))
  // Two row sizes at most, one apart: their product is divisible by both.
  return { rows, rowHeight, tracks: fuller ? base * (base + 1) : base }
}

/** Grid columns the tile at `index` spans. */
export function tileSpan({ rows, tracks }: WallLayout, index: number): number {
  let first = 0
  for (const size of rows) {
    if (index < first + size) return tracks / size
    first += size
  }
  return tracks
}
