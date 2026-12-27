import assert from 'node:assert/strict'
import { test } from 'node:test'
import { tabPosition } from '../src/lib/scroll-memory'

// A page whose tabs stick to its top once 120 pixels of heading have gone.
const stuck = 120

test('while the heading is on screen, another tab moves nothing', () => {
  assert.equal(tabPosition({ before: 0, saved: 800, stuck }), 0)
  assert.equal(tabPosition({ before: 119, saved: undefined, stuck }), 119)
})

test('with the tabs at the top, a tab opens at its beginning under them, or where it was left', () => {
  assert.equal(tabPosition({ before: 900, saved: undefined, stuck }), stuck)
  assert.equal(tabPosition({ before: 900, saved: 640, stuck }), 640)
  // Left above the point where the tabs stick, it would drop them back down under the finger.
  assert.equal(tabPosition({ before: 900, saved: 30, stuck }), stuck)
})

test('tabs already in the bar of the page have no heading to keep', () => {
  assert.equal(tabPosition({ before: 500, saved: undefined, stuck: 0 }), 0)
  assert.equal(tabPosition({ before: 500, saved: 260, stuck: 0 }), 260)
})
