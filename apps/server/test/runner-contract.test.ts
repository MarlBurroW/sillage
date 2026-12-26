import { mkdtempSync } from 'node:fs'
import { chmod, copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, type TestContext } from 'node:test'
import {
  DEFAULT_ANTIGRAVITY_CONFIG,
  DEFAULT_CLAUDE_CONFIG,
  DEFAULT_CODEX_CONFIG,
  DEFAULT_COPILOT_CONFIG,
  DEFAULT_GROK_CONFIG,
  DEFAULT_OPENCODE_CONFIG,
  acpConfigSchema,
  type AgentConfig,
} from '@sillage/protocol'
import { GenericAcpRunner } from '../src/agents/acp/generic/runner.js'
import { AntigravityRunner } from '../src/agents/antigravity/runner.js'
import { ClaudeRunner } from '../src/agents/claude/runner.js'
import { CodexRunner } from '../src/agents/codex/runner.js'
import { CopilotRunner } from '../src/agents/copilot/runner.js'
import { GrokRunner } from '../src/agents/grok/runner.js'
import { OpencodeRunner } from '../src/agents/opencode/runner.js'
import { OpencodeRunnerSwitch } from '../src/agents/opencode/runner-switch.js'
import type { RunnerContext } from '../src/agents/types.js'
import { fixture as codexFixture } from './codex-support.js'
import { ROOT, assistant, busy, delta, fixture as opencodeFixture, idle, part, stepFinish, tool } from './opencode-support.js'
import { fixture2 as opencode2Fixture, started, step, stepEnded, succeeded, text, toolCall, toolSuccess, permission } from './opencode2-support.js'
import { runnerContract, type ContractContext, type ContractDrive } from './runner-contract.js'

// The Copilot runner prepares the settings of the home it launches with: never the real ~/.copilot.
process.env.COPILOT_HOME = mkdtempSync(join(tmpdir(), 'sillage-contract-copilot-home-'))

/** A scratch folder, removed after the test. */
async function scratch(t: TestContext, name: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `sillage-contract-${name}-`))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

/** A fixture CLI copied into `dir`, where it writes its traces. */
async function cli(dir: string, fixture: string): Promise<string> {
  const binary = join(dir, fixture)
  await copyFile(new URL(`./fixtures/${fixture}`, import.meta.url), binary)
  await chmod(binary, 0o700)
  return binary
}

function context(contract: ContractContext, cwd: string, binary: string, config: AgentConfig, extra: Partial<RunnerContext> = {}): RunnerContext {
  return {
    cwd, binary, config, attachmentsRoot: cwd, resumeSessionId: null,
    projectOverview: () => null, maskedInstructionRoots: () => [], memoryDir: () => null,
    resolveMcpServers: () => ({ servers: [], failures: [] }), skillRoots: () => [],
    setAgentSessionId: () => {}, updateConfig: () => {},
    ...extra, ...contract,
  }
}

const fixtureText = (scenario: unknown) => `fixture:${JSON.stringify(scenario)}`

