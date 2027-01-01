import assert from 'node:assert/strict'
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import {
  DEFAULT_GROK_CONFIG,
  sillageEventSchema,
  type ConversationStatus,
  type McpServer,
  type SillageEvent,
} from '@sillage/protocol'
import { GrokRunner } from '../src/agents/grok/runner.js'
import { parseSessionUsage, usageSince } from '../src/agents/grok/session-usage.js'
import type { RunnerContext } from '../src/agents/types.js'

async function runnerFixture(t: TestContext, overrides: Partial<RunnerContext> = {}) {
  const cwd = await mkdtemp(join(tmpdir(), 'sillage-grok-test-'))
  const binary = join(cwd, 'grok.mjs')
  await copyFile(new URL('./fixtures/grok-agent.mjs', import.meta.url), binary)
  await chmod(binary, 0o700)

  const events: SillageEvent[] = []
  const raw: unknown[] = []
  const statuses: ConversationStatus[] = []
  const ctx: RunnerContext = {
    conversationId: 'test', cwd, binary, attachmentsRoot: '/attachments',
    config: DEFAULT_GROK_CONFIG, resumeSessionId: null,
    projectOverview: () => null, maskedInstructionRoots: () => [], memoryDir: () => null,
    resolveMcpServers: () => ({ servers: [], failures: [] }), skillRoots: () => [],
    emit: (event, native) => { events.push(event); raw.push(native) },
    setStatus: (status) => { statuses.push(status) }, setAgentSessionId: () => {},
    updateConfig: () => {},
    ...overrides,
  }
  const runner = new GrokRunner(ctx)
  t.after(async () => {
    await runner.stop()
    await rm(cwd, { recursive: true, force: true })
  })
  await runner.start()

  const count = (type: SillageEvent['type']) => events.filter((event) => event.type === type).length
  const lines = async (file: string) =>
    (await readFile(join(cwd, file), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
  return {
    cwd, ctx, events, raw, statuses, runner, count,
    rpc: () => lines('rpc.jsonl') as Promise<{ method?: string; params?: any; answer?: { method: string; result: any } }[]>,
    launch: async () => JSON.parse(await readFile(join(cwd, 'launch.json'), 'utf8')) as { args: string[]; env: Record<string, string> },
    play: (scenario: Record<string, unknown>) => runner.send(`fixture:${JSON.stringify(scenario)}`, [], []),
    turn: async (scenario: Record<string, unknown>) => {
      const before = count('turn.completed')
      await runner.send(`fixture:${JSON.stringify(scenario)}`, [], [])
      await until(() => count('turn.completed') > before, 'turn.completed')
    },
  }
}

async function until(check: () => boolean, label = 'condition'): Promise<void> {
  const deadline = Date.now() + 5_000
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Délai dépassé : ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

const update = (value: Record<string, unknown>, meta?: Record<string, unknown>) => ({ update: value, ...(meta ? { meta } : {}) })
const tool = (name: string, kind: string) => ({ 'x.ai/tool': { version: 1, name, kind, namespace: 'grok_build' } })

test('Grok finishes closing its native history before stop resolves', async (t) => {
  const f = await runnerFixture(t, { processEnv: { FIXTURE_EXIT_MARKER: '1' } })
  assert.equal(f.runner.requiresConfirmedExit, true)
  await f.runner.stop()
  assert.equal(await readFile(join(f.cwd, 'stopped'), 'utf8'), 'ok')
})

test('un tour : réflexion, texte, outils normalisés, sortie en flux, édition, consommation', async (t) => {
  const f = await runnerFixture(t)
  await f.turn({
    steps: [
      update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Hm' } }),
      update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'm' } }),
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Je ' } }),
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'lis.' } }),
      update({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'read_file', rawInput: { target_file: `${f.cwd}/a.txt` }, _meta: tool('read_file', 'read') }, { totalTokens: 500 }),
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: '1→a\n' } }] }),
      update({ sessionUpdate: 'tool_call', toolCallId: 'c2', title: 'run_terminal_command', rawInput: { command: 'echo hi', description: 'Say hi' }, _meta: tool('run_terminal_command', 'execute') }),
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'c2', status: 'in_progress', rawOutput: { type: 'Bash', output: [...Buffer.from('hi\n')] } }),
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'c2', status: 'in_progress', rawOutput: { type: 'Bash', output: [...Buffer.from('hi\nthere\n')] } }),
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'c2', status: 'completed', rawOutput: { type: 'Bash', output: [...Buffer.from('hi\nthere\n')], output_for_prompt: 'exit: 0\nhi\nthere\n' } }),
      update({ sessionUpdate: 'tool_call', toolCallId: 'c3', title: 'search_replace', rawInput: { file_path: `${f.cwd}/a.txt`, old_string: 'a', new_string: 'b' }, _meta: tool('search_replace', 'edit') }),
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'c3', kind: 'edit', rawInput: { variant: 'SearchReplace', file_path: `${f.cwd}/a.txt`, old_string: 'a', new_string: 'b', replace_all: false },
        content: [{ type: 'diff', path: `${f.cwd}/a.txt`, oldText: 'a', newText: 'b' }] }),
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'c3', status: 'completed' }),
      update({ sessionUpdate: 'tool_call', toolCallId: 'c4', title: 'use_tool', rawInput: { tool_name: 'sillage__read_card', tool_input: { number: 3 } }, _meta: tool('use_tool', 'use_tool') }),
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'c4', status: 'completed', rawOutput: { type: 'MCP', output: { OkayOutput: 'card' } } }),
      update({ sessionUpdate: 'plan', entries: [{ content: 'Lire', priority: 'medium', status: 'completed' }, { content: 'Écrire', priority: 'medium', status: 'pending' }] }),
      update({ sessionUpdate: 'session_info_update', title: 'Lire et écrire' }),
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Fini.' } }),
    ],
    usage: { inputTokens: 1000, outputTokens: 50, cachedReadTokens: 800, costUsdTicks: 330_000_000 },
  })

  assert.deepEqual(f.events.filter((event) => event.type === 'thinking.delta').map((event) => event.text), ['Hm', 'm'])
  const messages = f.events.filter((event) => event.type === 'message.completed').filter((event) => event.role === 'assistant')
  assert.deepEqual(messages.map((event) => event.blocks), [
    [{ type: 'thinking', text: 'Hmm' }], [{ type: 'text', text: 'Je lis.' }], [{ type: 'text', text: 'Fini.' }],
  ])

  const started = f.events.filter((event) => event.type === 'tool.started')
  assert.deepEqual(started.map((event) => event.name), ['Read', 'Bash', 'Edit', 'sillage/read_card'])
  assert.deepEqual(started[0]!.input, { file_path: `${f.cwd}/a.txt` })
  assert.deepEqual(started[3]!.input, { number: 3 })
  assert.deepEqual(f.events.find((event) => event.type === 'tool.input_updated'),
    { type: 'tool.input_updated', toolCallId: 'c3', name: 'Edit', presentation: {}, input: { file_path: `${f.cwd}/a.txt`, old_string: 'a', new_string: 'b', replace_all: false } })
  assert.deepEqual(f.events.filter((event) => event.type === 'tool.output_delta').map((event) => event.chunk), ['hi\n', 'there\n'])
  const completed = f.events.filter((event) => event.type === 'tool.completed')
  assert.deepEqual(completed.map((event) => [event.toolCallId, event.output, event.isError]), [
    ['c1', '1→a\n', false],
    ['c2', 'hi\nthere\n', false],
    ['c3', '', false],
    // Model-facing text stored under Grok's Rust enum variant.
    ['c4', 'card', false],
  ])
  assert.deepEqual(f.events.find((event) => event.type === 'file.edited'), { type: 'file.edited', toolCallId: 'c3', path: 'a.txt', action: 'modified' })
  // `diff` blocks accompany completions so `describeEdit` can recover excerpts.
  const editClose = completed.find((event) => event.toolCallId === 'c3')!
  assert.deepEqual((f.raw[f.events.indexOf(editClose)] as { diffs: unknown }).diffs, [{ path: `${f.cwd}/a.txt`, oldText: 'a', newText: 'b' }])

  assert.deepEqual(f.events.find((event) => event.type === 'plan.updated'),
    { type: 'plan.updated', items: [{ text: 'Lire', status: 'completed' }, { text: 'Écrire', status: 'pending' }] })
  assert.deepEqual(f.events.find((event) => event.type === 'usage.updated')?.context, { usedTokens: 500, maxTokens: 1000, ratio: 0.5 })
  assert.equal(await f.runner.suggestedTitle(), 'Lire et écrire')

  const done = f.events.find((event) => event.type === 'turn.completed')
  assert.ok(done && done.type === 'turn.completed')
  assert.equal(done.stopReason, 'completed')
  assert.equal(done.inputTokens, 200, 'le cache est retiré des tokens d’entrée')
  assert.equal(done.cacheReadTokens, 800)
  assert.ok(Math.abs(done.costUsd - 0.033) < 1e-9)
  assert.deepEqual(f.statuses.slice(-2), ['running', 'idle'])
  for (const event of f.events) sillageEventSchema.parse(event)
})

