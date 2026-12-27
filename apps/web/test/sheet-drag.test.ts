import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exitTime, leaves } from '../src/lib/use-sheet-drag'

test('let go of slowly, a layer comes back before the middle and leaves past it', () => {
  assert.equal(leaves(100, 0, 600), false)
  assert.equal(leaves(300, 0, 600), true)
})

test('a flick throws the layer whatever the distance, a tremor does not', () => {
  assert.equal(leaves(40, 1.2, 600), true)
  assert.equal(leaves(4, 1.2, 600), false)
})

test('past the middle but moving back, the finger has changed its mind', () => {
  assert.equal(leaves(400, -0.6, 600), false)
})

test('a thrown layer goes on at the speed of the finger, within what the eye can follow', () => {
  assert.equal(exitTime(300, 1.5), 200)
  assert.equal(exitTime(600, 0), 280)
  assert.equal(exitTime(50, 5), 120)
})
