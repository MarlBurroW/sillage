import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatItem, ToolItem } from '../src/lib/chat-fold'
import { buildRows } from '../src/lib/tool-rows'

function tool(id: string, name: string, input: Record<string, unknown> = {}): ToolItem {
  return { kind: 'tool', id, name, ts: 0, input, output: null, outputBytes: null, status: 'done', durationMs: 10, parentToolCallId: null } as ToolItem
}

const reply = { kind: 'message', id: 'reply', role: 'assistant', ts: 0, blocks: [{ type: 'text', text: 'Done.' }], streamingText: '', streamingThinking: '', parentToolCallId: null } as unknown as ChatItem

// A folded sequence renders none of its calls: a call carrying a request for the user must stay
// outside it, under every CLI's name for the tool, or its approval strip folds away with it.
test('calls awaiting a decision keep their own row between folding calls', () => {
  for (const name of ['mcp__sillage__schedule_task', 'sillage_builtin/schedule_task', 'sillage_schedule_task']) {
    const rows = buildRows([
      tool('bash', 'Bash'), tool('read', 'Read'),
      tool('schedule', name, { check_script: 'exit 0' }),
      tool('action', 'mcp__sillage__register_action'),
      tool('grep', 'Grep'), tool('edit', 'Edit'),
      reply,
    ])
    assert.deepEqual(rows.map((row) => row.kind === 'tool-group' ? row.tools.map((entry) => entry.id) : row.kind === 'tool' ? row.tool.id : row.key),
      [['bash', 'read'], 'schedule', 'action', ['grep', 'edit'], 'reply'], name)
    assert.ok(rows.every((row) => row.kind !== 'tool-group' || row.complete))
  }
})

const message = (id: string, role: 'user' | 'assistant') =>
  ({ kind: 'message', id, role, ts: 0, seq: 0, blocks: [{ type: 'text', text: id }], streamingText: '', streamingThinking: '', parentToolCallId: null }) as unknown as ChatItem
const keys = (items: ChatItem[], welcome = false) => buildRows(items, null, false, true, welcome).map((row) => row.key)

// Opus 5.5 wrote after each of four cards in a real welcome run, though told to stop: the card
// still closes its turn, and keeps that place once answered.
test('a welcome card closes its turn, under what the agent wrote after it', () => {
  const card = (id: string, status: string) =>
    ({ kind: 'welcome_card', id, card: 'appearance', content: null, opening: false, status, summary: null }) as unknown as ChatItem
  assert.deepEqual(keys([message('intro', 'assistant'), tool('show', 'mcp__sillage__show_welcome_card'), card('appearance', 'pending'), message('after', 'assistant')]),
    ['intro', 'tools-show', 'after', 'appearance'])
  assert.deepEqual(keys([card('appearance', 'answered'), message('after', 'assistant'), message('answer', 'user'), message('next', 'assistant'), card('work', 'pending')]),
    ['after', 'appearance', 'answer', 'next', 'work'])
})

// Third audit: asked for voice, the agent wrote that the button on the card "below" set it up,
// while the card stood above. The welcome conversation holds proposals there; others keep time.
test('a feature proposal closes its turn in the welcome conversation only', () => {
  const proposal = { kind: 'feature_proposal', id: 'voice', feature: 'voice', reason: null, status: 'accepted', asked: true } as unknown as ChatItem
  const items = [message('ask', 'user'), proposal, message('after', 'assistant'), message('answer', 'user')]
  assert.deepEqual(keys(items, true), ['ask', 'after', 'voice', 'answer'])
  assert.deepEqual(keys(items), ['ask', 'voice', 'after', 'answer'])
})

test('a scheduled task without a check script folds with its neighbours', () => {
  const rows = buildRows([tool('bash', 'Bash'), tool('schedule', 'mcp__sillage__schedule_task', { check_script: '  ' }), reply])
  assert.equal(rows[0]?.kind, 'tool-group')
  assert.equal(rows[0]?.kind === 'tool-group' && rows[0].tools.length, 2)
})

// Rows are built outside the per-element error boundaries: a name a CLI update sent as something
// other than text threw here and blanked the whole conversation page, where its own view should
// have failed alone (test:error-boundary-ui).
test('a call whose name is not text still gets a row', () => {
  const rows = buildRows([tool('bash', 'Bash'), tool('odd', 42 as unknown as string), reply])
  assert.deepEqual(rows.map((row) => row.kind === 'tool-group' ? row.tools.map((entry) => entry.id) : row.key), [['bash', 'odd'], 'reply'])
})

test('a later prompt with the same CLI ID cannot inherit the first card’s answer', () => {
  const request = { kind: 'question', id: 'again', position: 7, questions: [],
    status: 'pending', answers: {}, blocking: true } satisfies ChatItem
  const answered = { ...request, status: 'answered' } satisfies ChatItem
  const later = { ...request, position: 29 }
  const both = keys([answered, later])
  assert.equal(both[0], keys([request])[0])
  assert.notEqual(both[0], both[1])
  assert.equal(both[1], keys([later])[0])
})
