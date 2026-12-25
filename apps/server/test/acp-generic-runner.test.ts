import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { acpConfigSchema, sillageEventSchema, type AcpAgentConfig, type ConversationStatus, type McpServer, type SillageEvent } from '@sillage/protocol'
import { applyEvent, emptyChatState } from '@sillage/protocol/chat-state'
import type { AcpResolvedLaunch } from '../src/acp-agents/service.js'
import { describeEdit } from '../src/agents/acp/content.js'
import type { AcpStartReport } from '../src/agents/acp/generic/adapter.js'
import { GenericAcpRunner } from '../src/agents/acp/generic/runner.js'
import type { ElicitationAnswer, OutgoingAttachment, OutgoingMention, OverviewParts, PartDigests, PermissionDecision, RunnerContext } from '../src/agents/types.js'
import { captureProcessLogs } from './log-support.js'
import { running } from './process-support.js'

/** The runner of an added agent on the scripted one (docs/ACP-AGENTS.md, « Runner »). */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-agent.mjs', import.meta.url))

interface TraceEntry {
  launch?: { pid: number; cwd: string; env: Record<string, string | null> }
  received?: { id?: string | number; method?: string; params: Record<string, unknown>; result?: unknown }
  answer?: unknown
}
type Content = { type: string; text?: string } & Record<string, unknown>
type Of<Type extends SillageEvent['type']> = Extract<SillageEvent, { type: Type }>

const NO_PARTS: OverviewParts = { handoff: null, instructions: null, memory: null, platform: null }
const update = (value: Record<string, unknown>) => ({ update: value })
const say = (words: string) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: words } })
const script = (scenario: object) => `fixture:${JSON.stringify(scenario)}`
const announces = (agentCapabilities: object) => ({ initialize: { agentCapabilities } })
const stdio = (name: string): McpServer => ({ id: name, name, enabled: true, projectId: null, transport: { type: 'stdio', command: 'true', args: [], env: {} }, createdAt: 0, updatedAt: 0 })
const remote = (name: string, type: 'http' | 'sse'): McpServer => ({ ...stdio(name), transport: { type, url: 'https://mcp.example/', headers: {} } })
const select = (id: string, category: string | null, currentValue: string, ...values: string[]) =>
  ({ id, name: id, category, type: 'select', currentValue, options: values.map((value) => ({ value, name: value.toUpperCase() })) })

/** A conversation driven by the scripted agent, and all that came of it. */
async function converse(t: TestContext, scenario: object, extra: Partial<RunnerContext> & { launch?: Partial<AcpResolvedLaunch>; choices?: Partial<AcpAgentConfig>; servers?: McpServer[] } = {}) {
  const { launch, choices, servers = [], ...context } = extra
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'sillage-acp-runner-')))
  const cwd = join(dir, 'work')
  await mkdir(cwd)
  const file = join(dir, 'scenario.json')
  await writeFile(file, JSON.stringify(scenario))

  const events: SillageEvent[] = []
  const raws: unknown[] = []
  const statuses: ConversationStatus[] = []
  const reports: AcpStartReport[] = []
  const configs: AcpAgentConfig[] = []
  const sessions: string[] = []
  const state = { parts: NO_PARTS, received: {} as PartDigests, servers }
  const ctx: RunnerContext = {
    conversationId: 'conversation', cwd, binary: '', attachmentsRoot: dir, resumeSessionId: null,
    config: acpConfigSchema.parse({ agent: 'acp-goose', ...choices }),
    emit: (event, raw) => { events.push(sillageEventSchema.parse(event)); raws.push(raw) },
    setStatus: (status) => { statuses.push(status) },
    updateConfig: (config) => { configs.push(config as AcpAgentConfig) },
    setAgentSessionId: (id) => { sessions.push(id) },
    projectOverview: () => Object.values(state.parts).filter((part) => part !== null).join('\n\n') || null,
    overviewParts: () => state.parts,
    receivedParts: () => state.received,
    setReceivedParts: (digests) => { state.received = digests },
    resolveMcpServers: () => ({ servers: state.servers, failures: [] }),
    maskedInstructionRoots: () => [], memoryDir: () => null, skillRoots: () => [],
    ...context,
  }
  const resolved: AcpResolvedLaunch = { command: process.execPath, args: [FIXTURE, file], registryEnv: {}, env: {}, passEnv: [], githubToken: false, secrets: {}, ...launch }
  const build = () => new GenericAcpRunner(ctx, 'Goose', { resolveLaunch: () => resolved, recordStart: (report) => { reports.push(report) } })
  const runner = build()
  t.after(async () => {
    await runner.stop()
    await rm(dir, { recursive: true, force: true })
  })

  const trace = async () => (await readFile(join(dir, 'trace.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((line) => JSON.parse(line) as TraceEntry)
  const until = async (met: () => boolean, what: string) => {
    const deadline = Date.now() + 8_000
    while (!met()) {
      if (Date.now() > deadline) assert.fail(`no ${what}: ${events.map((event) => JSON.stringify(event)).join('\n')}`)
      await delay(5)
    }
  }
  const of = <Type extends SillageEvent['type']>(type: Type, from = 0) => events.slice(from).filter((event): event is Of<Type> => event.type === type)
  return {
    runner, build, dir, cwd, ctx, state, events, raws, statuses, reports, configs, sessions, trace, until, of,
    received: async (method: string) => (await trace()).flatMap(({ received }) => (received?.method === method ? [received.params] : [])),
    /** Every text the agent was sent, message by message. */
    prompts: async () => (await trace()).flatMap(({ received }) => (received?.method === 'session/prompt' ? [received.params.prompt as Content[]] : [])),
    answers: async () => (await trace()).flatMap((entry) => ('answer' in entry ? [entry.answer] : [])),
    /** Sends a message, waits for the end of its turn, and gives what was journaled meanwhile. */
    turn: async (message: string, { attachments = [], mentions = [], skills = [], on = runner }: { attachments?: OutgoingAttachment[]; mentions?: OutgoingMention[]; skills?: string[]; on?: GenericAcpRunner } = {}) => {
      const from = events.length
      const ended = of('turn.completed').length
      await on.send(message, attachments, mentions, skills)
      await until(() => of('turn.completed').length > ended, 'end of the turn')
      return events.slice(from)
    },
    /** What the assistant said, block by block. */
    said: (from: SillageEvent[] = events) => from.flatMap((event) => (event.type === 'message.completed' && event.role === 'assistant' ? event.blocks : [])),
  }
}

type Conversation = Awaited<ReturnType<typeof converse>>

/** Whether the thread shows the agent at work, as a page folds the journal. */
function working(events: SillageEvent[]): boolean {
  let state = emptyChatState()
  events.forEach((event, index) => { state = applyEvent(state, index + 1, index + 1, event) })
  return state.turnRunning
}

const allowed: PermissionDecision = { decision: 'allowed', scope: 'once', decidedBy: 'owner' }
const accepted = (content: ElicitationAnswer['content'] = {}): ElicitationAnswer => ({ action: 'accept', content, decidedBy: 'owner' })

// Start

test('a session opens in the project, with what the agent announced and nothing it did not', async (t) => {
  const goose = await converse(t, {
    env: ['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_1', 'GOOSE_KEY', 'NODE_ENV'],
    initialize: { agentInfo: { name: 'goose', title: 'Goose of k-0123', version: '1.64.0' }, agentCapabilities: { mcpCapabilities: { http: true } } },
    session: { configOptions: [{ ...select('model', 'model', 'small', 'small', 'large'), description: 'Paid by k-0123' }] },
    commands: [{ name: 'plan', description: 'Plans with k-0123' }],
  }, {
    launch: { env: { GOOSE_KEY: '{{secret.GOOSE_KEY}}', GIT_CONFIG_COUNT: '1' }, secrets: { GOOSE_KEY: 'k-0123' } },
    sessionEnv: (env) => ({ GIT_CONFIG_COUNT: String(Number(env.GIT_CONFIG_COUNT) + 1), GIT_CONFIG_KEY_1: 'credential.helper' }),
    servers: [stdio('files'), remote('web', 'http')],
    outputsDir: tmpdir(),
  })
  await goose.runner.start()

  const [{ launch }] = await goose.trace() as [Required<TraceEntry>]
  assert.equal(launch.cwd, goose.cwd)
  assert.deepEqual(launch.env, { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_1: 'credential.helper', GOOSE_KEY: 'k-0123', NODE_ENV: null })
  assert.deepEqual(await goose.received('session/new'), [{
    cwd: goose.cwd,
    mcpServers: [{ name: 'files', command: 'true', args: [], env: [] }, { type: 'http', name: 'web', url: 'https://mcp.example/', headers: [] }],
  }])

  const [id] = goose.sessions
  assert.equal(id, `session-${launch.pid}-1`)
  assert.deepEqual(goose.of('session.started'), [{ type: 'session.started', agent: 'acp-goose', agentSessionId: id, model: 'small', cwd: goose.cwd, tools: [] }])
  assert.deepEqual(goose.of('agent_options.updated').map(({ options }) => options.map(({ current, description }) => [current, description])), [[['small', 'Paid by {{secret.GOOSE_KEY}}']]])
  assert.deepEqual(goose.of('commands.updated').map(({ commands }) => commands.map(({ description }) => description)), [['Plans with {{secret.GOOSE_KEY}}']])
  assert.equal(goose.reports.length, 1)
  assert.equal(goose.reports[0]!.failure, null)
  assert.deepEqual(goose.reports[0]!.answer!.agent, { name: 'goose', title: 'Goose of {{secret.GOOSE_KEY}}', version: '1.64.0' })
  assert.equal(goose.reports[0]!.answer!.capabilities!.mcpHttp, true)
})

test('extra folders go to the agents that take some, and only those that exist', async (t) => {
  const folders = { outputsDir: tmpdir(), workTrees: () => ['/nowhere/tree', tmpdir()], choices: { additionalDirectories: [process.cwd()] } }
  const goose = await converse(t, announces({ sessionCapabilities: { additionalDirectories: {} } }), folders)
  await goose.runner.start()
  assert.deepEqual((await goose.received('session/new'))[0]!.additionalDirectories, [process.cwd(), tmpdir()])
  assert.equal(await goose.runner.applyConfig({ ...goose.ctx.config as AcpAgentConfig, additionalDirectories: [] }), false, 'given when a session opens')

  const plain = await converse(t, {}, folders)
  await plain.runner.start()
  assert.ok(!('additionalDirectories' in (await plain.received('session/new'))[0]!))
  assert.equal(await plain.runner.applyConfig({ ...plain.ctx.config as AcpAgentConfig, additionalDirectories: [] }), true)
})

test('a reply holds neither the opening banner nor the echo of an option', async (t) => {
  const mode = { modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }] } }
  const logs = captureProcessLogs(t)
  const gemini = await converse(t, {
    session: mode,
    replies: {
      // pi-acp, a millisecond after its answer. gemini, before the answer to the change.
      'session/new': { after: [{ wait: 1 }, say('pi v1.11.0\n---\n')] },
      'session/set_mode': { before: [say('[MODE_UPDATE] plan'), update({ sessionUpdate: 'agent_message_chunk', content: { type: 'resource_link', name: 'plan.md', uri: 'file:///plan.md' } })] },
    },
  }, { choices: { mode: 'plan' } })
  await gemini.runner.start()
  assert.deepEqual(gemini.said(await gemini.turn(script({ steps: [say('Hello.')] }))), [{ type: 'text', text: 'Hello.' }])

  assert.equal(await gemini.runner.applyConfig({ ...gemini.ctx.config as AcpAgentConfig, mode: 'default' }), true)
  assert.deepEqual(gemini.said(await gemini.turn(script({ steps: [say('And '), say('again.')] }))), [{ type: 'text', text: 'And again.' }])
  assert.equal(gemini.said().length, 2)
  assert.deepEqual(gemini.of('message.delta').map(({ text }) => text), ['Hello.', 'And ', 'again.'])
  assert.deepEqual(logs.filter(({ msg }) => msg === 'not shown in the conversation').map(({ level, text }) => `${level}: ${String(text)}`).sort(), [
    'debug: ', 'debug: ', 'debug: [MODE_UPDATE] plan', 'debug: [MODE_UPDATE] plan', 'debug: pi v1.11.0\n---\n',
  ])
})

