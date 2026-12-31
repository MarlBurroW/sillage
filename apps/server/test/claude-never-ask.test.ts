import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { test, type TestContext } from 'node:test'
import { DEFAULT_CLAUDE_CONFIG, sillageEventSchema, type AgentConfig, type ClaudeConfig, type ConversationStatus, type SillageEvent } from '@sillage/protocol'
import { ClaudeRunner } from '../src/agents/claude/runner.js'
import type { RunnerContext } from '../src/agents/types.js'
import { sdkMessage } from './claude-stream.js'

const REASON = 'Dangerous rm operation on possibly-empty variable path: $B/*.log'
const COMMAND = { command: 'rm -f $B/*.log' }
/** As Claude Code 2.1.355 sends it, down to the fields the SDK passes without declaring them. */
const RM = { decisionReason: `\u001b[1m${REASON}\u001b[0m`, decisionReasonType: 'safetyCheck', suppressAlwaysAllowRule: true }

type Ask = (tool: string, input: object, options: object) => Promise<{ behavior: string; updatedPermissions?: unknown }>

function session(t: TestContext, { on = true, mode = 'bypassPermissions', ...overrides }: { on?: boolean; mode?: ClaudeConfig['permissionMode'] } & Partial<RunnerContext> = {}) {
  const events: SillageEvent[] = []
  const statuses: ConversationStatus[] = []
  const state = { on, stored: { ...DEFAULT_CLAUDE_CONFIG, permissionMode: mode } as AgentConfig }
  const runner = new ClaudeRunner({
    conversationId: 'test', cwd: tmpdir(), config: state.stored, resumeSessionId: null, attachmentsRoot: tmpdir(), binary: 'unused',
    projectOverview: () => null, maskedInstructionRoots: () => [], memoryDir: () => null,
    resolveMcpServers: () => ({ servers: [], failures: [] }), skillRoots: () => [],
    emit: (event) => events.push(sillageEventSchema.parse(event)), setStatus: (status) => statuses.push(status), setAgentSessionId: () => {},
    updateConfig: (config) => { state.stored = config }, storedConfig: () => state.stored, neverAskInBypass: () => state.on,
    ...overrides,
  })
  t.after(() => runner.stop())
  const handle = (runner as unknown as { handleToolRequest: Ask }).handleToolRequest
  const ask = (options: object = RM, tool = 'Bash', input: object = COMMAND) => handle(tool, input, { signal: new AbortController().signal, toolUseID: 'tool', requestId: 'request', ...options })
  const count = (type: SillageEvent['type']) => events.filter((event) => event.type === type).length
  /** Asks, and checks the person is asked: a card, and no answer given for them. */
  const shown = (options?: object, tool?: string, input?: object, type: SillageEvent['type'] = 'permission.requested') => {
    const before = count(type)
    const notices = count('agent.notice')
    void ask(options, tool, input)
    assert.equal(count(type), before + 1, 'the request is shown')
    assert.equal(count('agent.notice'), notices, 'nothing was accepted')
    assert.equal(statuses.at(-1), 'awaiting_input')
  }
  const status = (permissionMode: string) => runner.stream.translate(sdkMessage({ type: 'system', subtype: 'status', status: null, permissionMode }))
  return { runner, events, statuses, state, ask, shown, status, count }
}

test('off, the default, a request in bypass is shown', (t) => {
  session(t, { on: false }).shown()
  // Runners without an owner's setting (probes) ask too.
  session(t, { neverAskInBypass: undefined }).shown()
})

test('a request offers the setting only where it would have accepted it', (t) => {
  const offers = (s: ReturnType<typeof session>, options?: object) => {
    s.shown(options)
    const asked = s.events.findLast((event) => event.type === 'permission.requested')
    return asked?.type === 'permission.requested' ? asked.neverAskOffer : null
  }
  const s = session(t, { on: false })
  assert.equal(offers(s), true)
  assert.equal(offers(s, { ...RM, matchedAskRule: { source: 'userSettings', toolName: 'Bash', ruleContent: 'rm:*' } }), undefined)
  assert.equal(offers(s, { decisionReasonType: 'hook' }), undefined)
  assert.equal(offers(s, { ...RM, requiresUserInteraction: true }), undefined)
  s.status('plan')
  assert.equal(offers(s), undefined)
  assert.equal(offers(session(t, { on: false, mode: 'manual' })), undefined)
  assert.equal(offers(session(t, { neverAskInBypass: undefined })), undefined)
})

