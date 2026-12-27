import assert from 'node:assert/strict'
import { test } from 'node:test'
import { textSizes } from '../src/lib/text-size'

test('the size iOS starts at becomes the page’s, whole', () => {
  assert.deepEqual(textSizes(17, 440), { root: 17, more: 1 })
  assert.deepEqual(textSizes(23, 440), { root: 23, more: 1 })
})

test('a small setting keeps the targets of a finger and the fields iOS does not zoom', () => {
  assert.deepEqual(textSizes(14, 440), { root: 16, more: 1 })
})

test('the largest settings grow what is read once the rest has no room left', () => {
  assert.deepEqual(textSizes(53, 440), { root: 24, more: 1.75 })
  const step = textSizes(28, 440)
  assert.equal(step.root, 24)
  assert.ok(step.more > 1 && step.more < 1.2)
})

test('a narrow screen keeps the width its pages are drawn for', () => {
  assert.equal(textSizes(53, 360).root, 20)
  assert.equal(textSizes(53, 320).root, 320 / 18)
  // Never below what a finger needs, however narrow a tablet's side window is.
  assert.equal(textSizes(17, 240).root, 16)
})