test('what the agent says before it gives the ID of its session counts if it is about that session', async (t) => {
  const listed = (name: string) => ({ sessionUpdate: 'available_commands_update', availableCommands: [{ name, description: '' }] })
  const theirs = (value: object) => ({ frame: { method: 'session/update', params: { sessionId: 'someone-else', update: value } } })
  const mode = (currentModeId: string) => ({ sessionUpdate: 'current_mode_update', currentModeId })
  const logs = captureProcessLogs(t)
  const goose = await converse(t, {
    session: { modes: { currentModeId: 'default', availableModes: ['default', 'plan', 'auto'].map((id) => ({ id, name: id })) } },
    replies: { 'session/new': { before: [
      theirs(listed('theirs')), update(listed('ours')), update({ sessionUpdate: 'usage_update', used: 0, size: 200_000 }), update({ sessionUpdate: 'session_info_update', title: 'Named early' }),
      update(mode('plan')), theirs(mode('auto')), say('Welcome'),
    ] } },
  })
  await goose.runner.start()
  assert.deepEqual(goose.of('commands.updated').map(({ commands }) => commands.map(({ name }) => name)), [['ours']])
  assert.deepEqual(goose.of('usage.updated').map(({ context }) => context), [{ usedTokens: 0, maxTokens: 200_000, ratio: 0 }])
  assert.equal(await goose.runner.suggestedTitle(), 'Named early')
  assert.deepEqual(goose.of('agent_options.updated').map(({ options }) => options.map(({ current }) => current)), [['plan']])
  assert.ok(logs.some(({ msg, text }) => msg === 'not shown in the conversation' && text === 'Welcome'))
  assert.deepEqual(goose.of('message.delta'), [])
})

test('an agent that leaves as soon as its session is open did not start, and that session is not the conversation’s', async (t) => {
  const goose = await converse(t, { ...announces({ loadSession: true }), replies: { 'session/new': { after: [{ wait: 20 }, { exit: 3 }] } } })
  for (const starts of [1, 2]) {
    await assert.rejects(goose.runner.start(), { code: 'acp_start_failed' })
    assert.deepEqual(goose.reports.map(({ failure }) => failure?.message), Array<string>(starts).fill('node stopped (code 3).'))
  }
  assert.deepEqual([(await goose.received('session/new')).length, await goose.received('session/load')], [2, []])
  assert.deepEqual([goose.sessions, goose.events], [[], []])
})