const claude: ContractDrive = async (contract, t) => {
  const cwd = await scratch(t, 'claude')
  const runner = new ClaudeRunner(context(contract, cwd, fileURLToPath(new URL('./fixtures/claude-agent.mjs', import.meta.url)),
    { ...DEFAULT_CLAUDE_CONFIG, permissionMode: 'manual' }, { processEnv: { CLAUDE_FIXTURE_TRACE: join(cwd, 'trace.jsonl') } }))
  t.after(() => runner.stop())
  await runner.start()

  // SDK messages as Claude Code 2.1.3xx writes them, reduced to what the runner reads.
  let n = 0
  const ids = { session_id: 'contract', uuid: '00000000-0000-4000-8000-000000000000' }
  const stream = (event: unknown) => ({ type: 'stream_event', ...ids, parent_tool_use_id: null, event })
  const assistantMessage = (id: string, content: unknown[]) => ({ type: 'assistant', ...ids, parent_tool_use_id: null,
    message: { id, type: 'message', role: 'assistant', model: 'fixture', content, stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })
  const results = (...content: unknown[]) => ({ type: 'user', ...ids, parent_tool_use_id: null, message: { role: 'user', content } })
  const output = (id: string, content: string, isError = false) => ({ type: 'tool_result', tool_use_id: id, content, is_error: isError })
  const call = (id: string, name: string, input: unknown) => ({ type: 'tool_use', id, name, input })
  const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
  const result = { type: 'result', subtype: 'success', is_error: false, num_turns: 1, result: 'Done.', total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, usage, permission_denials: [], ...ids }
  // Recorded from 2.1.332, 13 ms after `interrupt()`: an execution error naming the abort.
  const aborted = { ...result, subtype: 'error_during_execution', is_error: true, result: undefined,
    errors: ['[ede_diagnostic] result_type=user last_content_type=n/a stop_reason=tool_use'], terminal_reason: 'aborted_tools' }
  const reply = (words: string) => {
    const id = `msg_${++n}`
    return [stream({ type: 'message_start', message: { id } }), stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: words } }),
      assistantMessage(id, [{ type: 'text', text: words }])]
  }
  const calling = (...calls: unknown[]) => {
    const id = `msg_${++n}`
    return [stream({ type: 'message_start', message: { id } }), assistantMessage(id, calls)]
  }
  return {
    runner,
    edits: { succeeded: 'edit-ok', failed: 'edit-failed' },
    // Its watchdog is `TurnLifecycle`'s, shortened by the contract; the user's `turn.started` is
    // the session layer's.
    announcedTurns: true,
    scripts: {
      text: () => JSON.stringify({ events: [...reply('Hello.'), result] }),
      tool: () => JSON.stringify({ events: [
        ...calling(call('bash-1', 'Bash', { command: 'echo hi' }),
          call('edit-ok', 'Edit', { file_path: join(cwd, 'a.txt'), old_string: 'a', new_string: 'b' }),
          call('edit-failed', 'Edit', { file_path: join(cwd, 'b.txt'), old_string: 'x', new_string: 'y' })),
        results(output('bash-1', 'hi\n'), output('edit-ok', 'The file a.txt has been updated.'),
          output('edit-failed', '<tool_use_error>String to replace not found in file.</tool_use_error>', true)),
        ...reply('Done.'), result,
      ] }),
      // The fixture asks for `tool`, a Bash call, once `events` are out.
      permission: () => JSON.stringify({ events: calling(call('tool', 'Bash', { command: 'mkdir example' })),
        then: [results(output('tool', '')), ...reply('Created.'), result] }),
      slow: () => {
        const [start, words, message] = reply('Thinking it over.')
        return JSON.stringify({ events: [start, words], later: { delay: 300, events: [message, result] } })
      },
      interrupt: () => {
        const id = `sleep-${++n}`
        return JSON.stringify({ events: calling(call(id, 'Bash', { command: 'sleep 60' })),
          onInterrupt: [results(output(id, '[Request interrupted by user for tool use]', true)), aborted] })
      },
      interruptLate: () => {
        const id = `unwind-${++n}`
        return JSON.stringify({ events: calling(call(id, 'Bash', { command: 'sleep 60' })),
          onInterrupt: { delay: 200, events: [results(output(id, '[Request interrupted by user for tool use]', true)), aborted] } })
      },
      // Probed on 2.1.353 (fake API): stopped before its first word, the CLI ends the turn with the
      // interrupt marker as a user message and an `aborted_streaming` result.
      silent: () => JSON.stringify({ events: [], onInterrupt: [results({ type: 'text', text: '[Request interrupted by user]' }),
        { ...aborted, errors: ['[ede_diagnostic] result_type=user last_content_type=n/a stop_reason=null'], terminal_reason: 'aborted_streaming' }] }),
      // Probed on 2.1.353: the CLI aborts the permission it waits on (`control_cancel_request`),
      // refuses the call, then ends the turn as `aborted_tools`.
      interruptAsking: () => {
        const id = `ask-${++n}`
        return JSON.stringify({ events: calling(call(id, 'Bash', { command: 'mkdir example' })), toolUseId: id, then: [],
          onInterrupt: [{ type: 'control_cancel_request', request_id: 'native-permission' },
            results(output(id, 'The user doesn\'t want to proceed with this tool use.', true)),
            results({ type: 'text', text: '[Request interrupted by user for tool use]' }), aborted] })
      },
      watchdog: () => JSON.stringify({ events: calling(call(`hang-${++n}`, 'Bash', { command: 'sleep 60' })) }),
      crash: () => JSON.stringify({ events: calling(call(`crash-${++n}`, 'Bash', { command: 'sleep 60' })), exit: 1 }),
      crashAsking: () => {
        const id = `crash-ask-${++n}`
        return JSON.stringify({ events: calling(call(id, 'Bash', { command: 'mkdir example' })), toolUseId: id, then: [], exit: 1 })
      },
    },
  }
}