test('lancement : isolation, MCP, modèle et effort posés à la création, commandes', async (t) => {
  const declared: McpServer = { id: 'a', name: 'declared', enabled: true, projectId: null, createdAt: 0, updatedAt: 0,
    transport: { type: 'stdio', command: 'node', args: ['server.mjs'], env: { KEY: 'v' } } }
  const remote: McpServer = { id: 'b', name: 'remote', enabled: true, projectId: null, createdAt: 0, updatedAt: 0,
    transport: { type: 'http', url: 'https://example.com/mcp', headers: { Authorization: 'Bearer x' } } }
  const f = await runnerFixture(t, {
    config: { ...DEFAULT_GROK_CONFIG, model: 'grok-fast', reasoningEffort: 'low', webSearch: false, additionalDirectories: ['/extra'] },
    resolveMcpServers: () => ({ servers: [declared, remote], failures: [{ name: 'secretless', error: 'Missing secret: X' }] }),
    skillRoots: () => ['/lib/global'], memoryDir: () => '/memory',
  })

  const launch = await f.launch()
  assert.deepEqual(launch.args, ['--disable-web-search', 'agent', '--no-leader', '--plugin-dir', '/lib/global', 'stdio'])
  assert.equal(launch.env.GROK_CLAUDE_MCPS_ENABLED, '0', 'les serveurs MCP de Claude ne sont pas relus')
  assert.equal(launch.env.GROK_CLAUDE_RULES_ENABLED, '0')
  assert.equal(launch.env.GROK_DISABLE_AUTOUPDATER, '1')
  assert.equal(launch.env.GROK_DISABLE_EXPERIMENTS, '1', 'no remote experiment changes the channel or the default model')
  assert.equal(launch.env.GROK_TELEMETRY_TRACE_UPLOAD, 'false')
  assert.equal(launch.env.GROK_FOLDER_TRUST, '0')

  const rpc = await f.rpc()
  const created = rpc.find((entry) => entry.method === 'session/new')!
  assert.deepEqual(created.params.mcpServers, [
    { name: 'declared', command: 'node', args: ['server.mjs'], env: [{ name: 'KEY', value: 'v' }] },
    { type: 'http', name: 'remote', url: 'https://example.com/mcp', headers: [{ name: 'Authorization', value: 'Bearer x' }] },
  ])
  assert.deepEqual(created.params._meta, { yoloMode: false, autoMode: false, reasoningEffort: 'low', modelId: 'grok-fast' })
  // Model and effort accompany creation; nothing needs resending afterward.
  assert.equal(rpc.filter((entry) => entry.method === 'session/set_config_option').length, 0)

  assert.deepEqual(f.events.find((event) => event.type === 'session.started'),
    { type: 'session.started', agent: 'grok', agentSessionId: 'ses_fixture', model: 'grok-fast', cwd: f.cwd, tools: [] })
  await until(() => f.count('commands.updated') > 0 && f.count('mcp.updated') > 1)
  assert.deepEqual(f.events.filter((event) => event.type === 'mcp.updated').at(-1)?.servers, [
    { name: 'secretless', state: 'failed', tools: [], error: 'Missing secret: X', external: false },
    { name: 'declared', state: 'connected', tools: [], error: null, external: false },
  ])
})

test('reprise par session/resume, mode « tout autoriser » et consignes du dépôt masquées', async (t) => {
  const f = await runnerFixture(t, {
    config: { ...DEFAULT_GROK_CONFIG, permissionMode: 'bypassPermissions' }, resumeSessionId: 'ses_old',
    maskedInstructionRoots: () => ['/repo'], projectOverview: () => 'OVERVIEW',
  })
  const rpc = await f.rpc()
  const resumed = rpc.find((entry) => entry.method === 'session/resume')!
  assert.equal(resumed.params.sessionId, 'ses_old')
  assert.equal(resumed.params._meta.yoloMode, true)
  assert.deepEqual(resumed.params._meta.agentProfile, { name: 'sillage', description: 'Sillage session', agentsMd: false })
  assert.equal(resumed.params.additionalDirectories, undefined, 'session/resume refuse les répertoires supplémentaires')
  assert.equal(resumed.params._meta.rules, undefined, 'le prompt système enregistré avec la session vaut à la reprise')
  assert.ok(!rpc.some((entry) => entry.method === 'session/new'))
})

