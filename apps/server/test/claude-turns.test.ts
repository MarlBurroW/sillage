import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import { DEFAULT_CLAUDE_CONFIG, type SillageEvent } from '@sillage/protocol'
import { ClaudeRunner } from '../src/agents/claude/runner.js'
import { sdkMessage } from './claude-stream.js'
import type { RunnerContext } from '../src/agents/types.js'

/** A runner never started: `translate` is fed SDK messages directly, as the consumption loop would. */
function runner() {
  const events: SillageEvent[] = []
  const ctx: RunnerContext = {
    conversationId: 'test', cwd: tmpdir(), config: DEFAULT_CLAUDE_CONFIG, resumeSessionId: null, attachmentsRoot: tmpdir(), binary: 'unused',
    projectOverview: () => null, maskedInstructionRoots: () => [], memoryDir: () => null,
    resolveMcpServers: () => ({ servers: [], failures: [] }), skillRoots: () => [],
    emit: (event) => events.push(event), setStatus: () => {}, setAgentSessionId: () => {},
    updateConfig: () => {}, openPermissionRequest: () => 'permission', closePermissionRequest: () => {},
  }
  const instance = new ClaudeRunner(ctx)
  const translate = (message: Record<string, unknown>) =>
    instance.stream.translate(sdkMessage(message))
  return { instance, events, translate }
}

const ping = (parent: string | null) => ({ type: 'stream_event', parent_tool_use_id: parent, event: { type: 'ping' } })
const count = (events: SillageEvent[], type: SillageEvent['type']) => events.filter((event) => event.type === type).length

test('a stream failure is journaled even though the error status stops the runner at once', async () => {
  const f = runner()
  // As the manager does: `error` stops the runner synchronously, before the death is journaled.
  ;(f.instance as unknown as { ctx: RunnerContext }).ctx.setStatus = (status) => {
    if (status === 'error') void f.instance.stop()
  }
  const internals = f.instance as unknown as { session: AsyncIterable<unknown>; consume(): Promise<void> }
  internals.session = (async function* () { throw new Error('spawn ENOENT') })()
  await internals.consume()

  const failure = f.events.find((event) => event.type === 'error')
  assert.ok(failure?.type === 'error' && failure.code === 'runner_failed' && failure.message === 'spawn ENOENT')
  assert.equal(f.events.at(-1)?.type, 'session.ended')
})

test('a stopped session refuses a message rather than opening a turn nothing would close', async () => {
  const f = runner()
  await f.instance.stop()
  await assert.rejects(f.instance.send('hello', [], [], []), /stopped before receiving/)
  assert.equal(count(f.events, 'turn.started'), 0)
})

test('a message handed over opens the turn without journaling it again: the session layer announced it', async (t) => {
  const f = runner()
  t.after(() => f.instance.stop())
  const statuses: string[] = []
  ;(f.instance as unknown as { ctx: RunnerContext }).ctx.setStatus = (status) => statuses.push(status)
  await f.instance.send('hello', [], [], [])
  assert.equal(count(f.events, 'turn.started'), 0)
  assert.deepEqual(statuses, ['running'])
  f.translate(ping(null))
  f.translate({ type: 'result', subtype: 'success', is_error: false, result: 'Hi.', num_turns: 1, total_cost_usd: 0, permission_denials: [],
    usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } })
  assert.equal(count(f.events, 'turn.started'), 0)
  assert.equal(count(f.events, 'turn.completed'), 1)
  assert.deepEqual(statuses, ['running', 'idle'])
})

test('a sub-agent still talking neither keeps an interrupted turn open nor opens another', async (t) => {
  const grace = ClaudeRunner.turnCloseGraceMs
  ClaudeRunner.turnCloseGraceMs = 40
  t.after(() => { ClaudeRunner.turnCloseGraceMs = grace })
  const f = runner()
  t.after(() => f.instance.stop())

  f.translate(ping(null))
  assert.equal(count(f.events, 'turn.started'), 1)
  await f.instance.interrupt()
  // The sub-agent flushes during the grace period: the watchdog must still fire.
  for (let i = 0; i < 4; i++) {
    await new Promise((resolve) => setTimeout(resolve, 15))
    f.translate(ping('toolu_agent'))
  }
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(count(f.events, 'turn.completed'), 1)
  // Its later messages open no turn that no `result` would close.
  f.translate(ping('toolu_agent'))
  assert.equal(count(f.events, 'turn.started'), 1)
  // The main thread speaking does.
  f.translate(ping(null))
  assert.equal(count(f.events, 'turn.started'), 2)
})

test('session.started carries the version of the CLI process holding the session', () => {
  const init = { type: 'system', subtype: 'init', permissionMode: 'default', cwd: '/', tools: [], mcp_servers: [], slash_commands: [] }
  const f = runner()
  f.translate({ ...init, model: 'opus', claude_code_version: '2.1.320' })
  // An older CLI omits the field: null, never the version of a previous process.
  f.translate({ ...init, model: 'sonnet' })
  const started = f.events.filter((event) => event.type === 'session.started')
  assert.deepEqual(started.map((event) => event.type === 'session.started' && event.cliVersion), ['2.1.320', null])
})

