import assert from 'node:assert/strict'
import { test } from 'node:test'
import { welcomeAgentOrder } from '../src/lib/welcome-order'

// Card 285, fourth audit: a first run proposed Claude while only Codex was known to be signed in.
test('without history, a CLI known to be signed in comes first', () => {
  assert.deepEqual(welcomeAgentOrder(['claude', 'codex', 'grok'], null, ['codex']), ['codex', 'claude', 'grok'])
  assert.deepEqual(welcomeAgentOrder(['claude', 'codex', 'grok'], null, ['grok', 'codex']), ['codex', 'grok', 'claude'])
})

test('the CLI last worked with stays first, and no CLI is dropped', () => {
  assert.deepEqual(welcomeAgentOrder(['claude', 'codex', 'grok'], 'grok', ['codex']), ['grok', 'codex', 'claude'])
  assert.deepEqual(welcomeAgentOrder(['claude', 'codex', 'grok'], 'codex'), ['codex', 'claude', 'grok'])
  // A reading without a plan proves nothing: the instance's order stands.
  assert.deepEqual(welcomeAgentOrder(['claude', 'codex', 'grok'], null, []), ['claude', 'codex', 'grok'])
})
