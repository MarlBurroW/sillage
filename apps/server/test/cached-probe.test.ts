import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CachedProbe } from '../src/agents/cached-probe.js'

test('readers sharing one probe get the same reading, its time included', async (t) => {
  // A clock that moves at every look: readers dating their own copy would disagree.
  let now = 1_000
  t.mock.method(Date, 'now', () => now++)
  let calls = 0
  const probe = new CachedProbe(60_000, async () => { calls++; return { value: 'answer' } })
  const [a, b] = await Promise.all([probe.read(), probe.read()])
  assert.equal(calls, 1)
  assert.deepEqual(a, b)
  assert.deepEqual(await probe.read(), a, 'a fresh reading is served from the cache')
  assert.equal(calls, 1)
})
