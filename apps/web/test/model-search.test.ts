import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matchesModelQuery } from '../src/lib/model-search'

const opus = ['Claude Opus 4.5', 'nanogpt/anthropic/claude-opus-4.5', null, 'NanoGPT']

test('every word must match, in any order', () => {
  assert.equal(matchesModelQuery(opus, 'opus nano'), true)
  assert.equal(matchesModelQuery(opus, 'opus sonnet'), false)
})

test('separators in ids do not matter', () => {
  assert.equal(matchesModelQuery(opus, 'claude-opus'), true)
  assert.equal(matchesModelQuery(opus, 'opus 4.5'), true)
  assert.equal(matchesModelQuery(['GPT-5 mini', 'openai/gpt-5-mini'], 'gpt5'), true)
})

test('an empty query matches everything', () => {
  assert.equal(matchesModelQuery(opus, '  '), true)
})
