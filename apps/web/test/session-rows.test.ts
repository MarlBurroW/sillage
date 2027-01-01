import { resetStorage } from './helpers/storage'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  sessionOriginLabel,
  sessionRows,
  SESSION_ROW_FIELDS,
  SESSION_ROW_PRESETS,
  sessionRowFields,
  sessionRowLines,
} from '../src/lib/session-rows'

test('session origin names the launch channel once and never guesses it from a label', () => {
  const key = (message: string) => message
  const origin = { tokenId: 'key', label: 'OAuth · chatgpt.com' }
  assert.equal(sessionOriginLabel(key, { ...origin, transport: 'mcp' }), 'shell.conversation.origin.mcp')
  assert.equal(sessionOriginLabel(key, { ...origin, transport: 'rest' }), 'shell.conversation.origin.api')
  assert.equal(sessionOriginLabel(key, { ...origin, transport: null }), 'shell.conversation.origin')
  assert.equal(sessionOriginLabel(key, { tokenId: null, label: 'MCP (stdio)', transport: 'mcp' }), 'shell.conversation.origin')
  assert.equal(sessionOriginLabel(key, { transport: 'mcp' }), 'sessionRows.launch.mcp')
  assert.equal(sessionOriginLabel(key, { transport: 'rest' }), 'sessionRows.launch.rest')
  assert.equal(sessionOriginLabel(key, { transport: null }), 'sessionRows.launch.unknown')
})

test('accounts that never chose keep the standard row, and the default is not stored', () => {
  resetStorage()
  assert.equal(sessionRows.resolve(undefined), 'standard')
  assert.equal(sessionRows.resolve('custom'), 'standard')
  assert.equal(sessionRows.resolve('git'), 'git')
  sessionRows.apply('usage')
  assert.equal(localStorage.getItem('sillage.sessionRows'), 'usage')
  sessionRows.apply('standard')
  assert.equal(localStorage.getItem('sillage.sessionRows'), null)
  assert.equal(sessionRows.current(), 'standard')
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
