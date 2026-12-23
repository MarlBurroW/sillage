import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import { DEFAULT_CLAUDE_CONFIG, type ConversationStatus, type SillageEvent } from '@sillage/protocol'
import { ClaudeRunner } from '../src/agents/claude/runner.js'
import { PendingInteractions } from '../src/agents/interactions.js'
import type { RunnerContext } from '../src/agents/types.js'
import { sdkMessage } from './claude-stream.js'

const allow = { decision: 'allowed' as const, scope: 'once' as const, decidedBy: 'me' }

function pending(turnOpen: boolean) {
  const turn = { open: turnOpen }
  const statuses: ConversationStatus[] = []
  const interactions = new PendingInteractions({
    emit: () => {}, setStatus: (status: ConversationStatus) => { statuses.push(status) },
  } as unknown as RunnerContext, () => turn.open)
  const ask = () => interactions.requestPermission({ toolName: 'Bash', input: {} }, () => {})
  return { turn, statuses, interactions, ask }
}

test('an answer given with no turn open leaves the conversation idle', () => {
  const f = pending(false)
  const [first, second] = [f.ask(), f.ask()]
  f.interactions.resolvePermission(first, allow)
  f.interactions.resolvePermission(second, allow)
  assert.deepEqual(f.statuses, ['awaiting_input', 'awaiting_input', 'awaiting_input', 'idle'])
})

test('an answer given during the turn resumes it', () => {
  const f = pending(true)
  f.interactions.resolvePermission(f.ask(), allow)
  assert.deepEqual(f.statuses, ['awaiting_input', 'running'])
})

test('a request the CLI withdraws stops the wait, and one nobody waited on changes nothing', () => {
  const f = pending(false)
  assert.equal(f.interactions.withdraw(f.ask()), true)
  assert.deepEqual(f.statuses, ['awaiting_input', 'idle'])
  const aside = f.interactions.requestQuestion([], () => {}, false)
  f.interactions.withdraw(aside)
  assert.equal(f.interactions.withdraw('unknown'), false)
  assert.deepEqual(f.statuses, ['awaiting_input', 'idle'])
})

// 23 Dec 2026: a workflow's sub-agent asked for a command 17 min after the main turn ended. The
// answer marked the conversation running, so every later message was queued and none could steer.
test('Claude: a background sub-agent’s permission answered after the turn leaves the conversation idle', async (t) => {
  const events: SillageEvent[] = []
  const statuses: ConversationStatus[] = []
  const runner = new ClaudeRunner({
    conversationId: 'test', cwd: tmpdir(), config: DEFAULT_CLAUDE_CONFIG, resumeSessionId: null, attachmentsRoot: tmpdir(), binary: 'unused',
    projectOverview: () => null, maskedInstructionRoots: () => [], memoryDir: () => null,
    resolveMcpServers: () => ({ servers: [], failures: [] }), skillRoots: () => [],
    emit: (event) => events.push(event), setStatus: (status) => statuses.push(status), setAgentSessionId: () => {}, updateConfig: () => {},
  })
  t.after(() => runner.stop())
  runner.stream.openTurn()
  runner.stream.translate(sdkMessage({ type: 'result', subtype: 'success', is_error: false, result: 'Hi.', num_turns: 1, total_cost_usd: 0, permission_denials: [], usage: {}, modelUsage: {} }))
  assert.equal(statuses.at(-1), 'idle')

  const canUseTool = (runner as unknown as { handleToolRequest: (tool: string, input: object, options: { signal: AbortSignal }) => Promise<{ behavior: string }> }).handleToolRequest
  const asked = () => events.flatMap((event) => (event.type === 'permission.requested' ? [event.requestId] : [])).at(-1)!
  const answered = canUseTool('Bash', { command: 'make' }, { signal: new AbortController().signal })
  assert.equal(statuses.at(-1), 'awaiting_input')
  assert.equal(runner.resolvePermission(asked(), allow), true)
  assert.equal((await answered).behavior, 'allow')
  assert.equal(statuses.at(-1), 'idle')

  // The sub-agent is stopped while it asks.
  const stopped = new AbortController()
  const refused = canUseTool('Bash', { command: 'make' }, { signal: stopped.signal })
  stopped.abort()
  assert.equal((await refused).behavior, 'deny')
  assert.equal(statuses.at(-1), 'idle')
})
