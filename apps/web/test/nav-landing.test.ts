import './helpers/storage'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { landingBeside, orderAfter } from '../src/components/nav/landing'

// Two loose sessions, two in topic A, one in B, and C, a topic that holds none.
const order = ['l1', 'l2', 'a1', 'a2', 'b1']
const groupOf = (id: string) => (id.startsWith('group:') ? id.slice(6) || null : id.startsWith('l') ? null : id[0]!)

test('a line lands beside another one of its group', () => {
  assert.deepEqual(orderAfter(order, groupOf, 'l1', { id: 'l2', side: 'after' }), { order: ['l2', 'l1', 'a1', 'a2', 'b1'], group: null })
  assert.deepEqual(orderAfter(order, groupOf, 'a2', { id: 'a1', side: 'before' }), { order: ['l1', 'l2', 'a2', 'a1', 'b1'], group: 'a' })
})

test('where nothing would move, nothing is announced', () => {
  assert.equal(orderAfter(order, groupOf, 'l1', { id: 'l1', side: 'before' }), null)
  assert.equal(orderAfter(order, groupOf, 'l1', { id: 'l2', side: 'before' }), null, 'before the one it already precedes')
  assert.equal(orderAfter(order, groupOf, 'a2', { id: 'a1', side: 'after' }), null)
  assert.equal(orderAfter(order, groupOf, 'a1', { id: 'group:a', side: 'into' }), null, 'on its own heading, already first')
})

test('a line changes group with the line it lands beside, even at the seam where the order stays', () => {
  assert.deepEqual(orderAfter(order, groupOf, 'l2', { id: 'a1', side: 'before' }), { order, group: 'a' })
  assert.deepEqual(orderAfter(order, groupOf, 'b1', { id: 'l1', side: 'after' }), { order: ['l1', 'b1', 'l2', 'a1', 'a2'], group: null })
})

test('a heading receives at the head of its topic, an empty one at the end of the list', () => {
  assert.deepEqual(orderAfter(order, groupOf, 'b1', { id: 'group:a', side: 'into' }), { order: ['l1', 'l2', 'b1', 'a1', 'a2'], group: 'a' })
  assert.deepEqual(orderAfter(order, groupOf, 'l1', { id: 'group:c', side: 'into' }), { order: ['l2', 'a1', 'a2', 'b1', 'l1'], group: 'c' })
  assert.deepEqual(orderAfter(order, groupOf, 'a2', { id: 'group:', side: 'into' }), { order: ['a2', 'l1', 'l2', 'a1', 'b1'], group: null })
})

test('« Monter » and « Descendre » step inside the group and stop at its ends', () => {
  assert.deepEqual(landingBeside(order, groupOf, 'a1', 1), { id: 'a2', side: 'after' })
  assert.deepEqual(landingBeside(order, groupOf, 'l2', -1), { id: 'l1', side: 'before' })
  assert.equal(landingBeside(order, groupOf, 'l2', 1), null)
  assert.equal(landingBeside(order, groupOf, 'b1', -1), null)
})
