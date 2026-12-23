import './helpers/storage'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveLine } from '../src/lib/status-bar'
import { DEFAULT_WALL_CARDS, WALL_CARD_FIELDS } from '../src/lib/wall-cards'

const shown = (stored: Parameters<typeof resolveLine>[0]) =>
  resolveLine(stored, WALL_CARD_FIELDS, DEFAULT_WALL_CARDS).filter((item) => item.on).map((item) => item.key)

test('cards start with what runs the session and what it uses', () => {
  assert.deepEqual(shown(null), ['model', 'account', 'cost', 'tokens'])
})

test('an account keeps its order, and fields added since come last, switched off', () => {
  assert.deepEqual(shown([{ key: 'tokens', on: true }, { key: 'gone', on: true }, { key: 'model', on: true }, { key: 'cost', on: false }]), ['tokens', 'model'])
  assert.equal(resolveLine([], WALL_CARD_FIELDS, DEFAULT_WALL_CARDS).length, WALL_CARD_FIELDS.length)
})