test('quota warnings relay whether the account has extra usage enabled', () => {
  const f = runner()
  const warning = (extra: Record<string, unknown>) => f.translate({
    type: 'rate_limit_event',
    rate_limit_info: { status: 'allowed_warning', rateLimitType: 'five_hour', utilization: 0.9, resetsAt: 1_800_000_000, ...extra },
  })
  warning({ overageEnabled: false })
  warning({ overageEnabled: true })
  // Older CLIs do not say: null, which the interface leaves unstated.
  warning({})
  const relayed = f.events.map((event) => event.type === 'usage.updated' ? event.rateLimit?.overageEnabled : 'other')
  assert.deepEqual(relayed, [false, true, null])
})

// Shape recorded from Claude Code 2.1.332, 13 ms after `interrupt()` (card #133).
const aborted = (extra: Record<string, unknown> = {}) => ({
  type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 1, total_cost_usd: 0.01,
  errors: ['[ede_diagnostic] result_type=user last_content_type=n/a stop_reason=tool_use'],
  usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  ...extra,
})
const closing = (events: SillageEvent[]) => events.find((event) => event.type === 'turn.completed')

test('a turn the user interrupted closes as interrupted, without the CLI\'s internal diagnostic as an error', async (t) => {
  for (const reason of ['aborted_tools', 'aborted_streaming']) {
    const f = runner()
    t.after(() => f.instance.stop())
    f.translate(ping(null))
    f.translate(aborted({ terminal_reason: reason }))
    assert.equal(count(f.events, 'error'), 0, reason)
    const completed = closing(f.events)
    assert.ok(completed?.type === 'turn.completed')
    assert.equal(completed.stopReason, 'interrupted')
  }
})

test('without terminal_reason, Sillage\'s own interrupt request tells the abort apart', async (t) => {
  const f = runner()
  t.after(() => f.instance.stop())
  f.translate(ping(null))
  await f.instance.interrupt()
  f.translate(aborted())
  assert.equal(count(f.events, 'error'), 0)
  assert.equal((closing(f.events) as { stopReason?: string } | undefined)?.stopReason, 'interrupted')

  // The request ends with its turn: the next one failing is an error again.
  f.translate(ping(null))
  f.translate(aborted({ errors: ['API overloaded'] }))
  const failure = f.events.find((event) => event.type === 'error')
  assert.ok(failure?.type === 'error')
  assert.equal(failure.code, 'error_during_execution')
  assert.equal(failure.message, 'API overloaded')
})

test('a start-up refusal the person must fix is coded so the thread can title it (2.1.334)', async (t) => {
  const f = runner()
  t.after(() => f.instance.stop())
  const url = 'https://claude.ai/legal/consumer-terms'
  f.translate(aborted({ errors: [`Accept the updated Consumer Terms at ${url}`], startup_failure_reason: 'consumer_terms_accept_on_web' }))
  const failure = f.events.find((event) => event.type === 'error')
  assert.ok(failure?.type === 'error')
  assert.equal(failure.code, 'consumer_terms_accept_on_web')
  assert.match(failure.message, /claude\.ai\/legal/)

  // Other reasons keep the subtype: the thread has no title for them and shows the CLI's text.
  const g = runner()
  t.after(() => g.instance.stop())
  g.translate(aborted({ errors: ['proxy is not a URL'], startup_failure_reason: 'proxy_invalid' }))
  assert.equal((g.events.find((event) => event.type === 'error') as { code?: string } | undefined)?.code, 'error_during_execution')
})

test('a background shell\'s end carries its run time, which only agent tasks report through usage', async (t) => {
  const f = runner()
  t.after(() => f.instance.stop())
  f.translate({ type: 'system', subtype: 'task_notification', task_id: 'b1', status: 'completed', output_file: '', summary: 'done', duration_ms: 4200 })
  f.translate({ type: 'system', subtype: 'task_notification', task_id: 'a1', status: 'completed', output_file: '', summary: 'ok', usage: { total_tokens: 1, tool_uses: 0, duration_ms: 900 } })
  f.translate({ type: 'system', subtype: 'task_notification', task_id: 'c1', status: 'failed', output_file: '', summary: 'old CLI' })
  const durations = f.events.flatMap((event) => event.type === 'task.completed' ? [[event.taskId, event.durationMs]] : [])
  assert.deepEqual(durations, [['b1', 4200], ['a1', 900], ['c1', null]])
})

// Shape documented by SDK 0.3.337: `success` with `is_error`, `result` holding the final reply.
const unchecked = (denials: Record<string, unknown>[], extra: Record<string, unknown> = {}) => ({
  type: 'result', subtype: 'success', is_error: true, num_turns: 2, total_cost_usd: 0.01,
  result: 'I could not run the tests: the command was refused.', permission_denials: denials,
  usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  ...extra,
})