const codex: ContractDrive = async (contract, t) => {
  const transport = await codexFixture(t)
  const runner = new CodexRunner(context(contract, transport.cwd, transport.binary, DEFAULT_CODEX_CONFIG))
  transport.onClose(() => runner.stop())
  await runner.start()

  // app-server notifications as codex-cli 0.17x sends them; `$TURN` is the fixture's turn id.
  const note = (method: string, params: Record<string, unknown>) => ({ method, params: { threadId: 'root', turnId: '$TURN', ...params } })
  const item = (method: string, value: unknown) => note(method, { item: value })
  const answer = (id: string, words: string) => ({ type: 'agentMessage', id, text: words, phase: 'final_answer', memoryCitation: null, moderation: null, delivery: null, questions: null })
  const command = (id: string, line: string, status: string, aggregatedOutput: string | null = null) => ({
    type: 'commandExecution', id, command: line, cwd: transport.cwd, status, commandActions: [], aggregatedOutput,
    exitCode: status === 'completed' ? 0 : null, durationMs: null,
  })
  const change = (id: string, path: string, status: string) => ({
    type: 'fileChange', id, status, changes: [{ path, kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\n-a\n+b\n' }],
  })
  const done = { method: 'turn/completed', params: { threadId: 'root', turn: { id: '$TURN', status: 'completed', items: [], error: null } } }
  const reply = (words: string) => [note('item/agentMessage/delta', { itemId: 'answer-$TURN', delta: words }), item('item/completed', answer('answer-$TURN', words))]
  let request = 900
  return {
    runner,
    edits: { succeeded: 'edit-ok', failed: 'edit-failed' },
    announcedTurns: true,
    scripts: {
      text: () => fixtureText({ notifications: [...reply('Hello.'), done] }),
      tool: () => fixtureText({ notifications: [
        item('item/started', command('cmd-$TURN', 'echo hi', 'inProgress')),
        note('item/commandExecution/outputDelta', { itemId: 'cmd-$TURN', delta: 'hi\n' }),
        item('item/completed', command('cmd-$TURN', 'echo hi', 'completed', 'hi\n')),
        item('item/started', change('edit-ok', join(transport.cwd, 'a.txt'), 'inProgress')),
        item('item/completed', change('edit-ok', join(transport.cwd, 'a.txt'), 'completed')),
        item('item/started', change('edit-failed', join(transport.cwd, 'b.txt'), 'inProgress')),
        item('item/completed', change('edit-failed', join(transport.cwd, 'b.txt'), 'failed')),
        ...reply('Done.'), done,
      ] }),
      permission: () => fixtureText({
        notifications: [item('item/started', command('perm-$TURN', 'mkdir example', 'inProgress'))],
        requests: [{ id: ++request, method: 'item/commandExecution/requestApproval', params: {
          threadId: 'root', turnId: '$TURN', itemId: 'perm-$TURN', command: 'mkdir example', cwd: transport.cwd,
        } }],
        answered: [item('item/completed', command('perm-$TURN', 'mkdir example', 'completed', '')), ...reply('Created.'), done],
      }),
      slow: () => {
        const [words, message] = reply('Thinking it over.')
        return fixtureText({ notifications: [words], later: { delay: 300, notifications: [message, done] } })
      },
      // Codex closes the turn as interrupted on `turn/interrupt`.
      interrupt: () => fixtureText({ notifications: [item('item/started', command('sleep-$TURN', 'sleep 60', 'inProgress'))] }),
      // Only the turn/start response names the turn: no turn/started, no item before the Stop.
      silent: () => fixtureText({ silentStart: true, notifications: [] }),
      // The approval dies with the interrupted turn: its completion expires the turn's requests.
      interruptAsking: () => fixtureText({
        notifications: [item('item/started', command('ask-$TURN', 'mkdir example', 'inProgress'))],
        requests: [{ id: ++request, method: 'item/commandExecution/requestApproval', params: {
          threadId: 'root', turnId: '$TURN', itemId: 'ask-$TURN', command: 'mkdir example', cwd: transport.cwd,
        } }],
      }),
      watchdog: () => fixtureText({ notifications: [item('item/started', command('hang-$TURN', 'sleep 60', 'inProgress'))], interrupt: 'ack' }),
      crash: () => fixtureText({ notifications: [item('item/started', command('crash-$TURN', 'sleep 60', 'inProgress'))], exit: 1 }),
      crashAsking: () => fixtureText({
        notifications: [item('item/started', command('crash-ask-$TURN', 'mkdir example', 'inProgress'))],
        requests: [{ id: ++request, method: 'item/commandExecution/requestApproval', params: {
          threadId: 'root', turnId: '$TURN', itemId: 'crash-ask-$TURN', command: 'mkdir example', cwd: transport.cwd,
        } }],
        exit: 1,
      }),
    },
  }
}

const opencode: ContractDrive = async (contract, t) => {
  const transport = await opencodeFixture(t)
  const runner = new OpencodeRunner(context(contract, transport.cwd, transport.binary, DEFAULT_OPENCODE_CONFIG, { attachmentsRoot: '/attachments' }))
  transport.onClose(() => runner.stop())
  await runner.start()

  // Bus events as opencode 1.19 publishes them (opencode-support.ts).
  let n = 0
  const words = (message: string, id: string, said: string) => [
    part({ id, type: 'text', text: '', time: { start: 1 } }, message), delta(id, said, message),
    part({ id, type: 'text', text: said, time: { start: 1, end: 2 } }, message),
  ]
  const finish = (message: string) => [stepFinish({ input: 1, output: 1 }, 0, message), assistant(message, { time: { created: 1, completed: 2 }, finish: 'stop' }), idle()]
  const running = (id: string, message: string) => tool(id, 'bash', { status: 'running', input: { command: 'sleep 60' }, time: { start: 1 } }, message)
  // A command waiting for its permission card.
  const asking = (message: string) => [
    busy(), assistant(message), tool(`perm-${n}`, 'bash', { status: 'running', input: { command: 'mkdir example' }, time: { start: 1 } }, message),
    { type: 'permission.asked', properties: { id: `per_${n}`, sessionID: ROOT, permission: 'bash', patterns: ['mkdir example'],
      metadata: { command: 'mkdir example' }, always: ['*'], tool: { messageID: message, callID: `perm-${n}` } } },
  ]
  return {
    runner,
    edits: { succeeded: 'edit-ok', failed: 'edit-failed' },
    scripts: {
      text: () => {
        const message = `msg_${++n}`
        return fixtureText({ events: [busy(), assistant(message), ...words(message, `prt_${n}`, 'Hello.'), ...finish(message)] })
      },
      tool: () => {
        const message = `msg_${++n}`
        const a = join(transport.cwd, 'a.txt'), b = join(transport.cwd, 'b.txt')
        return fixtureText({ events: [
          busy(), assistant(message),
          tool('bash-1', 'bash', { status: 'running', input: { command: 'echo hi' }, metadata: { output: 'hi\n' }, time: { start: 10 } }, message),
          tool('bash-1', 'bash', { status: 'completed', input: { command: 'echo hi' }, output: 'hi\n', title: 'echo', metadata: {}, time: { start: 10, end: 12 } }, message),
          tool('edit-ok', 'edit', { status: 'completed', input: { filePath: a, oldString: 'a', newString: 'b' }, output: 'ok', title: 'a.txt',
            metadata: { diff: 'Index: x\n===\n--- x\n+++ x\n@@ -1,1 +1,1 @@\n-a\n+b\n', filediff: { file: a } }, time: { start: 20, end: 21 } }, message),
          tool('edit-failed', 'edit', { status: 'error', input: { filePath: b, oldString: 'x', newString: 'y' }, error: 'oldString not found in content', time: { start: 30, end: 31 } }, message),
          ...words(message, `prt_${n}`, 'Done.'), ...finish(message),
        ] })
      },
      permission: () => {
        const message = `msg_${++n}`
        const call = `perm-${n}`
        return fixtureText({
          events: [busy(), assistant(message), tool(call, 'bash', { status: 'running', input: { command: 'mkdir example' }, time: { start: 1 } }, message),
            { type: 'permission.asked', properties: { id: `per_${n}`, sessionID: ROOT, permission: 'bash', patterns: ['mkdir example'],
              metadata: { command: 'mkdir example' }, always: ['*'], tool: { messageID: message, callID: call } } }],
          replied: [
            { type: 'permission.replied', properties: { sessionID: ROOT, requestID: `per_${n}`, reply: 'once' } },
            tool(call, 'bash', { status: 'completed', input: { command: 'mkdir example' }, output: '', title: 'mkdir', metadata: {}, time: { start: 1, end: 2 } }, message),
            ...words(message, `prt_${n}`, 'Created.'), ...finish(message),
          ],
        })
      },
      slow: () => {
        const message = `msg_${++n}`
        const [open, said, closed] = words(message, `prt_${n}`, 'Thinking it over.')
        return fixtureText({ events: [busy(), assistant(message), open, said], later: { delay: 300, events: [closed, ...finish(message)] } })
      },
      // opencode answers an abort with `MessageAbortedError` and `session.idle`.
      interrupt: () => {
        const message = `msg_${++n}`
        return fixtureText({ events: [busy(), assistant(message), running(`sleep-${n}`, message)] })
      },
      // No `silent`: the turn opens on the server's `session.status` busy, and a Stop before it
      // finds no turn to stop (see the 1.x runner's `interrupt`).
      interruptAsking: () => fixtureText({ events: asking(`msg_${++n}`) }),
      watchdog: () => {
        const message = `msg_${++n}`
        return fixtureText({ events: [busy(), assistant(message), running(`hang-${n}`, message)], abort: 'silent' })
      },
      crash: () => {
        const message = `msg_${++n}`
        return fixtureText({ events: [busy(), assistant(message), running(`crash-${n}`, message)], exit: 1 })
      },
      crashAsking: () => fixtureText({ events: asking(`msg_${++n}`), exit: 1 }),
    },
  }
}

const opencode2: ContractDrive = async (contract, t) => {
  const transport = await opencode2Fixture(t)
  const runner = new OpencodeRunnerSwitch(context(contract, transport.cwd, transport.binary, DEFAULT_OPENCODE_CONFIG, { attachmentsRoot: '/attachments' }))
  transport.onClose(() => runner.stop())
  await runner.start()

  // Bus events as OpenCode 2.4 publishes them (opencode2-support.ts).
  let n = 0
  const failed = (id: string, message: string, metadata: Record<string, unknown>) =>
    ({ type: 'session.tool.failed', data: { sessionID: ROOT, assistantMessageID: message, id, error: { message: 'oldString not found in content' }, content: [], metadata, executed: false } })
  const patch = (path: string) => ({ files: [{ file: path, status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b\n' }] })
  const finish = (message: string) => [stepEnded(message, { input: 1, output: 1 }), succeeded()]
  const opening = (message: string) => [started(), step(message)]
  // A command waiting for its permission card.
  const asking = (message: string) => [...opening(message), ...toolCall(`perm-${n}`, 'bash', { command: 'mkdir example' }, message),
    permission(`per_${n}`, 'bash', ['mkdir example'], { command: 'mkdir example' })]
  return {
    runner,
    edits: { succeeded: 'edit-ok', failed: 'edit-failed' },
    scripts: {
      text: () => {
        const message = `msg_${++n}`
        return fixtureText({ events: [...opening(message), ...text('text', message, ['Hello.']), ...finish(message)] })
      },
      tool: () => {
        const message = `msg_${++n}`
        const a = join(transport.cwd, 'a.txt'), b = join(transport.cwd, 'b.txt')
        return fixtureText({ events: [
          ...opening(message),
          ...toolCall('bash-1', 'bash', { command: 'echo hi' }, message), toolSuccess('bash-1', 'hi\n', {}, message),
          ...toolCall('edit-ok', 'edit', { path: a, oldString: 'a', newString: 'b' }, message), toolSuccess('edit-ok', 'Edit applied.', patch(a), message),
          ...toolCall('edit-failed', 'edit', { path: b, oldString: 'x', newString: 'y' }, message), failed('edit-failed', message, patch(b)),
          ...text('text', message, ['Done.']), ...finish(message),
        ] })
      },
      permission: () => {
        const message = `msg_${++n}`
        const call = `perm-${n}`
        return fixtureText({
          events: [...opening(message), ...toolCall(call, 'bash', { command: 'mkdir example' }, message),
            permission(`per_${n}`, 'bash', ['mkdir example'], { command: 'mkdir example' })],
          replied: [
            { type: 'permission.replied', data: { sessionID: ROOT, requestID: `per_${n}`, reply: 'once' } },
            toolSuccess(call, '', {}, message), ...text('text', message, ['Created.']), ...finish(message),
          ],
        })
      },
      slow: () => {
        const message = `msg_${++n}`
        const [open, said, closed] = text('text', message, ['Thinking it over.'])
        return fixtureText({ events: [...opening(message), open, said], later: { delay: 300, events: [closed, ...finish(message)] } })
      },
      // OpenCode answers an interrupt with `session.execution.interrupted`.
      interrupt: () => {
        const message = `msg_${++n}`
        return fixtureText({ events: [...opening(message), ...toolCall(`sleep-${n}`, 'bash', { command: 'sleep 60' }, message)] })
      },
      // No `silent`: the turn opens on the server's `session.execution.started`, and a Stop before
      // it finds no turn to stop (see the 2.x runner's `interrupt`).
      interruptAsking: () => fixtureText({ events: asking(`msg_${++n}`) }),
      watchdog: () => {
        const message = `msg_${++n}`
        return fixtureText({ events: [...opening(message), ...toolCall(`hang-${n}`, 'bash', { command: 'sleep 60' }, message)], interrupt: 'silent' })
      },
      crash: () => {
        const message = `msg_${++n}`
        return fixtureText({ events: [...opening(message), ...toolCall(`crash-${n}`, 'bash', { command: 'sleep 60' }, message)], exit: 1 })
      },
      crashAsking: () => fixtureText({ events: asking(`msg_${++n}`), exit: 1 }),
    },
  }
}

const grok: ContractDrive = async (contract, t) => {
  const cwd = await scratch(t, 'grok')
  const runner = new GrokRunner(context(contract, cwd, await cli(cwd, 'grok-agent.mjs'), DEFAULT_GROK_CONFIG,
    { attachmentsRoot: '/attachments', processEnv: { GROK_HOME: join(cwd, 'home') } }))
  t.after(() => runner.stop())
  await runner.start()

  // ACP updates as Grok Build 1.0.116 sends them (grok-runner.test.ts).
  let n = 0
  const meta = (name: string, kind: string) => ({ 'x.ai/tool': { version: 1, name, kind, namespace: 'grok_build' } })
  const update = (value: Record<string, unknown>) => ({ update: value })
  const say = (words: string) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: words } })
  const command = (id: string, line: string) => update({ sessionUpdate: 'tool_call', toolCallId: id, title: 'run_terminal_command', rawInput: { command: line }, _meta: meta('run_terminal_command', 'execute') })
  const ran = (id: string, out: string) => update({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed',
    rawOutput: { type: 'Bash', output: [...Buffer.from(out)], output_for_prompt: `exit: 0\n${out}` } })
  const edit = (id: string, path: string, status: 'completed' | 'failed') => [
    update({ sessionUpdate: 'tool_call', toolCallId: id, title: 'search_replace', rawInput: { file_path: path, old_string: 'a', new_string: 'b' }, _meta: meta('search_replace', 'edit') }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: id, kind: 'edit', content: [{ type: 'diff', path, oldText: 'a', newText: 'b' }] }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: id, status }),
  ]
  const usage = { inputTokens: 1, outputTokens: 1 }
  const options = [{ optionId: 'allow-once', name: 'Yes', kind: 'allow_once' }, { optionId: 'reject-once', name: 'No', kind: 'reject_once' }]
  const asking = (id: string) => ({ toolCall: { toolCallId: id, kind: 'execute', title: 'run_terminal_command', rawInput: { command: 'mkdir example' }, _meta: meta('run_terminal_command', 'execute') }, options })
  return {
    runner,
    edits: { succeeded: 'edit-ok', failed: 'edit-failed' },
    scripts: {
      text: () => fixtureText({ steps: [say('Hello.')], usage }),
      tool: () => fixtureText({ steps: [
        command('bash-1', 'echo hi'), ran('bash-1', 'hi\n'),
        ...edit('edit-ok', join(cwd, 'a.txt'), 'completed'), ...edit('edit-failed', join(cwd, 'b.txt'), 'failed'),
        say('Done.'),
      ], usage }),
      permission: () => {
        const id = `perm-${++n}`
        return fixtureText({ steps: [command(id, 'mkdir example'), { permission: asking(id) }, ran(id, ''), say('Created.')], usage })
      },
      slow: () => fixtureText({ steps: [say('Thinking'), { wait: 300 }, say(' it over.')], usage }),
      // Grok answers the prompt `cancelled` once asked to stop.
      interrupt: () => fixtureText({ steps: [command(`sleep-${++n}`, 'sleep 60'), { wait: 5000 }], usage }),
      silent: () => fixtureText({ steps: [{ wait: 5000 }], usage }),
      interruptAsking: () => {
        const id = `perm-${++n}`
        return fixtureText({ steps: [command(id, 'mkdir example'), { permission: asking(id) }, { wait: 5000 }], usage })
      },
      watchdog: () => fixtureText({ steps: [command(`hang-${++n}`, 'sleep 60'), { wait: 2000 }], usage, ignoreCancel: true }),
      crash: () => fixtureText({ steps: [command(`crash-${++n}`, 'sleep 60'), { exit: 1 }], usage }),
      crashAsking: () => {
        const id = `crash-${++n}`
        return fixtureText({ steps: [command(id, 'mkdir example'), { prompt: asking(id) }, { wait: 200 }, { exit: 1 }], usage })
      },
    },
  }
}

const copilot: ContractDrive = async (contract, t) => {
  const cwd = await scratch(t, 'copilot')
  const runner = new CopilotRunner(context(contract, cwd, await cli(cwd, 'copilot-agent.mjs'), DEFAULT_COPILOT_CONFIG,
    { processEnv: { COPILOT_HOME: process.env.COPILOT_HOME! } }), { stateDir: join(cwd, 'state') })
  t.after(() => runner.stop())
  await runner.start()

  // ACP updates as GitHub Copilot CLI 1.0.129 sends them (copilot.test.ts).
  let n = 0
  const update = (value: Record<string, unknown>) => ({ update: value })
  const say = (words: string, id = `reply-${++n}`) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: words }, messageId: id })
  const command = (id: string, line: string) => update({ sessionUpdate: 'tool_call', toolCallId: id, title: line, kind: 'execute', status: 'pending', rawInput: { command: line, description: line } })
  const ran = (id: string, out: string) => update({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed',
    rawOutput: { content: `${out}<shellId: 0 completed with exit code 0>`, contents: [{ type: 'shell_exit', shellId: '0', exitCode: 0 }] } })
  const edit = (id: string, path: string, status: 'completed' | 'failed') => [
    update({ sessionUpdate: 'tool_call', toolCallId: id, title: `Editing ${path}`, kind: 'edit', status: 'pending', rawInput: { path, old_str: 'a', new_str: 'b' } }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: id, status, content: [{ type: 'diff', path, oldText: 'a\n', newText: 'b\n' }],
      rawOutput: { content: status === 'completed' ? `File ${path} updated with changes.` : 'No match found for old_str.' } }),
  ]
  const options = [{ optionId: 'allow_once', kind: 'allow_once', name: 'Allow once' }, { optionId: 'reject_once', kind: 'reject_once', name: 'Deny' }]
  const asking = (id: string) => ({ toolCall: { toolCallId: id, title: 'mkdir example', kind: 'execute', status: 'pending', rawInput: { command: 'mkdir example' } }, options })
  const usage = { inputTokens: 1, outputTokens: 1 }
  return {
    runner,
    edits: { succeeded: 'edit-ok', failed: 'edit-failed' },
    scripts: {
      text: () => fixtureText({ steps: [say('Hello.')], usage }),
      tool: () => fixtureText({ steps: [
        command('bash-1', 'echo hi'), ran('bash-1', 'hi\n'),
        ...edit('edit-ok', join(cwd, 'a.txt'), 'completed'), ...edit('edit-failed', join(cwd, 'b.txt'), 'failed'),
        say('Done.'),
      ], usage }),
      permission: () => {
        const id = `perm-${++n}`
        return fixtureText({ steps: [command(id, 'mkdir example'), { permission: asking(id) }, ran(id, ''), say('Created.')], usage })
      },
      slow: () => {
        const id = `reply-${++n}`
        return fixtureText({ steps: [say('Thinking', id), { wait: 300 }, say(' it over.', id)], usage })
      },
      // Copilot answers the prompt `cancelled` once asked to stop.
      interrupt: () => fixtureText({ steps: [command(`sleep-${++n}`, 'sleep 60'), { wait: 5000 }], usage }),
      silent: () => fixtureText({ steps: [{ wait: 5000 }], usage }),
      interruptAsking: () => {
        const id = `perm-${++n}`
        return fixtureText({ steps: [command(id, 'mkdir example'), { permission: asking(id) }, { wait: 5000 }], usage })
      },
      watchdog: () => fixtureText({ steps: [command(`hang-${++n}`, 'sleep 60'), { wait: 2000 }], usage, ignoreCancel: true }),
      crash: () => fixtureText({ steps: [command(`crash-${++n}`, 'sleep 60'), { exit: 1 }], usage }),
      // `prompt` asks without waiting for the answer.
      crashAsking: () => {
        const id = `crash-${++n}`
        return fixtureText({ steps: [command(id, 'mkdir example'), { prompt: asking(id) }, { wait: 200 }, { exit: 1 }], usage })
      },
    },
  }
}