test('permission : la décision devient l’option de Grok du même genre', async (t) => {
  const f = await runnerFixture(t)
  const options = [
    { optionId: 'allow-edits-session', name: 'Yes, allow all edits during this session', kind: 'allow_always' },
    { optionId: 'allow-once', name: 'Yes', kind: 'allow_once' },
    { optionId: 'reject-once', name: 'No', kind: 'reject_once' },
  ]
  const toolCall = { toolCallId: 'c1', kind: 'edit', title: 'Edit `a.txt`', rawInput: { variant: 'SearchReplace', file_path: 'a.txt', old_string: 'a', new_string: 'b' }, _meta: tool('search_replace', 'edit') }
  await f.play({ steps: [{ permission: { toolCall, options } }, { permission: { toolCall, options } }, { permission: { toolCall, options } }] })

  const decisions = [
    { decision: 'allowed' as const, scope: 'once' as const },
    { decision: 'allowed' as const, scope: 'session' as const },
    { decision: 'denied' as const, scope: 'once' as const },
  ]
  for (const [index, decision] of decisions.entries()) {
    await until(() => f.events.filter((event) => event.type === 'permission.requested').length > index, 'permission')
    const request = f.events.filter((event) => event.type === 'permission.requested')[index]!
    assert.ok(request.type === 'permission.requested')
    assert.equal(request.toolName, 'Edit')
    assert.equal(request.title, 'Edit `a.txt`')
    // The card offers Grok's own choices, the session one included because Grok lists it.
    assert.deepEqual(request.suggestions.map((option) => [option.id, option.scope, option.behavior]), [
      ['allow-edits-session', 'session', 'allow'], ['allow-once', 'once', 'allow'], ['reject-once', 'once', 'deny'],
    ])
    assert.ok(f.runner.resolvePermission(request.requestId, { ...decision, decidedBy: 'me' }))
  }
  await until(() => f.count('turn.completed') > 0)
  const answers = (await f.rpc()).filter((entry) => entry.answer).map((entry) => entry.answer!.result.outcome)
  assert.deepEqual(answers, [
    { outcome: 'selected', optionId: 'allow-once' },
    { outcome: 'selected', optionId: 'allow-edits-session' },
    { outcome: 'selected', optionId: 'reject-once' },
  ])
})

test('"for the session" stays in the session: Grok, which would keep it for the project, is told once', async (t) => {
  // As Grok 1.0.116 sends them, `always-allow` included, which it saves for every later conversation.
  const lasting = [
    { optionId: 'always-allow', name: "Yes, and don't ask again for bash commands", kind: 'allow_always' },
    { optionId: 'allow-once', name: 'Yes, proceed', kind: 'allow_once' },
    { optionId: 'reject-once', name: 'No, and tell Grok what to do differently', kind: 'reject_once' },
    { optionId: 'reject-always', name: "No, and don't ask again for this command", kind: 'reject_always' },
  ]
  let said = 0
  const run = (command: string, options = lasting, native = 'run_terminal_command') => ({ permission: { options, toolCall: { toolCallId: command, kind: 'execute', title: `Execute \`${command}\``, _meta: tool(native, 'execute'),
    rawInput: { variant: 'Bash', command, description: `Said another way each time (${said += 1})`, is_background: false } } } })
  const mcp = (name: string, title: string) => ({ permission: { options: lasting, toolCall: { toolCallId: title, kind: 'other', title: name, _meta: tool('use_tool', 'use_tool'), rawInput: { variant: 'UseTool', tool_name: name, tool_input: { title } } } } })
  /** The same request, with what Grok adds to it when it wants a person whatever was answered before. */
  const wanted = (step: Step, _meta: Record<string, unknown>) => ({ permission: { ...step.permission, _meta } })
  type Step = { permission: ReturnType<typeof run>['permission'] | ReturnType<typeof mcp>['permission'] }

  /** Plays the requests one by one; what the user is asked is answered with the next of `decisions`. */
  const play = async (f: Awaited<ReturnType<typeof runnerFixture>>, steps: Step[], decisions: { decision: 'allowed' | 'denied'; scope: 'once' | 'session' | 'always' }[]) => {
    const before = { asked: f.count('permission.requested'), turns: f.count('turn.completed') }
    await f.play({ steps })
    for (const [index, decision] of decisions.entries()) {
      await until(() => f.count('permission.requested') > before.asked + index, `permission ${index}`)
      const request = f.events.filter((event) => event.type === 'permission.requested')[before.asked + index]!
      assert.ok(request.type === 'permission.requested' && f.runner.resolvePermission(request.requestId, { ...decision, decidedBy: 'me' }))
    }
    await until(() => f.count('turn.completed') > before.turns, 'turn.completed')
    assert.equal(f.count('permission.requested'), before.asked + decisions.length, 'asked no more than that')
    return (await f.rpc()).flatMap((entry) => entry.answer ? [entry.answer.result.outcome.optionId] : []).slice(-steps.length)
  }
  const once = { decision: 'allowed', scope: 'once' } as const, session = { decision: 'allowed', scope: 'session' } as const, no = { decision: 'denied', scope: 'once' } as const

  const f = await runnerFixture(t)
  assert.deepEqual(await play(f, [run('make build'), run('make build')], [once, session]), ['allow-once', 'allow-once'], 'once is not remembered')
  assert.deepEqual(await play(f, [run('make build'), run('make build')], []), ['allow-once', 'allow-once'], 'the same command is not asked again')
  // Grok would run them on the strength of the first words.
  assert.deepEqual(await play(f, [run('make build prod'), run('make')], [no, no]), ['reject-once', 'reject-once'])
  // An MCP tool, whatever its arguments, and that one only.
  assert.deepEqual(await play(f, [mcp('notes__rename', 'x'), mcp('notes__rename', 'y'), mcp('notes__wipe', 'x'), mcp('drafts__rename', 'x')], [{ decision: 'allowed', scope: 'always' }, no, no]),
    ['allow-once', 'allow-once', 'reject-once', 'reject-once'])
  const kept = f.events.filter((event) => event.type === 'permission.resolved').at(-3)
  assert.equal(kept?.type === 'permission.resolved' && kept.scope, 'session', 'the journal does not promise more than that')
  // A watch is a command too.
  assert.deepEqual(await play(f, [run('make watch', lasting, 'monitor'), run('make watch', lasting, 'monitor'), run('make watch prod', lasting, 'monitor')], [session, no]), ['allow-once', 'allow-once', 'reject-once'])
  // Without a lasting option, Grok wants this very call to be read.
  assert.deepEqual(await play(f, [run('make build', lasting.slice(1))], [no]), ['reject-once'])
  // Nor is a person's answer given again where a hook asks for one, or before a protected file, though the option is there.
  const hook = { hookAsk: { hookName: 'global/ask:pre_tool_use[0].hooks[0]', reason: 'production freeze' }, personAnswers: true }
  const guarded = { kind: 'git_hooks', description: 'Note: This edit contains changes to Git hooks' }
  assert.deepEqual(await play(f, [wanted(run('make build'), hook), run('make build')], [no]), ['reject-once', 'allow-once'])
  assert.deepEqual(await play(f, [wanted(run('cp a .git/hooks/x'), guarded), wanted(run('cp a .git/hooks/x'), guarded), run('cp a .git/hooks/x')], [session, no, no]), ['allow-once', 'reject-once', 'reject-once'], 'nor remembered')
  const cards = f.events.flatMap((event) => event.type === 'permission.requested' ? [event] : []).slice(-3)
  assert.deepEqual(cards.map(({ suggestions, reason }) => [suggestions.some(({ scope, behavior }) => behavior === 'allow' && scope !== 'once'), reason]),
    [[false, guarded.description], [false, guarded.description], [true, undefined]], 'the card offers what holds, and says why it is there')
  // Without `allow-once`, Grok is not told to keep it either, and the next request is shown again.
  const forGood = lasting.filter(({ kind }) => kind !== 'allow_once')
  assert.deepEqual(await play(f, [run('make all', forGood), run('make all', forGood)], [session, no]), [undefined, 'reject-once'])

  assert.deepEqual(await play(await runnerFixture(t), [run('make build'), mcp('notes__rename', 'x')], [no, no]), ['reject-once', 'reject-once'], 'another conversation asks')
})

