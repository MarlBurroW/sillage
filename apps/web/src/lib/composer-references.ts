import { cardReference, cardReferenceRanges, sessionReference, sessionReferenceRanges } from '@sillage/protocol'
import { isWholeToken, withoutOverlaps, type HighlightRange } from './composer-highlights'

/**
 * Cards and sessions cited in the composer. The field shows them as the thread will, `#12` and the
 * session's title, and the message carries `card:12` and `session:<id>`: the raw forms read as
 * markup in the middle of a sentence, and a session ID is forty characters of noise.
 *
 * A label is tied to the place it was inserted, not to its text. Matching text would also convert a
 * `#12` typed for a pull request, or every "Tests" in a sentence once a session of that name was
 * picked. The tint is the contract: whatever is tinted leaves as a reference, nothing else does.
 */
export type EntityReference =
  | { kind: 'card'; number: number }
  | { kind: 'session'; id: string; title: string }

/** A label in the field and what it stands for. */
export interface EntitySpan {
  start: number
  end: number
  entity: EntityReference
}

export interface EntityRange extends HighlightRange {
  kind: 'card' | 'session'
  entity: EntityReference
  /** Written as the reference itself (pasted, typed, or arrived before its target was known): sent unchanged. */
  raw: boolean
}

/** What the field can resolve: the project's card numbers and the sessions this field may cite. */
export interface KnownEntities {
  cards: Pick<ReadonlySet<number>, 'has'>
  sessions: Pick<ReadonlyMap<string, { title: string }>, 'get'>
  /** Page origin, so a pasted address of this instance counts as a session reference. */
  origin?: string
}

function entityReference(entity: EntityReference): string {
  return entity.kind === 'card' ? cardReference(entity.number) : sessionReference(entity.id)
}

/** Text that stands for `entity` in the field; the reference itself when a title would not read as one (empty, padded). */
export function entityLabel(entity: EntityReference): string {
  if (entity.kind === 'card') return `#${entity.number}`
  const title = entity.title
  return title && title.trim() === title && !title.includes('\n') ? title : entityReference(entity)
}

/**
 * Carry spans through an edit from `before` to `after`: those past the edit shift, those it
 * touches are dropped. One edit at a time, as the field changes: two edits apart would read as one
 * spanning both and drop every label in between.
 */
export function remapSpans<T extends { start: number; end: number }>(before: string, after: string, spans: readonly T[]): T[] {
  if (before === after || spans.length === 0) return [...spans]
  let prefix = 0
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++
  let suffix = 0
  while (suffix < before.length - prefix && suffix < after.length - prefix
    && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++
  const changedEnd = before.length - suffix
  const delta = after.length - before.length
  return spans.flatMap((span) => {
    if (span.end <= prefix) return [span]
    if (span.start >= changedEnd) return [{ ...span, start: span.start + delta, end: span.end + delta }]
    return []
  })
}

export function replaceEntity(text: string, spans: readonly EntitySpan[], token: { start: number; end: number }, entity: EntityReference) {
  const label = entityLabel(entity)
  const next = `${text.slice(0, token.start)}${label} ${text.slice(token.end)}`
  const end = token.start + label.length
  return { text: next, spans: [...remapSpans(text, next, spans), { start: token.start, end, entity }], caret: end + 1 }
}

/**
 * Raw references whose target this field knows, each with the entity it names. A bare session ID
 * counts as the thread renders it, unless `explicit` asks only for `session:` and addresses.
 */
function rawRanges(text: string, known: KnownEntities, explicit = false): EntityRange[] {
  const ranges: EntityRange[] = []
  for (const { start, end, number } of cardReferenceRanges(text)) {
    if (known.cards.has(number)) ranges.push({ start, end, kind: 'card', entity: { kind: 'card', number }, raw: true })
  }
  for (const reference of sessionReferenceRanges(text, known.origin)) {
    const { start, end, id } = reference
    const session = explicit && !reference.explicit ? undefined : known.sessions.get(id)
    if (session) ranges.push({ start, end, kind: 'session', entity: { kind: 'session', id, title: session.title }, raw: true })
  }
  return ranges
}

/**
 * Spans of the field that leave as references: labels still intact and standing alone (a digit
 * typed after `#5` makes `#50`, which must not leave as card 5), and raw references to known targets.
 */
export function entityRanges(text: string, spans: readonly EntitySpan[], known?: KnownEntities): EntityRange[] {
  const labels = spans
    .filter(({ start, end, entity }) => text.slice(start, end) === entityLabel(entity) && isWholeToken(text, start, end))
    .map(({ start, end, entity }): EntityRange => ({ start, end, kind: entity.kind, entity, raw: false }))
  return withoutOverlaps(known ? [...labels, ...rawRanges(text, known)] : labels)
}

/** The message as sent: every label replaced by its reference. */
export function toWire(text: string, ranges: readonly EntityRange[]): string {
  let wire = text
  for (const range of [...ranges].reverse()) {
    if (!range.raw) wire = `${wire.slice(0, range.start)}${entityReference(range.entity)}${wire.slice(range.end)}`
  }
  return wire
}

/**
 * Text arriving with references in it (a paste, a recalled or forked message) shown with labels,
 * as if each had been picked. A reference stays raw where its label would not stand alone, as it
 * would then neither tint nor convert back. A bare ID stays too: in a pasted log it names nothing.
 */
export function toDisplay(text: string, known: KnownEntities): { text: string; spans: EntitySpan[] } {
  let display = text
  let spans: EntitySpan[] = []
  for (const range of withoutOverlaps(rawRanges(text, known, true)).reverse()) {
    const label = entityLabel(range.entity)
    const next = `${display.slice(0, range.start)}${label}${display.slice(range.end)}`
    if (label === entityReference(range.entity) || !isWholeToken(next, range.start, range.start + label.length)) continue
    const delta = label.length - (range.end - range.start)
    spans = [{ start: range.start, end: range.start + label.length, entity: range.entity }, ...spans.map((span) => ({ ...span, start: span.start + delta, end: span.end + delta }))]
    display = next
  }
  return { text: display, spans }
}

/**
 * Entity a collapsed caret deletes whole: Backspace from inside or just after it, Delete from
 * inside or just before it. A label is one piece, like a chip; erasing a title letter by letter
 * would leave text that no longer cites anything.
 */
export function entityToDelete(ranges: readonly EntityRange[], caret: number, key: 'Backspace' | 'Delete'): EntityRange | null {
  return ranges.find((range) => key === 'Backspace'
    ? range.start < caret && caret <= range.end
    : range.start <= caret && caret < range.end) ?? null
}

/** Entity the caret sits in or just after, whose preview it shows. */
export function entityAtCaret(ranges: readonly EntityRange[], caret: number): EntityRange | null {
  return ranges.find((range) => range.start < caret && caret <= range.end) ?? null
}

/**
 * Where a collapsed caret that landed inside a label goes, or null when it is not inside one: a
 * label is edited only as a whole. Arrows cross it (the caret came from one edge, it goes to the
 * other); a click or touch goes to the nearer edge.
 */
export function caretOutside(ranges: readonly EntityRange[], caret: number, from: number | null): number | null {
  const range = ranges.find((entry) => entry.start < caret && caret < entry.end)
  if (!range) return null
  if (from !== null && from <= range.start) return range.end
  if (from !== null && from >= range.end) return range.start
  return caret - range.start < range.end - caret ? range.start : range.end
}
