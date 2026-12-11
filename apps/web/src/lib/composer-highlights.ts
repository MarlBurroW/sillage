/**
 * Spans of composer text that leave with the message as more than text: files picked from `@`
 * suggestions (sent as mentions), skills picked from `$` suggestions, a leading `/command` the
 * CLI knows, and cited cards and sessions (see composer-references). Typed look-alikes are not
 * resolved and stay plain, so a highlight means the resource is attached.
 *
 * Apart from them, `dictation`: words still being dictated, which may change.
 */

export type HighlightKind = 'mention' | 'skill' | 'command' | 'card' | 'session' | 'dictation'

export interface HighlightRange {
  start: number
  end: number
  kind: HighlightKind
}

/** A token ends where its name cannot continue; a sentence's final period does not count as part of it. */
function endsAt(text: string, index: number): boolean {
  const next = text[index]
  if (next === undefined) return true
  if (/[\w/@$-]/.test(next)) return false
  return next !== '.' || !/[\w]/.test(text[index + 1] ?? '')
}

/** Whether `text[start, end)` stands as a whole token: after a space or an opening mark, before a boundary. */
export function isWholeToken(text: string, start: number, end: number): boolean {
  const before = text[start - 1]
  if (before !== undefined && !/\s|[([{"'`]/.test(before)) return false
  return endsAt(text, end)
}

/** Start of every whole-token occurrence of `token`. */
export function tokenStarts(text: string, token: string): number[] {
  const starts: number[] = []
  if (!token) return starts
  for (let start = text.indexOf(token); start >= 0; start = text.indexOf(token, start + 1)) {
    if (isWholeToken(text, start, start + token.length)) starts.push(start)
  }
  return starts
}

function occurrences(text: string, token: string, kind: HighlightKind): HighlightRange[] {
  return tokenStarts(text, token).map((start) => ({ start, end: start + token.length, kind }))
}

/**
 * Picked mentions the text still names as whole tokens: `@src/` must not ride along with
 * `@src/app.ts` once a folder was opened to pick a file inside it.
 */
export function mentionsIn(text: string, paths: Iterable<string>): string[] {
  return [...paths].filter((path) => occurrences(text, `@${path}`, 'mention').length > 0)
}

export function highlightRanges(
  text: string,
  { mentions, skills, commands }: { mentions: Iterable<string>; skills: Iterable<string>; commands: Iterable<string> },
): HighlightRange[] {
  const ranges = [
    ...[...mentions].flatMap((path) => occurrences(text, `@${path}`, 'mention')),
    ...[...skills].flatMap((name) => occurrences(text, `$${name}`, 'skill')),
  ]
  // Only a leading command runs; the same word later in the text is prose.
  const command = /^\/([\w:.-]+)/.exec(text)
  if (command && new Set(commands).has(command[1]!) && endsAt(text, command[0].length)) {
    ranges.push({ start: 0, end: command[0].length, kind: 'command' })
  }
  return withoutOverlaps(ranges)
}

/** In text order without overlaps; where spans start together the longest wins, so a path containing another keeps one span. */
export function withoutOverlaps<T extends HighlightRange>(ranges: T[]): T[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || b.end - a.end)
  const kept: T[] = []
  for (const range of sorted) if (!kept.length || range.start >= kept[kept.length - 1]!.end) kept.push(range)
  return kept
}
