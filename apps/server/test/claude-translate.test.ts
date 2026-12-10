import assert from 'node:assert/strict'
import { test } from 'node:test'
import { transcriptTranslator } from '../src/agents/claude/transcript.js'
import { assistantPart, compactTrigger, toolResult } from '../src/agents/claude/translate.js'

test('an idle compaction keeps its trigger once imported, as it does live', () => {
  assert.equal(compactTrigger('idle'), 'idle')
  assert.equal(compactTrigger('later'), 'unknown')
  const translator = transcriptTranslator('/tmp', null)
  const events = translator.push({ type: 'system', subtype: 'compact_boundary', timestamp: '2026-12-04T10:00:00Z', compactMetadata: { trigger: 'idle', preTokens: 900, postTokens: 100 } } as never)
  assert.deepEqual(events.map(({ event }) => event), [{ type: 'context.compacted', trigger: 'idle', preTokens: 900, postTokens: 100 }])
})

test('assistant blocks and tool results read the same for both translators', () => {
  assert.deepEqual(assistantPart({ type: 'text', text: 'hi' }), { kind: 'content', block: { type: 'text', text: 'hi' } })
  assert.deepEqual(assistantPart({ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a' } }), { kind: 'tool', toolCallId: 't1', name: 'Read', input: { file_path: 'a' } })
  assert.equal(assistantPart({ type: 'redacted_thinking', data: 'x' }), null)
  assert.equal(assistantPart({ type: 'advisor_tool_result', tool_use_id: 'a1', content: { type: 'advisor_result', text: 'ok' } })?.kind, 'advice')
  assert.deepEqual(toolResult({ type: 'tool_result', tool_use_id: 't1', content: 'done', is_error: true }), { toolCallId: 't1', output: 'done', isError: true })
  assert.equal(toolResult({ type: 'text', text: 'x' }), null)
})

// First bytes of two signatures from one Opus 5.5 message (CLI 2.1.337).
const REASONING = 'CAQSxw4KEAgUGAI4AUIIdGhpbmtpbmcSDIWhDVV5IVH9j1BusxoMm8e4Hlt+'
const NARRATION = 'CAQStwcKEQgUGAI4AUIJbmFycmF0aW9uEgwh2xqG50z7JhEwj9saDHSofICu'

test('what Claude writes between tool calls is text, its reasoning is not', () => {
  const update = { kind: 'content', block: { type: 'text', text: 'Je corrige.', summarized: true } }
  assert.deepEqual(assistantPart({ type: 'thinking', thinking: 'Je corrige.\n\n', signature: NARRATION }), update)
  assert.deepEqual(assistantPart({ type: 'thinking', thinking: 'Je corrige.\n\n', signature: '' }, true), update, 'the CLI mark is enough')
  for (const signature of [REASONING, '', '%%%', undefined]) {
    assert.deepEqual(assistantPart({ type: 'thinking', thinking: 'The user says', signature }), { kind: 'content', block: { type: 'thinking', text: 'The user says' } })
  }
  assert.deepEqual(assistantPart({ type: 'thinking', thinking: '', signature: NARRATION }), { kind: 'content', block: { type: 'thinking', text: '' } }, 'no text returned')
  const [event] = transcriptTranslator('/tmp', null).push({ type: 'assistant', timestamp: '2026-12-10T14:33:42Z', message: { id: 'm', content: [{ type: 'thinking', thinking: 'Je corrige.', signature: NARRATION }] } } as never)
  assert.deepEqual(event!.event, { type: 'message.completed', messageId: 'm', role: 'assistant', blocks: [update.block], parentToolCallId: null })
})
