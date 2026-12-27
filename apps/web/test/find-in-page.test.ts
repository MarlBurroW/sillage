import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nearestMatch } from '../src/lib/find-in-page'

/** Matches at these distances under the top of a view 600 high. */
const nearest = (...tops: number[]) => {
  let measures = 0
  const found = nearestMatch(tops.length, (index) => { measures++; return tops[index]! }, 600)
  return { found, measures }
}

test('a search starts at the match nearest to what is read', () => {
  assert.equal(nearest(-5000, -300, 200, 400, 9000).found, 2, 'the first in view')
  assert.equal(nearest(-5000, -300, 1400).found, 1, 'the one just above')
  assert.equal(nearest(-5000, -900, 700).found, 2, 'the one just below')
  assert.equal(nearest(800, 900).found, 0, 'all below')
  assert.equal(nearest(-900, -800).found, 1, 'all above')
  assert.equal(nearest(50).found, 0)
})

test('a long thread is measured a few times only', () => {
  const tops = Array.from({ length: 4000 }, (_, index) => (index - 3000) * 40)
  const { found, measures } = nearest(...tops)
  assert.equal(tops[found], 0)
  assert.ok(measures < 20, `${measures} measures`)
})
