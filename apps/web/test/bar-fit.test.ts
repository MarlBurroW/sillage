import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fitBar, KEY_PITCH, ROOMY, type BarContents, type BarFit } from '../src/lib/bar-fit'

/** A thread: a long context line, three tabs with icons, four pinned keys and a main action in words. */
const thread = (room: number, rest: Partial<BarContents> = {}): BarContents => ({
  room, title: 180, context: 300, contextMain: 90, tabs: 330, tabIcons: 66, keys: 4, more: true, words: 80, ...rest,
})
/** Everything at its full size: titles, tabs, keys, « Plus », words. */
const FULL = 300 + 330 + 5 * KEY_PITCH + 80

const steps = (fit: BarFit) => [Number(fit.tabIcons), fit.keys, Number(fit.secondary), Number(fit.words), Number(!fit.tight)]

test('everything stands in a bar with room for it', () => {
  assert.deepEqual(fitBar(thread(FULL)), { tabIcons: true, keys: 4, secondary: true, words: true, tight: false })
})

test('the icons of the tabs go first, then the pinned keys from the last', () => {
  assert.deepEqual(fitBar(thread(FULL - 1)), { tabIcons: false, keys: 4, secondary: true, words: true, tight: false })
  assert.equal(fitBar(thread(FULL - 66 - 1)).keys, 3)
  assert.equal(fitBar(thread(FULL - 66 - KEY_PITCH - 1)).keys, 2)
  assert.equal(fitBar(thread(FULL - 66 - KEY_PITCH - 1)).secondary, true)
})

test('then the secondary pieces of the context, the words of the action, and at last the tabs scroll', () => {
  const keyless = FULL - 66 - 4 * KEY_PITCH
  const lean = fitBar(thread(keyless - 1))
  assert.deepEqual([lean.keys, lean.secondary, lean.words], [0, false, true])
  // Without its secondary pieces, the box is as wide as the title.
  const slim = fitBar(thread(keyless - (300 - 180) - 1))
  assert.deepEqual([slim.words, slim.tight], [false, false])
  assert.equal(fitBar(thread(keyless - (300 - 180) - 80 - 1)).tight, true)
})

test('of a context longer than a title may be, the secondary pieces leave as soon as it is cut', () => {
  const branch = { context: 520, contextMain: 380, tabs: 0, tabIcons: 0, words: 0 }
  assert.equal(fitBar(thread(360 + KEY_PITCH, branch)).secondary, true)
  assert.equal(fitBar(thread(360 + KEY_PITCH - 1, branch)).secondary, false)
  // Under a title that takes that room anyway, they are in nobody's way.
  assert.equal(fitBar(thread(300 + KEY_PITCH, { ...branch, title: 300, context: 290, contextMain: 200 })).secondary, true)
})

test('a narrower bar never brings anything back', () => {
  let last = steps(fitBar(thread(1200)))
  for (let room = 1199; room > 0; room -= 1) {
    const now = steps(fitBar(thread(room)))
    now.forEach((value, index) => assert.ok(value <= last[index]!, `at ${room} px`))
    last = now
  }
})

test('« Plus » takes a place of its own when a first key goes there', () => {
  const bare = { context: 0, contextMain: 0, tabs: 0, tabIcons: 0, words: 0, more: false }
  const all = 180 + 4 * KEY_PITCH
  assert.equal(fitBar(thread(all, bare)).keys, 4)
  // One key fewer and « Plus » in its place save nothing: two have to go.
  assert.equal(fitBar(thread(all - 1, bare)).keys, 2)
})

test('nothing leaves for a place it would not save', () => {
  const bare = { context: 0, contextMain: 0, tabs: 0, tabIcons: 0, words: 0 }
  // Alone, a key would only give its place to « Plus ».
  assert.deepEqual(fitBar(thread(180 + KEY_PITCH - 1, { ...bare, keys: 1, more: false })), { tabIcons: true, keys: 1, secondary: true, words: true, tight: true })
  assert.equal(fitBar(thread(180 + 2 * KEY_PITCH - 1, { ...bare, keys: 1 })).keys, 0)
  // Under a title as wide as the whole line, its secondary pieces are in nobody's way.
  assert.equal(fitBar(thread(300 + KEY_PITCH, { ...bare, title: 300, context: 280, contextMain: 90, words: 80 })).secondary, true)
})

test('a title gets 360 px before any key does, and no more', () => {
  const long = { title: 900, context: 0, contextMain: 0, tabs: 0, tabIcons: 0, words: 0 }
  assert.equal(fitBar(thread(360 + 5 * KEY_PITCH, long)).keys, 4)
  assert.equal(fitBar(thread(360 + 5 * KEY_PITCH - 1, long)).keys, 3)
})

test('what left waits for a little more room than it needs', () => {
  const before = fitBar(thread(FULL - 1))
  assert.equal(before.tabIcons, false)
  assert.equal(fitBar(thread(FULL), before).tabIcons, false, 'at the threshold itself the bar would tremble')
  assert.equal(fitBar(thread(FULL + 8), before).tabIcons, true)
  // Going the other way, nothing waits.
  assert.equal(fitBar(thread(FULL - 1), fitBar(thread(FULL))).tabIcons, false)
})

test('a bar that holds little is roomy at once', () => {
  const nothing: BarContents = { room: 300, title: 120, context: 0, contextMain: 0, tabs: 0, tabIcons: 0, keys: 0, more: false, words: 0 }
  assert.deepEqual(fitBar(nothing), { ...ROOMY, keys: 0 })
})
