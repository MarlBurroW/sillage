import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sillageEventSchema, stopReasonOutcome, turnOutcome, type TurnOutcome } from '@sillage/protocol'

/** One end of turn, many vocabularies: every CLI's words for it read the same way. */

test('turn outcome: the native words of each CLI map to one end', () => {
  const expected: Record<string, TurnOutcome> = {
    // Claude: SDK result subtypes, plus the runner's and the transcript import's own words.
    success: 'completed',
    imported: 'completed',
    local_command: 'completed',
    error_during_execution: 'failed',
    error_max_turns: 'failed',
    error_max_budget_usd: 'failed',
    // Codex TurnStatus, also OpenCode's and the ACP runners' normalized words.
    completed: 'completed',
    interrupted: 'interrupted',
    failed: 'failed',
    // ACP stop reasons, Copilot's and Grok's own.
    end_turn: 'completed',
    cancelled: 'interrupted',
    permission_denied: 'interrupted',
    max_tokens: 'failed',
    max_turn_requests: 'failed',
    refusal: 'failed',
    hook_blocked: 'failed',
    hook_stopped: 'failed',
    // A word nobody taught the mapping does not pass for a normal end.
    something_new: 'failed',
    '': 'failed',
  }
  for (const [stopReason, outcome] of Object.entries(expected)) {
    assert.equal(stopReasonOutcome(stopReason), outcome, stopReason)
    assert.equal(turnOutcome({ stopReason }), outcome, stopReason)
  }
})

test('turn outcome: the field the runner wrote wins over its word', () => {
  // Claude closes a turn cut by exhausted quota as an `is_error` success.
  assert.equal(turnOutcome({ stopReason: 'success', outcome: 'failed' }), 'failed')
  assert.equal(turnOutcome({ stopReason: 'local_command', outcome: 'interrupted' }), 'interrupted')
  assert.equal(turnOutcome({ stopReason: 'error_during_execution', outcome: 'completed' }), 'completed')
  // Absent on journals written before the field: the word decides.
  assert.equal(turnOutcome({ stopReason: 'error_during_execution', outcome: undefined }), 'failed')
})

test('turn outcome: optional in the journal schema, and only the three words', () => {
  const base = { type: 'turn.completed', stopReason: 'success', costUsd: 0, inputTokens: 0, outputTokens: 0 }
  const old = sillageEventSchema.parse(base)
  assert.ok(old.type === 'turn.completed' && old.outcome === undefined)
  const current = sillageEventSchema.parse({ ...base, outcome: 'failed' })
  assert.ok(current.type === 'turn.completed' && current.outcome === 'failed')
  assert.equal(sillageEventSchema.safeParse({ ...base, outcome: 'limit' }).success, false)
})