const antigravity: ContractDrive = async (contract, t) => {
  const cwd = await scratch(t, 'antigravity')
  const runner = new AntigravityRunner(context(contract, cwd, await cli(cwd, 'antigravity-agent.mjs'), DEFAULT_ANTIGRAVITY_CONFIG,
    { processEnv: { GEMINI_HOME: join(cwd, 'home') } }))
  t.after(() => runner.stop())
  await runner.start()

  // ACP updates as Antigravity 1.4.3 sends them (antigravity.test.ts).
  let n = 0
  const update = (value: Record<string, unknown>) => ({ update: value })
  const say = (words: string) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: words } })
  const command = (id: string, line: string) => update({ sessionUpdate: 'tool_call', toolCallId: id, title: 'Running run_command', kind: 'execute', rawInput: { CommandLine: line } })
  const ran = (id: string, out: string) => update({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', rawOutput: out })
  const edit = (id: string, path: string, status: 'completed' | 'failed') => [
    update({ sessionUpdate: 'tool_call', toolCallId: id, title: 'Running replace_file_content', rawInput: { TargetFile: path, TargetContent: 'a', ReplacementContent: 'b' },
      content: [{ type: 'diff', path, oldText: 'a', newText: 'b' }] }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: id, status }),
  ]
  const options = [{ optionId: 'once', name: 'Allow once', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }]
  const asking = (id: string) => ({ toolCall: { toolCallId: id, title: 'mkdir example', kind: 'execute', rawInput: { CommandLine: 'mkdir example' } }, options })
  return {
    runner,
    edits: { succeeded: 'edit-ok', failed: 'edit-failed' },
    scripts: {
      text: () => fixtureText({ steps: [say('Hello.')] }),
      tool: () => fixtureText({ steps: [
        command('bash-1', 'echo hi'), ran('bash-1', 'hi\n'),
        ...edit('edit-ok', join(cwd, 'a.txt'), 'completed'), ...edit('edit-failed', join(cwd, 'b.txt'), 'failed'),
        say('Done.'),
      ] }),
      permission: () => {
        const id = `perm-${++n}`
        return fixtureText({ steps: [command(id, 'mkdir example'), { permission: asking(id) }, ran(id, ''), say('Created.')] })
      },
      slow: () => fixtureText({ steps: [say('Thinking'), { wait: 300 }, say(' it over.')] }),
      // Antigravity answers the prompt `cancelled` once asked to stop.
      interrupt: () => fixtureText({ steps: [command(`sleep-${++n}`, 'sleep 60'), { wait: 5000 }] }),
      silent: () => fixtureText({ steps: [{ wait: 5000 }] }),
      interruptAsking: () => {
        const id = `perm-${++n}`
        return fixtureText({ steps: [command(id, 'mkdir example'), { permission: asking(id) }, { wait: 5000 }] })
      },
      watchdog: () => fixtureText({ steps: [command(`hang-${++n}`, 'sleep 60'), { wait: 2000 }], ignoreCancel: true }),
      crash: () => fixtureText({ steps: [command(`crash-${++n}`, 'sleep 60'), { exit: 1 }] }),
      crashAsking: () => {
        const id = `crash-${++n}`
        return fixtureText({ steps: [command(id, 'mkdir example'), { prompt: asking(id) }, { wait: 200 }, { exit: 1 }] })
      },
    },
  }
}

