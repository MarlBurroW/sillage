import { resetStorage } from './helpers/storage'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyEvent, emptyChatState, type ChatItem, type ToolItem } from '../src/lib/chat-fold'
import { buildRows } from '../src/lib/tool-rows'
import { currentThinking, thinkingDisplay, thinkingDuration } from '../src/lib/thinking-display'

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

test('accounts that never chose get folded reasoning', () => {
  resetStorage()
  assert.equal(thinkingDisplay.choice.resolve(undefined), null)
  assert.equal(thinkingDisplay.choice.resolve('expanded'), null)
  assert.equal(thinkingDisplay.choice.resolve('live'), 'live')
  thinkingDisplay.apply('hidden')
  assert.equal(localStorage.getItem('sillage.thinkingDisplay'), 'hidden')
  thinkingDisplay.apply(null)
  assert.equal(localStorage.getItem('sillage.thinkingDisplay'), null)
  assert.equal(thinkingDisplay.current(), 'folded')
})

test('reasoning time reads in whole seconds, then minutes, and nothing under a second', () => {
  assert.equal(thinkingDuration(400), null)
  assert.equal(thinkingDuration(1400), '1 s')
  assert.equal(thinkingDuration(12_000), '12 s')
  assert.equal(thinkingDuration(59_600), '1 min 00 s')
  assert.equal(thinkingDuration(125_000), '2 min 05 s')
})

test('a summary closing its own block does not start the answer', () => {
  const state = emptyChatState()
  const emit = (event: Parameters<typeof applyEvent>[3]) => applyEvent(state, state.lastSeq + 1, (state.lastSeq + 1) * 1000, event)
  const current = () => currentThinking(buildRows(state.items, null, true), state.turnRunning, state.turnStartedAt)
  const base = { messageId: 'claude', parentToolCallId: null }
  emit({ type: 'thinking.delta', ...base, text: '' })
  emit({ type: 'thinking.progress', estimatedTokens: 200 })
  emit({ type: 'thinking.delta', ...base, text: 'Read the file.' })
  assert.equal(current(), 'claude')
  emit({ type: 'message.completed', ...base, role: 'assistant', blocks: [{ type: 'thinking', text: 'Read the file.' }] })
  assert.equal(current(), 'claude', 'The last delta can arrive in the same frame as the completed summary')
  assert.equal(currentThinking(buildRows(state.items), false), null)
  assert.equal(currentThinking(buildRows(state.items), true, 5000), null, 'A resumed turn can have no new user message')
  assert.equal(currentThinking(buildRows([...state.items, tool('read')]), true), null, 'A tool immediately folds the summary')
  assert.equal(currentThinking(buildRows([...state.items, { kind: 'notice', id: 'notice', text: 'Status' }]), true), 'claude')
  emit({ type: 'message.delta', ...base, text: 'Checking.' })
  assert.equal(current(), null, 'Answer in the same message')
  emit({ type: 'message.completed', ...base, role: 'assistant', blocks: [{ type: 'text', text: 'Checking.' }] })
  assert.equal(current(), null)
  emit({ type: 'thinking.delta', ...base, messageId: 'second', text: 'Look again.' })
  assert.equal(current(), 'second')
  emit({ type: 'message.delta', ...base, messageId: 'reply', text: 'Done.' })
  assert.equal(current(), null, 'A separate answer cuts off an unfinished summary')
})