test('interruption : session/cancel, tour clos en « interrupted », demande en attente expirée', async (t) => {
  const f = await runnerFixture(t)
  await f.play({ steps: [{ update: { sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'run_terminal_command', rawInput: { command: 'sleep 9' }, _meta: tool('run_terminal_command', 'execute') } }, { wait: 3000 }] })
  await until(() => f.count('tool.started') > 0)
  await f.runner.interrupt()
  await until(() => f.count('turn.completed') > 0)
  assert.ok((await f.rpc()).some((entry) => entry.method === 'session/cancel'))
  const done = f.events.find((event) => event.type === 'turn.completed')
  assert.equal(done?.type === 'turn.completed' && done.stopReason, 'interrupted')
  assert.deepEqual(f.events.find((event) => event.type === 'tool.completed'),
    { type: 'tool.completed', toolCallId: 'c1', output: 'Tool execution aborted', isError: true, durationMs: (f.events.find((event) => event.type === 'tool.completed') as { durationMs: number }).durationMs })
})

test('modèle, effort et mode de permission se changent à chaud ; les outils web demandent une relance', async (t) => {
  const f = await runnerFixture(t)
  assert.equal(await f.runner.applyConfig({ ...DEFAULT_GROK_CONFIG, model: 'grok-fast', reasoningEffort: 'low' }), true)
  assert.equal(await f.runner.applyConfig({ ...DEFAULT_GROK_CONFIG, model: 'grok-fast', reasoningEffort: 'low', permissionMode: 'bypassPermissions' }), true)
  assert.equal(await f.runner.applyConfig({ ...DEFAULT_GROK_CONFIG, model: 'grok-fast', reasoningEffort: 'low', permissionMode: 'plan' }), true)
  const rpc = await f.rpc()
  assert.deepEqual(rpc.filter((entry) => entry.method === 'session/set_config_option').map((entry) => [entry.params.configId, entry.params.value]),
    [['model', 'grok-fast'], ['reasoning_effort', 'low']])
  assert.deepEqual(rpc.filter((entry) => entry.method === '_x.ai/yolo_mode_changed').map((entry) => entry.params),
    [{ yolo_mode: true, auto_mode: false }, { yolo_mode: false, auto_mode: false }])
  assert.deepEqual(rpc.filter((entry) => entry.method === 'session/set_mode').map((entry) => entry.params.modeId), ['plan'])
  assert.equal(await f.runner.applyConfig({ ...DEFAULT_GROK_CONFIG, webSearch: false }), false)
  assert.equal(await f.runner.applyConfig({ ...DEFAULT_GROK_CONFIG, account: 'autre' }), false, 'le compte est le home du process')
})

test('le texte de projet part en règles à la création de la session, pas dans les messages', async (t) => {
  const f = await runnerFixture(t, { projectOverview: () => 'OVERVIEW' })
  await f.turn({ steps: [] })
  const rpc = await f.rpc()
  assert.equal(rpc.find((entry) => entry.method === 'session/new')!.params._meta.rules, 'OVERVIEW')
  const prompt = rpc.find((entry) => entry.method === 'session/prompt')!.params.prompt
  assert.ok(!prompt.some((block: { text?: string }) => block.text === 'OVERVIEW'))
})

test('question de l’agent : réponses rendues par intitulé de question', async (t) => {
  const f = await runnerFixture(t)
  await f.play({ steps: [{ request: { method: '_x.ai/ask_user_question', params: { toolCallId: 'c1', mode: 'default', questions: [
    { question: 'Chats ou chiens ?', options: [{ label: 'Chats', description: 'Les chats' }, { label: 'Chiens', description: 'Les chiens' }], multiSelect: null },
  ] } } }] })
  await until(() => f.count('question.requested') > 0)
  const asked = f.events.find((event) => event.type === 'question.requested')!
  assert.ok(asked.type === 'question.requested')
  assert.deepEqual(asked.questions[0], {
    id: 'Chats ou chiens ?', header: '', question: 'Chats ou chiens ?', multiSelect: false, allowOther: true, secret: false,
    options: [{ label: 'Chats', description: 'Les chats', preview: null }, { label: 'Chiens', description: 'Les chiens', preview: null }],
  })
  assert.ok(f.runner.answerQuestion(asked.requestId, { status: 'answered', answers: { 'Chats ou chiens ?': ['Chats'] }, decidedBy: 'me' }))
  await until(() => f.count('turn.completed') > 0)
  const answer = (await f.rpc()).find((entry) => entry.answer)!.answer!
  assert.deepEqual(answer.result, { outcome: 'accepted', answers: { 'Chats ou chiens ?': ['Chats'] } })
})

test('plan soumis : validé avec la suite « laisser décider », le mode suit', async (t) => {
  const updates: unknown[] = []
  const f = await runnerFixture(t, { config: { ...DEFAULT_GROK_CONFIG, permissionMode: 'plan' }, updateConfig: (config) => updates.push(config) })
  assert.deepEqual((await f.rpc()).filter((entry) => entry.method === 'session/set_mode').map((entry) => entry.params.modeId), ['plan'])
  await f.play({ steps: [{ request: { method: '_x.ai/exit_plan_mode', params: { toolCallId: 'c1', planContent: '# Plan\n1. Faire' } } },
    { update: { sessionUpdate: 'current_mode_update', currentModeId: 'default' } }] })
  await until(() => f.count('plan.review_requested') > 0)
  const review = f.events.find((event) => event.type === 'plan.review_requested')!
  assert.ok(review.type === 'plan.review_requested')
  assert.equal(review.plan, '# Plan\n1. Faire')
  assert.deepEqual(review.followUpOptions.map((option) => option.id), ['default', 'auto'])
  assert.ok(f.runner.reviewPlan(review.requestId, { decision: 'approved', followUpMode: 'auto', decidedBy: 'me' }))
  await until(() => f.count('turn.completed') > 0)
  const rpc = await f.rpc()
  assert.deepEqual(rpc.find((entry) => entry.answer)!.answer!.result, { outcome: 'approved' })
  assert.deepEqual(rpc.filter((entry) => entry.method === '_x.ai/yolo_mode_changed').map((entry) => entry.params), [{ yolo_mode: false, auto_mode: true }])
  assert.equal((f.runner.appliedConfig as typeof DEFAULT_GROK_CONFIG).permissionMode, 'auto')
  assert.equal((updates.at(-1) as typeof DEFAULT_GROK_CONFIG).permissionMode, 'auto')
})

