import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LEAD_COMMIT, SWIPE_SLOP, settleSwipe, swipeOffset, swipeStarts, type SwipeSides } from '../src/lib/row-swipe'

const both: SwipeSides = { reveal: 160, leads: true }
const buttons: SwipeSides = { reveal: 80, leads: false }
const middle = { x: 200 }

test('a finger that has hardly moved has not chosen yet', () => {
  assert.equal(swipeStarts(middle, SWIPE_SLOP - 1, 0, both, false), null)
  assert.equal(swipeStarts(middle, 0, SWIPE_SLOP - 1, both, false), null)
})

test('a row follows a finger that goes sideways, and leaves the others to the scroll', () => {
  assert.equal(swipeStarts(middle, -30, 4, both, false), true)
  assert.equal(swipeStarts(middle, 30, 4, both, false), true)
  assert.equal(swipeStarts(middle, 4, 30, both, false), false)
  assert.equal(swipeStarts(middle, -30, 28, both, false), false)
})

test('the edge of the screen stays the way back of iOS', () => {
  assert.equal(swipeStarts({ x: 12 }, 40, 0, both, false), false)
})

test('a side with nothing behind it does not move, unless the row is open and has to close', () => {
  assert.equal(swipeStarts(middle, 40, 0, buttons, false), false)
  assert.equal(swipeStarts(middle, 40, 0, buttons, true), true)
  assert.equal(swipeStarts(middle, -40, 0, { reveal: 0, leads: true }, false), false)
})

test('the row is under the finger, then resists past its ends', () => {
  assert.equal(swipeOffset(0, -100, both), -100)
  assert.equal(swipeOffset(-160, 60, both), -100)
  const past = swipeOffset(0, -260, both)
  assert.ok(past < -160 && past > -260, String(past))
  assert.ok(swipeOffset(0, -400, both) < past, 'still gives a little')
  assert.equal(swipeOffset(0, 60, both), 60)
  const pushed = swipeOffset(0, LEAD_COMMIT + 60, both)
  assert.ok(pushed > LEAD_COMMIT && pushed < LEAD_COMMIT + 60, String(pushed))
})

test('an open row closes to its place before it leads anywhere', () => {
  assert.ok(swipeOffset(-160, 260, both) < LEAD_COMMIT / 2)
})

test('letting go opens past half of the buttons, or on a flick', () => {
  assert.equal(settleSwipe(-90, 0, both), 'open')
  assert.equal(settleSwipe(-70, 0, both), 'closed')
  assert.equal(settleSwipe(-20, -0.6, both), 'open')
  assert.equal(settleSwipe(-150, 0.6, both), 'closed')
  assert.equal(settleSwipe(-90, -0.6, { reveal: 0, leads: true }), 'closed')
})

test('a swipe to the right acts only past its mark, and not when it is taken back', () => {
  assert.equal(settleSwipe(LEAD_COMMIT, 0, both), 'lead')
  assert.equal(settleSwipe(LEAD_COMMIT - 1, 2, both), 'closed')
  assert.equal(settleSwipe(LEAD_COMMIT + 20, -0.6, both), 'closed')
  assert.equal(settleSwipe(LEAD_COMMIT + 20, 0, buttons), 'closed')
})
