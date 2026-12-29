import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asksMenu, bare, digitOf, keyOf, modPressed, zoomOf, type PressedKey } from '../src/lib/keys'

const press = (key: string, rest: Partial<PressedKey> = {}): PressedKey =>
  ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...rest })

test('only the platform\'s own modifier counts', () => {
  assert.equal(modPressed(press('k', { metaKey: true }), true), true)
  assert.equal(modPressed(press('k', { ctrlKey: true }), true), false, '⌃K cuts to the end of the line on a Mac')
  assert.equal(modPressed(press('k', { ctrlKey: true }), false), true)
  assert.equal(modPressed(press('k', { metaKey: true }), false), false, 'the Windows key belongs to the system')
  assert.equal(modPressed(press('k', { metaKey: true, ctrlKey: true }), true), false)
})

test('Shift does not make a command of a key', () => {
  assert.equal(bare(press('?', { shiftKey: true })), true)
  assert.equal(bare(press('?', { altKey: true })), false)
})

test('a letter is the one the layout writes, or where it is on a keyboard without Latin letters', () => {
  assert.equal(keyOf(press('K', { code: 'KeyK', shiftKey: true })), 'k')
  // AZERTY: A is where QWERTY has Q, and stays an A.
  assert.equal(keyOf(press('a', { code: 'KeyQ' })), 'a')
  // Russian: ⌘K is under the same finger.
  assert.equal(keyOf(press('л', { code: 'KeyK' })), 'k')
  // Greek, and a dead key, which has no character yet.
  assert.equal(keyOf(press('ξ', { code: 'KeyJ' })), 'j')
  assert.equal(keyOf(press('Dead', { code: 'KeyE' })), 'dead')
  // Punctuation where another layout has a letter stays what it says.
  assert.equal(keyOf(press(',', { code: 'KeyM' })), ',')
})

test('⌘. is found on a French Mac, which writes it ⇧;', () => {
  assert.equal(keyOf(press(';', { code: 'Comma', shiftKey: true, metaKey: true })), '.')
  assert.equal(keyOf(press(';', { code: 'Comma', metaKey: true })), ';')
  assert.equal(keyOf(press('.', { code: 'Comma', shiftKey: true, ctrlKey: true })), '.')
})

test('a digit is under the same finger with and without Shift', () => {
  assert.equal(digitOf(press('2', { code: 'Digit2' })), 2)
  assert.equal(digitOf(press('é', { code: 'Digit2' })), 2)
  assert.equal(digitOf(press('2', { code: 'Digit2', shiftKey: true })), 2)
  assert.equal(digitOf(press('@', { code: 'Digit2', shiftKey: true })), null)
  assert.equal(digitOf(press('3', { code: 'Numpad3' })), 3)
  assert.equal(digitOf(press('0', { code: 'Digit0' })), null)
  assert.equal(digitOf(press('à', { code: 'Digit0' })), null)
  assert.equal(digitOf(press('1', { code: 'Digit1', ctrlKey: true })), null, 'Ctrl 1 is a browser tab')
})

test('a size grows, shrinks and comes back on every layout', () => {
  const ctrl = (key: string, code: string, shiftKey = false) => zoomOf(press(key, { code, ctrlKey: true, shiftKey }))
  // QWERTY, where « + » is above « = ».
  assert.deepEqual([ctrl('=', 'Equal'), ctrl('+', 'Equal', true), ctrl('-', 'Minus'), ctrl('0', 'Digit0')], [1, 1, -1, 0])
  // AZERTY: digits take Shift, and « - » is on the key of 6.
  assert.deepEqual([ctrl('+', 'Equal', true), ctrl('-', 'Digit6'), ctrl('à', 'Digit0'), ctrl('0', 'Digit0', true)], [1, -1, 0, 0])
  // QWERTZ writes « = » above 0.
  assert.equal(ctrl('=', 'Digit0', true), null)
  assert.deepEqual([ctrl('+', 'NumpadAdd'), ctrl('-', 'NumpadSubtract'), ctrl('0', 'Numpad0')], [1, -1, 0])
  assert.equal(ctrl('_', 'Minus', true), null, 'a shell reads ⌃_ as « undo »')
  assert.equal(ctrl('6', 'Digit6', true), null)
})

test('the menu of what has the focus: its key, or ⇧F10', () => {
  assert.equal(asksMenu(press('ContextMenu')), true)
  assert.equal(asksMenu(press('F10', { shiftKey: true })), true)
  assert.equal(asksMenu(press('F10')), false)
  assert.equal(asksMenu(press('F10', { shiftKey: true, ctrlKey: true })), false)
})