test('calls auto mode could not check end the turn with a titled error naming them, not the reply (2.1.337)', async (t) => {
  const f = runner()
  t.after(() => f.instance.stop())
  f.translate(ping(null))
  f.translate(unchecked([
    { tool_name: 'Bash', tool_use_id: 't1', tool_input: {}, auto_mode_unchecked: 'no_verdict' },
    { tool_name: 'Bash', tool_use_id: 't2', tool_input: {}, auto_mode_unchecked: 'no_verdict' },
    { tool_name: 'Edit', tool_use_id: 't3', tool_input: {}, auto_mode_unchecked: 'no_check_in_session' },
    // Judged and refused: not part of the unchecked list.
    { tool_name: 'Write', tool_use_id: 't4', tool_input: {} },
  ]))
  const failure = f.events.find((event) => event.type === 'error')
  assert.ok(failure?.type === 'error')
  assert.equal(failure.code, 'auto_mode_unchecked')
  assert.equal(failure.message, 'Refused without a safety check: Bash, Edit.')
  const completed = closing(f.events)
  assert.ok(completed?.type === 'turn.completed')
  // The CLI's word stays; the refused calls left the work unfinished.
  assert.deepEqual([completed.stopReason, completed.outcome], ['success', 'failed'])
})

test('calls refused because nobody could approve them get their own title (2.1.346)', async (t) => {
  const titled = (denials: Record<string, unknown>[]) => {
    const f = runner()
    t.after(() => f.instance.stop())
    f.translate(ping(null))
    f.translate(unchecked(denials))
    const failure = f.events.find((event) => event.type === 'error')
    assert.ok(failure?.type === 'error')
    return failure
  }
  const alone = titled([{ tool_name: 'Bash', tool_use_id: 't1', tool_input: {}, auto_mode_unchecked: 'nobody_to_ask' }])
  assert.equal(alone.code, 'approval_nobody_to_ask')
  assert.equal(alone.message, 'Refused with nobody to approve: Bash.')
  // Mixed with calls the check could not judge, the safety-check title still covers them all.
  const mixed = titled([
    { tool_name: 'Bash', tool_use_id: 't1', tool_input: {}, auto_mode_unchecked: 'nobody_to_ask' },
    { tool_name: 'Edit', tool_use_id: 't2', tool_input: {}, auto_mode_unchecked: 'no_verdict' },
  ])
  assert.equal(mixed.code, 'auto_mode_unchecked')
})

test('an API error stays a failed turn even when auto mode left calls unchecked earlier', async (t) => {
  const f = runner()
  t.after(() => f.instance.stop())
  f.translate(ping(null))
  f.translate(unchecked(
    [{ tool_name: 'Bash', tool_use_id: 't1', tool_input: {}, auto_mode_unchecked: 'no_verdict' }],
    { result: 'API Error: 529 Overloaded', api_error_status: 529 },
  ))
  const failure = f.events.find((event) => event.type === 'error')
  assert.ok(failure?.type === 'error')
  assert.equal(failure.code, 'turn_failed')
  assert.equal(failure.message, 'API Error: 529 Overloaded')
})

test('a turn\'s outcome says how it ended where the subtype does not', async (t) => {
  const end = (result: Record<string, unknown>) => {
    const f = runner()
    t.after(() => f.instance.stop())
    f.translate(ping(null))
    f.translate(result)
    const completed = closing(f.events)
    assert.ok(completed?.type === 'turn.completed')
    return [completed.stopReason, completed.outcome]
  }
  const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
  const success = (extra: Record<string, unknown>) => ({ type: 'result', subtype: 'success', num_turns: 1, total_cost_usd: 0.01, usage, ...extra })
  assert.deepEqual(end(success({ is_error: false, result: 'Done.' })), ['success', 'completed'])
  // Exhausted quota closes as a `success` flagged `is_error`: the turn did not finish.
  assert.deepEqual(end(success({ is_error: true, result: "You've hit your limit · resets 5pm" })), ['success', 'failed'])
  assert.deepEqual(end(aborted({ subtype: 'error_max_turns', errors: ['Reached maximum number of turns (3)'] })), ['error_max_turns', 'failed'])
  assert.deepEqual(end(aborted({ terminal_reason: 'aborted_tools' })), ['interrupted', 'interrupted'])
})

test('a slash command the CLI answered alone closes its turn as completed', async (t) => {
  const grace = ClaudeRunner.turnCloseGraceMs
  ClaudeRunner.turnCloseGraceMs = 20
  t.after(() => { ClaudeRunner.turnCloseGraceMs = grace })
  const f = runner()
  t.after(() => f.instance.stop())
  f.translate({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: '<local-command-stdout>Set model to Opus</local-command-stdout>' } })
  for (let i = 0; i < 50 && !closing(f.events); i++) await new Promise((resolve) => setTimeout(resolve, 10))
  const completed = closing(f.events)
  assert.ok(completed?.type === 'turn.completed')
  assert.deepEqual([completed.stopReason, completed.outcome], ['local_command', 'completed'])
})
