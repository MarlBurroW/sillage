import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PressedKey } from '../src/lib/keys'
import { ariaKeys, answers, capOf, createTwice, nextOf, pressed, SHORTCUTS, shortcutKeys, STOP_WINDOW_MS, type ShortcutId } from '../src/lib/shortcuts'

const press = (key: string, rest: Partial<PressedKey> = {}): PressedKey =>
  ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...rest })

/** Every shortcut a press is, on a Mac and elsewhere: one press must never be two of them. */
const named = (event: PressedKey, apple: boolean): ShortcutId[] => SHORTCUTS.map(({ id }) => id).filter((id) => pressed(event, id, apple))

test('each press is one shortcut, on both platforms', () => {
  const presses: [ShortcutId, string, Partial<PressedKey>][] = [
    ['palette', 'k', {}],
    ['newConversation', 'O', { shiftKey: true }],
    ['nextWaiting', 'j', {}],
    ['toggleColumn', 'b', {}],
    ['togglePanel', '.', {}],
    ['settings', ',', {}],
    ['find', 'f', {}],
    ['save', 's', {}],
    ['runAction', 'Enter', {}],
  ]
  for (const [id, key, rest] of presses) {
    assert.deepEqual(named(press(key, { ...rest, metaKey: true }), true), [id])
    assert.deepEqual(named(press(key, { ...rest, ctrlKey: true }), false), [id])
    // The other platform's modifier belongs to the system or to text editing.
    assert.deepEqual(named(press(key, { ...rest, ctrlKey: true }), true), [])
    assert.deepEqual(named(press(key, { ...rest, metaKey: true }), false), [])
  }
})

test('AZERTY writes « . », « / » and « ? » with Shift', () => {
  assert.deepEqual(named(press('.', { ctrlKey: true, shiftKey: true, code: 'Comma' }), false), ['togglePanel'])
  assert.deepEqual(named(press(';', { metaKey: true, shiftKey: true, code: 'Comma' }), true), ['togglePanel'])
  assert.deepEqual(named(press('/', { shiftKey: true, code: 'Period' }), false), ['focusComposer'])
  assert.deepEqual(named(press('?', { shiftKey: true, code: 'KeyM' }), false), ['help'])
  assert.deepEqual(named(press('"', { code: 'Digit3' }), false), ['pickAnswer'])
})

test('keys without a modifier are not taken from a combination of the browser', () => {
  assert.deepEqual(named(press('ArrowUp', { altKey: true }), false), ['stepSession'])
  assert.deepEqual(named(press('ArrowUp', { altKey: true, shiftKey: true }), true), [])
  assert.deepEqual(named(press('ArrowUp'), false), ['goToRequest'])
  assert.deepEqual(named(press('F6'), false), ['regions'])
  assert.deepEqual(named(press('F6', { shiftKey: true }), false), ['regions'])
  assert.deepEqual(named(press('F6', { ctrlKey: true }), false), [])
  assert.deepEqual(named(press('Escape'), true), ['stopTurn'])
  assert.deepEqual(named(press('J', { ctrlKey: true, shiftKey: true }), false), [], 'the console of the browser')
  assert.deepEqual(named(press('b', { ctrlKey: true, altKey: true }), false), [], 'AltGr writes characters')
})

test('each shortcut is listed once, in words of its own', () => {
  assert.equal(new Set(SHORTCUTS.map(({ id }) => id)).size, SHORTCUTS.length)
  assert.equal(new Set(SHORTCUTS.map(({ label }) => label)).size, SHORTCUTS.length)
})

test('caps are those of the keyboard', () => {
  assert.equal(['mod', 'shift', 'O'].map((key) => capOf(key, true)).join(' '), '⌘ ⇧ O')
  assert.equal(['mod', 'shift', 'O'].map((key) => capOf(key, false)).join(' '), 'Ctrl Shift O')
  assert.equal(['alt', '↑'].map((key) => capOf(key, true)).join(' '), '⌥ ↑')
  assert.equal(shortcutKeys('toggleColumn'), 'Ctrl B')
})

