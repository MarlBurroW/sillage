import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MachinePage, MachineTurnItem } from '@sillage/protocol'
import { mergeMachinePage } from '../src/lib/machine-thread'

function row(position: number, text: string): MachineTurnItem {
  return { kind: 'notice', id: 'reused', position, text }
}

function page(patch: Partial<MachinePage> = {}): MachinePage {
  return { items: [row(3, 'first'), row(4, 'second')], queued: [], removed: [], delta: false, before: 3,
    cursor: 9, turn: 8, turnStartedAt: 10, turnRunning: true, hostOnly: false, compacting: false,
    canSteer: true, context: null, thinkingTokens: null, ...patch }
}

test('patches update only the right occurrence of a CLI ID and retire rows the host now omits', () => {
  const initial = page()
  const next = mergeMachinePage(initial, page({ cursor: 12, before: null, delta: true,
    items: [row(10, 'latest'), row(4, 'done')], canSteer: false }))
  assert.deepEqual(next.items, [row(3, 'first'), row(4, 'done'), row(10, 'latest')])
  assert.equal(next.before, 3)
  assert.equal(next.canSteer, false)
  const removed = mergeMachinePage(next, page({ cursor: 13, items: [], delta: true, removed: [4] }))
  assert.deepEqual(removed.items, [row(3, 'first'), row(10, 'latest')])
  assert.deepEqual(initial, page())
})

test('a late history page cannot roll back live answers, a queue or the current turn', () => {
  const current = page({ queued: [{ queueId: 'message', text: 'next', attachmentCount: 0 }], canSteer: false })
  const history = page({ cursor: 5, turn: 1, items: [row(1, 'earlier'), row(3, 'stale'), row(5, 'gone')], before: null })
  const merged = mergeMachinePage(current, history, true)
  assert.deepEqual(merged, { ...current, before: null, items: [row(1, 'earlier'), ...current.items] })
  assert.deepEqual(mergeMachinePage(merged, page({ cursor: 12, items: [], delta: true })).items, merged.items)
})

test('a fresh snapshot replaces a stale projection, including its paging boundary', () => {
  const fresh = page({ cursor: 20, items: [row(12, 'new')], before: 12 })
  assert.deepEqual(mergeMachinePage(page(), fresh), fresh)
})
