import assert from 'node:assert/strict'
import { test } from 'node:test'
import { heirOf, nearestIn, stepIn, typedIn } from '../src/lib/roving-focus'

test('↑ and ↓ go from line to line and keep the column', () => {
  const lines = [3, 1, 3]
  assert.deepEqual(stepIn(lines, { line: 0, cell: 2 }, 'ArrowDown'), { line: 1, cell: 0 })
  assert.deepEqual(stepIn(lines, { line: 1, cell: 0 }, 'ArrowDown'), { line: 2, cell: 0 })
  assert.deepEqual(stepIn(lines, { line: 2, cell: 1 }, 'ArrowUp'), { line: 1, cell: 0 })
  assert.deepEqual(stepIn(lines, { line: 2, cell: 2 }, 'Home'), { line: 0, cell: 2 })
  assert.deepEqual(stepIn(lines, { line: 0, cell: 0 }, 'End'), { line: 2, cell: 0 })
})

test('at an end the key stays the list\'s: the page must not scroll instead', () => {
  assert.deepEqual(stepIn([1, 1], { line: 0, cell: 0 }, 'ArrowUp'), { line: 0, cell: 0 })
  assert.deepEqual(stepIn([1, 1], { line: 1, cell: 0 }, 'ArrowDown'), { line: 1, cell: 0 })
  assert.deepEqual(stepIn([1, 1], { line: 1, cell: 0 }, 'ArrowDown', { loop: true }), { line: 0, cell: 0 })
})

test('← and → go along a line of several controls, and are left alone otherwise', () => {
  assert.deepEqual(stepIn([3, 1], { line: 0, cell: 0 }, 'ArrowRight'), { line: 0, cell: 1 })
  assert.deepEqual(stepIn([3, 1], { line: 0, cell: 0 }, 'ArrowLeft'), { line: 0, cell: 0 })
  assert.equal(stepIn([1, 1], { line: 0, cell: 0 }, 'ArrowRight'), null)
  assert.equal(stepIn([3, 1], { line: 0, cell: 0 }, 'Enter'), null)
  assert.equal(stepIn([], { line: 0, cell: 0 }, 'ArrowDown'), null)
})

test('a toolbar answers to ← → only: ↓ opens the menu of one of its keys', () => {
  assert.deepEqual(stepIn([4], { line: 0, cell: 1 }, 'ArrowRight', { axis: 'x' }), { line: 0, cell: 2 })
  assert.deepEqual(stepIn([4], { line: 0, cell: 1 }, 'End', { axis: 'x' }), { line: 0, cell: 3 })
  assert.deepEqual(stepIn([4], { line: 0, cell: 3 }, 'ArrowRight', { axis: 'x', loop: true }), { line: 0, cell: 0 })
  assert.equal(stepIn([4], { line: 0, cell: 1 }, 'ArrowDown', { axis: 'x' }), null)
})

test('among tiles, the nearest one on the side of the arrow', () => {
  // Two lanes of cards of uneven heights, the second lane starting level with the first.
  const box = (left: number, top: number, height: number) => ({ left, top, width: 200, height })
  const boxes = [box(0, 0, 100), box(0, 108, 60), box(0, 176, 100), box(216, 0, 160), box(216, 168, 60)]
  assert.equal(nearestIn(boxes, 0, 'ArrowDown'), 1)
  assert.equal(nearestIn(boxes, 1, 'ArrowDown'), 2, 'it stays in the lane')
  assert.equal(nearestIn(boxes, 1, 'ArrowRight'), 3, 'the one it is most level with')
  assert.equal(nearestIn(boxes, 2, 'ArrowRight'), 4)
  assert.equal(nearestIn(boxes, 4, 'ArrowUp'), 3)
  assert.equal(nearestIn(boxes, 0, 'ArrowLeft'), 0, 'nothing there: it stays')
  assert.equal(nearestIn(boxes, 3, 'End'), 4)
  assert.equal(nearestIn(boxes, 0, 'Tab'), null)
})

test('letters go to the next line that starts with them, whatever the accents', () => {
  const words = ['Aide', 'Écran', 'Apparence', 'Entrée', 'Git']
  assert.equal(typedIn(words, 0, 'a'), 2, 'from the one after')
  assert.equal(typedIn(words, 2, 'a'), 0, 'and round')
  assert.equal(typedIn(words, 0, 'e'), 1)
  assert.equal(typedIn(words, 1, 'ee'), 3, 'the same letter again goes on')
  assert.equal(typedIn(words, 1, 'en'), 3)
  assert.equal(typedIn(words, 0, 'ai'), 0, 'more letters keep the line they already name')
  assert.equal(typedIn(words, 0, 'z'), null)
  assert.equal(typedIn(words, 0, ' '), null)
})

test('a line that goes leaves the focus to the next one, else to the one before', () => {
  assert.equal(heirOf(['a', 'b', 'c'], ['a', 'c'], 1, 'b'), 'c')
  assert.equal(heirOf(['a', 'b', 'c'], ['a', 'b'], 2, 'c'), 'b')
  // Several go at once: a topic and what it held.
  assert.equal(heirOf(['a', 'b', 'c', 'd'], ['a', 'd'], 1, 'b'), 'd')
  assert.equal(heirOf(['a'], [], 0, 'a'), undefined)
})

test('a line that comes back takes the focus of the field that stood for it', () => {
  // Renaming: the field took the place of « b », then the row is drawn anew.
  assert.equal(heirOf(['a', 'c'], ['a', 'b2', 'c'], 1, null), 'b2')
  // Drawn again in one go, it is another element in the same place.
  assert.equal(heirOf(['a', 'b', 'c'], ['a', 'b2', 'c'], 1, 'b'), 'b2')
})
