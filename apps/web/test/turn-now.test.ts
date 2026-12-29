import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatItem, ChatState } from '../src/lib/chat-fold'
import type { Signal, SignalKind } from '../src/lib/signals'
import { saidSignal, togetherSignals, turnStep } from '../src/lib/turn-now'

const signals = (...kinds: SignalKind[]) => kinds.map((kind) => ({ kind }) as Signal)
const said = (...kinds: SignalKind[]) => saidSignal(signals(...kinds))?.kind ?? null

test('one state is said: what is broken, then what waits for someone, then what works', () => {
  assert.equal(said(), null)
  assert.equal(said('running', 'awaiting', 'error'), 'error')
  assert.equal(said('running', 'subagents', 'awaiting'), 'awaiting')
  assert.equal(said('loop', 'background', 'running'), 'running')
})

test('what can hold several at a time stands apart, and all of it', () => {
  assert.equal(said('loop', 'subagents', 'background', 'queued', 'pending'), null)
  assert.deepEqual(togetherSignals(signals('running', 'subagents', 'loop', 'queued', 'awaiting')).map(({ kind }) => kind), ['subagents', 'loop', 'queued'])
})

const call = (id: string, name: string, ts: number, status = 'running', parentToolCallId: string | null = null) =>
  ({ kind: 'tool', id, name, ts, input: {}, status, parentToolCallId }) as unknown as ChatItem
const message = (role: 'user' | 'assistant', blocks: { type: string; text?: string }[]) =>
  ({ kind: 'message', id: role, role, ts: 0, blocks, streamingText: '', streamingThinking: '', parentToolCallId: null }) as unknown as ChatItem
const turn = (items: ChatItem[], extra: Partial<ChatState> = {}) =>
  ({ turnRunning: true, compacting: false, thinkingTokens: null, context: null, items, ...extra }) as unknown as ChatState
const word = (tool: { id: string }) => tool.id

test('the step is the call that runs, and since when', () => {
  assert.deepEqual(turnStep(turn([call('a', 'Bash', 5)]), { starting: false, word }), { label: 'a', since: 5 })
  // The call's own message comes in after it, without a word: nothing changed.
  assert.deepEqual(turnStep(turn([call('a', 'Bash', 5), message('assistant', [{ type: 'tool_use' }])]), { starting: false, word }), { label: 'a', since: 5 })
  // One of several made at once ended first, and a sub-agent's own calls are not the agent's.
  assert.deepEqual(turnStep(turn([call('a', 'Bash', 5), call('b', 'Read', 6, 'done'), call('c', 'Read', 7, 'running', 'a')]), { starting: false, word }), { label: 'a', since: 5 })
})

test('the indicator stays between calls while the turn is open', () => {
  const done = call('a', 'Bash', 5, 'done')
  const step = turnStep(turn([done]), { starting: false, word })
  assert.ok(step?.label)
  assert.equal(step.since, null)
  assert.deepEqual(turnStep(turn([done, call('b', 'Read', 9)]), { starting: false, word }), { label: 'b', since: 9 })
  assert.equal(turnStep(turn([done], { turnRunning: false }), { starting: false, word }), null)
})

test('a step without a call has no start to count from', () => {
  assert.equal(turnStep(turn([call('a', 'Bash', 5), message('assistant', [{ type: 'text', text: 'Done' }])]), { starting: false, word })?.since, null)
  assert.equal(turnStep(turn([call('a', 'Bash', 5)], { thinkingTokens: 12 }), { starting: false, word })?.since, null)
  assert.equal(turnStep(turn([call('a', 'Bash', 5)]), { starting: false, plain: true, word })?.since, null)
})

test('outside a turn only a message on its way is a step', () => {
  assert.equal(turnStep(turn([], { turnRunning: false }), { starting: false }), null)
  assert.equal(turnStep(turn([], { turnRunning: false }), { starting: true })?.since, null)
})
