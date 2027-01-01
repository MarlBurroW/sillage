import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, type TestContext } from 'node:test'
import type { PermissionUpdate } from '@anthropic-ai/claude-agent-sdk'
import { DEFAULT_CLAUDE_CONFIG, sillageEventSchema, type ClaudeConfig, type McpServer, type SillageEvent } from '@sillage/protocol'
import { ClaudeRunner } from '../src/agents/claude/runner.js'
import type { RunnerContext } from '../src/agents/types.js'

async function waitFor<T>(read: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const value = await read()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('Fixture did not respond')
}

const server: McpServer = {
  id: 'registry', name: 'registry', enabled: true, projectId: null,
  transport: { type: 'stdio', command: 'node', args: ['server.mjs'], env: {} },
  createdAt: 0, updatedAt: 0,
}

async function setup(
  t: TestContext,
  initial: McpServer[] = [],
  resumeSessionId: string | null = null,
  idleEvents: unknown[] = [],
  overrides: Partial<ClaudeConfig> = {},
  hostEnv: Record<string, string> = {},
) {
  const cwd = await mkdtemp(join(tmpdir(), 'sillage-claude-live-'))
  const traceFile = join(cwd, 'trace.jsonl')
  const events: SillageEvent[] = []
  let servers = initial
  const config: ClaudeConfig = { ...DEFAULT_CLAUDE_CONFIG, permissionMode: 'manual', ...overrides }
  const ctx: RunnerContext = {
    conversationId: 'test', cwd, config, resumeSessionId, attachmentsRoot: cwd,
    binary: fileURLToPath(new URL('./fixtures/claude-agent.mjs', import.meta.url)),
    processEnv: { ...hostEnv, CLAUDE_FIXTURE_TRACE: traceFile, CLAUDE_FIXTURE_IDLE_EVENTS: JSON.stringify(idleEvents) },
    projectOverview: () => null, maskedInstructionRoots: () => [], memoryDir: () => null,
    resolveMcpServers: () => ({ servers, failures: [] }), skillRoots: () => [],
    emit: (event) => events.push(event), setStatus: () => {}, setAgentSessionId: () => {},
    updateConfig: () => {},
  }
  const runner = new ClaudeRunner(ctx)
  t.after(async () => { await runner.stop(); await rm(cwd, { recursive: true, force: true }) })
  await runner.start()
  const trace = async (): Promise<Record<string, any>[]> => (await readFile(traceFile, 'utf8').catch(() => ''))
    .trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
  await waitFor(async () => (await trace()).find((message) => message.request?.subtype === 'mcp_status'))
  return { runner, config, events, trace, setServers: (next: McpServer[]) => { servers = next } }
}

test('stopping an idle Claude session lets the SDK wait for its process before installation', async (t) => {
  const f = await setup(t, [], null, [], {}, { CLAUDE_FIXTURE_SLOW_EXIT: '1' })
  const pid = (await f.trace()).find((entry) => entry.type === 'pid')?.pid
  assert.ok(Number.isInteger(pid) && pid > 0)
  await f.runner.stop()
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
})

for (const resume of [null, '00000000-0000-4000-8000-000000000001']) {
  test(`removing a launch MCP requires restart before any live mutation (resume=${Boolean(resume)})`, async (t) => {
    const f = await setup(t, [server], resume)
    f.setServers([])
    assert.equal(await f.runner.applyConfig({ ...f.config, model: 'sonnet' }), false)
    assert.deepEqual(f.runner.appliedConfig, f.config)
    assert.equal((await f.trace()).some((message) => ['set_model', 'mcp_set_servers'].includes(message.request?.subtype)), false)
  })
}

test('MCP additions, updates and removal of a dynamically added server stay live', async (t) => {
  const f = await setup(t)
  f.setServers([server])
  assert.equal(await f.runner.applyConfig(f.config), true)
  f.setServers([{ ...server, transport: { ...server.transport, args: ['changed.mjs'] } } as McpServer])
  assert.equal(await f.runner.applyConfig(f.config), true)
  f.setServers([])
  assert.equal(await f.runner.applyConfig(f.config), true)
  const mutations = (await f.trace()).filter((message) => message.request?.subtype === 'mcp_set_servers')
  assert.equal(mutations.length, 3)
  assert.deepEqual(mutations.at(-1)?.request.servers, {})
})

test('toggling prompt suggestions waits for a restart: the SDK reads them only at launch', async (t) => {
  const f = await setup(t)
  assert.equal(f.config.promptSuggestions, false)
  assert.equal(await f.runner.applyConfig({ ...f.config, promptSuggestions: true }), false)
  assert.deepEqual(f.runner.appliedConfig, f.config)
})