test('steer par _x.ai/interject, compaction par _x.ai/compact_conversation', async (t) => {
  const f = await runnerFixture(t)
  assert.equal(await f.runner.steer('Hors tour', []), false, 'sans tour en cours, rien à infléchir')
  await f.play({ steps: [{ wait: 300 }] })
  assert.equal(await f.runner.steer('Aussi ceci', []), true)
  await until(() => f.count('turn.completed') > 0)
  const rpc = await f.rpc()
  assert.deepEqual(rpc.find((entry) => entry.method === '_x.ai/interject')!.params, { sessionId: 'ses_fixture', text: 'Aussi ceci' })

  assert.equal(await f.runner.compact(), true)
  await until(() => f.count('context.compacted') > 0)
  assert.deepEqual(f.events.find((event) => event.type === 'context.compacted'),
    { type: 'context.compacted', trigger: 'manual', preTokens: 900, postTokens: 300 })
  assert.equal(f.count('context.compaction_started'), 1)
})


test('ACP title, location, late MCP identity and pre-completion output survive independent updates', async (t) => {
  const f = await runnerFixture(t)
  await f.turn({ steps: [
    update({ sessionUpdate: 'tool_call', toolCallId: 'late', title: 'use_tool', rawInput: {}, _meta: tool('use_tool', 'use_tool') }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'late', title: 'Read the project card', rawInput: { tool_name: 'sillage__read_card', tool_input: { number: 3 } } }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'late', locations: [{ path: 'src/a.ts', line: 3 }], rawOutput: { type: 'MCP', output: { OkayOutput: 'Card body' } } }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'late', status: 'completed' }),
    update({ sessionUpdate: 'tool_call', toolCallId: 'text', title: 'Reading source', rawInput: {} }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'text', name: 'read_file', title: 'Read the entry point', rawInput: { target_file: 'src/main.ts' }, content: [{ type: 'content', content: { type: 'text', text: 'Source content' } }] }),
    // Null fields say nothing new: the input, title and content above stand.
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'text', title: null, rawInput: null, rawOutput: null, content: null }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'text', status: 'completed' }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'text', status: 'completed' }),
  ] })
  assert.equal(f.events.filter(event => event.type === 'tool.started').length, 2, 'A repeated completion must not recreate the tool')
  const updates = f.events.filter(event => event.type === 'tool.input_updated')
  const last = updates.filter(event => event.toolCallId === 'late').at(-1)!
  assert.equal(last.name, 'sillage/read_card')
  assert.deepEqual(last.input, { number: 3 })
  assert.deepEqual(last.presentation, { title: 'Read the project card', paths: ['src/a.ts'] })
  assert.deepEqual(updates.filter(event => event.toolCallId === 'text').map(event => [event.name, event.input]), [['Read', { file_path: 'src/main.ts' }]])
  assert.deepEqual(f.events.filter(event => event.type === 'tool.completed').map(event => event.output), ['Card body', 'Source content'])
  for (const event of f.events) sillageEventSchema.parse(event)
})

const turnCompleted = (sessionId: string, promptId: string) => ({
  notify: '_x.ai/session_notification',
  params: { sessionId, update: { sessionUpdate: 'turn_completed', prompt_id: promptId, stop_reason: 'end_turn', usage: {} } },
})
const consumed = (events: SillageEvent[]) =>
  events.filter((event): event is Extract<SillageEvent, { type: 'usage.consumed' }> => event.type === 'usage.consumed')

test('usage: an incomplete prompt, the background sub-agent and the wake-up turn are all counted from the session totals', async (t) => {
  const f = await runnerFixture(t)
  // As probed on 1.0.62: the prompt answers without its cost while the sub-agent runs; the
  // sub-agent then completes under its own session, and Grok wakes the main session up.
  await f.turn({
    usage: { inputTokens: 30_917, cachedReadTokens: 29_312, outputTokens: 134, usageIsIncomplete: true },
    spent: { inputTokens: 30_917, cachedReadTokens: 29_312, outputTokens: 134, costUsdTicks: 125_942_800 },
    later: [
      { wait: 20 },
      { consume: { inputTokens: 21_579, outputTokens: 40, costUsdTicks: 86_230_800 } },
      turnCompleted('ses_child', '01a21ea6-0b6a'),
      { wait: 20 },
      { consume: { inputTokens: 15_839, cachedReadTokens: 15_104, outputTokens: 168, costUsdTicks: 103_339_600 } },
      turnCompleted('ses_fixture', 'subagent-completed-01a21ea6'),
    ],
  })
  const done = f.events.find((event) => event.type === 'turn.completed')
  assert.ok(done && done.type === 'turn.completed')
  assert.ok(Math.abs(done.costUsd - 0.01259428) < 1e-9, 'the prompt costs what the totals say, not 0')
  assert.equal(done.inputTokens, 30_917 - 29_312)
  // The sub-agent ran between turns; the wake-up is a turn of its own (card #137).
  await until(() => f.count('turn.completed') === 2, 'wake-up turn')
  const [child] = consumed(f.events)
  assert.equal(consumed(f.events).length, 1)
  assert.deepEqual({ ...child!, costUsd: Math.round(child!.costUsd * 1e10) }, {
    type: 'usage.consumed', model: null, costUsd: 86_230_800, inputTokens: 21_579, outputTokens: 40, cacheReadTokens: 0, cacheCreationTokens: 0,
  })
  const wake = f.events.filter((event) => event.type === 'turn.completed')[1]
  assert.ok(wake && wake.type === 'turn.completed')
  assert.equal(wake.inputTokens, 15_839 - 15_104)
  assert.equal(wake.cacheReadTokens, 15_104)
  const total = done.costUsd + child!.costUsd + wake!.costUsd
  assert.ok(Math.abs(total - 0.0315513200) < 1e-9, 'the journal adds up to the session total')
  for (const event of f.events) sillageEventSchema.parse(event)
})

test('usage: a sub-agent finishing during a prompt belongs to that prompt, counted once', async (t) => {
  const f = await runnerFixture(t)
  await f.turn({
    steps: [
      { consume: { inputTokens: 10_748, outputTokens: 19, costUsdTicks: 64_457_200 } },
      turnCompleted('ses_child', 'child-prompt'),
      { wait: 30 },
    ],
    usage: { inputTokens: 30_907, outputTokens: 120, costUsdTicks: 126_140_000 },
  })
  const done = f.events.find((event) => event.type === 'turn.completed')
  assert.ok(done && done.type === 'turn.completed')
  assert.ok(Math.abs(done.costUsd - 0.01905972) < 1e-9)
  assert.equal(done.inputTokens, 41_655)
  // A later wake-up with nothing new consumed records nothing.
  await f.play({ steps: [], usage: {} })
  await until(() => f.count('turn.completed') === 2)
  assert.equal(consumed(f.events).length, 0)
})

