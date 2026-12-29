import assert from 'node:assert/strict'
import { test } from 'node:test'
import { countShown } from '../src/lib/awaited-count'

test('a count that is known is drawn, and none is drawn for an empty list', () => {
  assert.equal(countShown(4, 9), 4)
  assert.equal(countShown(0, 9), undefined)
})

test('until it is known, the room of the last one is kept, so that what follows is not pushed', () => {
  assert.deepEqual(countShown(undefined, 12), { awaited: 12 })
  // It was empty: a room would leave with the answer.
  assert.equal(countShown(undefined, 0), undefined)
})

test('a list never seen on this device has the room of a figure, unless it is most often empty', () => {
  assert.deepEqual(countShown(undefined, undefined), { awaited: 0 })
  assert.equal(countShown(undefined, undefined, true), undefined)
  assert.deepEqual(countShown(undefined, 3, true), { awaited: 3 })
})
