import assert from 'node:assert/strict'
import { test } from 'node:test'
import { replaceEqualDeep } from '@tanstack/react-query'
import type { SillageEvent } from '@sillage/protocol'
import { buildBackground } from '../src/lib/background'
import { applyEvent, emptyChatState, type ChatState } from '../src/lib/chat-fold'
import type { StatusThread } from '../src/lib/status-data'
import { buildSubAgents } from '../src/lib/subagents'
import { messageHistory } from '../src/lib/turns'

/**
 * Card 333: the conversation page renders at each beat of a streamed reply, and the composer, its
 * status line and the side panel skip that beat only if what they receive keeps its identity. These
 * are the premises, checked on the real fold: a beat that only streams text leaves the status
 * line's fields as they were, and the lists the page rebuilds from the whole thread come out
 * structurally equal, which `useStructuralSharing` turns back into the same objects.
 */

function fold(events: SillageEvent[], state: ChatState = emptyChatState()): ChatState {
  const start = state.lastSeq
  return events.reduce((current, event, index) => applyEvent(current, start + index + 1, start + index + 1, event), state)
}

/** Every field of `StatusThread`: the compiler fails here when one is added there or removed. */
const STATUS_FIELDS = Object.keys({
  context: true, inputTokens: true, outputTokens: true, cacheCreationTokens: true, cacheReadTokens: true,
  lastTurnTokens: true, rateLimit: true, turnRunning: true, turnStartedAt: true, model: true, cliVersion: true,
  editTurns: true,
} satisfies Record<keyof StatusThread, true>) as (keyof StatusThread)[]

/** A turn under way, with a sub-agent, background work, an edit and a context reading. */
function running(): ChatState {
  return fold([
    { type: 'session.started', agent: 'claude', agentSessionId: 's', model: 'model-a', cwd: '/work', tools: [], cliVersion: '1.0.0' },
    { type: 'message.completed', messageId: 'u1', role: 'user', blocks: [{ type: 'text', text: 'First question' }], parentToolCallId: null },
    { type: 'turn.started' },
    { type: 'usage.updated', costUsd: 0, inputTokens: 10, outputTokens: 5, context: { usedTokens: 1000, maxTokens: 10_000, ratio: 0.1 } },
    { type: 'file.edited', path: 'src/a.ts', action: 'modified', toolCallId: 'edit' },
    { type: 'tool.started', toolCallId: 'spawn', name: 'Agent', input: { description: 'Explore', prompt: 'Look' }, parentToolCallId: null },
    { type: 'message.delta', messageId: 'sub', text: 'Looking', parentToolCallId: 'spawn' },
    { type: 'background.updated', tasks: [{ id: 'shell', kind: 'local_bash', description: 'npm run dev' }] },
    { type: 'tool.started', toolCallId: 'bash', name: 'Bash', input: { command: 'ls' }, parentToolCallId: null },
    { type: 'message.delta', messageId: 'a1', text: 'Here is', parentToolCallId: null },
  ])
}

/** What one 60 ms beat brings while the agent writes: text, reasoning, tool output. */
const BEAT: SillageEvent[] = [
  { type: 'message.delta', messageId: 'a1', text: ' the answer', parentToolCallId: null },
  { type: 'thinking.delta', messageId: 'a1', text: 'hmm', parentToolCallId: null },
  { type: 'tool.output_delta', toolCallId: 'bash', chunk: 'file\n' },
]

test('a streamed beat leaves every field the status line reads as it was', () => {
  const before = running()
  // Read now: the fold edits the state it is given (`use-chat-stream` keeps its own).
  const fields = Object.fromEntries(STATUS_FIELDS.map((key) => [key, before[key]]))
  const items = before.items
  const after = fold(BEAT, before)
  assert.notEqual(after.items, items, 'the beat did change the rows')
  for (const key of STATUS_FIELDS) assert.equal(after[key], fields[key], `${key} changed identity`)
  // And a reading does reach the line.
  const read = fold([{ type: 'usage.updated', costUsd: 0, inputTokens: 20, outputTokens: 9, context: { usedTokens: 2000, maxTokens: 10_000, ratio: 0.2 } }], after)
  assert.notEqual(read.context, fields.context)
})

test('sub-agents, background work and the composer history rebuilt after a beat are shared whole', () => {
  const before = running()
  const subAgents = buildSubAgents(before.items, before.tasks)
  const background = buildBackground(before)
  const history = messageHistory(before.items, before.queued)
  assert.equal(subAgents.length, 1)
  assert.equal(background.length, 1)
  assert.deepEqual(history, ['First question'])

  const after = fold(BEAT, before)
  const rebuilt = buildSubAgents(after.items, after.tasks)
  assert.notEqual(rebuilt, subAgents, 'rebuilt, as each beat does')
  assert.equal(replaceEqualDeep(subAgents, rebuilt), subAgents)
  assert.equal(replaceEqualDeep(background, buildBackground(after)), background)
  assert.equal(replaceEqualDeep(history, messageHistory(after.items, after.queued)), history)
})

test("a sub-agent's own text changes that sub-agent, and sharing keeps the rest", () => {
  const before = fold([
    { type: 'tool.started', toolCallId: 'second', name: 'Agent', input: { description: 'Plan', prompt: 'Plan it' }, parentToolCallId: null },
  ], running())
  const subAgents = buildSubAgents(before.items, before.tasks)
  assert.equal(subAgents.length, 2)
  const after = fold([{ type: 'message.delta', messageId: 'sub', text: ' further', parentToolCallId: 'spawn' }], before)
  const shared = replaceEqualDeep(subAgents, buildSubAgents(after.items, after.tasks))
  assert.notEqual(shared, subAgents)
  assert.notEqual(shared[0], subAgents[0], 'the writing sub-agent shows its new text')
  assert.equal(shared[1], subAgents[1], 'the other one keeps its identity')
})