test('usage: without session totals, the prompt response remains the source', async (t) => {
  const f = await runnerFixture(t, { processEnv: { FIXTURE_NO_SESSION_USAGE: '1' } })
  await f.turn({
    usage: { inputTokens: 1000, cachedReadTokens: 800, outputTokens: 50, costUsdTicks: 330_000_000 },
    later: [{ consume: { inputTokens: 500, costUsdTicks: 1_000_000 } }, turnCompleted('ses_child', 'child')],
  })
  const done = f.events.find((event) => event.type === 'turn.completed')
  assert.ok(done && done.type === 'turn.completed')
  assert.ok(Math.abs(done.costUsd - 0.033) < 1e-9)
  assert.equal(done.inputTokens, 200)
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(consumed(f.events).length, 0)
})

test('usage: totals read at start make a resumed process count from its own baseline', () => {
  const before = { inputTokens: 100, cachedReadTokens: 50, cacheCreationTokens: 0, outputTokens: 10, costUsdTicks: 1000 }
  assert.deepEqual(usageSince(before, { ...before, inputTokens: 160, costUsdTicks: 1600 }),
    { inputTokens: 60, cachedReadTokens: 0, cacheCreationTokens: 0, outputTokens: 0, costUsdTicks: 600 })
  // Counters going backwards: another process, whose totals are all new.
  const restarted = { inputTokens: 20, cachedReadTokens: 0, cacheCreationTokens: 0, outputTokens: 2, costUsdTicks: 90 }
  assert.deepEqual(usageSince(before, restarted), restarted)
  assert.equal(parseSessionUsage({}), null)
  assert.deepEqual(parseSessionUsage({ usage: { inputTokens: 0, outputTokens: 0, numTurns: 0 } }),
    { inputTokens: 0, cachedReadTokens: 0, cacheCreationTokens: 0, outputTokens: 0, costUsdTicks: 0 })
})

test('usage: after a failed reading, prompts keep their own usage and nothing is counted twice', async (t) => {
  // Readings: at start, after the first prompt, then the second prompt's fails once.
  const f = await runnerFixture(t, { processEnv: { FIXTURE_SESSION_USAGE_FAILS: '3' } })
  const first = { inputTokens: 1000, outputTokens: 10, costUsdTicks: 100_000_000 }
  const second = { inputTokens: 2000, outputTokens: 20, costUsdTicks: 200_000_000 }
  const third = { inputTokens: 3000, outputTokens: 30, costUsdTicks: 300_000_000 }
  await f.turn({ usage: first })
  await f.turn({ usage: second })
  await f.turn({ usage: third, later: [{ consume: { inputTokens: 9, costUsdTicks: 9 } }, turnCompleted('ses_child', 'child')] })
  const costs = f.events.filter((event) => event.type === 'turn.completed').map((event) => Math.round(event.costUsd * 1e10))
  assert.deepEqual(costs, [100_000_000, 200_000_000, 300_000_000])
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(consumed(f.events).length, 0)
})

const assistantTexts = (events: SillageEvent[]) => events
  .filter((event) => event.type === 'message.completed' && event.role === 'assistant')
  .flatMap((event) => event.type === 'message.completed' ? event.blocks.filter((block) => block.type === 'text').map((block) => (block as { text: string }).text) : [])

test('wake-up: background work reporting back opens a turn of its own, with its text, status and usage', async (t) => {
  const f = await runnerFixture(t)
  await f.turn({
    steps: [update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'launched' } })],
    usage: { inputTokens: 100, outputTokens: 5, costUsdTicks: 10_000_000 },
    later: [
      { wait: 20 },
      // A background tool closed in the prompt keeps updating: that alone opens nothing.
      { wake: { promptId: 'subagent-completed-01a21e94', usage: { inputTokens: 15_444, cachedReadTokens: 15_104, outputTokens: 168, costUsdTicks: 31_416_000 }, steps: [
        update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'The background subagent has completed.' } }),
        update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'pong received.' } }),
      ] } },
    ],
  })
  await until(() => f.count('turn.completed') === 2, 'wake-up turn')
  await f.turn({ steps: [update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'D' } })], usage: { inputTokens: 10 } })

  assert.deepEqual(assistantTexts(f.events), ['launched', 'pong received.', 'D'], 'the wake-up text stays out of the next turn')
  assert.equal(f.count('turn.started'), 3)
  const turns = f.events.filter((event) => event.type === 'turn.completed')
  assert.deepEqual(turns.map((event) => event.type === 'turn.completed' && event.stopReason), ['completed', 'completed', 'completed'])
  const wake = turns[1]!
  assert.ok(wake.type === 'turn.completed' && Math.abs(wake.costUsd - 0.0031416) < 1e-9)
  // Fork cuts count `turn.completed`: the wake-up's prompt index now has its own.
  const wakeStart = f.events.findIndex((event, index) => event.type === 'turn.started' && index > f.events.indexOf(turns[0]!))
  assert.ok(wakeStart > f.events.indexOf(turns[0]!) && wakeStart < f.events.indexOf(wake))
  assert.equal(consumed(f.events).length, 0)
  assert.deepEqual(f.statuses.filter((status) => status !== 'idle').length, 3, 'the conversation works during the wake-up')
  for (const event of f.events) sillageEventSchema.parse(event)
})

test('wake-up: interrupting it cancels Grok’s turn, and an empty wake-up still counts as a turn', async (t) => {
  const f = await runnerFixture(t)
  await f.turn({
    usage: {},
    later: [
      { wait: 20 },
      { wake: { promptId: 'task-completed-01a21ebe', steps: [
        update({ sessionUpdate: 'tool_call', toolCallId: 'w1', title: 'run_terminal_command', rawInput: { command: 'sleep 30' }, _meta: tool('run_terminal_command', 'execute') }),
        { wait: 3000 },
      ] } },
    ],
  })
  await until(() => f.count('tool.started') > 0 && f.count('turn.started') === 2)
  assert.equal(f.statuses.at(-1), 'running')
  await f.runner.interrupt()
  await until(() => f.count('turn.completed') === 2)
  assert.ok((await f.rpc()).some((entry) => entry.method === 'session/cancel'))
  const done = f.events.filter((event) => event.type === 'turn.completed')[1]
  assert.equal(done?.type === 'turn.completed' && done.stopReason, 'interrupted')
  assert.equal(f.statuses.at(-1), 'idle')

  // A `/loop` tick that published nothing before completing, and a sub-agent's own completion.
  // Apart from the response: read in one chunk, the notification would come before the prompt's continuation.
  await f.play({ steps: [], usage: {}, later: [{ wait: 20 }, { wake: { promptId: 'task-completed-loop' } }, turnCompleted('ses_child', 'child')] })
  await until(() => f.count('turn.completed') === 4, 'empty wake-up turn')
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(f.count('turn.completed'), 4, 'a sub-agent completing under its own session opens no turn')
})

