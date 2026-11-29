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

test('a scheduled task without a check script folds with its neighbours', () => {
  const rows = buildRows([tool('bash', 'Bash'), tool('schedule', 'mcp__sillage__schedule_task', { check_script: '  ' }), reply])
  assert.equal(rows[0]?.kind, 'tool-group')
  assert.equal(rows[0]?.kind === 'tool-group' && rows[0].tools.length, 2)
})
