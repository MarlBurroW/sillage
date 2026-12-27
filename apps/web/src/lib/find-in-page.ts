/**
 * Search the displayed thread. Operate on DOM rather than fold items to include rendered Markdown
 * and tool content and directly obtain ranges for the highlighting API.
 */

/** Container text segment with its position in reconstructed text. */
interface Segment {
  node: Text
  /** Start index of this node in the folded string. */
  start: number
  /** Original index of each folded character for mapping back to node offsets. */
  offsets: number[]
}

/**
 * Fold text for comparison: lowercase without accents. Process character by character rather than
 * normalizing the whole string: accented characters decompose into multiple characters and would
 * shift subsequent highlight positions.
 */
function foldChar(character: string): string {
  return character
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
}

function fold(text: string): string {
  let folded = ''
  for (const character of text) folded += foldChar(character)
  return folded
}

/** Reconstruct visible container text while retaining node references. */
function scan(container: HTMLElement): { text: string; segments: Segment[] } {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  const segments: Segment[] = []
  let text = ''

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.nodeValue
    if (!value || !(node instanceof Text)) continue

    const offsets: number[] = []
    let folded = ''
    let at = 0

    for (const character of value) {
      const replaced = foldChar(character)
      for (let i = 0; i < replaced.length; i += 1) offsets.push(at)
      folded += replaced
      at += character.length
    }

    if (!folded) continue
    segments.push({ node, start: text.length, offsets })
    text += folded
  }

  return { text, segments }
}

/** Node and offset corresponding to a position in the folded string. */
function locate(segments: Segment[], position: number): { node: Text; offset: number } | null {
  // Binary search: long threads contain thousands of nodes, so scanning for each match boundary
  // would cause typing lag.
  let low = 0
  let high = segments.length - 1

  while (low <= high) {
    const middle = (low + high) >> 1
    const segment = segments[middle]
    if (!segment) break

    if (position < segment.start) high = middle - 1
    else if (position >= segment.start + segment.offsets.length) low = middle + 1
    else {
      return {
        node: segment.node,
        offset: segment.offsets[position - segment.start] ?? 0,
      }
    }
  }

  // Position at a segment's end: an end boundary equals node length rather than an index inside it.
  const last = segments.at(-1)
  return last ? { node: last.node, offset: last.node.nodeValue?.length ?? 0 } : null
}

/**
 * All `query` occurrences as DOM ranges. Reconstructed contiguous text finds matches across nodes
 * too, including words split by `<strong>`.
 */
export function findRanges(container: HTMLElement, query: string): Range[] {
  const needle = fold(query.trim())
  if (!needle) return []

  const { text, segments } = scan(container)
  const ranges: Range[] = []

  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) {
    const from = locate(segments, at)
    const to = locate(segments, at + needle.length)
    if (!from || !to) continue

    const range = document.createRange()
    range.setStart(from.node, from.offset)
    range.setEnd(to.node, to.offset)
    ranges.push(range)
  }

  return ranges
}

/** Whether the browser can highlight ranges without modifying the document. */
export function supportsHighlight(): boolean {
  return typeof CSS !== 'undefined' && 'highlights' in CSS
}

/**
 * Of `count` matches in document order, the one nearest to what is being read: the first in view, or
 * the closest above or below. `topOf` says how far under the top of the view one is; it is asked for
 * a few only, as each answer is a measure of the page.
 */
export function nearestMatch(count: number, topOf: (index: number) => number, viewHeight: number): number {
  let low = 0
  let high = count
  while (low < high) {
    const middle = (low + high) >> 1
    if (topOf(middle) >= 0) high = middle
    else low = middle + 1
  }
  if (low === 0) return 0
  if (low === count) return count - 1
  const under = topOf(low)
  return under <= viewHeight || under - viewHeight <= -topOf(low - 1) ? low : low - 1
}

/** Where the match `before` is among `ranges`, read again since: rows came above it, or left. -1 when it is gone. */
export function samePlace(ranges: Range[], before: Range): number {
  // Its text was drawn again: the browser took the range back to the element that held it.
  if (before.collapsed) return -1
  let low = 0
  let high = ranges.length - 1
  while (low <= high) {
    const middle = (low + high) >> 1
    const side = ranges[middle]!.compareBoundaryPoints(Range.START_TO_START, before)
    if (side === 0) return middle
    if (side < 0) low = middle + 1
    else high = middle - 1
  }
  return -1
}