test('on, a request in bypass is accepted for that call only, with a line giving the reason', async (t) => {
  const s = session(t)
  assert.deepEqual(await s.ask({ ...RM, suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] }), { behavior: 'allow' })
  assert.equal(s.count('permission.requested'), 0)
  assert.deepEqual(s.statuses, [], 'the conversation never awaited anyone')
  assert.deepEqual(s.events, [{
    type: 'agent.notice', code: 'claude_permission_auto_accepted', level: 'info',
    message: `Accepted automatically: ${REASON}`, details: { tool: 'Bash', reason: REASON },
  }])
  // Each request stands alone, one without a reason included.
  assert.deepEqual(await s.ask({}), { behavior: 'allow' })
  assert.equal(s.count('agent.notice'), 2)
})

for (const mode of ['manual', 'auto', 'acceptEdits', 'plan', 'dontAsk'] as const) {
  test(`on, a request in ${mode} is still shown`, (t) => session(t, { mode }).shown())
}

test('on, questions and plans are still shown', (t) => {
  const s = session(t)
  s.shown({ requiresUserInteraction: true }, 'AskUserQuestion', { questions: [{ question: 'Which?', header: 'Which', multiSelect: false, options: [{ label: 'a', description: '' }, { label: 'b', description: '' }] }] }, 'question.requested')
  s.shown({}, 'ExitPlanMode', { plan: 'Do it.' }, 'plan.review_requested')
})

test('on, requests the person set up or that only a person may answer are still shown', (t) => {
  const s = session(t)
  s.shown({ decisionReasonType: 'rule' })
  s.shown({ decisionReasonType: 'hook', decisionReason: 'hook says ask' })
  s.shown({ decisionReasonType: 'classifier' })
  s.shown({ ...RM, matchedAskRule: { source: 'userSettings', toolName: 'Bash', ruleContent: 'rm:*' } })
  s.shown({ ...RM, requiresUserInteraction: true })
})

test('the setting is read at each request', async (t) => {
  const s = session(t, { on: false })
  s.shown()
  s.state.on = true
  assert.equal((await s.ask()).behavior, 'allow')
  s.state.on = false
  s.shown()
})

test('a session leaving bypass asks again, before the restart that applies it', async (t) => {
  const s = session(t)
  assert.equal((await s.ask()).behavior, 'allow')
  // Changed in the composer mid-turn: the CLI keeps bypass until the turn ends.
  s.state.stored = { ...DEFAULT_CLAUDE_CONFIG, permissionMode: 'manual' }
  s.shown()
  s.state.stored = { ...DEFAULT_CLAUDE_CONFIG, permissionMode: 'bypassPermissions' }
  assert.equal((await s.ask()).behavior, 'allow')
})

test('plan mode entered by the agent asks, until the CLI is back in bypass', async (t) => {
  const s = session(t)
  s.status('plan')
  s.shown()
  s.status('bypassPermissions')
  assert.equal((await s.ask()).behavior, 'allow')
})

test('a plan approved into another mode asks from then on', async (t) => {
  const s = session(t)
  void s.ask({}, 'ExitPlanMode', { plan: 'Do it.' })
  const review = s.events.find((event) => event.type === 'plan.review_requested')
  assert.ok(review?.type === 'plan.review_requested')
  s.runner.reviewPlan(review.requestId, { decision: 'approved', followUpMode: 'acceptEdits', decidedBy: 'user' })
  s.shown()
})

test('a rule of the conversation decides first: a guided review keeps its refusals', async (t) => {
  const s = session(t, { autoPermission: () => ({ decision: 'denied', scope: 'once', decidedBy: 'review' }) })
  assert.equal((await s.ask()).behavior, 'deny')
  assert.equal(s.count('agent.notice'), 0)
})

test('external approvals never turn human-only Claude requests into grants or waiting cards', async (t) => {
  let allowed = false
  const s = session(t, { autoPermission: () => ({ decision: allowed ? 'allowed' : 'denied', scope: 'once', decidedBy: 'external' }) })
  assert.equal((await s.ask()).behavior, 'deny')
  allowed = true
  assert.equal((await s.ask()).behavior, 'allow')
  for (const options of [{ requiresUserInteraction: true }, { decisionReasonType: 'hook' },
    { matchedAskRule: { source: 'userSettings' } }, { signal: AbortSignal.abort() }]) {
    assert.equal((await s.ask(options)).behavior, 'deny')
  }
  assert.equal(s.count('permission.requested'), 0)
  assert.ok(!s.statuses.includes('awaiting_input'))
})