test('models: a model the account no longer offers, or an effort the model does not, leaves the session on Grok’s own', async (t) => {
  const saved: unknown[] = []
  const f = await runnerFixture(t, {
    config: { ...DEFAULT_GROK_CONFIG, model: 'grok-gone' },
    updateConfig: (config) => { saved.push(config) },
  })
  const codes = () => f.events.flatMap((event) => event.type === 'agent.notice' && event.code.startsWith('grok_') && event.code.endsWith('_unavailable') ? [event.code] : [])
  // `session/new` fell back on the default model in silence, `set_config_option` refused the model.
  assert.equal((f.events.find((event) => event.type === 'session.started') as { model: string }).model, 'grok-test')
  assert.deepEqual(codes(), ['grok_model_unavailable'])
  assert.deepEqual(saved.at(-1), { ...DEFAULT_GROK_CONFIG, model: 'grok-test' })
  await f.turn({ usage: {} })
  assert.equal(f.count('turn.completed'), 1)

  // Live: `grok-test` lists high and low only, so xhigh is not even asked for. (`session/new` takes
  // any effort without complaint, probed: only later changes are refused.)
  assert.equal(await f.runner.applyConfig({ ...DEFAULT_GROK_CONFIG, model: 'grok-test', reasoningEffort: 'xhigh' }), true)
  assert.deepEqual(codes(), ['grok_model_unavailable', 'grok_effort_unavailable'])
  assert.deepEqual(saved.at(-1), { ...DEFAULT_GROK_CONFIG, model: 'grok-test', reasoningEffort: 'high' })
  assert.deepEqual(f.runner.appliedConfig, saved.at(-1))
  assert.deepEqual((await f.rpc()).filter((entry) => entry.method === 'session/set_config_option').map((entry) => entry.params.value), ['grok-gone'])
})

test('models: started on a stale model cache, the session waits for the account’s list and takes its model and windows', async (t) => {
  const f = await runnerFixture(t, {
    config: { ...DEFAULT_GROK_CONFIG, model: 'grok-fast' },
    processEnv: { FIXTURE_STALE_MODELS: '1' },
  })
  const asked = (await f.rpc()).filter((entry) => entry.method === 'session/set_config_option').map((entry) => entry.params.value)
  assert.deepEqual(asked, ['grok-fast', 'grok-fast'], 'refused before `_x.ai/models/update`, taken after')
  assert.equal(f.events.filter((event) => event.type === 'agent.notice' && event.code === 'grok_model_unavailable').length, 0)
  assert.equal((f.events.find((event) => event.type === 'session.started') as { model: string }).model, 'grok-fast')
  await f.turn({ steps: [update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } }, { totalTokens: 500 })], usage: {} })
  assert.deepEqual(f.events.find((event) => event.type === 'usage.updated')?.context, { usedTokens: 500, maxTokens: 2000, ratio: 0.25 })
})

const spawned = (parentSession: string, child: string, extra: Record<string, unknown> = {}) => ({
  notify: '_x.ai/session_notification',
  params: { sessionId: parentSession, update: { sessionUpdate: 'subagent_spawned', subagent_id: child, child_session_id: child, parent_session_id: parentSession,
    subagent_type: 'general-purpose', description: 'Reply pong only', model: 'grok-4.7', ...extra } },
})
const finished = (parentSession: string, child: string, output: string) => ({
  notify: '_x.ai/session_notification',
  params: { sessionId: parentSession, update: { sessionUpdate: 'subagent_finished', subagent_id: child, child_session_id: child, status: 'completed',
    tool_calls: 1, turns: 1, duration_ms: 1491, tokens_used: 10_881, output, will_wake: true } },
})
const inChild = (session: string, value: Record<string, unknown>, meta?: Record<string, unknown>) => ({ ...update(value, meta), session })

test('sub-agents: a background sub-agent’s thread goes under its spawning call, with its type, model and task, past the turn', async (t) => {
  const f = await runnerFixture(t)
  await f.turn({
    steps: [
      update({ sessionUpdate: 'tool_call', toolCallId: 'spawn', title: 'spawn_subagent', rawInput: { description: 'Reply pong only', prompt: 'Reply pong.', background: true }, _meta: tool('spawn_subagent', 'other') }),
      // As probed: the background call returns first, naming the sub-agent Grok announces next.
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'spawn', status: 'completed', rawOutput: { type: 'Text', text: 'Subagent started in background.\nsubagent_id: child-1\ndescription: Reply pong only' } }),
      spawned('ses_fixture', 'child-1'),
      inChild('child-1', { sessionUpdate: 'tool_call', toolCallId: 'read', title: 'read_file', rawInput: { target_file: 'a.txt' }, _meta: tool('read_file', 'read') }, { totalTokens: 900 }),
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'launched' } }),
    ],
    usage: {},
    later: [
      { wait: 20 },
      inChild('child-1', { sessionUpdate: 'tool_call_update', toolCallId: 'read', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'a' } }] }),
      inChild('child-1', { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'pong' } }),
      finished('ses_fixture', 'child-1', 'pong'),
    ],
  })
  await until(() => f.count('task.completed') === 1, 'task.completed')

  const started = f.events.find((event) => event.type === 'tool.started' && event.toolCallId === 'read')
  assert.equal(started?.type === 'tool.started' && started.parentToolCallId, 'spawn')
  const completed = f.events.filter((event) => event.type === 'tool.completed' && event.toolCallId === 'read')
  assert.deepEqual(completed.map((event) => event.type === 'tool.completed' && [event.output, event.isError]), [['a', false]], 'not aborted when the turn ended')
  const messages = f.events.filter((event) => event.type === 'message.completed' && event.role === 'assistant')
    .map((event) => event.type === 'message.completed' && [event.parentToolCallId, event.blocks])
  // Per thread: the turn's text closes once `_x.ai/session/usage` answers, and under load the
  // sub-agent can finish during that round trip. The two threads are not ordered between them.
  assert.deepEqual(messages.filter((message) => message && message[0] === null), [[null, [{ type: 'text', text: 'launched' }]]])
  assert.deepEqual(messages.filter((message) => message && message[0] === 'spawn'), [['spawn', [{ type: 'text', text: 'pong' }]]])
  assert.equal(messages.length, 2)
  assert.deepEqual(f.events.find((event) => event.type === 'task.started'),
    { type: 'task.started', taskId: 'child-1', toolCallId: 'spawn', kind: 'agent', description: 'Reply pong only', workflowName: null, subagentType: 'general-purpose' })
  const input = f.events.filter((event) => event.type === 'tool.input_updated' && event.toolCallId === 'spawn').at(-1)
  assert.deepEqual(input?.type === 'tool.input_updated' && input.input, { description: 'Reply pong only', prompt: 'Reply pong.', background: true, subagent_type: 'general-purpose', model: 'grok-4.7' })
  const progress = f.events.find((event) => event.type === 'task.progress')
  assert.equal(progress?.type === 'task.progress' && progress.totalTokens, 10_881)
  const done = f.events.find((event) => event.type === 'task.completed')
  assert.ok(done?.type === 'task.completed' && done.status === 'completed' && done.summary === 'pong' && done.durationMs === 1491)
  // A sub-agent's context is not the conversation's, nor is its event a notice.
  assert.equal(f.count('usage.updated'), 0)
  assert.equal(f.events.filter((event) => event.type === 'agent.notice' && event.code.includes('subagent')).length, 0)
  for (const event of f.events) sillageEventSchema.parse(event)
})