test('a session is reopened by the call the agent announced, without its replay', async (t) => {
  for (const [capabilities, method] of [
    [{ loadSession: true }, 'session/load'],
    [{ loadSession: true, sessionCapabilities: { resume: {} } }, 'session/resume'],
  ] as const) {
    const replay = [
      update({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Earlier' } }), say('Replayed.'),
      update({ sessionUpdate: 'tool_call', toolCallId: 'old', title: 'ls', kind: 'execute', status: 'completed' }),
      update({ sessionUpdate: 'plan', entries: [{ content: 'Old', status: 'pending', priority: 'low' }] }),
      update({ sessionUpdate: 'usage_update', used: 10, size: 100 }),
    ]
    // The answer to `session/load` holds no session ID.
    const goose = await converse(t, { ...announces(capabilities), replies: { [method]: { before: replay, result: {} } } }, { resumeSessionId: 'former' })
    await goose.runner.start()
    assert.deepEqual((await goose.received(method)).map(({ sessionId, cwd, mcpServers }) => ({ sessionId, cwd, mcpServers })), [{ sessionId: 'former', cwd: goose.cwd, mcpServers: [] }])
    assert.deepEqual(await goose.received('session/new'), [])
    assert.deepEqual(goose.sessions, ['former'])
    const types = goose.events.map(({ type }) => type)
    assert.deepEqual(types.filter((type) => /^(message|tool|plan|turn)/.test(type)), [], method)
    assert.ok(types.includes('usage.updated'), 'what it says of the session stays')
    assert.deepEqual(goose.said(await goose.turn(script({ steps: [say('Back.')] }))), [{ type: 'text', text: 'Back.' }])
  }
})

// Instructions

const PREFACE = 'Context supplied by Sillage, not written by the user. It applies to the whole session.\nWhere it mentions the tools of the `sillage` server, it applies only if you can see them.'
const context = (message: Content[] | undefined) => message?.flatMap(({ text }) => /^<sillage-context digest="[0-9a-f]{16}">\n([\s\S]*)\n<\/sillage-context>$/.exec(text ?? '')?.[1] ?? [])
const told = (...parts: string[]) => [`${PREFACE}\n\n${parts.join('\n\n')}`]

test('the agent is told once, after what the person wrote, and again only what changed', async (t) => {
  const goose = await converse(t, { ...announces({ loadSession: true }), commands: [{ name: 'compact', description: '' }, { name: 'plan', description: '' }] })
  goose.state.parts = { handoff: 'The former thread', instructions: 'Be brief', memory: 'Index 1', platform: 'Sillage' }
  await goose.runner.start()
  const sent = async (message: string, on = goose.runner) => {
    await goose.turn(message, { on })
    return (await goose.prompts()).at(-1)!
  }

  assert.deepEqual(context(await sent('/plan a trip')), [], 'never with a command')
  assert.deepEqual(context(await sent('/unlisted')), [], 'nor with what looks like one')
  const first = await sent('Hello')
  assert.equal(first[0]!.text, 'Hello')
  assert.deepEqual(context(first), told('The former thread', 'Be brief', 'Index 1', 'Sillage'))
  assert.equal(first.length, 2)

  goose.state.parts = { ...goose.state.parts, handoff: 'Rewritten', memory: 'Index 2' }
  assert.deepEqual(await sent('Again'), [{ type: 'text', text: 'Again' }], 'a memory written meanwhile changes nothing')
  goose.state.parts = { ...goose.state.parts, instructions: 'Be exact' }
  assert.deepEqual(context(await sent('Third')), told('Be exact'))
  goose.state.parts = { ...goose.state.parts, platform: 'Sillage, without its board' }
  assert.deepEqual(context(await sent('Fourth')), told('Sillage, without its board'))

  // What is kept with the conversation holds for the process that reopens the session.
  await goose.runner.stop()
  Object.assign(goose.ctx, { resumeSessionId: goose.sessions[0] })
  const reopened = goose.build()
  t.after(() => reopened.stop())
  await reopened.start()
  assert.deepEqual(context(await sent('Fifth', reopened)), [])
  assert.deepEqual(context(await sent('/compact', reopened)), [])
  assert.deepEqual(goose.state.received, {})
  assert.deepEqual(context(await sent('Sixth', reopened)), told('Rewritten', 'Be exact', 'Index 2', 'Sillage, without its board'), 'everything again once the context was compacted')
})

test('a context that shrank by itself was compacted', async (t) => {
  const goose = await converse(t, {})
  goose.state.parts = { ...NO_PARTS, instructions: 'Be brief' }
  await goose.runner.start()
  const uses = (...used: number[]) => script({ steps: used.map((tokens) => update({ sessionUpdate: 'usage_update', used: tokens, size: 200_000 })) })
  // The second turn dips, as a sub-agent's context does; the third ends lower than it began.
  for (const message of [uses(100_000), uses(20_000, 110_000), uses(120_000, 30_000), uses(31_000), uses(32_000)]) await goose.turn(message)
  assert.deepEqual((await goose.prompts()).map((message) => context(message)!.length), [1, 0, 0, 1, 0])
})

test('a message that failed told the agent nothing', async (t) => {
  const goose = await converse(t, { replies: { 'session/prompt': [{ error: { code: -32603, message: 'Overloaded' } }, {}] } })
  goose.state.parts = { ...NO_PARTS, instructions: 'Be brief' }
  await goose.runner.start()
  for (const message of ['One', 'Two', 'Three']) await goose.turn(message)
  assert.deepEqual((await goose.prompts()).map((message) => context(message)!.length), [1, 1, 0])
})

test('an agent with a channel for instructions gets them there at each opening, and never in a message', async (t) => {
  const goose = await converse(t, announces({ loadSession: true, sessionCapabilities: { systemPrompt: {} } }))
  goose.state.parts = { ...NO_PARTS, instructions: 'Be brief', platform: 'Sillage' }
  await goose.runner.start()
  await goose.turn('Hello')
  Object.assign(goose.ctx, { resumeSessionId: goose.sessions[0] })
  const reopened = goose.build()
  t.after(() => reopened.stop())
  await reopened.start()
  const systemPrompt = { mode: 'append', content: [{ type: 'text', text: `${PREFACE}\n\nBe brief\n\nSillage` }] }
  assert.deepEqual([...await goose.received('session/new'), ...await goose.received('session/load')].map((params) => params.systemPrompt), [systemPrompt, systemPrompt])
  assert.deepEqual(await goose.prompts(), [[{ type: 'text', text: 'Hello' }]])
})

// Messages

test('what a message carries follows what the agent announced', async (t) => {
  const image: OutgoingAttachment = { id: 'image', filename: 'photo.png', mimeType: 'image/png', sizeBytes: 3, path: '', inlineImage: true }
  for (const able of [false, true]) {
    const goose = await converse(t, announces(able ? { promptCapabilities: { image: true, embeddedContext: true } } : {}), {
      sessionReferenceContext: () => 'About session:1',
    })
    const picture = join(goose.dir, 'photo.png'), notes = join(goose.cwd, 'notes.md'), skill = join(goose.dir, 'library', 'skills', 'review', 'SKILL.md')
    await mkdir(join(goose.dir, 'library', 'skills', 'review'), { recursive: true })
    const markdown = '---\nname: review\ndescription: Reviews a change\n---\n\nRead the diff.\n'
    await Promise.all([writeFile(picture, 'abc'), writeFile(skill, markdown)])
    Object.assign(goose.ctx, { skillRoots: () => [join(goose.dir, 'library')] })
    goose.state.parts = { ...NO_PARTS, instructions: 'Be brief' }
    await goose.runner.start()
    assert.deepEqual(goose.of('skills.updated').map(({ skills }) => skills), [[{ name: 'review', description: 'Reviews a change' }]])

    await goose.turn('Look with $review', { attachments: [{ ...image, path: picture }], mentions: [{ relativePath: 'notes.md', path: notes, name: 'notes.md' }], skills: ['review', 'unknown'] })
    const blocks = (await goose.prompts())[0]!
    assert.equal(context(blocks)!.length, 1)
    const links = { type: 'resource_link', name: 'notes.md', uri: pathToFileURL(notes).href }
    assert.deepEqual(blocks.slice(0, -1), able ? [
      { type: 'text', text: 'Look with $review\n\nAbout session:1' },
      { type: 'resource', resource: { uri: pathToFileURL(skill).href, mimeType: 'text/markdown', text: markdown } },
      links,
      { type: 'image', mimeType: 'image/png', data: 'YWJj' },
    ] : [
      { type: 'text', text: `Look with $review\n\nFiles attached to this message:\n- photo.png : ${picture}\n\nAbout session:1` },
      { type: 'resource_link', name: 'review', uri: pathToFileURL(skill).href },
      links,
      { type: 'resource_link', name: 'photo.png', uri: pathToFileURL(picture).href, mimeType: 'image/png' },
    ])
    await goose.runner.reloadSkillLibrary()
    assert.equal(goose.of('skills.updated').length, 1, 'said again only when it changes')
  }
})

test('a command the agent listed goes as typed, alone', async (t) => {
  const goose = await converse(t, { commands: [{ name: 'plan', description: '' }] }, { sessionReferenceContext: () => 'About session:1' })
  await goose.runner.start()
  await goose.turn('/plan  a trip', { mentions: [{ relativePath: 'a', path: '/a', name: 'a' }] })
  await goose.turn('/unlisted')
  assert.deepEqual(await goose.prompts(), [[{ type: 'text', text: '/plan  a trip' }], [{ type: 'text', text: '/unlisted\n\nAbout session:1' }]])
})

// MCP servers

/** The servers of the last list journaled, as `name: state`, with why one failed. */
const states = (events: Of<'mcp.updated'>[]) => events.at(-1)!.servers.map(({ name, state, error }) => `${name}: ${error ?? state}`)

test('the servers an agent fails with are left out one after the other, whatever opens the session', async (t) => {
  // As answered by the agents probed: fast-agent and glm name the server, or not (glm).
  const named = { code: -32603, message: 'Internal error', data: { details: "MCP Server: 'broken-one': Failed to initialize with k-0123" } }
  const nameless = { code: -32603, message: 'Internal error', data: { details: 'fetch failed' } }
  const second = { code: -32603, message: 'Internal error', data: { details: 'last: fetch failed' } }
  for (const [method, capabilities] of [['session/new', {}], ['session/load', { loadSession: true }], ['session/resume', { sessionCapabilities: { resume: {} } }]] as const) {
    const open = async (breaks: object) => {
      const goose = await converse(t, { ...announces(capabilities), mcp: { breaks } }, {
        servers: ['sillage', 'broken', 'broken-one', 'last'].map(stdio), resumeSessionId: method === 'session/new' ? null : 'former',
        launch: { env: { KEY: '{{secret.KEY}}' }, secrets: { KEY: 'k-0123' } },
      })
      await goose.runner.start()
      const given = (await goose.received(method)).map(({ mcpServers }) => (mcpServers as McpServer[]).map(({ name }) => name))
      return { goose, given }
    }

    const one = await open({ 'broken-one': named })
    assert.deepEqual(one.given, [['sillage', 'broken', 'broken-one', 'last'], ['sillage', 'broken', 'last']], method)
    assert.deepEqual(states(one.goose.of('mcp.updated')), [
      'sillage: configured', 'broken: configured', "broken-one: Internal error: MCP Server: 'broken-one': Failed to initialize with {{secret.KEY}}", 'last: configured',
    ])
    assert.deepEqual(one.goose.of('agent.notice').map(({ code, level, message, details }) => ({ code, level, message, details })), [{
      code: 'acp_mcp_not_started', level: 'warning', message: 'Goose did not accept these MCP servers, left out of this session: broken-one', details: { agent: 'Goose', servers: ['broken-one'] },
    }])

    const both = await open({ 'broken-one': named, last: second })
    assert.deepEqual(both.given, [['sillage', 'broken', 'broken-one', 'last'], ['sillage', 'broken', 'last'], []], 'the last try sends none')
    assert.deepEqual(states(both.goose.of('mcp.updated')).map((state) => state.replace(/ with .*/, '')), [
      'sillage: Internal error: last: fetch failed', 'broken: Internal error: last: fetch failed', "broken-one: Internal error: MCP Server: 'broken-one': Failed to initialize", 'last: Internal error: last: fetch failed',
    ])

    const none = await open({ sillage: nameless })
    assert.deepEqual(none.given, [['sillage', 'broken', 'broken-one', 'last'], []], 'an error that names none')
    assert.deepEqual(none.goose.of('agent.notice').map(({ details }) => details), [{ agent: 'Goose', servers: ['sillage', 'broken', 'broken-one', 'last'] }])
    // Started by the opening that failed.
    none.goose.runner.sillageToolsStarted()
    assert.equal(none.goose.of('mcp.updated').length, 1)
  }
})

test('a refusal that is not about the servers is not tried again', async (t) => {
  for (const [error, code] of [
    [{ code: -32000, message: 'Authentication required' }, 'acp_sign_in_required'],
    // The unknown sessions of goose, kimi, gemini and glm-acp-agent.
    [{ code: -32002, message: 'Resource not found' }, 'acp_start_failed'],
    [{ code: -32602, message: 'Invalid params: Unknown sessionId: former' }, 'acp_start_failed'],
    [{ code: -32603, message: 'Internal error', data: { details: 'Invalid session identifier "former".' } }, 'acp_start_failed'],
    [{ code: -32603, message: 'Internal error', data: { details: 'Session not found: former' } }, 'acp_start_failed'],
  ] as const) {
    const goose = await converse(t, { ...announces({ loadSession: true }), replies: { 'session/load': { error } } }, { servers: [stdio('files')], resumeSessionId: 'former' })
    await assert.rejects(goose.runner.start(), { code })
    assert.equal((await goose.received('session/load')).length, 1, error.message)
    assert.deepEqual(goose.events, [])
  }
})

test('a server of a kind the agent does not take is not sent, and says why', async (t) => {
  const goose = await converse(t, announces({ mcpCapabilities: { sse: true } }), { servers: [remote('web', 'http'), remote('stream', 'sse'), stdio('files')] })
  await goose.runner.start()
  assert.deepEqual(((await goose.received('session/new'))[0]!.mcpServers as McpServer[]).map(({ name }) => name), ['stream', 'files'])
  assert.deepEqual(states(goose.of('mcp.updated')), ['web: This agent does not support HTTP servers', 'stream: configured', 'files: configured'])
  assert.deepEqual(goose.of('agent.notice'), [], 'nothing failed')

  assert.equal(await goose.runner.applyConfig(goose.ctx.config), true)
  goose.state.servers = [stdio('files')]
  assert.equal(await goose.runner.applyConfig(goose.ctx.config), false, 'given when a session opens')
})

test('a server is shown given until a call to it succeeds, or until it speaks for itself', async (t) => {
  const calls = (...frames: object[]) => script({ steps: frames.map((frame, index) => update({ sessionUpdate: 'tool_call', toolCallId: `call-${index}`, kind: 'other', ...frame })) })
  const goose = await converse(t, {}, { servers: ['files', 'sillage', 'my-notes'].map(stdio) })
  await goose.runner.start()
  assert.deepEqual(states(goose.of('mcp.updated')), ['files: configured', 'sillage: configured', 'my-notes: configured'])
  const from = goose.events.length
  await goose.turn(calls(
    { title: 'files/list', status: 'failed' },
    { title: 'Read a note', name: 'mcp__my_notes__read', status: 'completed' },
    { title: 'my-notes__read', status: 'completed' },
    { title: 'src/files', status: 'completed' },
  ))
  assert.deepEqual(states(goose.of('mcp.updated', from)), ['files: configured', 'sillage: configured', 'my-notes: connected'])
  assert.deepEqual(goose.of('mcp.updated', from).map(({ servers }) => servers[2]!.tools), [['read']], 'said once')
  assert.deepEqual(goose.of('tool.started', from).map(({ name, presentation }) => ({ name, ...presentation })), [
    { name: 'files/list' }, { name: 'my-notes/read', title: 'Read a note' }, { name: 'my-notes/read', title: 'my-notes__read' }, { name: 'src/files', origin: 'native' },
  ])
  goose.runner.sillageToolsStarted()
  assert.deepEqual(states(goose.of('mcp.updated', from)), ['files: configured', 'sillage: connected', 'my-notes: connected'])
})

test('Sillage says that its tools were not started, once, after a first turn without them', async (t) => {
  const open = (announced: boolean, resumeSessionId: string | null = null, servers = [stdio('sillage')]) =>
    converse(t, announces({ loadSession: true }), { servers, resumeSessionId }).then(async (goose) => {
      const starting = goose.runner.start()
      if (announced) goose.runner.sillageToolsStarted()
      await starting
      await goose.turn('One')
      await goose.turn('Two')
      return goose
    })
  const [silent, ...others] = await Promise.all([open(false), open(true), open(false, 'former'), open(false, null, [])])
  await silent.until(() => silent.of('agent.notice').length > 0, 'notice')
  await delay(300)
  assert.deepEqual(silent.of('agent.notice').map(({ code, message, details }) => ({ code, message, details })), [
    { code: 'acp_tools_not_seen', message: "Goose did not start Sillage's tools: it cannot use them here", details: { agent: 'Goose' } },
  ])
  assert.deepEqual(others.map((goose) => goose.of('agent.notice')), [[], [], []], 'not when they were, when the session is an earlier one, or when none was given')
  assert.deepEqual(states(others[0]!.of('mcp.updated')), ['sillage: connected'], 'an announcement made while the session opens counts')
})

// Options

const OPTIONS = [select('model', 'model', 'small', 'small', 'large'), select('thinking', 'thought_level', 'low', 'low', 'high'), select('mode', 'mode', 'auto', 'auto', 'approve'), select('tone', null, 'plain', 'plain', 'warm')]

test('the conversation takes the value the agent kept, and says why', async (t) => {
  const goose = await converse(t, {
    session: { configOptions: OPTIONS },
    replies: { 'session/set_config_option mode': { error: { code: -32603, message: 'Approve is off for k-0123' } }, 'session/set_config_option tone': { keeps: true } },
  }, { choices: { model: 'large', mode: 'approve', options: { tone: 'warm' } }, launch: { env: { KEY: '{{secret.KEY}}' }, secrets: { KEY: 'k-0123' } } })
  await goose.runner.start()
  assert.deepEqual(goose.of('agent.notice').map(({ code, level, message, details }) => ({ code, level, message, details })), [
    { code: 'acp_option_not_applied', level: 'warning', message: 'Goose kept PLAIN; it did not switch to WARM', details: { agent: 'Goose', requested: 'WARM', kept: 'PLAIN', reason: null } },
    {
      code: 'acp_option_not_applied', level: 'warning', message: 'Goose kept AUTO; it did not switch to APPROVE: Approve is off for {{secret.KEY}}',
      details: { agent: 'Goose', requested: 'APPROVE', kept: 'AUTO', reason: 'Approve is off for {{secret.KEY}}' },
    },
  ])
  assert.deepEqual(goose.configs, [{ ...goose.ctx.config, model: 'large', mode: 'auto', options: { tone: 'plain' } }])
  assert.equal(goose.runner.appliedConfig, goose.configs[0])
  assert.equal(goose.of('session.started')[0]!.model, 'large')
  assert.deepEqual(goose.of('agent_options.updated').map(({ options }) => options.map(({ current }) => current)), [['large', 'low', 'auto', 'plain']], 'once all are set')
})

test('options are set live between two turns, and a message waits for them', async (t) => {
  const goose = await converse(t, { session: { configOptions: OPTIONS }, replies: { 'session/set_config_option': { wait: 150 } } })
  await goose.runner.start()
  const wanted = { ...goose.ctx.config as AcpAgentConfig, model: 'large' }
  const changes = [goose.runner.applyConfig(wanted), goose.runner.applyConfig({ ...wanted, mode: 'approve' })]
  await goose.turn('Hello')
  assert.deepEqual(await Promise.all(changes), [true, true])
  const calls = (await goose.trace()).flatMap(({ received }) => (received?.method && received.method !== 'initialize' ? [[received.method, received.params.value]] : []))
  assert.deepEqual(calls, [['session/new', undefined], ['session/set_config_option', 'large'], ['session/set_config_option', 'approve'], ['session/prompt', undefined]])
  assert.deepEqual(goose.configs, [], 'nothing was refused')
  assert.equal((goose.runner.appliedConfig as AcpAgentConfig).mode, 'approve')

  await goose.runner.send(script({ steps: [{ wait: 200 }] }), [], [], [])
  assert.equal(await goose.runner.applyConfig(wanted), false, 'not during a turn')
})

test('a change of options that the agent did not survive names nothing of the machine', async (t) => {
  const goose = await converse(t, {
    session: { configOptions: OPTIONS }, replies: { 'session/set_config_option': { before: [{ stderr: 'panic at /home/me\n' }, { exit: 5 }] } },
  })
  await goose.runner.start()
  // A rejection would give its words to the thread (`LiveConfig.reload`).
  assert.equal(await goose.runner.applyConfig({ ...goose.ctx.config as AcpAgentConfig, model: 'large' }), false)
  assert.doesNotMatch(JSON.stringify(goose.events), /node|panic/)
  assert.deepEqual(goose.configs, [])
})

test('the configuration follows what the agent changes, not the echo of what was asked', async (t) => {
  const now = (mode: string, model = 'small') => update({ sessionUpdate: 'config_option_update', configOptions: OPTIONS.map((option) => ({ ...option, currentValue: { mode, model }[option.id] ?? option.currentValue })) })
  const goose = await converse(t, { session: { configOptions: OPTIONS }, replies: { 'session/set_config_option': { before: [now('approve')], after: [now('approve')] } } })
  await goose.runner.start()
  await goose.runner.applyConfig({ ...goose.ctx.config as AcpAgentConfig, mode: 'approve' })
  await goose.turn(script({ steps: [now('approve')] }))
  assert.deepEqual(goose.configs, [])
  const from = goose.events.length
  await goose.turn(script({ steps: [now('auto', 'large'), now('auto', 'large')] }))
  assert.deepEqual(goose.configs, [{ ...goose.ctx.config, model: 'large', mode: 'auto' }])
  assert.deepEqual(goose.of('agent_options.updated', from).map(({ options }) => options.map(({ current }) => current)), [['large', 'low', 'auto', 'plain']])

  // The older form, which names the mode alone.
  const gemini = await converse(t, { session: { modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }] } } })
  await gemini.runner.start()
  await gemini.turn(script({ steps: [update({ sessionUpdate: 'current_mode_update', currentModeId: 'plan' })] }))
  assert.deepEqual(gemini.configs.map(({ mode }) => mode), ['plan'])
})

