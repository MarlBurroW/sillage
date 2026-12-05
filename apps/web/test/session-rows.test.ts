import { resetStorage } from './helpers/storage'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applySessionRows,
  currentSessionRows,
  resolveSessionRows,
  SESSION_ROW_FIELDS,
  SESSION_ROW_PRESETS,
  sessionRowFields,
  sessionRowLines,
} from '../src/lib/session-rows'

test('accounts that never chose keep the standard row, and the default is not stored', () => {
  resetStorage()
  assert.equal(resolveSessionRows(undefined), 'standard')
  assert.equal(resolveSessionRows('custom'), 'standard')
  assert.equal(resolveSessionRows('git'), 'git')
  applySessionRows('usage')
  assert.equal(localStorage.getItem('sillage.sessionRows'), 'usage')
  applySessionRows('standard')
  assert.equal(localStorage.getItem('sillage.sessionRows'), null)
  assert.equal(currentSessionRows(), 'standard')
})

test('presets go from the least to the most, and the standard one is today\'s row', () => {
  const lines = SESSION_ROW_PRESETS.map((preset) => sessionRowLines(SESSION_ROW_FIELDS[preset]))
  assert.deepEqual(lines, [1, 1, 2, 2, 2, 2, 2, 3, 3])
  assert.deepEqual([...sessionRowFields('standard')], ['age', 'card', 'star'])
  assert.equal(sessionRowFields('minimal').size, 0)
  // Complete fills the state-and-Git line and the model-and-usage line, not the organisation one.
  assert.equal(sessionRowLines(['state', 'branch', 'cost']), 3)
  assert.equal(sessionRowLines(['age', 'excerpt']), 3)
  // Built once: rows compare the same set on every render.
  assert.equal(sessionRowFields('git'), sessionRowFields('git'))
})
