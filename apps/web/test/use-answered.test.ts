import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasSpoken } from '../src/lib/use-answered'

test('a list placed once waits for each answer it is made of, and a failure is one', () => {
  const asked = { data: undefined, fetchFailureCount: 0, errorUpdateCount: 0, fetchStatus: 'fetching' as const }
  assert.equal(hasSpoken(undefined), false, 'nobody asked yet')
  assert.equal(hasSpoken(asked), false)
  assert.equal(hasSpoken({ ...asked, data: [] }), true, 'nothing waits, and it is known')
  assert.equal(hasSpoken({ ...asked, fetchFailureCount: 1 }), true, 'tried again, it no longer holds back the others')
  assert.equal(hasSpoken({ ...asked, errorUpdateCount: 1, fetchStatus: 'idle' }), true)
  assert.equal(hasSpoken({ ...asked, fetchStatus: 'paused' }), true, 'the page is offline')
})