// Frames

test('text and reasoning are blocks of their own, and what comes after a turn is a message', async (t) => {
  const goose = await converse(t, {})
  await goose.runner.start()
  const thought = (words: string) => update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: words } })
  const from = goose.events.length
  await goose.turn(script({
    steps: [
      update({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Echo' } }), thought('Let me '), thought('see.'), say('Here: '),
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'image', mimeType: 'image/png', data: 'YWJj' } }), say('done.'),
    ],
    after: [{ wait: 30 }, say('Late '), say('words.')],
  }))
  assert.deepEqual(goose.said(goose.events.slice(from)), [
    { type: 'thinking', text: 'Let me see.' }, { type: 'text', text: 'Here: ' }, { type: 'image', mimeType: 'image/png', url: 'data:image/png;base64,YWJj' }, { type: 'text', text: 'done.' },
  ])
  await goose.until(() => goose.said(goose.events.slice(from)).length > 4, 'late words')
  assert.deepEqual(goose.said(goose.events.slice(from)).slice(4), [{ type: 'text', text: 'Late words.' }])
  assert.equal(goose.of('message.delta', from).map(({ text }) => text).join(''), 'Here: done.', 'a piece would show the thread at work')
  assert.equal(goose.of('turn.started').length, 1)
  assert.deepEqual([goose.statuses.at(-1), working(goose.events)], ['idle', false])
})

