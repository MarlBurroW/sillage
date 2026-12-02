import { resetStorage } from './helpers/storage'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatItem, ToolItem } from '../src/lib/chat-fold'
import { buildRows } from '../src/lib/tool-rows'
import { applyThinkingDisplay, currentThinkingDisplay, resolveThinkingDisplay, thinkingDuration } from '../src/lib/thinking-display'

function tool(id: string): ToolItem {
  return { kind: 'tool', id, name: 'Read', ts: 0, input: {}, output: null, outputBytes: null, status: 'done', durationMs: 10, parentToolCallId: null } as ToolItem
}

function message(id: string, blocks: { type: 'text' | 'thinking'; text: string }[]): ChatItem {
  return { kind: 'message', id, role: 'assistant', ts: 0, seq: 0, blocks, streamingText: '', streamingThinking: '', parentToolCallId: null } as ChatItem
}

const shape = (rows: ReturnType<typeof buildRows>) =>
  rows.map((row) => row.kind === 'tool-group' ? row.tools.map((entry) => entry.id) : row.key)

test('hidden reasoning no longer splits the calls around it, and a message with text stays', () => {
  const items = [
    tool('read'), message('thought', [{ type: 'thinking', text: 'Now the tests.' }]), tool('grep'),
    message('reply', [{ type: 'thinking', text: 'Looks right.' }, { type: 'text', text: 'Done.' }]),
  ]
  assert.deepEqual(shape(buildRows(items)), [['read'], 'thought', ['grep'], 'reply'])
  assert.deepEqual(shape(buildRows(items, null, false, false)), [['read', 'grep'], 'reply'])
})

test('accounts that never chose get folded reasoning, and the default is not stored', () => {
  resetStorage()
  assert.equal(resolveThinkingDisplay(undefined), 'folded')
  assert.equal(resolveThinkingDisplay('expanded'), 'folded')
  assert.equal(resolveThinkingDisplay('live'), 'live')
  applyThinkingDisplay('hidden')
  assert.equal(localStorage.getItem('sillage.thinkingDisplay'), 'hidden')
  applyThinkingDisplay('folded')
  assert.equal(localStorage.getItem('sillage.thinkingDisplay'), null)
  assert.equal(currentThinkingDisplay(), 'folded')
})

test('reasoning time reads in whole seconds, then minutes, and nothing under a second', () => {
  assert.equal(thinkingDuration(400), null)
  assert.equal(thinkingDuration(1400), '1 s')
  assert.equal(thinkingDuration(12_000), '12 s')
  assert.equal(thinkingDuration(59_600), '1 min 00 s')
  assert.equal(thinkingDuration(125_000), '2 min 05 s')
})
