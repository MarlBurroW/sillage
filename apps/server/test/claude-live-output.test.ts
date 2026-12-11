import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import { DEFAULT_CLAUDE_CONFIG, type BackgroundTaskOutput, type SillageEvent } from '@sillage/protocol'
import { freshOutput, readDelay } from '../src/agents/claude/live-output.js'
import { ClaudeRunner } from '../src/agents/claude/runner.js'
import type { RunnerContext } from '../src/agents/types.js'

/**
 * `get_task_output` as Claude Code 2.1.341 answers it: the last 8192 bytes of the output file,
 * decoded as UTF-8 by the same decoder (a cut character reads as replacement characters).
 */
function cliRead(file: Buffer): BackgroundTaskOutput {
  const tail = file.subarray(Math.max(0, file.length - 8192))
  return { output: tail.toString('utf8'), totalBytes: file.length, truncated: tail.length < file.length }
}

/** Reads after each write, as the runner does, and returns what the card shows. */
function follow(writes: Buffer[]): string {
  let file = Buffer.alloc(0)
  let shown = 0
  let card = ''
  for (const write of writes) {
    file = Buffer.concat([file, write])
    const fresh = freshOutput(shown, cliRead(file))
    if (!fresh) continue
    shown = fresh.shown
    card += fresh.chunk
  }
  return card
}

test('each read forwards only what the command wrote since the last one', () => {
  const first = freshOutput(0, { output: 'line 1 é\nline 2 é\n', totalBytes: 20, truncated: false })
  assert.deepEqual(first, { chunk: 'line 1 é\nline 2 é\n', shown: 20 })
  assert.equal(freshOutput(20, { output: 'line 1 é\nline 2 é\n', totalBytes: 20, truncated: false }), null)
  assert.deepEqual(freshOutput(20, { output: 'line 1 é\nline 2 é\nline 3 é\n', totalBytes: 30, truncated: false }), { chunk: 'line 3 é\n', shown: 30 })
  // The CLI reads an ended task's file as empty.
  assert.equal(freshOutput(30, { output: '', totalBytes: 0, truncated: false }), null)
})

test('a character split between two writes waits for its last byte', () => {
  const card = follow([Buffer.from('début '), Buffer.from([0xc3]), Buffer.from([0xa9]), Buffer.from('té\n')])
  assert.equal(card, 'début été\n')
  // The held byte is not counted as shown.
  assert.deepEqual(freshOutput(0, cliRead(Buffer.from([0x61, 0xe2, 0x82]))), { chunk: 'a', shown: 1 })
})

test('small writes of any characters, split at any byte, arrive whole and once', () => {
  const pieces = ['ok\n', 'é', '€', '😀', 'progress ', '\r', '中文\n']
  let seed = 42
  const random = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31
    return seed % n
  }
  for (let run = 0; run < 50; run++) {
    const full = Buffer.from(Array.from({ length: 400 }, () => pieces[random(pieces.length)]).join(''))
    const writes: Buffer[] = []
    for (let at = 0; at < full.length;) {
      const size = 1 + random(64)
      writes.push(full.subarray(at, at + size))
      at += size
    }
    assert.equal(follow(writes), full.toString('utf8'))
  }
})

test('more than the window between two reads marks the hole and starts at a whole line', () => {
  const lines = Array.from({ length: 3000 }, (_, index) => `${index + 1}`).join('\n') + '\n'
  const card = follow([Buffer.from('start\n'), Buffer.from(lines)])
  assert.ok(card.startsWith('start\n…\n'))
  const after = card.slice('start\n…\n'.length)
  // A whole line, and the whole end.
  assert.match(after, /^\d+\n/)
  assert.ok(lines.endsWith(after))
  assert.ok(Buffer.byteLength(after) <= 8192)
})

test('a window that starts inside a character skips its orphan bytes', () => {
  // 100 + 2 × 5000 + 1 bytes: the window opens on the second byte of an é.
  const file = Buffer.from('a'.repeat(100) + 'é'.repeat(5000) + '\n')
  const read = cliRead(file)
  assert.ok(read.output.startsWith('�'))
  const fresh = freshOutput(0, read)
  assert.ok(fresh)
  assert.equal(fresh.shown, file.length)
  assert.equal(fresh.chunk, `…\n${'é'.repeat(4095)}\n`)
  // Later reads keep counting from the right place.
  const longer = Buffer.concat([file, Buffer.from('fin\n')])
  assert.deepEqual(freshOutput(fresh.shown, cliRead(longer)), { chunk: 'fin\n', shown: longer.length })
})

test('output that is not UTF-8 may lose a few characters live, and later output lines up again', () => {
  const first = freshOutput(0, cliRead(Buffer.from('start\n')))
  assert.deepEqual(first, { chunk: 'start\n', shown: 6 })
  // A Latin-1 é is one byte read as a three-byte replacement character: counted back from the end,
  // it hides the two characters before it.
  const file = Buffer.concat([Buffer.from('start\n'), Buffer.from('caf\xe9 ok\n', 'latin1')])
  const fresh = freshOutput(6, cliRead(file))
  assert.deepEqual(fresh, { chunk: 'f\uFFFD ok\n', shown: file.length })
  const next = Buffer.concat([file, Buffer.from('next\n')])
  assert.deepEqual(freshOutput(file.length, cliRead(next)), { chunk: 'next\n', shown: next.length })
})

test('long commands are read less often', () => {
  assert.equal(readDelay(0), 1_000)
  assert.equal(readDelay(90_000), 2_000)
  assert.equal(readDelay(600_000), 5_000)
})