test('what comes after a turn is never lost, and never leaves the thread at work', async (t) => {
  const goose = await converse(t, {})
  await goose.runner.start()
  const call = (sessionUpdate: string, toolCallId: string, more: object) => update({ sessionUpdate, toolCallId, title: toolCallId, content: [{ type: 'content', content: { type: 'text', text: 'Late output' } }], ...more })
  const image = update({ sessionUpdate: 'agent_message_chunk', content: { type: 'image', mimeType: 'image/png', data: 'YWJj' } })
  const later = (...steps: object[]) => script({
    steps: [call('tool_call', 'cut', { status: 'in_progress' }), call('tool_call', 'done', { status: 'completed' }), call('tool_call_update', 'done', { status: 'in_progress' })],
    after: [{ wait: 30 }, call('tool_call_update', 'cut', { status: 'in_progress' }), call('tool_call_update', 'cut', { status: 'completed' }), call('tool_call', 'new', { status: 'pending' }), ...steps],
  })
  const calls = (from: number) => goose.of('tool.started', from).map(({ toolCallId }) => toolCallId)

  await goose.turn(later(say('One')))
  await delay(100)
  // Before the silence that makes it a message, and before the next reply.
  let from = goose.events.length
  await goose.turn(script({ steps: [call('tool_call_update', 'cut', { status: 'in_progress' }), say('Two')] }))
  assert.deepEqual(goose.said(goose.events.slice(from)).map((block) => 'text' in block && block.text), ['One', 'Two'])
  assert.equal(goose.events[from]!.type, 'message.completed')
  assert.deepEqual(calls(0), ['cut', 'done'], 'a call that was closed stays closed, in the next turn too')

  from = goose.events.length
  await goose.runner.send(script({ steps: [call('tool_call', 'stopped', { status: 'in_progress' }), { wait: 60_000 }], after: [] }), [], [], [])
  await goose.until(() => calls(from).length > 0, 'call')
  await goose.runner.interrupt()
  await goose.until(() => goose.of('turn.completed', from).length > 0, 'end of the turn')
  assert.deepEqual([working(goose.events), goose.of('tool.completed', from).map(({ isError }) => isError)], [false, [true]])

  // The same ID again is another call.
  await goose.turn(later(say('Three'), image, say('Four')))
  assert.deepEqual(calls(from), ['stopped', 'cut', 'done'])
  await goose.until(() => goose.said().length > 3, 'image')
  await delay(100)
  await goose.runner.stop()
  assert.deepEqual(goose.said().map((block) => 'text' in block ? block.text : block.type), ['One', 'Two', 'Three', 'image', 'Four'])
  assert.equal(working(goose.events), false)
})

