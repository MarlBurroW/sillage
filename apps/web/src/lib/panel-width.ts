/**
 * How wide the tool panel is beside a page `page` wide. One width for every tool, and the person's:
 * no tool changes it by itself. Pixels here are those of a root of 16 (lib/root-scale.ts).
 */

/** The page never gets narrower than this beside the panel. */
export const PAGE_LEAST = 416
/** Neither does the panel. */
export const PANEL_LEAST = 440
/** From here both fit side by side; under it the panel lies over the page. */
export const BESIDE_FROM = PAGE_LEAST + PANEL_LEAST
/** Lying over the page, a strip of it stays in sight at its left. */
const PAGE_EDGE = 24
const LYING = 560

/** A width in pixels, the large one whatever the window, or nothing chosen yet: the standard one. */
export type WantedWidth = number | 'large' | null

export const standardWidth = (page: number) => Math.max(PANEL_LEAST, Math.round(page * 0.48))

/** Leaves the page a column to read in: 720 at most, which is all its text takes. */
export const largeWidth = (page: number) => Math.round(page - Math.max(PAGE_LEAST, Math.min(page - 880, 720)))

/** The widths there are to choose from beside a page, and the one it has. */
export function widthBeside(page: number, wanted: WantedWidth): { width: number; min: number; max: number } {
  const max = Math.max(PANEL_LEAST, page - PAGE_LEAST)
  const asked = wanted === null ? standardWidth(page) : wanted === 'large' ? largeWidth(page) : wanted
  return { width: Math.min(max, Math.max(PANEL_LEAST, asked)), min: PANEL_LEAST, max }
}

/** The same over the page. */
export function widthOver(page: number, wanted: number | null): { width: number; min: number; max: number } {
  const max = page - PAGE_EDGE
  const min = Math.min(PANEL_LEAST, max)
  return { width: Math.min(max, Math.max(min, wanted ?? LYING)), min, max }
}

/** What a width reached by hand is kept as: the two named ones follow the window, any other one stays. */
export function wantedFrom(width: number, page: number): WantedWidth {
  if (Math.abs(width - standardWidth(page)) < 1) return null
  return Math.abs(width - largeWidth(page)) < 1 ? 'large' : Math.round(width)
}

/** What a double click on the edge goes to: the large width from the standard one, the standard one from any other. */
export const otherWidth = (width: number, page: number) =>
  Math.abs(width - standardWidth(page)) < 1 ? largeWidth(page) : standardWidth(page)
