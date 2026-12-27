import assert from 'node:assert/strict'
import { test } from 'node:test'
import { motionBetween } from '../src/lib/page-transition'

const list = '/p/p1/sessions'
const session = '/p/p1/c/c1'

test('a tap on a row slides its page in, the chevron slides it out', () => {
  assert.equal(motionBetween(list, session, { action: 'PUSH', tapped: true }), 'push')
  assert.equal(motionBetween(session, list, { action: 'POP', tapped: true, moved: false }), 'pop')
  assert.equal(motionBetween(session, list, { action: 'REPLACE', tapped: true }), 'pop', 'a chevron with nothing behind')
  assert.equal(motionBetween('/p/p1/schedules', '/p/p1/schedules/t1', { action: 'PUSH', tapped: true }), 'push')
})

test('the edge swipe has moved the pages already', () => {
  assert.equal(motionBetween(session, list, { action: 'POP', tapped: false, moved: true }), null)
  assert.equal(motionBetween(session, list, { action: 'POP', tapped: false }), null, 'a browser that does not say')
  assert.equal(motionBetween(session, list, { action: 'POP', tapped: false, moved: false }), 'pop', 'a button of the browser')
})

test('nothing slides between two sessions, two roots, or without a finger', () => {
  assert.equal(motionBetween(session, '/p/p2/c/c2', { action: 'PUSH', tapped: true }), null)
  assert.equal(motionBetween(list, '/wall', { action: 'REPLACE', tapped: true }), null)
  assert.equal(motionBetween(list, session, { action: 'PUSH', tapped: false }), null)
  assert.equal(motionBetween(session, list, { action: 'REPLACE', tapped: false }), null, 'a redirect')
  assert.equal(motionBetween('/', session, { action: 'PUSH', tapped: true }), null)
  assert.equal(motionBetween(session, '/design', { action: 'PUSH', tapped: true }), null)
})