test('a call is shown under the name its kind stands for, always with its title and places', async (t) => {
  const goose = await converse(t, {})
  await goose.runner.start()
  // The last two are on every JavaScript object, whatever a table holds.
  const kinds = ['read', 'edit', 'execute', 'search', 'fetch', 'delete', 'move', 'think', 'switch_mode', 'other', 'constructor', '__proto__']
  const journal = await goose.turn(script({ steps: [
    ...kinds.map((kind) => update({ sessionUpdate: 'tool_call', toolCallId: kind, kind, title: `Does ${kind}`, locations: [{ path: `/${kind}` }], status: 'completed' })),
    // `null` says that nothing changed; the description and the output of a call come in pieces.
    update({ sessionUpdate: 'tool_call', toolCallId: 'ls', kind: 'execute', title: 'shell', status: 'pending' }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'ls', title: 'List files', kind: null, status: 'in_progress', rawInput: { command: 'ls' } }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'ls', title: null, content: [{ type: 'content', content: { type: 'text', text: 'a\n' } }] }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'ls', content: [{ type: 'content', content: { type: 'text', text: 'a\nb\n' } }] }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'ls', status: 'completed' }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'never-seen', status: 'completed' }),
    update({ sessionUpdate: 'tool_call', toolCallId: 'data', title: 'lookup', status: 'failed', rawOutput: { code: 3 } }),
    update({ sessionUpdate: 'tool_call', toolCallId: 'open', title: 'wait', status: 'in_progress' }),
  ] }))
  const started = journal.flatMap((event) => (event.type === 'tool.started' ? [event] : []))
  assert.deepEqual(started.slice(0, kinds.length).map(({ name, presentation }) => [name, presentation]), [
    ...[['Read', 'read'], ['Edit', 'edit'], ['Bash', 'execute'], ['Grep', 'search'], ['WebFetch', 'fetch']].map(([name, kind]) => [name, { title: `Does ${kind}`, paths: [`/${kind}`] }]),
    ...['delete', 'move', 'think', 'switch_mode', 'other', 'constructor', '__proto__'].map((kind) => [`Does ${kind}`, { origin: 'native', paths: [`/${kind}`] }]),
  ])
  const ofCall = (id: string) => journal.filter((event) => 'toolCallId' in event && event.toolCallId === id).map((event) => ({ ...event, durationMs: undefined }))
  assert.deepEqual(ofCall('ls'), [
    { type: 'tool.started', toolCallId: 'ls', name: 'Bash', input: {}, presentation: { title: 'shell' }, parentToolCallId: null },
    { type: 'tool.input_updated', toolCallId: 'ls', name: 'Bash', input: { command: 'ls' }, presentation: { title: 'List files' } },
    { type: 'tool.output_delta', toolCallId: 'ls', chunk: 'a\n' },
    { type: 'tool.output_delta', toolCallId: 'ls', chunk: 'b\n' },
    { type: 'tool.completed', toolCallId: 'ls', output: 'a\nb\n', isError: false },
  ].map((event) => ({ ...event, durationMs: undefined })))
  assert.deepEqual(ofCall('never-seen'), [])
  assert.deepEqual(['data', 'open'].map((id) => ofCall(id).at(-1)).map((event) => event?.type === 'tool.completed' && [event.output, event.isError]), [[{ code: 3 }, true], ['Tool execution interrupted', true]])
})

test('an edit is the files its diffs changed, once it succeeded, with the frames behind it', async (t) => {
  const goose = await converse(t, {})
  await goose.runner.start()
  const change = (path: string, oldText: string | null) => ({ path: join(goose.cwd, path), oldText, newText: 'b' })
  const diff = (path: string, oldText: string | null) => ({ type: 'diff', ...change(path, oldText) })
  await goose.turn(script({ steps: [
    update({ sessionUpdate: 'tool_call', toolCallId: 'good', title: 'Edit', kind: 'edit', status: 'pending', content: [diff('a.txt', 'a'), diff('new.txt', null)] }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'good', status: 'completed' }),
    update({ sessionUpdate: 'tool_call', toolCallId: 'bad', title: 'Edit', kind: 'edit', status: 'failed', content: [diff('c.txt', 'a')] }),
  ] }))
  assert.deepEqual(goose.of('file.edited').map(({ toolCallId, path, action }) => [toolCallId, path, action]), [['good', 'a.txt', 'modified'], ['good', 'new.txt', 'created']])
  const raw = goose.raws[goose.events.findIndex((event) => event.type === 'tool.completed')] as { update: Record<string, unknown>; diffs: unknown[] }
  assert.equal(raw.update.title, 'Edit')
  assert.deepEqual(raw.diffs, [change('a.txt', 'a'), change('new.txt', null)])
  assert.deepEqual(['a.txt', 'new.txt'].map((path) => [describeEdit(raw, goose.cwd, path).kind, describeEdit(raw, goose.cwd, path).partial]), [['patch', true], ['patch', false]], 'an excerpt says that it is one')
})