test('printed side by side, two combinations are not one for a screen reader', () => {
  assert.equal(ariaKeys('newConversation'), 'Control+Shift+O')
  assert.equal(ariaKeys('stepSession'), 'Alt+ArrowUp Alt+ArrowDown')
  assert.equal(ariaKeys('moveInList'), 'ArrowUp ArrowDown')
  assert.equal(ariaKeys('scrollThread'), 'PageUp PageDown')
  assert.equal(ariaKeys('pickAnswer'), '1 2 3')
  assert.equal(ariaKeys('stopTurn'), undefined, 'one key twice, which it cannot say')
  // What is printed does not follow.
  assert.equal(shortcutKeys('stepSession'), 'Alt ↑ ↓')
  assert.equal(shortcutKeys('pickAnswer'), '1 2 3')
  assert.equal(shortcutKeys('stopTurn').split(' ').length, 2)
})

test('in a field, a key that writes or moves the caret is the field\'s', () => {
  /** What `answers` asks of an element, without a page. */
  class Field {
    isContentEditable = false
    constructor(readonly value = '', readonly composer = false) {}
    matches(selector: string) { return selector.includes(this.composer ? '[data-composer-input]' : 'textarea') || (this.composer && selector.includes('textarea')) }
    closest() { return null }
  }
  const known = { Element: globalThis.Element, HTMLElement: globalThis.HTMLElement, HTMLTextAreaElement: globalThis.HTMLTextAreaElement, document: globalThis.document }
  Object.assign(globalThis, { Element: Field, HTMLElement: Field, HTMLTextAreaElement: Field, document: { querySelectorAll: () => [], querySelector: () => null } })
  try {
    const answered = (id: ShortcutId, key: string, target: unknown, rest: Partial<PressedKey> = {}) =>
      answers({ ...press(key, rest), target, defaultPrevented: false, isComposing: false } as unknown as KeyboardEvent, id)
    for (const [id, key] of [['goToRequest', 'ArrowUp'], ['pickAnswer', '1'], ['focusComposer', '/'], ['help', '?']] as const) {
      assert.equal(answered(id, key, new Field('')), false, `${id} in a field`)
      assert.equal(answered(id, key, null), true, `${id} on the page`)
    }
    assert.equal(answered('goToRequest', 'ArrowUp', new Field('', true)), true, 'an empty message has no line above')
    assert.equal(answered('goToRequest', 'ArrowUp', new Field('two\nlines', true)), false)
    assert.equal(answered('find', 'f', new Field('text'), { ctrlKey: true }), true, 'a combination writes nothing')
    assert.equal(answered('stopTurn', 'Escape', new Field('text')), true)
  } finally {
    Object.assign(globalThis, known)
  }
})

test('a second press counts only soon after the first, and a third starts again', () => {
  const twice = createTwice()
  assert.equal(twice.press(0), 'first')
  assert.equal(twice.press(STOP_WINDOW_MS), 'second')
  assert.equal(twice.press(STOP_WINDOW_MS + 10), 'first')
  assert.equal(twice.press(2 * STOP_WINDOW_MS + 11), 'first', 'too late: this one is a first again')
  twice.forget()
  assert.equal(twice.press(2 * STOP_WINDOW_MS + 12), 'first')
})

test('a press told late counts for nothing when something else was typed after it', () => {
  // Escape, « a », Escape on a busy page: the letter is heard before the first Escape is told.
  const twice = createTwice()
  twice.forget(60)
  assert.equal(twice.press(0), null)
  assert.equal(twice.press(120), 'first')
  assert.equal(twice.press(180), 'second')
})

test('the next session that waits goes on through the queue, then starts it again', () => {
  const queue = ['a', 'b', 'read']
  const seen = new Set<string>()
  const visit = (open: string | null) => {
    if (open) seen.add(open)
    return nextOf(queue, open, seen)
  }
  assert.equal(visit(null), 'a')
  assert.equal(visit('a'), 'b')
  assert.equal(visit('b'), 'read')
  assert.equal(visit('read'), 'a', 'all seen: from the first')
  assert.equal(nextOf(['a'], 'a', new Set()), null, 'the open one is not another')
  assert.equal(nextOf([], 'a', new Set()), null)
})