const acp: ContractDrive = async (contract, t) => {
  const cwd = await scratch(t, 'acp')
  // `session/load` reopens the session after the steps that lose the process.
  const file = join(cwd, 'scenario.json')
  await writeFile(file, JSON.stringify({ initialize: { agentCapabilities: { loadSession: true } } }))
  const launch = {
    command: process.execPath, args: [fileURLToPath(new URL('./fixtures/acp-agent.mjs', import.meta.url)), file],
    registryEnv: {}, env: {}, passEnv: [], githubToken: false, secrets: {},
  }
  const runner = new GenericAcpRunner(context(contract, cwd, '', acpConfigSchema.parse({ agent: 'acp-scripted' })), 'Scripted', { resolveLaunch: () => launch, recordStart: () => {} })
  t.after(() => runner.stop())
  await runner.start()

  // Plain ACP v1, with none of the fields the built-in CLIs add to it.
  let n = 0
  const say = (words: string) => ({ update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: words } } })
  const command = (id: string, line: string) => ({ update: { sessionUpdate: 'tool_call', toolCallId: id, title: line, kind: 'execute', status: 'pending', rawInput: { command: line } } })
  const closed = (id: string, status: 'completed' | 'failed', content: unknown[]) => ({ update: { sessionUpdate: 'tool_call_update', toolCallId: id, status, content } })
  const ran = (id: string, out: string) => closed(id, 'completed', [{ type: 'content', content: { type: 'text', text: out } }])
  const edit = (id: string, path: string, status: 'completed' | 'failed') => [
    { update: { sessionUpdate: 'tool_call', toolCallId: id, title: `Edit ${path}`, kind: 'edit', status: 'pending', locations: [{ path }] } },
    closed(id, status, [{ type: 'diff', path, oldText: 'a', newText: 'b' }]),
  ]
  const ask = (id: string, detached = false) => ({ detached, ask: { method: 'session/request_permission', params: {
    toolCall: { toolCallId: id }, options: [{ optionId: 'once', name: 'Allow once', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }],
  } } })
  const asking = (id = `perm-${++n}`) => [command(id, 'mkdir example'), ask(id), ran(id, '')]
  return {
    runner,
    edits: { succeeded: 'edit-ok', failed: 'edit-failed' },
    scripts: {
      text: () => fixtureText({ steps: [say('Hello.')] }),
      tool: () => fixtureText({ steps: [
        command('bash-1', 'echo hi'), ran('bash-1', 'hi\n'),
        ...edit('edit-ok', join(cwd, 'a.txt'), 'completed'), ...edit('edit-failed', join(cwd, 'b.txt'), 'failed'),
        say('Done.'),
      ] }),
      permission: () => fixtureText({ steps: [...asking(), say('Created.')] }),
      slow: () => fixtureText({ steps: [say('Thinking'), { wait: 300 }, say(' it over.')] }),
      interrupt: () => fixtureText({ steps: [command(`sleep-${++n}`, 'sleep 60'), { wait: 5000 }] }),
      interruptLate: () => fixtureText({ steps: [command(`sleep-${++n}`, 'sleep 60'), { wait: 5000 }], cancelAfter: 150 }),
      silent: () => fixtureText({ steps: [{ wait: 5000 }] }),
      interruptAsking: () => fixtureText({ steps: [...asking(), { wait: 5000 }] }),
      watchdog: () => fixtureText({ steps: [command(`hang-${++n}`, 'sleep 60'), { wait: 2000 }], ignoreCancel: true }),
      crash: () => fixtureText({ steps: [command(`crash-${++n}`, 'sleep 60'), { exit: 1 }] }),
      crashAsking: () => {
        const id = `crash-${++n}`
        return fixtureText({ steps: [command(id, 'mkdir example'), ask(id, true), { wait: 200 }, { exit: 1 }] })
      },
    },
  }
}

test('Claude keeps the runner contract', runnerContract('claude', claude))
test('Codex keeps the runner contract', runnerContract('codex', codex))
test('OpenCode 1.x keeps the runner contract', runnerContract('opencode', opencode))
test('OpenCode 2.x keeps the runner contract', runnerContract('opencode2', opencode2))
test('Grok keeps the runner contract', runnerContract('grok', grok))
test('Copilot keeps the runner contract', runnerContract('copilot', copilot))
test('Antigravity keeps the runner contract', runnerContract('antigravity', antigravity))
test('An added agent keeps the runner contract', runnerContract('acp', acp))