test('plans, titles, commands and the context window are followed; the rest is logged once a kind', async (t) => {
  const logs = captureProcessLogs(t)
  const goose = await converse(t, { commands: [{ name: 'plan', description: '' }] }, { launch: { env: { KEY: '{{secret.KEY}}' }, secrets: { KEY: 'k-0123' } } })
  await goose.runner.start()
  const from = goose.events.length
  const entry = (content: string, status: string) => ({ content, status, priority: 'medium' })
  const listed = (...names: string[]) => update({ sessionUpdate: 'available_commands_update', availableCommands: names.map((name) => ({ name, description: '' })) })
  await goose.turn(script({ steps: [
    update({ sessionUpdate: 'plan', entries: [entry('Read', 'completed'), entry('Write', 'pending')] }),
    update({ sessionUpdate: 'plan_update', plan: { type: 'items', planId: 'p', entries: [entry('Write', 'in_progress'), entry('Test', 'cancelled'), { content: 'Ship' }] } }),
    update({ sessionUpdate: 'plan_removed', planId: 'another' }),
    update({ sessionUpdate: 'plan_removed', planId: 'p' }),
    // glm-acp-agent names no title, kimi repeats its commands, goose counts what it cost.
    update({ sessionUpdate: 'session_info_update', updatedAt: '2026-12-24T10:00:00Z' }), update({ sessionUpdate: 'session_info_update', title: 'Fix login' }),
    listed('plan'), listed('plan', 'compact'), listed('plan', 'compact'),
    update({ sessionUpdate: 'usage_update', used: 50_000, size: 200_000, cost: { amount: 3, currency: 'USD' } }),
    update({ sessionUpdate: 'notice', text: 'k-0123' }), update({ sessionUpdate: 'notice', text: 'again' }), update({ sessionUpdate: 'subagent_update' }),
    { frame: { method: 'qwen/notify/session/mode-update', params: { sessionId: goose.sessions[0], mode: 'plan' } } },
    { frame: { method: 'session/update', params: { sessionId: 'another', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Theirs' } } } } },
    { frame: { id: null, error: { code: -32700, message: 'Parse error' } } }, { line: 'not a frame' },
  ], stop: 'max_tokens' }))
  assert.deepEqual(goose.of('plan.updated', from).map(({ items }) => items), [
    [{ text: 'Read', status: 'completed' }, { text: 'Write', status: 'pending' }], [{ text: 'Write', status: 'in_progress' }, { text: 'Test', status: 'pending' }, { text: 'Ship', status: 'pending' }], [],
  ])
  assert.equal(await goose.runner.suggestedTitle(), 'Fix login')
  assert.deepEqual(goose.of('commands.updated', from).map(({ commands }) => commands.map(({ name }) => name)), [['plan', 'compact']])
  assert.deepEqual(goose.of('usage.updated', from).map(({ context: window, costUsd, inputTokens }) => ({ window, costUsd, inputTokens })), [
    { window: { usedTokens: 50_000, maxTokens: 200_000, ratio: 0.25 }, costUsd: 0, inputTokens: 0 },
  ])
  assert.deepEqual([...new Set(goose.events.slice(from).map(({ type }) => type))], ['turn.started', 'plan.updated', 'commands.updated', 'usage.updated', 'turn.completed'])
  const unknown = logs.filter(({ msg }) => msg === 'unknown session update')
  assert.deepEqual(unknown.map(({ level }) => level), ['debug', 'debug'])
  assert.match(String(unknown[0]!.update), /\{\{secret\.KEY\}\}/)
})

test('how a turn ended is what the agent said, without tokens nor cost', async (t) => {
  const goose = await converse(t, {})
  await goose.runner.start()
  for (const stop of ['end_turn', 'max_tokens', 'max_turn_requests', 'refusal', 'cancelled']) await goose.turn(script({ stop }))
  assert.deepEqual(goose.of('turn.completed').map(({ stopReason, outcome }) => [stopReason, outcome]), [
    ['completed', 'completed'], ['max_tokens', 'failed'], ['max_turn_requests', 'failed'], ['refusal', 'failed'], ['interrupted', 'interrupted'],
  ])
  assert.ok(goose.of('turn.completed').every(({ costUsd, inputTokens, outputTokens }) => costUsd + inputTokens + outputTokens === 0))
})

test('an error to a message says what the agent said; a missing sign-in says that, and starts it again', async (t) => {
  const goose = await converse(t, {
    ...announces({ loadSession: true }),
    replies: { 'session/prompt': [{ error: { code: -32603, message: 'Internal error', data: { message: 'quota of k-0123 used up' } } }, { error: { code: -32000, message: 'Authentication required for /home/me' } }] },
  }, { launch: { env: { KEY: '{{secret.KEY}}' }, secrets: { KEY: 'k-0123' } } })
  await goose.runner.start()
  await goose.turn('One')
  assert.equal((await goose.received('initialize')).length, 1)
  await goose.turn('Two')
  assert.deepEqual(goose.of('error').map(({ code, message }) => [code, message]), [
    ['acp_turn_failed', 'Goose could not answer: Internal error: quota of {{secret.KEY}} used up'], ['acp_sign_in_required', 'Goose is not signed in. Ask an administrator.'],
  ])
  assert.deepEqual(goose.of('turn.completed').map(({ outcome }) => outcome), ['failed', 'failed'])
  assert.deepEqual(goose.reports.map(({ failure }) => failure && [failure.code, failure.stage, failure.message]), [null, ['acp_sign_in_required', 'session', 'Authentication required for /home/me']])
  await goose.turn('Three')
  assert.deepEqual((await goose.received('session/load')).map(({ sessionId }) => sessionId), [goose.sessions[0]], 'the credentials may have been read at the start')
})

// What the agent asks

const ask = (method: string, params: object) => ({ ask: { method, params } })

test('a permission is asked with the choices of the agent, and allowing once never allows for good', async (t) => {
  const goose = await converse(t, {})
  await goose.runner.start()
  const permission = (...options: string[]) => script({ steps: [
    update({ sessionUpdate: 'tool_call', toolCallId: 'rm', title: 'Shell', kind: 'execute', status: 'pending', rawInput: { command: 'rm a' }, locations: [{ path: '/a' }] }),
    ask('session/request_permission', { toolCall: { toolCallId: 'rm', title: 'Delete a file', kind: null }, options: options.map((kind) => ({ optionId: `id-${kind}`, name: kind, kind })) }),
  ] })
  const decide = async (decision: PermissionDecision, ...options: string[]) => {
    const asked = goose.of('permission.requested').length
    const ended = goose.of('turn.completed').length
    await goose.runner.send(permission(...options), [], [], [])
    await goose.until(() => goose.of('permission.requested').length > asked, 'permission')
    const card = goose.of('permission.requested').at(-1)!
    assert.equal(goose.runner.resolvePermission(card.requestId, decision), true)
    await goose.until(() => goose.of('turn.completed').length > ended, 'end of the turn')
    return card
  }
  const card = await decide(allowed, 'allow_once', 'allow_always', 'reject_once')
  assert.deepEqual({ toolName: card.toolName, input: card.input, title: card.title, description: card.description }, { toolName: 'Bash', input: { command: 'rm a' }, title: 'Delete a file', description: '/a' })
  assert.deepEqual(card.suggestions.map(({ id, label, scope, behavior }) => [id, label, scope, behavior]), [
    ['id-allow_once', 'allow_once', 'once', 'allow'], ['id-allow_always', 'allow_always', 'session', 'allow'], ['id-reject_once', 'reject_once', 'once', 'deny'],
  ])
  // A choice that no card could show or send back.
  const unreadable = [{ optionId: 'x', kind: 'allow_once' }, { optionId: 1, name: 'Yes', kind: 'allow_once' }, { optionId: 'y', name: 'Yes' }]
  const permits = (options: object[]) => script({ steps: [ask('session/request_permission', { toolCall: { toolCallId: 'rm' }, options })] })
  assert.equal((await goose.turn(permits(unreadable))).some(({ type }) => type === 'permission.requested'), false, 'nobody could answer')
  await goose.runner.send(permits([...unreadable, { optionId: 'z', name: 'Yes', kind: 'allow_once' }]), [], [], [])
  await goose.until(() => goose.of('permission.requested').length === 2, 'permission')
  assert.deepEqual(goose.of('permission.requested')[1]!.suggestions.map(({ id }) => id), ['z'])
  goose.runner.resolvePermission(goose.of('permission.requested')[1]!.requestId, allowed)
  await goose.until(() => goose.of('turn.completed').length === 3, 'end of the turn')
  await decide({ ...allowed, scope: 'session' }, 'allow_once', 'allow_always')
  await decide({ ...allowed, decision: 'denied' }, 'allow_once', 'reject_once')
  await decide(allowed, 'allow_always', 'reject_always')
  assert.deepEqual((await goose.answers()).map((answer) => (answer as { outcome: unknown }).outcome), [
    { outcome: 'selected', optionId: 'id-allow_once' }, { outcome: 'cancelled' }, { outcome: 'selected', optionId: 'z' }, { outcome: 'selected', optionId: 'id-allow_always' }, { outcome: 'selected', optionId: 'id-reject_once' }, { outcome: 'cancelled' },
  ])
})

test('a form of choices is a question, another one a form, and a link opens at a click', async (t) => {
  const color = { type: 'string', title: 'Color', oneOf: [{ const: 'r', title: 'Red' }, { const: 'g', title: 'Green' }] }
  const form = (properties: object) => ask('elicitation/create', { mode: 'form', message: 'Which one?', requestedSchema: { type: 'object', properties } })
  const link = (url: string) => ask('elicitation/create', { mode: 'url', message: 'Sign in', elicitationId: 'e', url })
  const steps = [form({ color }), form({ color, note: { type: 'string', title: 'Note' } }), link('https://example.com/device'), link('javascript:alert(1)')]
  const goose = await converse(t, {})
  await goose.runner.start()
  const ended = goose.turn(script({ steps }))
  await goose.until(() => goose.of('question.requested').length > 0, 'question')
  const [question] = goose.of('question.requested')
  assert.deepEqual(question!.questions.map(({ question: asked, allowOther, options }) => ({ asked, allowOther, options: options.map(({ label }) => label) })), [{ asked: 'Which one?', allowOther: false, options: ['Red', 'Green'] }])
  goose.runner.answerQuestion(question!.requestId, { status: 'answered', answers: { color: ['Green'] }, decidedBy: 'owner' })
  await goose.until(() => goose.of('elicitation.requested').length === 1, 'form')
  goose.runner.resolveElicitation(goose.of('elicitation.requested')[0]!.requestId, accepted({ color: 'r', note: 'Dark' }))
  await goose.until(() => goose.of('elicitation.requested').length === 2, 'link')
  const card = goose.of('elicitation.requested')[1]!
  assert.deepEqual({ serverName: card.serverName, mode: card.mode, message: card.message, url: card.url }, { serverName: 'Goose', mode: 'url', message: 'Sign in', url: 'https://example.com/device' })
  goose.runner.resolveElicitation(card.requestId, accepted())
  await ended
  assert.deepEqual(await goose.answers(), [{ action: 'accept', content: { color: 'g' } }, { action: 'accept', content: { color: 'r', note: 'Dark' } }, { action: 'accept' }, { action: 'decline' }])

  const scheduled = await converse(t, {}, { scheduled: true })
  await scheduled.runner.start()
  await scheduled.turn(script({ steps: [link('https://example.com/device')] }))
  assert.deepEqual(await scheduled.answers(), [{ action: 'decline' }])
  assert.deepEqual(scheduled.of('elicitation.requested'), [])
})

test('what nobody can answer is answered at once', async (t) => {
  const permission = ask('session/request_permission', { toolCall: { toolCallId: 'x' }, options: [] })
  const opening = { before: [permission, ask('elicitation/create', { mode: 'form', message: '', requestedSchema: {} })] }
  const goose = await converse(t, { ...announces({ loadSession: true }), replies: { 'session/load': opening } }, { resumeSessionId: 'former' })
  await goose.runner.start()
  await goose.turn(script({ steps: [
    // Of a mode that was not announced.
    { frame: { id: 'later', method: 'elicitation/create', params: { sessionId: 'former', mode: 'voice', message: 'Speak' } } },
    ask('session/request_permission', { sessionId: 'another', toolCall: { toolCallId: 'x' }, options: [] }), ask('fs/read_text_file', { path: '/etc/passwd' }), ask('elicitation/create', { mode: 'form', sessionId: 'another' }),
  ] }))
  assert.deepEqual(await goose.answers(), [
    { outcome: { outcome: 'cancelled' } }, { action: 'cancel' }, { outcome: { outcome: 'cancelled' } }, { error: { code: -32601, message: 'Method not found: fs/read_text_file' } }, { action: 'cancel' },
  ])
  assert.deepEqual((await goose.trace()).find(({ received }) => received?.id === 'later')?.received?.result, { action: 'decline' })
  assert.deepEqual([goose.of('permission.requested'), goose.of('elicitation.requested')], [[], []])
})

// End

test('an agent that leaves during a turn is said to have stopped, without its stderr, and comes back with the next message', async (t) => {
  const goose = await converse(t, announces({ loadSession: true }))
  await goose.runner.start()
  await goose.runner.send(script({ steps: [say('Half'), update({ sessionUpdate: 'tool_call', toolCallId: 'ls', title: 'ls', status: 'pending' }), { stderr: 'panic at /home/me\n' }, { wait: 50 }, { exit: 3 }] }), [], [], [])
  await goose.until(() => goose.of('session.ended').length > 0, 'end of the session')
  assert.deepEqual(goose.of('error').map(({ code, message }) => [code, message]), [['runner_failed', 'Goose stopped unexpectedly (3).']])
  assert.deepEqual(goose.said(), [{ type: 'text', text: 'Half' }])
  assert.deepEqual(goose.of('tool.completed').map(({ isError }) => isError), [true])
  assert.ok(!JSON.stringify(goose.events).includes('panic'))
  await goose.turn('Again')
  assert.deepEqual((await goose.received('session/load')).map(({ sessionId }) => sessionId), [goose.sessions[0]])
})

test('an agent that ignores a cancellation is stopped, and the next message starts it again', async (t) => {
  const goose = await converse(t, announces({ loadSession: true }))
  await goose.runner.start()
  await goose.runner.send(script({ steps: [say('On'), { wait: 60_000 }], ignoreCancel: true }), [], [], [])
  await goose.until(() => goose.of('message.delta').length > 0, 'reply')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await goose.runner.interrupt()
  t.mock.timers.tick(14_999)
  assert.deepEqual(goose.of('turn.completed'), [])
  t.mock.timers.tick(1)
  t.mock.timers.reset()
  assert.deepEqual(goose.of('turn.completed').map(({ outcome }) => outcome), ['interrupted'])
  await goose.turn('Again')
  const launches = (await goose.trace()).flatMap(({ launch }) => (launch ? [launch.pid] : []))
  assert.equal(launches.length, 2)
  assert.equal(running(launches[0]!), false)
})

test('a stopped session leaves nothing running, and one stopped while it opens says nothing of the agent', async (t) => {
  const goose = await converse(t, { orphan: true, deaf: true })
  await goose.runner.start()
  const [launch, orphan] = await goose.trace() as [Required<TraceEntry>, { orphan: number }]
  await goose.runner.send(script({ steps: [ask('session/request_permission', { toolCall: { toolCallId: 'x', title: 'Shell' }, options: [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }] })] }), [], [], [])
  await goose.until(() => goose.of('permission.requested').length > 0, 'permission')
  await goose.runner.stop()
  assert.equal(goose.of('permission.resolved').length, 1, 'no card waits for ever')
  assert.equal(running(launch.launch.pid), false)
  assert.equal(running(orphan.orphan), false)

  // Before the agent answered, then while its banner is awaited: an agent slow to leave (`deaf`) does not end that wait.
  for (const [scenario, met] of [
    [{ replies: { 'session/new': { silent: true } } }, 'session/new'],
    [{ deaf: true, replies: { 'session/new': { after: [ask('fs/read_text_file', {})] } } }, 'answer'],
  ] as const) {
    const slow = await converse(t, scenario)
    const starting = assert.rejects(slow.runner.start())
    while (!(await slow.trace()).some((entry) => met === 'answer' ? 'answer' in entry : entry.received?.method === met)) await delay(5)
    await Promise.all([slow.runner.stop(), starting])
    assert.deepEqual([slow.reports, slow.events, slow.sessions], [[], [], []], met)
  }
})

test('a message stopped while it waits for the agent never reaches it', async (t) => {
  const slow = { wait: 400 }
  const option = async (goose: Conversation) => { void goose.runner.applyConfig({ ...goose.ctx.config as AcpAgentConfig, model: 'large' }) }
  const start = async (goose: Conversation) => {
    await goose.turn(script({ after: [{ exit: 3 }] }))
    await goose.until(() => goose.of('session.ended').length > 0, 'end of the session')
  }
  for (const [what, keepWaiting, reopening] of [
    ['for an option', option, slow], ['for a start', start, slow], ['for a start that fails', start, { ...slow, error: { code: -32603, message: 'Overloaded' } }],
  ] as const) {
    const goose = await converse(t, {
      ...announces({ loadSession: true }), session: { configOptions: OPTIONS }, replies: { 'session/set_config_option': slow, 'session/load': reopening },
    })
    await goose.runner.start()
    await keepWaiting(goose)
    const from = goose.events.length
    const sent = goose.runner.send('Delete everything', [], [], [])
    await delay(100)
    await goose.runner.interrupt()
    await goose.runner.interrupt()
    assert.deepEqual(goose.of('turn.completed', from).map(({ outcome }) => outcome), ['interrupted'], `${what}: at once, and once`)
    assert.equal(goose.statuses.at(-1), 'idle')
    const settled = goose.statuses.length
    await sent
    await goose.until(() => goose.statuses.length > settled, 'idle, for what was queued meanwhile')
    assert.equal(goose.statuses.at(-1), 'idle')
    assert.ok(!(await goose.prompts()).flat().some(({ text }) => text?.includes('Delete')), what)
    assert.deepEqual([goose.of('error', from), working(goose.events)], [[], false])
    if ('error' in reopening) continue
    assert.deepEqual(goose.said(await goose.turn('Again')), [{ type: 'text', text: 'Fixture reply.' }])
  }
})
