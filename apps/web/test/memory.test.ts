import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changedLines, memoryParts, memorySummary, noteFile } from '../src/lib/memory'

test('a name becomes the file of a note', () => {
  assert.equal(noteFile('voyages'), 'voyages.md')
  assert.equal(noteFile('voyages.md'), 'voyages.md')
  assert.equal(noteFile(' Voyages d’été '), 'Voyages-d-ete.md')
  assert.equal(noteFile('v1.2_notes'), 'v1.2_notes.md')
  assert.equal(noteFile('../secret'), 'secret.md')
  for (const nothing of ['', '  ', '.md', '…', '--']) assert.equal(noteFile(nothing), null, nothing)
  assert.match(noteFile('x'.repeat(400))!, /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.md$/)
})

test('a note says what it is about', () => {
  assert.equal(memorySummary('---\nname: a\ndescription: "Tone of messages"\n---\nShort.'), 'Tone of messages')
  assert.equal(memorySummary('# Travel\n\nThree hours at most.\nMore.'), 'Three hours at most.')
  assert.equal(memorySummary('---\nname: a\n---\n\nThree hours.'), 'Three hours.')
  assert.equal(memorySummary('# Only a title\n'), null)
  assert.deepEqual(memoryParts('---\nname: a\n---\n\nThree hours.\n'), { header: 'name: a', body: 'Three hours.' })
  assert.deepEqual(memoryParts('Text\n---\nmore'), { header: '', body: 'Text\n---\nmore' })
})

test('a change shows the lines that differ', () => {
  assert.deepEqual(changedLines('a\nb\nc', 'a\nB\nc'), { before: 'b', after: 'B' })
  assert.deepEqual(changedLines('a\nc', 'a\nb\nc'), { before: null, after: 'b' })
  assert.deepEqual(changedLines('a\na', 'a'), { before: 'a', after: null })
  assert.deepEqual(changedLines(null, 'new\n'), { before: null, after: 'new' })
  assert.deepEqual(changedLines('old', null), { before: 'old', after: null })
})