test('the web search model reaches the CLI as an environment variable, only when set', async (t) => {
  const unset = await setup(t)
  assert.equal((await unset.trace()).find((message) => message.type === 'launch')?.webSearchModel, undefined)
  const set = await setup(t, [], null, [], { webSearchModel: 'haiku' })
  assert.equal((await set.trace()).find((message) => message.type === 'launch')?.webSearchModel, 'haiku')
  // The conversation's choice wins over a variable the daemon inherited.
  const hosted = await setup(t, [], null, [], { webSearchModel: 'inherit' }, { CLAUDE_CODE_WEB_SEARCH_MODEL: 'opus' })
  assert.equal((await hosted.trace()).find((message) => message.type === 'launch')?.webSearchModel, 'inherit')
})

test('changing the web search model waits for a restart: the CLI reads the variable only at launch', async (t) => {
  const f = await setup(t)
  assert.equal(await f.runner.applyConfig({ ...f.config, webSearchModel: 'haiku' }), false)
  assert.deepEqual(f.runner.appliedConfig, f.config)
  const set = await setup(t, [], null, [], { webSearchModel: 'haiku' })
  assert.equal(await set.runner.applyConfig({ ...set.config, webSearchModel: '' }), false)
  assert.equal(await set.runner.applyConfig({ ...set.config, model: 'sonnet' }), true)
})

test('a rejected flag update propagates and does not claim the config was applied', async (t) => {
  const f = await setup(t)
  await assert.rejects(f.runner.applyConfig({ ...f.config, outputStyle: 'fixture-reject' }), /Invalid flag settings/)
  assert.deepEqual(f.runner.appliedConfig, f.config)
})

const updates: PermissionUpdate[] = [
  { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'mkdir:*' }], behavior: 'allow', destination: 'localSettings' },
  { type: 'addDirectories', directories: ['/example'], destination: 'userSettings' },
]

for (const scenario of [
  { name: 'native suggestions', suggestions: updates, scope: 'session' as const, session: true },
  { name: 'once leaves rules unchanged', suggestions: updates, scope: 'once' as const, session: true },
  { name: 'no suggestions', suggestions: [], scope: 'once' as const, session: false },
  { name: 'suppressed suggestions', suggestions: updates, suppressAlwaysAllowRule: true, scope: 'once' as const, session: false },
  { name: 'mode switches need the composer', suggestions: [...updates, { type: 'setMode', mode: 'acceptEdits', destination: 'session' }], scope: 'once' as const, session: false },
]) {
  test(`permission options match native capability: ${scenario.name}`, async (t) => {
    const f = await setup(t)
    await f.runner.send(JSON.stringify(scenario), [], [], [])
    const request = await waitFor(async () => f.events.find((event) => event.type === 'permission.requested'))
    assert.equal(request.type, 'permission.requested')
    if (request.type !== 'permission.requested') return
    assert.equal(request.title, 'Create example directory')
    assert.equal(request.suggestions.some((option) => option.scope === 'session'), scenario.session)
    assert.equal(request.suggestions.some((option) => option.scope === 'always'), false)
    f.runner.resolvePermission(request.requestId, { decision: 'allowed', scope: scenario.scope, decidedBy: 'user' })
    const reply = await waitFor(async () => (await f.trace()).find((message) => message.type === 'control_response'))
    assert.equal(reply.response.response.behavior, 'allow')
    assert.deepEqual(reply.response.response.updatedPermissions,
      scenario.scope === 'session' ? updates.map((update) => ({ ...update, destination: 'session' })) : undefined)
  })
}

test('a permission the session mode did not lift carries the CLI\'s reason, without terminal colours', async (t) => {
  const f = await setup(t)
  // A bypass session still asks for Claude's dangerous rm (2.1.341): without its reason the card
  // looked like a bug (card:344).
  await f.runner.send(JSON.stringify({ suggestions: [], decisionReason: '\u001b[33mrm target starts with $D\u001b[39m: if it were empty this would remove /robot ' }), [], [], [])
  const request = await waitFor(async () => f.events.find((event) => event.type === 'permission.requested'))
  assert.equal(request.type === 'permission.requested' && request.reason, 'rm target starts with $D: if it were empty this would remove /robot')
  sillageEventSchema.parse(request)
  f.runner.resolvePermission(request.type === 'permission.requested' ? request.requestId : '', { decision: 'denied', scope: 'once', decidedBy: 'user' })
})

