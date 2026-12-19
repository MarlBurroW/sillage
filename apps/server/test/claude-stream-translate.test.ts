import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { SillageEvent } from '@sillage/protocol'
import { TurnLifecycle } from '../src/agents/turn-lifecycle.js'
import { claudeStream } from './claude-stream.js'

// The translator alone, with no runner and no CLI: SDK messages in, journal events out.

const start = (id: string) => ({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { id } } })
const write = (id: string, path: string) => ({
  type: 'assistant', parent_tool_use_id: null,
  message: { id: `msg_${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name: 'Write', input: { file_path: path, content: 'x' } }] },
})
const result = (id: string, isError: boolean) => ({
  type: 'user', parent_tool_use_id: null,
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: isError ? 'refused' : 'written', is_error: isError }] },
})
const success = {
  type: 'result', subtype: 'success', is_error: false, result: 'done', num_turns: 1, total_cost_usd: 0.01, permission_denials: [],
  usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
}

test('a work message opens the turn, and its result closes it with an outcome and idle', () => {
  const f = claudeStream()
  f.translate(start('msg_1'))
  assert.equal(f.stream.turnOpen, true)
  f.translate(success)
  assert.equal(f.stream.turnOpen, false)
  assert.deepEqual(f.events.map((event) => event.type === 'turn.completed' ? `${event.type}:${event.outcome}` : event.type), ['turn.started', 'turn.completed:completed'])
  assert.deepEqual(f.statuses, ['running', 'idle'])
})

test('only a write that succeeded is journaled as an edit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'claude-stream-'))
  const f = claudeStream()
  f.translate(write('ok', join(dir, 'ok.txt')))
  f.translate(write('refused', join(dir, 'refused.txt')))
  f.translate(result('ok', false))
  f.translate(result('refused', true))
  const edits = f.events.flatMap((event) => event.type === 'file.edited' ? [event.toolCallId] : [])
  assert.deepEqual(edits, ['ok'])
  const completed = f.events.flatMap((event) => event.type === 'tool.completed' ? [`${event.toolCallId}:${event.isError}`] : [])
  assert.deepEqual(completed, ['ok:false', 'refused:true'])
})

/** Watchdogs fire after `ms` here, whatever grace the translator asks for. */
function shortGrace(t: TestContext, ms: number): void {
  const cap = TurnLifecycle.graceCapMs
  TurnLifecycle.graceCapMs = ms
  t.after(() => { TurnLifecycle.graceCapMs = cap })
}
const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const markers = (events: SillageEvent[]) => events.flatMap((event) => event.type === 'turn.completed' ? [`completed:${event.outcome}`] : event.type === 'turn.started' ? ['started'] : [])

test('a turn the user\'s message opened journals no turn.started: the session layer announced it', () => {
  const f = claudeStream()
  f.stream.openTurn({ announced: true })
  assert.equal(f.stream.turnOpen, true)
  f.translate(start('msg_1'))
  f.translate(success)
  assert.deepEqual(markers(f.events), ['completed:completed'])
  assert.deepEqual(f.statuses, ['running', 'idle'])
})

test('a result with no turn open still closes one, opened for it so the journal stays bracketed', () => {
  const f = claudeStream()
  f.translate(success)
  assert.deepEqual(markers(f.events), ['started', 'completed:completed'])
  assert.deepEqual(f.statuses, ['running', 'idle'])
})

test('the CLI answering an interrupt leaves the turn open until its result: idle would flush the queue', async (t) => {
  shortGrace(t, 20)
  const f = claudeStream()
  f.translate(start('msg_1'))
  f.stream.interruptAnswered(f.stream.requestInterrupt())
  assert.equal(f.stream.turnOpen, true)
  assert.deepEqual(f.statuses, ['running'])
  f.translate({ ...success, subtype: 'error_during_execution', is_error: true, errors: ['[ede_diagnostic] x'] })
  assert.deepEqual(markers(f.events), ['started', 'completed:interrupted'])
  assert.deepEqual(f.statuses, ['running', 'idle'])
  // The watchdog went with its turn.
  await settle(60)
  assert.equal(markers(f.events).length, 2)
})

test('an interrupt\'s watchdog never closes the turn after the one it was asked for', async (t) => {
  shortGrace(t, 20)
  const f = claudeStream()
  f.translate(start('msg_1'))
  const interrupted = f.stream.requestInterrupt()
  // The interrupted turn's result comes before the CLI answers the request, and the queued
  // message opens the next turn, whose long command says nothing on the main thread.
  f.translate({ ...success, subtype: 'error_during_execution', is_error: true, errors: [], terminal_reason: 'aborted_tools' })
  f.stream.openTurn({ announced: true })
  f.stream.interruptAnswered(interrupted)
  await settle(60)
  assert.equal(f.stream.turnOpen, true)
  assert.deepEqual(markers(f.events), ['started', 'completed:interrupted'])
})

test('without a result after an interrupt or a local command, the watchdog closes the turn', async (t) => {
  shortGrace(t, 20)
  const f = claudeStream()
  f.translate(start('msg_1'))
  f.stream.interruptAnswered(f.stream.requestInterrupt())
  await settle(60)
  f.translate({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: '<local-command-stdout>Set model to Opus</local-command-stdout>' } })
  await settle(60)
  assert.deepEqual(markers(f.events), ['started', 'completed:interrupted', 'started', 'completed:completed'])
  const ends = f.events.flatMap((event) => event.type === 'turn.completed' ? [event.stopReason] : [])
  assert.deepEqual(ends, ['interrupted', 'local_command'])
})

test('prompts outlive the turn: neither its end nor a Stop with no turn expires them', () => {
  let expired = 0
  const f = claudeStream({}, { interactions: { hasBlocking: true, expireAll: () => { expired += 1 } } })
  // A background sub-agent's permission still waits: the next turn opens awaiting input.
  f.translate(start('msg_1'))
  f.translate(success)
  f.stream.interruptAnswered(f.stream.requestInterrupt())
  assert.equal(expired, 0)
  assert.deepEqual(f.statuses, ['awaiting_input', 'idle', 'idle'])
})

test('a turn the watchdog closes is journaled byte for byte as before the shared lifecycle', async (t) => {
  shortGrace(t, 20)
  const f = claudeStream()
  f.translate(start('msg_1'))
  f.stream.interruptAnswered(f.stream.requestInterrupt())
  await settle(60)
  // Written by git HEAD before card 329 (cd13e09921 onwards): the journal stores the event as is.
  const closed = f.events.find((event) => event.type === 'turn.completed')
  assert.equal(JSON.stringify(closed),
    '{"type":"turn.completed","stopReason":"interrupted","outcome":"interrupted","costUsd":0,"inputTokens":0,"outputTokens":0,"cacheCreationTokens":0,"cacheReadTokens":0}')
})

test('a Stop the CLI takes before reading the message leaves the turn to run, and its result closes it', async (t) => {
  shortGrace(t, 20)
  const f = claudeStream()
  // Probed on 2.1.353 against a fake API: `interrupt()` sent right after the message resolves at
  // once, the CLI then starts the turn anyway (init, status, the reply) and ends it with a plain
  // success. The watchdog the answer armed goes with the first word of that turn.
  f.stream.openTurn({ announced: true })
  f.stream.interruptAnswered(f.stream.requestInterrupt())
  f.translate({ type: 'system', subtype: 'init', session_id: 's', model: 'claude-sonnet-5-5', cwd: tmpdir(), tools: [], claude_code_version: '2.1.353' })
  await settle(60)
  assert.equal(f.stream.turnOpen, true)
  f.translate(start('msg_1'))
  f.translate(success)
  assert.deepEqual(markers(f.events), ['completed:completed'])
  assert.deepEqual(f.statuses, ['running', 'idle'])
})
