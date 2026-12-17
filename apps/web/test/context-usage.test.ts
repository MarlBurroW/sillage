import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readContext } from '../src/lib/context-usage'

test('without a threshold the gauge reads against the window, as before', () => {
  const reading = readContext({ usedTokens: 120_000, maxTokens: 400_000, ratio: 0.3 })
  assert.deepEqual(reading, { usedTokens: 120_000, maxTokens: 400_000, thresholdTokens: null, fill: 0.3, mark: null, ratio: 0.3 })
  // Stored metrics have no CLI ratio: the counts give it.
  assert.equal(readContext({ usedTokens: 50_000, maxTokens: 200_000 })?.ratio, 0.25)
})

test('a threshold keeps the window on the gauge and counts the percentage up to compaction', () => {
  const reading = readContext({ usedTokens: 120_000, maxTokens: 400_000, ratio: 0.3, autoCompactTokens: 160_000 })
  assert.equal(reading?.fill, 0.3)
  assert.equal(reading?.mark, 0.4)
  assert.equal(reading?.ratio, 0.75)
  // Past the threshold (compaction pending) the percentage stays at 100.
  assert.equal(readContext({ usedTokens: 380_000, maxTokens: 400_000, autoCompactTokens: 367_000 })?.ratio, 1)
})

test('an unusable report reads as nothing or as no threshold', () => {
  assert.equal(readContext(null), null)
  assert.equal(readContext({ usedTokens: 10, maxTokens: 0, ratio: 0 }), null)
  assert.equal(readContext({ usedTokens: 10, maxTokens: 100, autoCompactTokens: 200 })?.mark, null)
  assert.equal(readContext({ usedTokens: 10, maxTokens: 100, autoCompactTokens: 0 })?.mark, null)
})
