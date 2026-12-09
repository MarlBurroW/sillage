import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  caretOutside, entityAtCaret, entityLabel, entityRanges, entityToDelete, remapSpans, toDisplay, toWire,
  type EntitySpan, type KnownEntities,
} from '../src/lib/composer-references'

const id = '0766af3c-7333-44f0-9f6b-ca07f9a5f74e'
const other = 'eaf8d48c-c496-48a1-94d1-70b4a88e57a3'
const known: KnownEntities = {
  cards: new Set([5, 12]),
  sessions: new Map([[id, { title: 'Tests' }], [other, { title: 'Tests' }]]),
  origin: 'https://sillage.example',
}
const card5 = (start: number): EntitySpan => ({ start, end: start + 2, entity: { kind: 'card', number: 5 } })
const tests = (start: number, sessionId = id): EntitySpan => ({ start, end: start + 5, entity: { kind: 'session', id: sessionId, title: 'Tests' } })
const shown = (text: string, spans: EntitySpan[]) => entityRanges(text, spans, known).map((range) => text.slice(range.start, range.end))

test('only the picked places leave as references, not the same text elsewhere', () => {
  // #12 was typed for a pull request; the second "Tests" is prose.
  const text = 'see #5 and #12: Tests, run the Tests'
  const spans = [card5(4), tests(16)]
  assert.deepEqual(shown(text, spans), ['#5', 'Tests'])
  assert.equal(toWire(text, entityRanges(text, spans, known)), `see card:5 and #12: session:${id}, run the Tests`)
})

test('labels follow edits before them and vanish when an edit touches them', () => {
  const text = 'see #5 now'
  assert.deepEqual(remapSpans(text, 'please see #5 now', [card5(4)]), [card5(11)])
  assert.deepEqual(remapSpans(text, 'see #5 right now', [card5(4)]), [card5(4)])
  assert.deepEqual(remapSpans(text, 'see #8 now', [card5(4)]), [])
})

test('a label stops counting once a character is glued to it, and counts again when removed', () => {
  // `#50` must not leave as card 5 followed by a zero.
  assert.deepEqual(shown('see #50', remapSpans('see #5', 'see #50', [card5(4)])), [])
  assert.deepEqual(shown('see #5', [card5(4)]), ['#5'])
})

test('two sessions with one title keep their own targets', () => {
  const text = 'Tests vs Tests'
  assert.equal(toWire(text, entityRanges(text, [tests(0), tests(9, other)], known)), `session:${id} vs session:${other}`)
})

test('raw references to known targets are tinted and sent unchanged', () => {
  const text = 'card:5 card:99 session:' + id
  const ranges = entityRanges(text, [], known)
  assert.deepEqual(ranges.map((r) => [r.kind, r.raw]), [['card', true], ['session', true]])
  assert.equal(toWire(text, ranges), text)
})

test('incoming references are shown by label, and the round trip is exact', () => {
  const wire = `about card:5, session:${other} and session:${id}`
  const display = toDisplay(wire, known)
  assert.equal(display.text, 'about #5, Tests and Tests')
  assert.equal(toWire(display.text, entityRanges(display.text, display.spans, known)), wire)
  // A pasted address of this instance names the session too.
  assert.equal(toDisplay(`https://sillage.example/p/${other}/c/${id}`, known).text, 'Tests')
  // A bare ID in a pasted log is tinted, as the thread links it, but keeps its form.
  assert.equal(toDisplay(`error in ${id}`, known).text, `error in ${id}`)
  assert.equal(entityRanges(`error in ${id}`, [], known).length, 1)
  // Glued to a word, the label would not stand alone: the reference stays as written.
  assert.equal(toDisplay('x,card:5', known).text, 'x,card:5')
})

test('a title that cannot read as a label falls back to the reference', () => {
  assert.equal(entityLabel({ kind: 'session', id, title: ' padded ' }), `session:${id}`)
  assert.equal(entityLabel({ kind: 'session', id, title: '' }), `session:${id}`)
})

test('Backspace and Delete take an entity whole; the caret after it shows its preview', () => {
  const ranges = entityRanges('see #5 now', [card5(4)], known)
  assert.equal(entityToDelete(ranges, 6, 'Backspace')?.start, 4)
  assert.equal(entityToDelete(ranges, 5, 'Backspace')?.start, 4)
  assert.equal(entityToDelete(ranges, 4, 'Backspace'), null)
  assert.equal(entityToDelete(ranges, 4, 'Delete')?.start, 4)
  assert.equal(entityToDelete(ranges, 6, 'Delete'), null)
  assert.equal(entityAtCaret(ranges, 6)?.start, 4)
  assert.equal(entityAtCaret(ranges, 4), null)
})

test('the caret never rests inside a label: arrows cross it, a touch goes to the nearer edge', () => {
  const text = 'see Tests now'
  const ranges = entityRanges(text, [tests(4)], known)
  assert.equal(caretOutside(ranges, 8, 9), 4)
  assert.equal(caretOutside(ranges, 5, 4), 9)
  assert.equal(caretOutside(ranges, 5, null), 4)
  assert.equal(caretOutside(ranges, 8, null), 9)
  assert.equal(caretOutside(ranges, 9, null), null)
})
