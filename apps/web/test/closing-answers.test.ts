import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MessageItem } from '../src/lib/chat-fold'
import { closingAnswers } from '../src/lib/closing-answers'
import type { ChatRow } from '../src/lib/tool-rows'

const message = (id: string, role: 'user' | 'assistant', text = id): ChatRow => ({
  kind: 'item', key: id,
  item: { kind: 'message', id, role, ts: 0, seq: 1, blocks: text ? [{ type: 'text', text }] : [], streamingText: '', streamingThinking: '', parentToolCallId: null } as MessageItem,
})

test('only the answer a turn ended on counts, and none of a turn under way', () => {
  const rows = [message('u1', 'user'), message('a1', 'assistant'), message('a2', 'assistant'), message('u2', 'user'), message('a3', 'assistant'), message('thought', 'assistant', '')]
  assert.deepEqual(closingAnswers(rows, false), { last: 'a3', earlier: new Set(['a2']) })
  assert.deepEqual(closingAnswers(rows, true), { last: null, earlier: new Set(['a2']) })
  assert.deepEqual(closingAnswers([...rows, message('u3', 'user')], false), { last: null, earlier: new Set(['a2', 'a3']) })
  assert.deepEqual(closingAnswers([], false), { last: null, earlier: new Set() })
})
