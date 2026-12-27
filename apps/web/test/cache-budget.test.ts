import assert from 'node:assert/strict'
import { test } from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { JOURNAL_CACHE_BYTES, keepThread, retainedBytes, threadSnapshotKey, type ThreadSnapshot } from '../src/lib/cache-budget'
import { emptyChatState } from '../src/lib/chat-fold'

test('strings weigh two bytes per UTF-16 unit plus a header', () => {
  assert.equal(retainedBytes('', 1e9), 24)
  assert.equal(retainedBytes('abcd', 1e9), 32)
  assert.equal(retainedBytes(42, 1e9), 8)
})

test('objects, arrays and maps count their entries and keys', () => {
  // 64 per object + 16 per entry + 2 per key character + the value.
  assert.equal(retainedBytes({ ab: 1 }, 1e9), 64 + 16 + 4 + 8)
  assert.equal(retainedBytes(['x'], 1e9), 64 + 16 + 2 + 26)
  assert.equal(retainedBytes(new Map([['k', 1]]), 1e9), 64 + 48 + 26 + 8)
})

test('shared and cyclic references are counted once and terminate', () => {
  const shared = { text: 'x'.repeat(100) }
  const cyclic: Record<string, unknown> = { a: shared, b: shared }
  cyclic.self = cyclic
  const once = retainedBytes({ a: shared }, 1e9)
  assert.ok(retainedBytes(cyclic, 1e9) < once * 2)
})

test('the walk stops soon after the ceiling instead of traversing everything', () => {
  const huge = Array.from({ length: 100_000 }, (_, index) => ({ index, text: 'payload' }))
  const bytes = retainedBytes(huge, 1000)
  assert.ok(bytes > 1000)
  // The outer array's entries are counted in one step; the children behind them are never visited.
  assert.ok(bytes < retainedBytes(huge, Infinity) / 2)
})

test('threads are kept until their weight passes the ceiling, the one left longest ago first', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 })
  const client = new QueryClient()
  const thread = (share: number) => ({
    state: { ...emptyChatState(), lastUserMessage: 'x'.repeat(JOURNAL_CACHE_BYTES * share / 2) } as ReturnType<typeof emptyChatState>,
    cursor: 1, before: 0, hasMore: false,
  })
  const kept = () => ['a', 'b', 'c', 'd'].filter((id) => client.getQueryData<ThreadSnapshot>(threadSnapshotKey(id)))
  for (const id of ['a', 'b']) {
    keepThread(client, id, thread(0.4))
    t.mock.timers.tick(1_000)
  }
  // Read again since: the other is now the oldest.
  keepThread(client, 'a', thread(0.4))
  t.mock.timers.tick(1_000)
  keepThread(client, 'c', thread(0.4))
  assert.deepEqual(kept(), ['a', 'c'])
  t.mock.timers.tick(1_000)
  // Too heavy alone: it pushes out nothing and is reread when opened.
  keepThread(client, 'd', thread(1.1))
  assert.deepEqual(kept(), ['a', 'c'])
  client.clear()
})
