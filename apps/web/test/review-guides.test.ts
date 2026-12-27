import assert from 'node:assert/strict'
import { test } from 'node:test'
import './helpers/storage'
import { parseUnifiedDiff } from '../src/lib/diff'
import type { ConversationGuide } from '../src/lib/review-guides'

// The status socket, reached through the features hook, registers page listeners when it loads.
Object.assign(globalThis, {
  window: Object.assign(new EventTarget(), {
    setTimeout, clearTimeout, setInterval, clearInterval,
    // The panel asks for the layout before the first render.
    matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
  }),
  document: Object.assign(new EventTarget(), { visibilityState: 'hidden' }),
})
const { excerptLines, guideOf, guideRemarksKey } = await import('../src/lib/review-guides')
const { readRemarks, remarkKey, storeRemarks } = await import('../src/lib/diff-remarks')

const { hunks } = parseUnifiedDiff([
  'diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts',
  '@@ -1,4 +1,4 @@', ' one', '-two', '-three', '+TWO', '+THREE', ' four',
  '@@ -20,2 +20,1 @@', ' twenty', '-gone',
].join('\n'))[0]!
const shown = (start: number, end: number, side: 'new' | 'old' = 'new') =>
  excerptLines(hunks, { path: 'a.ts', start, end, side }).map((line) => line.text)

test('an excerpt brings the lines it replaces, and nothing from beyond it', () => {
  assert.deepEqual(shown(2, 2), ['two', 'three', 'TWO'])
  assert.deepEqual(shown(3, 4), ['THREE', 'four'])
  assert.deepEqual(shown(3, 3, 'old'), ['three', 'TWO', 'THREE'])
  assert.deepEqual(shown(21, 21, 'old'), ['gone'])
  assert.deepEqual(shown(4, 20), ['four', 'twenty'])
  assert.deepEqual(shown(90, 99), [])
})

test('a removed line and the new line of the same number keep separate remarks', () => {
  const [, removed, , added] = hunks[0]!.lines
  assert.equal(removed!.before, added!.after)
  assert.notEqual(remarkKey('a.ts', removed!), remarkKey('a.ts', added!))
})

test('a guide being rewritten comes before the one it replaces', () => {
  const target = { scope: 'turn', turnKey: 'k' } as const
  const guides = [{ id: 'new', target }, { id: 'old', target }, { id: 'branch', target: { scope: 'branch', path: '/t' } }] as unknown as ConversationGuide[]
  assert.equal(guideOf(guides, target)?.id, 'new')
  guides[0]!.state = 'failed'
  assert.equal(guideOf(guides, target)?.id, 'old')
  assert.equal(guideOf(guides.slice(0, 1), target)?.id, 'new')
  assert.equal(guideOf(guides, { scope: 'branch', path: '/t' })?.id, 'branch')
  assert.equal(guideOf(guides, { scope: 'branch', path: '/other' }), null)
})

test('unsent remarks survive a new review of the same change', () => {
  const change = { conversationId: 'c', target: { scope: 'branch', path: '/t' } } as const
  const line = hunks[0]!.lines[3]!
  const remarks = { [remarkKey('a.ts', line)]: { path: 'a.ts', line, comment: 'Why?' } }
  storeRemarks(guideRemarksKey({ ...change, id: 'first' } as ConversationGuide), remarks)
  assert.deepEqual(readRemarks(guideRemarksKey({ ...change, id: 'second' } as ConversationGuide)), remarks)
  assert.deepEqual(readRemarks(guideRemarksKey({ ...change, target: { scope: 'branch', path: '/other' } })), {})
  // The number now holds other code: the remark must not show under it.
  assert.notEqual(remarkKey('a.ts', line), remarkKey('a.ts', { ...line, text: 'else' }))
  storeRemarks(guideRemarksKey(change), {})
  assert.deepEqual(readRemarks(guideRemarksKey(change)), {})
})