test('a permission without a reason carries none', async (t) => {
  const f = await setup(t)
  await f.runner.send(JSON.stringify({ suggestions: [] }), [], [], [])
  const request = await waitFor(async () => f.events.find((event) => event.type === 'permission.requested'))
  assert.equal(request.type === 'permission.requested' && 'reason' in request, false)
  f.runner.resolvePermission(request.type === 'permission.requested' ? request.requestId : '', { decision: 'denied', scope: 'once', decidedBy: 'user' })
})

test('idle compaction keeps its native trigger without opening a turn', async (t) => {
  const f = await setup(t, [], null, [
    { type: 'system', subtype: 'status', status: 'compacting', uuid: 'status', session_id: 'session' },
    { type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'idle', pre_tokens: 240000 }, uuid: 'compact', session_id: 'session' },
  ])
  const compacted = await waitFor(async () => f.events.find((event) => event.type === 'context.compacted'))
  assert.deepEqual(compacted, { type: 'context.compacted', trigger: 'idle', preTokens: 240000, postTokens: null })
  sillageEventSchema.parse(compacted)
  assert.equal(f.events.filter((event) => event.type === 'turn.started').length, 0)
})

test('background shell output is read through get_task_output, and a refusal reads as none', async (t) => {
  const f = await setup(t)
  assert.deepEqual(await f.runner.readBackgroundTaskOutput('b1'), { output: 'tick 1\ntick 2\n', totalBytes: 9000, truncated: true })
  assert.equal(await f.runner.readBackgroundTaskOutput('not-a-shell'), null)
  const reads = (await f.trace()).filter((message) => message.request?.subtype === 'get_task_output')
  assert.deepEqual(reads.map((message) => message.request.task_id), ['b1', 'not-a-shell'])
})

test('a side question goes through side_question with its history, and journals nothing', async (t) => {
  const f = await setup(t)
  const before = f.events.length
  const answer = await f.runner.askSideQuestion('Where are you?', {
    history: [{ question: 'Before?', answer: 'Yes.' }], signal: new AbortController().signal,
  })
  assert.equal(answer, 'answer to Where are you? after 1')
  const asked = (await f.trace()).filter((message) => message.request?.subtype === 'side_question')
  assert.deepEqual(asked.map((message) => message.request.history), [[{ question: 'Before?', response: 'Yes.' }]])
  // `control_request_progress` is the CLI's bookkeeping, not thread content.
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.deepEqual(f.events.slice(before).filter((event) => /^(message|turn|thinking|tool|usage|agent)\./.test(event.type)), [])
})

const refusal = { type: 'system', subtype: 'model_refusal_fallback', trigger: 'refusal', direction: 'retry', scope: 'session', original_model: 'claude-opus-5-6', fallback_model: 'claude-opus-5', request_id: null, api_refusal_category: 'bio', content: '', uuid: 'r', session_id: 's' }

test('a refusal fallback survives other settings and ends when a model is set', async (t) => {
  const f = await setup(t, [], null, [refusal])
  const fallbacks = () => f.events.flatMap((event) => event.type === 'model.fallback' ? [event.fallback] : [])
  const setModels = async () => (await f.trace()).filter((message) => message.request?.subtype === 'set_model').length
  await waitFor(async () => fallbacks()[0] ?? undefined)
  assert.deepEqual(fallbacks(), [{ from: 'claude-opus-5-6', to: 'claude-opus-5', category: 'bio', until: 'session' }])

  // Setting a model, even the same one, would send the session back to the one that refused.
  const low: ClaudeConfig = { ...f.config, effort: 'low' }
  assert.equal(await f.runner.applyConfig(low), true)
  assert.equal(await setModels(), 0)
  assert.equal(fallbacks().length, 1)

  await f.runner.leaveModelFallback()
  assert.equal(await setModels(), 1)
  assert.equal(fallbacks().at(-1), null)
  // Nothing left to leave.
  await f.runner.leaveModelFallback()
  assert.equal(await setModels(), 1)
})

test('keeping the fallback model saves it and ends the fallback', async (t) => {
  const f = await setup(t, [], null, [refusal])
  const fallbacks = () => f.events.flatMap((event) => event.type === 'model.fallback' ? [event.fallback] : [])
  await waitFor(async () => fallbacks()[0] ?? undefined)
  assert.equal(await f.runner.applyConfig({ ...f.config, model: 'claude-opus-5' }), true)
  assert.equal((await f.trace()).findLast((message) => message.request?.subtype === 'set_model')?.request.model, 'claude-opus-5')
  assert.equal(fallbacks().at(-1), null)
})