function runner(reads: Map<string, BackgroundTaskOutput[]>) {
  const events: SillageEvent[] = []
  const asked: string[] = []
  const ctx: RunnerContext = {
    conversationId: 'test', cwd: tmpdir(), config: DEFAULT_CLAUDE_CONFIG, resumeSessionId: null, attachmentsRoot: tmpdir(), binary: 'unused',
    projectOverview: () => null, maskedInstructionRoots: () => [], memoryDir: () => null,
    resolveMcpServers: () => ({ servers: [], failures: [] }), skillRoots: () => [],
    emit: (event) => events.push(event), setStatus: () => {}, setAgentSessionId: () => {},
    updateConfig: () => {}, openPermissionRequest: () => 'permission', closePermissionRequest: () => {},
  }
  const instance = new ClaudeRunner(ctx)
  // The control request the CLI answers; each call takes the next prepared read.
  ;(instance as unknown as { session: unknown }).session = {
    getTaskOutput: async (taskId: string) => {
      asked.push(taskId)
      const read = reads.get(taskId)?.shift()
      if (!read) throw new Error('no shell or Monitor task with that task_id in this session')
      return { output: read.output, total_bytes: read.totalBytes, truncated: read.truncated }
    },
  }
  const translate = (message: Record<string, unknown>) =>
    (instance as unknown as { translate(message: unknown): void }).translate({ uuid: 'u', session_id: 's', ...message })
  return { instance, events, asked, translate }
}

const settle = () => new Promise((resolve) => setImmediate(resolve))

/** Frames copied from a probe of Claude Code 2.1.341 (fake API, one line a second), trimmed. */
const bashCall = {
  type: 'assistant', parent_tool_use_id: null,
  message: { id: 'msg_1', content: [{ type: 'tool_use', id: 'toolu_probe', name: 'Bash', input: { command: 'for i in 1 2 3; do echo "ligne $i é"; sleep 1; done' } }] },
}
const shellStarted = {
  type: 'system', subtype: 'task_started', task_id: 'bumzmtswg', run_id: '0mxjmnbpf-5abec4a1', tool_use_id: 'toolu_probe',
  description: 'probe command', is_backgrounded: false, task_type: 'local_bash',
}

test('a foreground command fills its card while it runs, and nothing follows its result', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = runner(new Map([['bumzmtswg', [
    { output: 'ligne 1 é\nligne 2 é\n', totalBytes: 22, truncated: false },
    { output: 'ligne 1 é\nligne 2 é\n', totalBytes: 22, truncated: false },
    { output: 'ligne 1 é\nligne 2 é\nligne 3 é\n', totalBytes: 33, truncated: false },
    { output: 'ligne 1 é\nligne 2 é\nligne 3 é\n', totalBytes: 33, truncated: false },
  ]]]))
  f.translate(bashCall)
  f.translate(shellStarted)
  await settle()
  t.mock.timers.tick(1000)
  await settle()
  t.mock.timers.tick(1000)
  await settle()
  const deltas = () => f.events.filter((event) => event.type === 'tool.output_delta')
  assert.deepEqual(deltas(), [
    { type: 'tool.output_delta', toolCallId: 'toolu_probe', chunk: 'ligne 1 é\nligne 2 é\n' },
    { type: 'tool.output_delta', toolCallId: 'toolu_probe', chunk: 'ligne 3 é\n' },
  ])

  // A read in flight when the result arrives emits nothing, and no read follows.
  t.mock.timers.tick(1000)
  f.translate({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_probe', content: 'ligne 1 é\nligne 2 é\nligne 3 é', is_error: false }] } })
  await settle()
  t.mock.timers.tick(5000)
  await settle()
  assert.equal(deltas().length, 2)
  assert.equal(f.asked.length, 4)
  const last = f.events.at(-1)
  assert.equal(last?.type, 'tool.completed')
})

test('the end of the task, a move to the background or a stop ends the reading', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const endings: [string, (f: ReturnType<typeof runner>) => unknown][] = [
    ['notification', (f) => f.translate({ type: 'system', subtype: 'task_notification', task_id: 'bumzmtswg', tool_use_id: 'toolu_probe', status: 'completed', output_file: '', summary: 'probe command' })],
    ['background', (f) => f.translate({ type: 'system', subtype: 'task_updated', task_id: 'bumzmtswg', patch: { is_backgrounded: true } })],
    ['stop', (f) => f.instance.stop()],
  ]
  for (const [name, end] of endings) {
    const f = runner(new Map([['bumzmtswg', Array.from({ length: 10 }, () => ({ output: 'x\n', totalBytes: 2, truncated: false }))]]))
    f.translate(bashCall)
    f.translate(shellStarted)
    await settle()
    await end(f)
    t.mock.timers.tick(5000)
    await settle()
    assert.equal(f.asked.length, 1, name)
  }
})

test('background commands and refused reads are not followed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = runner(new Map())
  f.translate({ ...shellStarted, task_id: 'bg', is_backgrounded: true })
  // A CLI that predates `is_backgrounded` cannot say the call waits.
  f.translate({ ...shellStarted, task_id: 'old', is_backgrounded: undefined })
  await settle()
  assert.deepEqual(f.asked, [])
  // Refused: the CLI does not know the task. Reading stops there.
  f.translate(shellStarted)
  await settle()
  t.mock.timers.tick(5000)
  await settle()
  assert.deepEqual(f.asked, ['bumzmtswg'])
})