test('sub-agents: a foreground spawn takes the sub-agent Grok announces while it is open, and sub-agents nest', async (t) => {
  const f = await runnerFixture(t)
  await f.turn({
    steps: [
      update({ sessionUpdate: 'tool_call', toolCallId: 'outer', title: 'spawn_subagent', rawInput: { description: 'Outer', prompt: 'Go.' }, _meta: tool('spawn_subagent', 'other') }),
      spawned('ses_fixture', 'child-a', { description: 'Outer' }),
      inChild('child-a', { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Delegating.' } }),
      inChild('child-a', { sessionUpdate: 'tool_call', toolCallId: 'inner', title: 'spawn_subagent', rawInput: { description: 'Inner', prompt: 'Read.' }, _meta: tool('spawn_subagent', 'other') }),
      spawned('child-a', 'child-b', { description: 'Inner', subagent_type: 'explore', model: 'grok-4.7-build-fast' }),
      inChild('child-b', { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'read it' } }),
      finished('child-a', 'child-b', 'read it'),
      inChild('child-a', { sessionUpdate: 'tool_call_update', toolCallId: 'inner', status: 'completed', rawOutput: { type: 'Text', text: '<subagent_meta>id=child-b</subagent_meta>\nread it' } }),
      finished('ses_fixture', 'child-a', 'done'),
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'outer', status: 'completed', rawOutput: { type: 'Text', text: '<subagent_meta>id=child-a</subagent_meta>\ndone' } }),
    ],
    usage: {},
  })
  const parentOf = (id: string) => (f.events.find((event) => event.type === 'tool.started' && event.toolCallId === id) as { parentToolCallId: string | null }).parentToolCallId
  assert.equal(parentOf('outer'), null)
  assert.equal(parentOf('inner'), 'outer')
  const messages = f.events.filter((event) => event.type === 'message.completed' && event.role === 'assistant')
    .map((event) => event.type === 'message.completed' && [event.parentToolCallId, event.blocks[0]])
  assert.deepEqual(messages, [['outer', { type: 'thinking', text: 'Delegating.' }], ['inner', { type: 'text', text: 'read it' }]])
  assert.deepEqual(f.events.filter((event) => event.type === 'task.started').map((event) => event.type === 'task.started' && [event.taskId, event.toolCallId, event.subagentType]),
    [['child-a', 'outer', 'general-purpose'], ['child-b', 'inner', 'explore']])
  assert.deepEqual(f.events.filter((event) => event.type === 'tool.completed').map((event) => event.type === 'tool.completed' && [event.toolCallId, event.isError]),
    [['inner', false], ['outer', false]])
  for (const event of f.events) sillageEventSchema.parse(event)
})

test('background work: Grok’s task list becomes background.updated, its output is read from its file, no raw notices', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'sillage-grok-home-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const terminal = join(home, 'sessions', '%2Fws', 'ses_fixture', 'terminal')
  await mkdir(terminal, { recursive: true })
  const file = join(terminal, 'call-1.log')
  await writeFile(file, `${'x'.repeat(9000)}é tail\n`)
  const outside = join(home, 'elsewhere.log')
  await writeFile(outside, 'secret')
  const f = await runnerFixture(t, { processEnv: { GROK_HOME: home } })
  const task = (id: string, status: string, outputFile: string) => ({ task_id: id, command: 'sleep 3; echo hi', description: 'Sleep then echo', cwd: f.cwd, kind: 'bash', status, output_file: outputFile })
  const list = (...tasks: unknown[]) => ({ notify: '_x.ai/session_notification', params: { sessionId: 'ses_fixture', update: { sessionUpdate: 'background_tasks', tasks } } })
  await f.turn({
    steps: [
      { notify: '_x.ai/task_backgrounded', params: { sessionId: 'ses_fixture', update: { sessionUpdate: 'task_backgrounded', tool_call_id: 'call-1', task_id: 'bg-1', command: 'sleep 3; echo hi', output_file: file, description: 'Sleep then echo' } } },
      list(task('bg-1', 'running', file), task('bg-2', 'running', outside)),
    ],
    usage: {},
    later: [
      { notify: '_x.ai/task_completed', params: { sessionId: 'ses_fixture', update: { sessionUpdate: 'task_completed', task_snapshot: { task_id: 'bg-1', output: 'hi\n', output_file: file }, will_wake: true } } },
      list(task('bg-1', 'completed', file), task('bg-2', 'running', outside)),
    ],
  })
  await until(() => f.count('background.updated') === 2, 'background ended')
  assert.deepEqual(f.events.filter((event) => event.type === 'background.updated').map((event) => event.type === 'background.updated' && event.tasks), [
    [{ id: 'bg-1', kind: 'shell', description: 'Sleep then echo' }, { id: 'bg-2', kind: 'shell', description: 'Sleep then echo' }],
    [{ id: 'bg-2', kind: 'shell', description: 'Sleep then echo' }],
  ])
  assert.equal(f.count('agent.notice'), 0, 'no raw notice for task_backgrounded, background_tasks or task_completed')

  // The tail, cut at 8 KiB without a broken character; ended tasks stay readable.
  const tail = await f.runner.readBackgroundTaskOutput!('bg-1')
  assert.ok(tail)
  assert.equal(tail.totalBytes, Buffer.byteLength(`${'x'.repeat(9000)}é tail\n`))
  assert.equal(tail.truncated, true)
  assert.ok(tail.output.endsWith('é tail\n') && !tail.output.startsWith('�'))
  // A file outside the session's GROK_HOME sessions is not read, nor an unknown task.
  assert.equal(await f.runner.readBackgroundTaskOutput!('bg-2'), null)
  assert.equal(await f.runner.readBackgroundTaskOutput!('nope'), null)
})

test('a turn a Grok hook ends says so in the thread', async (t) => {
  const f = await runnerFixture(t)
  await f.turn({ steps: [], usage: {}, stopReason: 'hook_blocked' })
  await f.turn({ steps: [], usage: {}, stopReason: 'hook_stopped' })
  assert.deepEqual(f.events.filter((event) => event.type === 'agent.notice').map((event) => event.type === 'agent.notice' && event.code), ['grok_hook_blocked', 'grok_hook_stopped'])
  assert.deepEqual(f.events.filter((event) => event.type === 'turn.completed').map((event) => event.type === 'turn.completed' && event.stopReason), ['hook_blocked', 'hook_stopped'])
})

test('a side question is a _x.ai/btw call that adds nothing to the thread', async (t) => {
  const f = await runnerFixture(t)
  const before = f.events.length
  const signal = new AbortController().signal
  assert.equal(await f.runner.askSideQuestion('Where are you?', { history: [], signal }), 'answer to Where are you?')
  // Grok keeps no exchange for the next question: the follow-up carries it.
  assert.equal(
    await f.runner.askSideQuestion('Why?', { history: [{ question: 'Where?', answer: 'Here.' }], signal }),
    'answer to Earlier side exchanges, oldest first:\nQ: Where?\nA: Here.\n\nQuestion: Why?',
  )
  assert.deepEqual(f.events.slice(before).filter((event) => /^(message|turn|thinking|tool|usage|agent)\./.test(event.type)), [])
})
