import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { JournalEntry, SillageEvent } from '@sillage/protocol'
import { coalesceDeltas } from '../src/events/coalesce.js'

// The fold is React-independent; only initial language selection reads the browser.
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => 'en' }, configurable: true })
const { applyEvent, emptyChatState } = await import('../../web/src/lib/chat-fold.js')
type ChatState = ReturnType<typeof emptyChatState>

const thinks = (messageId: string, text: string, parentToolCallId: string | null = null): SillageEvent =>
  ({ type: 'thinking.delta', messageId, text, parentToolCallId })
const writes = (messageId: string, text: string): SillageEvent => ({ type: 'message.delta', messageId, text, parentToolCallId: null })
const completes = (messageId: string, blocks: { type: 'text' | 'thinking'; text: string }[], parentToolCallId: string | null = null): SillageEvent =>
  ({ type: 'message.completed', messageId, role: 'assistant', blocks, parentToolCallId })
const progress = (estimatedTokens: number): SillageEvent => ({ type: 'thinking.progress', estimatedTokens })
const bash = (toolCallId: string): SillageEvent => ({ type: 'tool.started', toolCallId, name: 'Bash', input: { command: 'ls' }, parentToolCallId: null })

/** Journal entries one second apart unless a time is given. */
function journal(steps: (SillageEvent | [number, SillageEvent])[]): JournalEntry[] {
  return steps.map((step, index) => {
    const [ts, event] = Array.isArray(step) ? step : [(index + 1) * 1000, step]
    return { conversationId: 'c', seq: index + 1, ts, event }
  })
}

function fold(entries: JournalEntry[]): ChatState {
  return entries.reduce((state, entry) => applyEvent(state, entry.seq, entry.ts, entry.event), emptyChatState())
}

function spans(state: ChatState): Record<string, number | undefined> {
  const out: Record<string, number | undefined> = {}
  for (const item of state.items) {
    if (item.kind === 'message') out[item.id] = item.thinkingEndedAt === undefined ? undefined : item.thinkingEndedAt - item.ts
  }
  return out
}

test('Claude: reasoning lasts from its first delta to the completed reasoning block, the same after a replay', () => {
  const entries = journal([
    [1000, thinks('m1', 'Reading ')],
    [2000, progress(400)],
    [5000, thinks('m1', 'the runner.')],
    [13_000, completes('m1', [{ type: 'thinking', text: 'Reading the runner.' }])],
    [14_000, writes('m1', 'Done')],
    [15_000, completes('m1', [{ type: 'text', text: 'Done' }])],
  ])
  assert.deepEqual(spans(fold(entries)), { m1: 12_000 })
  // Replay merges deltas at the first fragment's time: the span must not move.
  assert.deepEqual(spans(fold(coalesceDeltas(entries))), { m1: 12_000 })
})

test('Codex and ACP: a reasoning item ends with its own completion, before the answer or the next call', () => {
  const entries = journal([
    [1000, thinks('r1', '**Planning**')],
    [4000, completes('r1', [{ type: 'thinking', text: '**Planning**' }])],
    [5000, bash('t1')],
    [9000, thinks('r2', 'Checking output')],
    [10_000, completes('r2', [{ type: 'thinking', text: 'Checking output' }])],
    [10_500, writes('a1', 'All good')],
  ])
  assert.deepEqual(spans(fold(entries)), { r1: 3000, r2: 1000, a1: undefined })
})

test('reasoning still running, or never streamed, has no end', () => {
  const live = fold(journal([[1000, thinks('m1', 'Still thinking')], [3000, progress(800)]]))
  assert.deepEqual(spans(live), { m1: undefined })
  // A transcript import carries the whole message at once: start and end coincide, nothing to show.
  const imported = fold(journal([[7000, completes('m2', [{ type: 'thinking', text: 'Why' }, { type: 'text', text: 'Because' }])]]))
  assert.deepEqual(spans(imported), { m2: 0 })
  // Empty reasoning (an encrypted block alone) is no reasoning.
  const empty = fold(journal([[1000, completes('m3', [{ type: 'thinking', text: '' }])], [2000, writes('m3', 'Hi')]]))
  assert.deepEqual(spans(empty), { m3: undefined })
})

test('a sub-agent reasoning beside the main thread keeps its own span', () => {
  const entries = journal([
    [1000, thinks('main', 'Main idea')],
    [2000, thinks('sub', 'Sub idea', 'spawn')],
    [3000, completes('sub', [{ type: 'thinking', text: 'Sub idea' }], 'spawn')],
    [6000, completes('main', [{ type: 'thinking', text: 'Main idea' }])],
  ])
  assert.deepEqual(spans(fold(coalesceDeltas(entries))), { main: 5000, sub: 1000 })
})

test('Codex: reasoning opened by its item start lasts until its summary, which comes whole at the end', () => {
  const pending = (state: ChatState) => state.items.flatMap((item) => item.kind === 'message' && item.thinkingPending ? [item.id] : [])
  const opened = journal([[1000, thinks('r1', '')]])
  // Shown while it runs, before any text.
  assert.deepEqual(pending(fold(opened)), ['r1'])
  const entries = journal([
    [1000, thinks('r1', '')],
    [6900, thinks('r1', '**Computing the count**')],
    [6901, completes('r1', [{ type: 'thinking', text: '**Computing the count**' }])],
    [7000, writes('a1', '42')],
  ])
  assert.deepEqual(spans(fold(entries)), { r1: 5901, a1: undefined })
  assert.deepEqual(spans(fold(coalesceDeltas(entries))), { r1: 5901, a1: undefined })
  assert.deepEqual(pending(fold(entries)), [])
  // An interrupted turn never completes the item: the line must stop pulsing.
  const cut = fold(journal([[1000, thinks('r2', '')], [2000, { type: 'session.ended', reason: 'interrupted' }]]))
  assert.deepEqual(pending(cut), [])
})

test('reasoning dropped by a steer closes when its thread moves on, and a late fragment reopens it', () => {
  const steered: [number, SillageEvent][] = [
    [1000, thinks('r1', '')],
    [2000, thinks('r1', '**Updating logic**')],
    [2500, thinks('sub', 'Sub idea', 'spawn')],
    [3000, { type: 'message.completed', messageId: 'u1', role: 'user', blocks: [{ type: 'text', text: 'Also this' }], parentToolCallId: null }],
  ]
  const cut = (state: ChatState) => state.items.flatMap((item) => item.kind === 'message' && item.cutOff ? [item.id] : [])
  // The steer alone proves nothing: Claude reasons on through it.
  assert.deepEqual(cut(fold(journal(steered))), [])
  const moved = fold(journal([...steered, [4000, thinks('r2', '')]]))
  assert.deepEqual(cut(moved), ['r1'])
  assert.deepEqual(spans(moved), { r1: 3000, sub: undefined, u1: undefined, r2: undefined })
  const late = fold(journal([...steered, [4000, thinks('r2', '')], [6000, completes('r1', [{ type: 'thinking', text: '**Updating logic**' }])]]))
  assert.deepEqual(cut(late), [])
  assert.equal(spans(late).r1, 5000)
})
