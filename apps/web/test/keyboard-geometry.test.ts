import assert from 'node:assert/strict'
import { test } from 'node:test'
import { KEYBOARD_MIN_PX, lostHeight, lowersKeyboard, stripUnderPage } from '../src/lib/keyboard-geometry'

const rest = { page: 894, visible: 894 }

test('a keyboard costs the same height whether the browser shortens the page or covers it', () => {
  assert.equal(lostHeight({ page: 894, visible: 558 }, rest, true), 336)
  assert.equal(lostHeight({ page: 558, visible: 558 }, rest, true), 336)
})

test('a constant gap between page and visible part is not a keyboard', () => {
  const gap = { page: 956, visible: 894 }
  assert.equal(lostHeight(gap, gap, true), 0)
  assert.equal(lostHeight({ page: 956, visible: 558 }, gap, true), 336)
  // Nothing recorded yet: the page was opened with its keyboard up.
  assert.equal(lostHeight({ page: 894, visible: 558 }, undefined, true), 336)
})

test('a shorter window on a computer is no keyboard, nor are a phone browser’s bars', () => {
  assert.equal(lostHeight({ page: 500, visible: 500 }, { page: 900, visible: 900 }, false), 0)
  assert.ok(lostHeight({ page: 770, visible: 770 }, { page: 852, visible: 852 }, true) < KEYBOARD_MIN_PX)
  assert.equal(lostHeight({ page: 852, visible: 852 }, { page: 770, visible: 770 }, true), 0)
})

test('the strip under an installed app exists only when the page starts under the status bar', () => {
  const screen = { width: 440, height: 956 }
  assert.equal(stripUnderPage({ screen, page: 894, landscape: false, topInset: 62 }), 62)
  assert.equal(stripUnderPage({ screen, page: 894, landscape: false, topInset: 0 }), 0)
  // iOS keeps the upright size of the screen, once compared to a sideways page: 384 px of nothing.
  assert.equal(stripUnderPage({ screen: { width: 820, height: 1180 }, page: 796, landscape: true, topInset: 24 }), 24)
})

test('pulling a list down or tapping beside its content lowers the keyboard', () => {
  const still = { dx: 0, dy: 0, ms: 80, onControl: false }
  assert.equal(lowersKeyboard({ ...still, dy: 60, ms: 400 }), true)
  assert.equal(lowersKeyboard({ ...still, dy: 60, ms: 400, onControl: true }), true)
  assert.equal(lowersKeyboard({ ...still, dy: -60, ms: 400 }), false)
  assert.equal(lowersKeyboard({ ...still, dx: 90, dy: 40 }), false)
  assert.equal(lowersKeyboard(still), true)
  assert.equal(lowersKeyboard({ ...still, onControl: true }), false)
  // A long press selects or opens a menu.
  assert.equal(lowersKeyboard({ ...still, ms: 600 }), false)
})
