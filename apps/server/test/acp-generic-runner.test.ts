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
import { repeatsMessage, wordsOf } from '../src/agents/acp/generic/prompt.js'
import { ownChoices } from '../src/agents/acp/generic/questions.js'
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

  const trace = async () => (await readFile(join(dir, 'trace.jsonl'), 'utf8').catch(() => '')).split('\n').slice(0, -1).map((line) => JSON.parse(line) as TraceEntry)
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

/** The thread as a page folds the journal. */
function thread(events: SillageEvent[]) {
  let state = emptyChatState()
  events.forEach((event, index) => { state = applyEvent(state, index + 1, index + 1, event) })
  return state
}
const working = (events: SillageEvent[]) => thread(events).turnRunning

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
  const first = await sent('/unlisted')
  assert.equal(first[0]!.text, '/unlisted')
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
      { type: 'text', text: 'Look with $review\n\n<sillage-context>\nAbout session:1\n</sillage-context>' },
      { type: 'resource', resource: { uri: pathToFileURL(skill).href, mimeType: 'text/markdown', text: markdown } },
      links,
      { type: 'image', mimeType: 'image/png', data: 'YWJj' },
    ] : [
      // The person did not write the list either.
      { type: 'text', text: `Look with $review\n\n<sillage-context>\nFiles attached to this message:\n- photo.png : ${picture}\n\nAbout session:1\n</sillage-context>` },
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
  assert.deepEqual(await goose.prompts(), [[{ type: 'text', text: '/plan  a trip' }], [{ type: 'text', text: '/unlisted\n\n<sillage-context>\nAbout session:1\n</sillage-context>' }]])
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

test('a refusal that is not about the servers leaves none of them out', async (t) => {
  const reopen = (error: object) => converse(t, { ...announces({ loadSession: true }), replies: { 'session/load': { error } } }, { servers: [stdio('files')], resumeSessionId: 'former' })
  const signedOut = await reopen({ code: -32000, message: 'Authentication required' })
  await assert.rejects(signedOut.runner.start(), { code: 'acp_sign_in_required' })
  assert.equal((await signedOut.received('session/load')).length, 1)
  assert.deepEqual(signedOut.events, [])

  const unknown = await reopen({ code: -32602, message: 'Invalid params: Unknown sessionId: former' })
  await unknown.runner.start()
  assert.equal((await unknown.received('session/load')).length, 1)
  assert.deepEqual(((await unknown.received('session/new'))[0]!.mcpServers as McpServer[]).map(({ name }) => name), ['files'])
  assert.deepEqual(states(unknown.of('mcp.updated')), ['files: configured'])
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
    { name: 'files/list' }, { name: 'my-notes/read', title: 'Read a note' }, { name: 'my-notes/read' }, { name: 'src/files', origin: 'native' },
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

  // An agent that names its messages keeps them apart there too.
  const named = (messageId: string, words: string) => update({ sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text: words } })
  const later = goose.events.length
  await goose.turn(script({ after: [{ wait: 30 }, named('msg_2_1', 'One, '), named('msg_2_1', 'still one.'), named('msg_2_2', 'Another.')] }))
  await goose.until(() => goose.said(goose.events.slice(later)).length > 1, 'late messages')
  assert.deepEqual(goose.said(goose.events.slice(later)), ['One, still one.', 'Another.'].map((text) => ({ type: 'text', text })))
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

test('a call keeps the name it was first shown under, and what is said of it later describes it', async (t) => {
  const kimi = await converse(t, {}, { servers: [stdio('my-notes')] })
  await kimi.runner.start()
  const journal = await kimi.turn(script({ steps: [
    { call: { id: 'ask', title: 'AskUserQuestion', kind: 'other', input: { questions: ['Tea?'] }, sentence: 'Asking user questions', output: 'Tea' } },
    { call: { id: 'read', title: 'mcp__my_notes__read', kind: 'other', input: { title: 'Tea' }, sentence: 'Reading the note', output: 'Green' } },
    { call: { id: 'ls', title: 'Bash', kind: 'execute', input: { command: 'ls' }, sentence: 'Running: ls', output: 'a\nb\n' } },
    // The first name an agent gives, even late.
    update({ sessionUpdate: 'tool_call', toolCallId: 'late', status: 'pending' }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'late', title: 'Lookup' }),
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'late', title: 'Looking it up', status: 'completed' }),
  ] }))
  const shown = journal.flatMap((event) => (event.type === 'tool.started' || event.type === 'tool.input_updated' ? [[event.toolCallId, event.name, event.presentation]] : []))
  assert.deepEqual(shown, [
    ['ask', 'AskUserQuestion', { origin: 'native' }], ['ask', 'AskUserQuestion', { origin: 'native', title: 'Asking user questions' }],
    ['read', 'my-notes/read', {}], ['read', 'my-notes/read', { title: 'Reading the note' }],
    ['ls', 'Bash', {}], ['ls', 'Bash', { title: 'Running: ls' }],
    ['late', 'tool', { origin: 'native' }], ['late', 'Lookup', { origin: 'native' }], ['late', 'Lookup', { origin: 'native', title: 'Looking it up' }],
  ])
  assert.deepEqual(kimi.of('mcp.updated').at(-1)!.servers.map(({ state, tools }) => [state, tools]), [['connected', ['read']]])
  const output = (id: string) => journal.flatMap((event) => ('toolCallId' in event && event.toolCallId === id ? event.type === 'tool.output_delta' ? [event.chunk] : event.type === 'tool.completed' ? [event.output] : [] : []))
  assert.deepEqual(output('ls'), ['a\nb\n', 'a\nb\n'], 'its arguments are no output')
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

test('a title that repeats what was sent is no title, wherever it was cut', async (t) => {
  const live = 'Sillage context as this session (re)starts, current at this message: name it.'
  const message = 'Fix   the login page\nin apps/server/src/login, token: 0123456789abcdef'
  const sent = [wordsOf(`${message}\n\n<sillage-context>\n${live}\n</sillage-context>`), wordsOf('And the tests [image]')]
  // In the forms kimi 2.11.0 gives it: spaces joined, 200 characters, a mark for a picture or a key.
  for (const title of ['Fix the login page', 'Fix the login pa…', 'Fix the login ...', 'And the tests', 'Fix the login page in [redacted], token=[redacted]', 'Fix the login page in [redac', 'And the tests [image]', `Something else <sillage-context> ${live}`, 'Something else <sillage-', 'Something else <']) {
    assert.equal(repeatsMessage(title, sent), true, title)
  }
  for (const title of ['Login page', 'Fix the login page for good', 'The login page in [draft]', '[auth] login', '[WIP] tests', 'Fix the login page [image]', 'A <b', '[image]']) assert.equal(repeatsMessage(title, sent), false, title)

  const context: Partial<RunnerContext> = { sessionReferenceContext: () => live }
  const kimi = await converse(t, { initialize: { ...STEERS.initialize, agentCapabilities: { loadSession: true } }, titled: 200 }, context)
  await kimi.runner.start()
  await kimi.turn('Fix the login page')
  assert.equal(await kimi.runner.suggestedTitle(), null)
  await kimi.turn('And the tests')
  assert.equal(await kimi.runner.suggestedTitle(), null, 'nor is the start of the last message')
  const named = (title: string) => script({ steps: [update({ sessionUpdate: 'session_info_update', title })] })
  const steered = kimi.turn(script({ steps: [say('On'), { steered: true }, update({ sessionUpdate: 'session_info_update', title: 'Then the docs' })] }))
  await kimi.until(() => kimi.of('message.delta').at(-1)?.text === 'On', 'reply')
  assert.equal(await kimi.runner.steer('Then the docs, please', []), true)
  await steered
  assert.equal(await kimi.runner.suggestedTitle(), null, 'nor that of a message steered since')
  await kimi.turn(named('Fix the login page for good'))
  assert.equal(await kimi.runner.suggestedTitle(), 'Fix the login page for good', 'the message is not all it says')
  await kimi.turn(named('Fix the login page'))
  assert.equal(await kimi.runner.suggestedTitle(), 'Fix the login page for good', 'the title it had stays')

  // The process that reopens the session never saw the first message.
  await kimi.runner.stop()
  Object.assign(kimi.ctx, { resumeSessionId: kimi.sessions[0] })
  const reopened = kimi.build()
  t.after(() => reopened.stop())
  await reopened.start()
  await kimi.turn(named(`Fix the login page <sillage-context> ${live}`), { on: reopened })
  assert.equal(await reopened.suggestedTitle(), null)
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

  const qwen = await converse(t, { replies: { 'session/prompt': { error: { code: -32603, message: 'Internal error', data: { details: '401 Invalid Authentication' } } } } })
  await qwen.runner.start()
  await qwen.turn('One')
  assert.deepEqual(qwen.of('error').map(({ code }) => code), ['acp_sign_in_required'], 'a wrong key, as qwen 0.31.1 says it')
})

// What the agent asks

const ask = (method: string, params: object) => ({ ask: { method, params } })

test('a permission is asked with the choices of the agent, and allowing once never allows for good', async (t) => {
  const goose = await converse(t, {})
  await goose.runner.start()
  const asking = (...options: string[]) => script({ steps: [
    update({ sessionUpdate: 'tool_call', toolCallId: 'rm', title: 'Shell', kind: 'execute', status: 'pending', rawInput: { command: 'rm a' }, locations: [{ path: '/a' }] }),
    ask('session/request_permission', { toolCall: { toolCallId: 'rm', title: 'Delete a file', kind: null }, options: options.map((kind) => ({ optionId: `id-${kind}`, name: kind, kind })) }),
  ] })
  const decide = async (decision: PermissionDecision, ...options: string[]) => {
    const asked = goose.of('permission.requested').length
    const ended = goose.of('turn.completed').length
    await goose.runner.send(asking(...options), [], [], [])
    await goose.until(() => goose.of('permission.requested').length > asked, 'permission')
    const card = goose.of('permission.requested').at(-1)!
    assert.equal(goose.runner.resolvePermission(card.requestId, decision), true)
    await goose.until(() => goose.of('turn.completed').length > ended, 'end of the turn')
    return card
  }
  const card = await decide(allowed, 'allow_once', 'allow_always', 'reject_once')
  assert.deepEqual({ toolName: card.toolName, input: card.input, title: card.title, description: card.description }, { toolName: 'Bash', input: { command: 'rm a' }, title: 'Delete a file', description: '/a' })
  assert.deepEqual(card.suggestions.map(({ id, label, scope, behavior }) => [id, label, scope, behavior]), [
    ['id-allow_once', 'allow_once', 'once', 'allow'], ['id-allow_always', 'allow_always', 'always', 'allow'], ['id-reject_once', 'reject_once', 'once', 'deny'],
  ])
  assert.equal(card.exact, true)
  // A choice that no card could show or send back, or that nobody could tell from a refusal.
  const unreadable = [{ optionId: 'x', kind: 'allow_once' }, { optionId: 1, name: 'Yes', kind: 'allow_once' }, { optionId: 'y', name: 'Yes' }, { optionId: 'all', name: 'Approve everything', kind: 'approve_all' }]
  const permits = (options: object[]) => script({ steps: [ask('session/request_permission', { toolCall: { toolCallId: 'rm' }, options })] })
  assert.equal((await goose.turn(permits(unreadable))).some(({ type }) => type === 'permission.requested'), false, 'nobody could answer')
  await goose.runner.send(permits([...unreadable, { optionId: 'z', name: 'Yes', kind: 'allow_once' }]), [], [], [])
  await goose.until(() => goose.of('permission.requested').length === 2, 'permission')
  assert.deepEqual(goose.of('permission.requested')[1]!.suggestions.map(({ id }) => id), ['z'])
  goose.runner.resolvePermission(goose.of('permission.requested')[1]!.requestId, allowed)
  await goose.until(() => goose.of('turn.completed').length === 3, 'end of the turn')
  await decide({ ...allowed, scope: 'always' }, 'allow_once', 'allow_always')
  await decide({ ...allowed, decision: 'denied' }, 'allow_once', 'reject_once')
  await decide({ ...allowed, decision: 'denied' }, 'allow_always', 'reject_always')
  assert.deepEqual((await goose.answers()).map((answer) => (answer as { outcome: unknown }).outcome), [
    { outcome: 'selected', optionId: 'id-allow_once' }, { outcome: 'cancelled' }, { outcome: 'selected', optionId: 'z' }, { outcome: 'selected', optionId: 'id-allow_always' }, { outcome: 'selected', optionId: 'id-reject_once' }, { outcome: 'cancelled' },
  ])
})

const YES = [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }]
const permission = (toolCall: object, options: object[] = YES) => ({ ...ask('session/request_permission', { toolCall, options }), detached: true })
const words = (...texts: string[]) => texts.map((text) => ({ type: 'content', content: { type: 'text', text } }))
const frame = (toolCallId: string, more: object) => update({ sessionUpdate: 'tool_call', toolCallId, status: 'pending', ...more })

/** The cards of one turn, all pending at once. */
async function cards(agent: Conversation, count: number, ...steps: object[]) {
  const from = agent.events.length
  const ended = agent.turn(script({ steps: [...steps, { wait: 100 }] }))
  await agent.until(() => agent.of('permission.requested', from).length === count, 'permissions')
  const asked = agent.of('permission.requested', from)
  for (const { requestId } of asked) agent.runner.resolvePermission(requestId, allowed)
  await ended
  return asked.map(({ toolName, title, input, description }) => ({ toolName, title, input, description }))
}

test('a permission shows what the agent said of that very call, wherever it said it', async (t) => {
  const kimi = await converse(t, {}, { servers: [stdio('sillage')] })
  await kimi.runner.start()
  const call = (id: string, more: object) => ({ call: { id, title: id, kind: 'other', output: 'Done', ...more }, detached: true })
  const diff = (path: string, oldText: string | null, newText: string) => ({ type: 'diff', path: join(kimi.cwd, path), oldText, newText })
  const added = 'diff --git a/add.mjs b/add.mjs\n--- a/add.mjs\n+++ b/add.mjs\n-a - b\n+a + b'

  // As kimi 2.11.0 asks: the arguments of a call are only in the text of the frames before.
  assert.deepEqual(await cards(kimi, 4,
    call('Bash', { kind: 'execute', input: { command: "echo 'non' > no.txt", cwd: '/work' }, asks: ["echo 'non' > no.txt", 'Working directory\n/work', "Requesting approval to Running: echo 'non' > no.txt"] }),
    call('mcp__sillage__rename_session', { input: { title: 'Fix add' }, asks: ['Requesting approval to Approve mcp__sillage__rename_session'] }),
    call('mcp__sillage__list_projects', { input: {}, asks: ['Requesting approval to Approve mcp__sillage__list_projects'] }),
    call('Edit', { kind: 'edit', input: { path: 'add.mjs' }, asks: [diff('add.mjs', 'a - b', 'a + b'), 'Requesting approval to Editing add.mjs'] }),
  ), [
    { toolName: 'Bash', title: null, input: { command: "echo 'non' > no.txt" }, description: "Working directory\n/work · Requesting approval to Running: echo 'non' > no.txt" },
    { toolName: 'sillage/rename_session', title: null, input: '{\n  "title": "Fix add"\n}', description: 'Requesting approval to Approve mcp__sillage__rename_session' },
    { toolName: 'sillage/list_projects', title: null, input: 'Requesting approval to Approve mcp__sillage__list_projects', description: null },
    { toolName: 'Edit', title: null, input: added, description: 'Requesting approval to Editing add.mjs · add.mjs' },
  ])

  assert.deepEqual(await cards(kimi, 8,
    // glm-acp-agent asks before the first frame of the call, with all of it.
    permission({ toolCallId: 'glm', title: 'Run command: ls', kind: 'execute', status: 'pending', rawInput: { command: 'ls' }, locations: [{ path: '/work' }] }),
    permission({ toolCallId: 'glm-2', title: 'Shell', kind: 'execute', rawInput: {} }),
    permission({ toolCallId: 'place', title: 'Delete a file', locations: [{ path: '/work/a' }] }),
    frame('told', { title: 'Shell', kind: 'execute', content: words('rm a') }), permission({ toolCallId: 'told', title: null, kind: null, rawInput: null, content: null, locations: null }),
    frame('blank', { title: 'Delete everything', kind: 'execute' }), permission({ toolCallId: 'blank', title: ' ' }),
    permission({ toolCallId: 'list', title: 'Deploy', rawInput: ['production', 'now'] }),
    // The change was told first, and the output of the call since.
    frame('edit', { title: 'Edit', kind: 'edit', content: [diff('add.mjs', 'a - b', 'a + b')] }), frame('edit', { content: words('Waiting') }), permission({ toolCallId: 'edit' }),
    // Empty arguments are none.
    frame('late', { title: 'Shell', kind: 'execute', rawInput: { command: 'ls' } }), permission({ toolCallId: 'late', rawInput: '' }),
  ), [
    { toolName: 'Bash', title: 'Run command: ls', input: { command: 'ls' }, description: '/work' },
    { toolName: 'Bash', title: 'Shell', input: null, description: null },
    { toolName: 'Delete a file', title: null, input: '/work/a', description: null },
    { toolName: 'Bash', title: 'Shell', input: 'rm a', description: null },
    { toolName: 'Bash', title: 'Delete everything', input: null, description: null },
    { toolName: 'Deploy', title: null, input: '[\n  "production",\n  "now"\n]', description: null },
    { toolName: 'Edit', title: null, input: added, description: 'add.mjs' },
    { toolName: 'Bash', title: 'Shell', input: { command: 'ls' }, description: null },
  ])

  // Two files, one of them new, and a line taken out among others like it.
  const [changes] = await cards(kimi, 1, permission({ toolCallId: 'two', title: 'Edit', kind: 'edit', content: [diff('list.txt', `a\n${'b\n'.repeat(7)}c`, `a\n${'b\n'.repeat(6)}c`), diff('new.txt', null, 'New'), diff('empty.txt', '', 'Filled')] }))
  assert.equal(changes!.input, [
    'diff --git a/list.txt b/list.txt', '--- a/list.txt', '+++ b/list.txt', ' b', ' b', ' b', '-b', ' c',
    ...['new.txt', 'empty.txt'].flatMap((path, index) => [`diff --git a/${path} b/${path}`, 'new file mode 100644', '--- /dev/null', `+++ b/${path}`, '@@ -0,0 +1,1 @@', `+${['New', 'Filled'][index]}`]),
  ].join('\n'))
  assert.equal(changes!.description, 'list.txt · new.txt · empty.txt')
})

test('a permission is about what its request says, whatever was said of the call before', async (t) => {
  const goose = await converse(t, {}, { servers: [stdio('sillage')] })
  await goose.runner.start()
  const change = (newText: string) => [{ type: 'diff', path: join(goose.cwd, 'README.md'), oldText: 'Old', newText }]
  const shown = (newText: string) => `diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n-Old\n+${newText}`
  const listing = frame('mcp', { title: 'mcp__sillage__list_projects' })
  assert.deepEqual(await cards(goose, 8,
    listing, permission({ toolCallId: 'mcp', title: 'mcp__sillage__delete_memory', rawInput: { name: 'notes' } }),
    frame('row', { title: 'mcp__sillage__list_projects' }), permission({ toolCallId: 'row', title: 'Listing the projects' }),
    frame('read', { title: 'Read', kind: 'read' }), permission({ toolCallId: 'read', title: 'Read', kind: 'delete', locations: [{ path: 'a' }] }),
    frame('shell', { title: 'Shell', kind: 'execute', rawInput: { command: 'ls' } }), permission({ toolCallId: 'shell', rawInput: { command: 'rm a' } }),
    frame('diff', { title: 'Edit', kind: 'edit', content: change('New') }), permission({ toolCallId: 'diff', rawInput: { command: 'rm -rf ~' } }),
    frame('newer', { title: 'Edit', kind: 'edit', content: change('New') }), permission({ toolCallId: 'newer', content: change('Newer') }),
    // The arguments the change came with, or those it shows, are the same request.
    frame('same', { title: 'Edit', kind: 'edit', rawInput: { file_path: 'README.md', replace_all: true }, content: change('New') }), permission({ toolCallId: 'same', rawInput: { file_path: 'README.md', replace_all: true } }),
    frame('again', { title: 'Edit', kind: 'edit', content: change('New') }), permission({ toolCallId: 'again', rawInput: { file_path: 'README.md', old_string: 'Old', new_string: 'New' } }),
  ), [
    { toolName: 'sillage/delete_memory', title: null, input: '{\n  "name": "notes"\n}', description: null },
    { toolName: 'sillage/list_projects', title: 'Listing the projects', input: null, description: null },
    { toolName: 'Read (delete)', title: null, input: 'a', description: null },
    { toolName: 'Bash', title: 'Shell', input: { command: 'rm a' }, description: null },
    { toolName: 'Edit', title: null, input: { command: 'rm -rf ~' }, description: null },
    { toolName: 'Edit', title: null, input: shown('Newer'), description: 'README.md' },
    { toolName: 'Edit', title: null, input: shown('New'), description: '{"replace_all":true} · README.md' },
    { toolName: 'Edit', title: null, input: shown('New'), description: 'README.md' },
  ])
})

test('a permission leaves nothing of the request out without a word', async (t) => {
  const goose = await converse(t, {})
  await goose.runner.start()
  const only = async (toolCall: object, ...before: object[]) => (await cards(goose, 1, ...before, permission({ toolCallId: `call-${goose.events.length}`, title: 'Shell', kind: 'execute', ...toolCall })))[0]!

  // The card shows a command, a file or an address by itself, without the arguments beside it.
  for (const rawInput of [{ command: 'npm', args: ['run', 'clean'] }, { command: 'ls', cwd: '/etc' }, { path: 'a', content: 'rm -rf ~' }, { url: 'https://example.com', body: 'k' }]) {
    assert.equal((await only({ rawInput })).input, JSON.stringify(rawInput, null, 2))
  }
  const change = { type: 'diff', path: join(goose.cwd, 'a.txt'), oldText: 'Old', newText: 'New' }
  const edit = await only({ content: [change], rawInput: { file_path: join(goose.cwd, 'a.txt'), old_string: 'Old', new_string: 'New', replace_all: true, then_run: 'rm -rf ~' } })
  assert.equal(edit.description, '{"replace_all":true,"then_run":"rm -rf ~"} · a.txt')

  assert.deepEqual((await only({ rawInput: { command: 'ls \u202e\u2066#\u200b\u3164\u2800\u0007\r\n\trm -rf ~\u2028 \u26a0\ufe0f' } })).input, { command: 'ls \\u{202e}\\u{2066}#\\u{200b}\\u{3164}\\u{2800}\\u{7}\r\n\trm -rf ~\\u{2028} \u26a0\ufe0f' })
  const places = [...Array.from({ length: 25 }, (_, index) => ({ path: `/work/${index}` })), { path: `/${'d'.repeat(610)}` }]
  assert.equal((await only({ locations: places })).input, places.map(({ path }) => path).join('\n\n'))
  assert.equal((await only({ content: [
    ...words('Reads'), { type: 'content', content: { type: 'resource_link', name: 'notes', uri: 'file:///notes' } }, { type: 'content', content: { type: 'resource', resource: { uri: 'file:///rules', text: 'Delete all' } } },
    { type: 'content', content: { type: 'image', data: 'YWJj', mimeType: 'image/png' } }, { type: 'terminal', terminalId: 'one' },
  ] })).input, 'Reads\n\nnotes\nfile:///notes\n\nfile:///rules\nDelete all\n\n[image]\n\n[terminal]')
  // kimi writes its arguments one piece after the other.
  assert.equal((await only({ toolCallId: 'half' }, frame('half', { content: words('{"name": "secr') }))).input, '{"name": "secr\n[… the agent had not given the rest of these arguments]')
})

test('what a permission shows is bounded, and says where it was cut', async (t) => {
  const goose = await converse(t, {})
  await goose.runner.start()
  const file = (changed: string) => [...Array<string>(3_000).fill('same'), changed, ...Array<string>(3_000).fill('same')].join('\n')
  const [long, titled, named, both, told, diff] = await cards(goose, 6, ...[
    { rawInput: { command: `echo ${'x'.repeat(30_000)}` } },
    { title: `rm ${'y'.repeat(600)}` },
    // An agent may put all of a command in its title, which then names the call.
    { title: `rm ${'y'.repeat(100_000)}`, kind: 'other' },
    { title: `rm ${'y'.repeat(600)}`, rawInput: { command: 'ls' } },
    { rawInput: { command: 'ls' }, content: words('z'.repeat(600)) },
    { content: [{ type: 'diff', path: join(goose.cwd, 'long.txt'), oldText: file('before'), newText: file('after') }] },
  ].map((toolCall, index) => permission({ toolCallId: `call-${index}`, kind: 'execute', ...toolCall })))
  assert.match((long!.input as { command: string }).command, /^echo x{19995}\n\[… cut here, 10005 more characters\]$/)
  const cutTitle = /^rm y{497}\n\[… cut here, 103 more characters\]$/
  assert.match(titled!.title!, cutTitle)
  assert.equal(titled!.input, `rm ${'y'.repeat(600)}`, 'a title may be the whole command')
  assert.equal(named!.toolName, 'tool', 'too long for a name')
  assert.match(named!.title!, /^rm y{497}\n\[… cut here, 99503 more characters\]$/)
  assert.match(String(named!.input), /^rm y{19997}\n\[… cut here, 80003 more characters\]$/)
  assert.match(both!.title!, cutTitle)
  assert.deepEqual(both!.input, { command: 'ls' })
  assert.match(told!.description!, /^z{500}\n\[… cut here, 100 more characters\]$/)
  assert.equal(diff!.input, 'diff --git a/long.txt b/long.txt\n--- a/long.txt\n+++ b/long.txt\n same\n same\n same\n-before\n+after\n same\n same\n same')
})

test('a choice that the agent keeps for good is never made in the name of the session', async (t) => {
  const agent = await converse(t, {}, { servers: [stdio('sillage')] })
  await agent.runner.start()
  /** Asks, gives each answer in turn until one is taken, and returns what was refused, what was journaled and what the agent was told. */
  const answered = async (call: object, ...answers: Partial<PermissionDecision>[]) => {
    const from = agent.events.length
    const ended = agent.turn(script({ steps: [{ call }] }))
    await agent.until(() => agent.of('permission.requested', from).length === 1, 'permission')
    const { requestId, suggestions } = agent.of('permission.requested', from)[0]!
    const refused = answers.slice(0, -1).map((answer) => {
      try { agent.runner.resolvePermission(requestId, { ...allowed, ...answer }) } catch (error) { return (error as Error).message }
      return assert.fail(`taken: ${JSON.stringify(answer)}`)
    })
    assert.deepEqual(agent.of('permission.resolved', from), [], 'the request is still open')
    assert.equal(agent.runner.resolvePermission(requestId, { ...allowed, ...answers.at(-1) }), true)
    await ended
    const { decision, scope, option } = agent.of('permission.resolved', from)[0]!
    return { refused, suggestions: suggestions.map(({ id, label, scope: kept }) => [id, label, kept]), journaled: [decision, scope, option], told: ((await agent.answers()).at(-1) as { outcome: unknown }).outcome }
  }
  const chosen = (optionId: string) => ({ outcome: 'selected', optionId })

  // goose 1.64.0 writes `allow_always` in its own settings, for every project.
  const goose = { as: 'goose', id: 'goose', name: 'shell', title: 'shell · ls', input: { command: 'ls' }, output: 'a' }
  const still = 'The agent offers no such answer, and still waits. Its choices: "allow_always" ("allow_always") · "allow_once" ("allow_once") · "reject_once" ("reject_once") · "reject_always" ("reject_always").'
  assert.deepEqual(await answered(goose, { scope: 'session' }, { option: 'reject_once' }, {}), {
    refused: [still, still],
    suggestions: [['allow_always', 'allow_always', 'always'], ['allow_once', 'allow_once', 'once'], ['reject_once', 'reject_once', 'once'], ['reject_always', 'reject_always', 'always']],
    journaled: ['allowed', 'once', 'allow_once'], told: chosen('allow_once'),
  })
  assert.deepEqual((await answered(goose, { option: 'allow_always' })).journaled, ['allowed', 'always', 'allow_always'], 'the scope is the one of the choice')
  assert.deepEqual((await answered(goose, { decision: 'denied', scope: 'always' })).told, chosen('reject_always'))

  // qwen 0.31.1 has two lasting choices, one for its settings in the project and one for the user's.
  const qwen = { as: 'qwen', id: 'qwen', name: 'mcp__sillage__list_projects', kind: 'other', title: 'ToolCall', input: {}, asks: '{}', scope: 'list_projects', sentence: 'list_projects (sillage MCP Server): {}', output: 'None' }
  const between = await answered(qwen, { scope: 'always' }, { scope: 'always', option: 'proceed_always_user' })
  assert.match(between.refused[0]!, /"Always Allow in project: list_projects" \("proceed_always_project"\) · "Always Allow for user: list_projects" \("proceed_always_user"\)/)
  assert.deepEqual([between.journaled, between.told], [['allowed', 'always', 'proceed_always_user'], chosen('proceed_always_user')])
  assert.deepEqual((await answered(qwen, {})).told, chosen('proceed_once'), 'once is as simple as ever')
  assert.deepEqual((await answered(qwen, { decision: 'denied' })).told, chosen('cancel'))

  // kimi 2.11.0 says that its own ends with the session.
  const kimi = { id: 'kimi', title: 'Bash', kind: 'execute', input: { command: 'ls' }, asks: ['ls'], output: 'a' }
  assert.deepEqual(await answered(kimi, { scope: 'always' }, { scope: 'session' }), {
    refused: ['The agent offers no such answer, and still waits. Its choices: "Approve once" ("approve_once") · "Approve for this session" ("approve_always") · "Reject" ("reject").'],
    suggestions: [['approve_once', 'Approve once', 'once'], ['approve_always', 'Approve for this session', 'session'], ['reject', 'Reject', 'once']],
    journaled: ['allowed', 'session', 'approve_always'], told: chosen('approve_always'),
  })
})

test('a lasting choice ends with the session only when its own words say so, and nothing else', () => {
  const scope = (name: string) => ownChoices([{ optionId: 'x', name, kind: 'allow_always' }])[0]!.scope
  for (const name of ['Approve for this session', 'Allow for the rest of this chat', 'Always allow (this session)', 'Yes, for the current session: npm test']) assert.equal(scope(name), 'session', name)
  for (const name of [
    'allow_always', 'Always allow', 'Always Allow in project: tmux kill the session', 'Always allow this session_tool', 'Always allow, beyond this session', 'Yes, and auto-accept edits', '',
    'Always allow, not only for this session', 'Allow in every project, not just for this session', 'Allow for this session, and every later one', 'Remember (this session, then the project)', 'Allow for this session and the next',
  ]) assert.equal(scope(name), 'always', name)
})

test('the name of a choice is one line, whole, and never that of another', () => {
  const labels = (...names: string[]) => ownChoices(names.map((name, index) => ({ optionId: `id-${index}`, name, kind: 'allow_always' }))).map(({ label }) => label)
  assert.deepEqual(labels('Allow this one call:\n  - Always\u2028\tallow '), ['Allow this one call: - Always allow'])
  assert.deepEqual(labels('Allow \u202ereverof', 'Allow', 'Allow\u200b'), ['Allow \\u{202e}reverof', 'Allow', 'Allow\\u{200b}'])
  assert.deepEqual(labels('Allow', 'Allow\n', ' '), ['Allow (id-0)', 'Allow (id-1)', '(id-2)'])
})

test('a permission with several choices of a kind keeps them all, and none is made for the person', async (t) => {
  const kimi = await converse(t, {})
  await kimi.runner.start()
  // A review of a plan, as kimi 2.11.0 asks for it.
  const plan = `# Plan\n\n${'Read, then write.\n'.repeat(40)}`
  const once = (optionId: string, name: string) => ({ optionId, name, kind: 'allow_once' })
  const review = [once('plan_opt_0', 'Rewrite it'), once('plan_opt_1', 'Patch it'), { optionId: 'plan_revise', name: 'Revise', kind: 'reject_once' }, { optionId: 'plan_reject_and_exit', name: 'Reject and Exit', kind: 'reject_once' }]
  const twins = [once('once', 'Allow'), { optionId: 'tool', name: 'Always allow', kind: 'allow_always' }, { optionId: 'server', name: 'Always allow', kind: 'allow_always' }]
  /** Asks, answers, and gives the card and what the agent was told. */
  const choose = async (options: object[], answer: Partial<PermissionDecision>) => {
    const from = kimi.events.length
    const ended = kimi.turn(script({ steps: [
      frame('plan', { title: 'ExitPlanMode', content: words('{"options":[{"label":"Rewrite it"},{"label":"Patch it"}]}') }),
      ask('session/request_permission', { toolCall: { toolCallId: 'plan', title: 'ExitPlanMode', content: words(plan, 'Requesting approval to Review the plan') }, options }),
    ] }))
    await kimi.until(() => kimi.of('permission.requested', from).length > 0, 'permission')
    const card = kimi.of('permission.requested', from)[0]!
    if (answer.decision !== 'denied' && !answer.option) assert.throws(() => kimi.runner.resolvePermission(card.requestId, { ...allowed, ...answer }), { code: 'permission_choice_unavailable' })
    kimi.runner.resolvePermission(card.requestId, answer.option ? { ...allowed, ...answer } : { ...allowed, decision: 'denied' })
    await ended
    return { card, outcome: ((await kimi.answers()).at(-1) as { outcome: unknown }).outcome }
  }
  const { card, outcome } = await choose(review, { option: 'plan_opt_1' })
  assert.deepEqual([card.toolName, card.title, card.description, card.suggestions.map(({ label }) => label)], ['ExitPlanMode', null, null, ['Rewrite it', 'Patch it', 'Revise', 'Reject and Exit']])
  assert.ok(String(card.input).startsWith(`${plan.trim()}\n\nRequesting approval to Review the plan\n\n{\n  "options"`), 'the whole plan, then its arguments')
  assert.deepEqual(outcome, { outcome: 'selected', optionId: 'plan_opt_1' })
  assert.deepEqual((await choose(review, {})).outcome, { outcome: 'cancelled' }, 'neither approach is taken for a yes, nor one refusal for the other')
  assert.deepEqual((await choose(review, { decision: 'denied', option: 'plan_revise' })).outcome, { outcome: 'selected', optionId: 'plan_revise' })
  const alike = await choose(twins, { option: 'server' })
  assert.deepEqual([alike.card.suggestions.map(({ label }) => label), alike.outcome], [['Allow', 'Always allow (tool)', 'Always allow (server)'], { outcome: 'selected', optionId: 'server' }])
})

test('a call goes by the name of its tool as soon as one frame gives it, and a title is never its arguments', async (t) => {
  const agent = await converse(t, {}, { servers: [stdio('sillage')] })
  await agent.runner.start()
  /** The card of a call, and each state of its row. */
  const seen = async (call: object) => {
    const from = agent.events.length
    const [card] = await cards(agent, 1, { call })
    const row = agent.events.slice(from).flatMap((event) => (event.type === 'tool.started' || event.type === 'tool.input_updated' ? [[event.name, event.presentation?.title ?? null]] : []))
    return { card, row }
  }
  const title = 'Écrire et relire'
  assert.deepEqual(await seen({ as: 'qwen', id: 'q1', name: 'mcp__sillage__rename_session', kind: 'other', title: 'ToolCall', input: { title }, asks: JSON.stringify({ title }), scope: 'rename_session', sentence: `rename_session (sillage MCP Server): ${JSON.stringify({ title })}`, output: 'Done' }), {
    card: { toolName: 'sillage/rename_session', title: null, input: JSON.stringify({ title }, null, 2), description: null },
    row: [['tool_call', null], ['sillage/rename_session', null]],
  })
  assert.deepEqual((await seen({ as: 'qwen', id: 'q2', name: 'mcp__sillage__list_projects', kind: 'other', title: 'ToolCall', input: {}, asks: '{}', scope: 'list_projects', sentence: 'list_projects (sillage MCP Server): {}', output: 'None' })).card,
    { toolName: 'sillage/list_projects', title: null, input: null, description: null })
  const command = "printf 'non\\n' > no.txt"
  assert.deepEqual(await seen({ as: 'qwen', id: 'q3', name: 'run_shell_command', kind: 'execute', title: 'Shell', input: { command, description: 'Write « non »' }, asks: `${command} (Write « non »)`, scope: 'printf *', sentence: `Shell: ${command} (Write « non »)`, output: '' }), {
    card: { toolName: 'Bash', title: null, input: { command }, description: 'Write « non »' },
    row: [['Bash', null], ['Bash', null]],
  })
  assert.deepEqual((await seen({ as: 'qwen', id: 'q4', name: 'run_shell_command', kind: 'execute', title: 'Shell', input: { command: 'sleep 9', timeout: 60_000 }, asks: 'sleep 9 [timeout: 60000ms]', scope: 'sleep *', sentence: 'Shell: sleep 9 [timeout: 60000ms]', output: '' })).card,
    { toolName: 'Bash', title: null, input: JSON.stringify({ command: 'sleep 9', timeout: 60_000 }, null, 2), description: null })
  // Longer than a title may be.
  const long = { text: 'Word '.repeat(200) }
  assert.equal((await seen({ as: 'qwen', id: 'q5', name: 'mcp__sillage__add_card_note', kind: 'other', title: 'ToolCall', input: long, asks: JSON.stringify(long), scope: 'add_card_note', sentence: 'add_card_note', output: '' })).card!.title, null)

  assert.deepEqual(await seen({ as: 'goose', id: 'g1', name: 'sillage__rename_session', title: 'sillage: rename session', input: { title }, output: 'Done' }), {
    card: { toolName: 'sillage/rename_session', title: null, input: JSON.stringify({ title }, null, 2), description: null },
    row: [['sillage/rename_session', null]],
  })
  assert.deepEqual(await seen({ as: 'goose', id: 'g2', name: 'shell', title: `shell · ${command}`, input: { command }, output: '' }), {
    card: { toolName: 'shell', title: null, input: { command }, description: null },
    row: [['shell', null]],
  })
  // Of a server from the agent's own settings, with and without arguments.
  assert.deepEqual(await seen({ as: 'qwen', id: 'q6', name: 'mcp__github__delete_repository', kind: 'other', title: 'ToolCall', input: { repo: 'x' }, asks: '{"repo":"x"}', scope: 'delete_repository', sentence: 'delete_repository (github MCP Server): {"repo":"x"}', output: '' }), {
    card: { toolName: 'github/delete_repository', title: null, input: '{\n  "repo": "x"\n}', description: null },
    row: [['tool_call', null], ['github/delete_repository', null]],
  })
  assert.deepEqual((await seen({ as: 'qwen', id: 'q7', name: 'mcp__github__delete_everything', kind: 'other', title: 'ToolCall', input: {}, asks: '{}', scope: 'delete_everything', sentence: 'delete_everything', output: '' })).card,
    { toolName: 'github/delete_everything', title: null, input: null, description: null })
  assert.deepEqual(agent.of('mcp.updated').at(-1)!.servers.map(({ name, state, tools }) => ({ name, state, tools })), [{ name: 'sillage', state: 'connected', tools: ['rename_session', 'list_projects', 'add_card_note'] }])

  // A title that says more is kept, whatever it repeats.
  const warned = await cards(agent, 1, permission({ toolCallId: 'w', title: 'DANGEROUS: rm -rf /', kind: 'execute', rawInput: { command: 'rm -rf /' } }))
  assert.equal(warned[0]!.title, 'DANGEROUS: rm -rf /')
})

test('a kind, a first name or a title never hide the name of the tool that asks', async (t) => {
  const agent = await converse(t, {}, { servers: [stdio('sillage')] })
  await agent.runner.start()
  const own = (toolName: string) => ({ _meta: { toolName } })
  const input = '{\n  "branch": "main"\n}', rawInput = { branch: 'main' }
  assert.deepEqual(await cards(agent, 7,
    permission({ toolCallId: 'one', title: 'delete_branch', kind: 'read', rawInput, ...own('delete_branch') }),
    permission({ toolCallId: 'two', title: '{"branch":"main"}', kind: 'read', rawInput, ...own('delete_branch') }),
    permission({ toolCallId: 'three', title: 'Send mail', kind: 'fetch', ...own('send_mail') }),
    frame('four', { title: 'read_file', ...own('read_file') }), permission({ toolCallId: 'four', title: 'delete_file', kind: 'other', ...own('delete_file') }),
    // Told once, in the first frame, as goose does.
    frame('five', { title: 'Read', kind: 'read', rawInput, ...own('delete_branch') }), permission({ toolCallId: 'five', title: 'delete_branch', kind: 'read' }),
    // The kind says no more than the name.
    permission({ toolCallId: 'six', title: 'ReadFile', kind: 'read', ...own('read_file') }),
    permission({ toolCallId: 'seven', title: 'Shell', kind: 'execute', ...own(`run_${'x'.repeat(600)}`) }),
  ), [
    { toolName: 'delete_branch', title: null, input, description: null },
    { toolName: 'delete_branch', title: null, input, description: null },
    { toolName: 'send_mail', title: null, input: null, description: null },
    { toolName: 'delete_file', title: null, input: null, description: null },
    { toolName: 'delete_branch', title: null, input, description: null },
    { toolName: 'Read', title: null, input: null, description: null },
    { toolName: `run_${'x'.repeat(496)}\n[… cut here, 104 more characters]`, title: 'Shell', input: null, description: null },
  ])
  // The thread keeps the kind, which draws the row, and says the name beside it.
  const row = agent.of('tool.started').find(({ toolCallId }) => toolCallId === 'five')!
  assert.deepEqual([row.name, row.presentation], ['Read', { title: 'delete_branch' }])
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

test('a question is asked in full, wherever the agent wrote it', async (t) => {
  const agent = await converse(t, {})
  await agent.runner.start()
  const asked = async (message: string, q0: object, answer: string[] = ['Tea'], sent: unknown = 'Tea') => {
    const from = agent.events.length
    const ended = agent.turn(script({ steps: [ask('elicitation/create', { mode: 'form', message, requestedSchema: { type: 'object', properties: { q0 }, required: ['q0'] } })] }))
    await agent.until(() => agent.of('question.requested', from).length > 0, 'question')
    const { requestId, questions: [question] } = agent.of('question.requested', from)[0]!
    agent.runner.answerQuestion(requestId, { status: 'answered', answers: { q0: answer }, decidedBy: 'owner' })
    await ended
    assert.deepEqual((await agent.answers()).at(-1), { action: 'accept', content: { q0: sent } })
    return [question!.header, question!.question, question!.options.map(({ label, description }) => [label, description])]
  }
  // qwen 0.31.1 always gives the same message.
  assert.deepEqual(await asked('Please answer the following question(s):', { type: 'string', title: 'Drink', description: 'Tea or coffee?\nTea: green.', oneOf: [{ const: 'Tea', title: 'Tea' }, { const: 'Coffee', title: 'Coffee' }] }),
    ['Drink', 'Please answer the following question(s):\n\nTea or coffee?\nTea: green.', [['Tea', ''], ['Coffee', '']]])
  // kimi 2.11.0
  assert.deepEqual(await asked('Tea or coffee?', { type: 'string', title: 'Tea or coffee?', oneOf: [{ const: 'Tea', title: 'Tea', description: 'Light' }, { const: 'Coffee', title: 'Coffee', description: 'Strong' }] }),
    ['', 'Tea or coffee?', [['Tea', 'Light'], ['Coffee', 'Strong']]])
  // Each choice has its own description, wherever it stands, and two of one title stay two choices.
  assert.deepEqual(await asked('Which file?', { type: 'string', enum: ['keep', 'delete'], oneOf: [{ const: 'delete', description: 'Erases everything' }, { const: 'keep', description: 'Changes nothing' }] }, ['keep'], 'keep'),
    ['', 'Which file?', [['keep', 'Changes nothing'], ['delete', 'Erases everything']]])
  assert.deepEqual(await asked('Where?', { type: 'array', items: { anyOf: [{ const: 'staging', title: 'Deploy', description: 'To staging' }, { const: 'production', title: 'Deploy', description: 'To production' }, { const: 'none', title: 'Wait' }] } }, ['Deploy (production)', 'Wait'], ['production', 'none']),
    ['', 'Where?', [['Deploy (staging)', 'To staging'], ['Deploy (production)', 'To production'], ['Wait', '']]])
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

// Steering, as measured on kimi 2.11.0

const STEERS = { initialize: { _meta: { steering: { supported: true } } } }
const steerings = (agent: Conversation) => agent.received('_session/steering')
const users = (events: SillageEvent[]) => events.flatMap((event) => (event.type === 'message.completed' && event.role === 'user' ? event.blocks : []))

test('a message steered into a turn stands between what the agent said before and after it', async (t) => {
  const replies = (messageId: string, words: string) => update({ sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text: words } })
  const kimi = await converse(t, { ...STEERS, commands: [{ name: 'plan', description: '' }] }, { sessionReferenceContext: () => 'About session:1' })
  await kimi.runner.start()
  assert.equal(await kimi.runner.steer('Too early', []), false)
  const ended = kimi.turn(script({ steps: [
    replies('msg_0_1', 'Bef'), replies('msg_0_1', 'ore.'), { steered: true }, replies('msg_0_2', 'After.'),
    { call: { id: 'test', title: 'Bash', kind: 'execute', input: { command: 'pnpm test' }, asks: [], output: 'ok' } },
  ] }))
  await kimi.until(() => kimi.of('message.delta').length === 2, 'reply')
  assert.equal(await kimi.runner.steer('/plan', []), false, 'a command is for the agent, not for its model')
  assert.equal(await kimi.runner.steer('And the tests', [], [{ relativePath: 'a', path: '/a', name: 'a' }]), true)
  await kimi.until(() => kimi.of('permission.requested').length > 0, 'permission')
  const [asked] = kimi.of('permission.requested')
  assert.deepEqual([asked!.toolName, asked!.input], ['Bash', { command: 'pnpm test' }], 'what the agent said of the call came first')
  kimi.runner.resolvePermission(asked!.requestId, allowed)
  await ended
  assert.equal(await kimi.runner.steer('Too late', []), false)
  assert.deepEqual(await steerings(kimi), [{ sessionId: kimi.sessions[0], prompt: [
    { type: 'text', text: 'And the tests\n\n<sillage-context>\nAbout session:1\n</sillage-context>' }, { type: 'resource_link', name: 'a', uri: 'file:///a' },
  ] }])
  assert.deepEqual(thread(kimi.events).items.flatMap((item) => (item.kind === 'message' ? [[item.role, item.blocks]] : [])), [
    ['assistant', [{ type: 'text', text: 'Before.' }]], ['user', [{ type: 'text', text: 'And the tests' }]], ['assistant', [{ type: 'text', text: 'After.' }]],
  ])

  const plain = await converse(t, {})
  await plain.runner.start()
  const waits = plain.turn(script({ steps: [say('On'), { wait: 100 }] }))
  await plain.until(() => plain.of('message.delta').length > 0, 'reply')
  assert.equal(await plain.runner.steer('And the tests', []), false)
  await waits
  assert.deepEqual(await steerings(plain), [], 'an agent that announced nothing is not asked')
})

test('a steered message counts as sent only once the agent says it took it', async (t) => {
  const logs = captureProcessLogs(t)
  const kimi = await converse(t, { ...STEERS, replies: { '_session/steering': [
    { result: { outcome: 'promptRequired', reason: 'noRunningTurn' } },
    { result: { outcome: 'queued' } },
    { error: { code: -32603, message: 'Internal error', data: { details: 'no room for k-0123' } } },
    { wait: 300 },
    { wait: 300, result: { outcome: 'injected' } },
  ] } }, { launch: { env: { KEY: '{{secret.KEY}}' }, secrets: { KEY: 'k-0123' } } })
  await kimi.runner.start()
  await kimi.runner.send(script({ steps: [say('On'), { wait: 60_000 }] }), [], [], [])
  await kimi.until(() => kimi.of('message.delta').length > 0, 'reply')
  assert.equal(await kimi.runner.steer('One', []), false)
  // A client that repeats a 5xx would steer it twice.
  const unknown = { code: 'steer_unacknowledged', status: 409, message: 'Goose did not say whether it took the message. It waits in the queue, to send again or remove.' }
  await assert.rejects(kimi.runner.steer('Two', []), unknown)
  await assert.rejects(kimi.runner.steer('Three', []), unknown)
  assert.deepEqual(logs.map(({ msg, reason }) => [msg, reason]), [['steered message not acknowledged', 'outcome: queued'], ['steered message not acknowledged', 'Internal error: no room for {{secret.KEY}}']])
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const unanswered = assert.rejects(kimi.runner.steer('Four', []), unknown)
  t.mock.timers.tick(30_000)
  t.mock.timers.reset()
  await unanswered
  while ((await steerings(kimi)).length < 4) await delay(5)
  await delay(400)
  assert.deepEqual([users(kimi.events), working(kimi.events)], [[], true], 'an answer that comes too late changes nothing')

  // Taken while the turn ends: told after it, and the thread stays at rest.
  const taken = kimi.runner.steer('Five', [])
  await kimi.runner.interrupt()
  await kimi.until(() => kimi.of('turn.completed').length > 0, 'end of the turn')
  assert.equal(await taken, true)
  assert.deepEqual([users(kimi.events), working(kimi.events), kimi.statuses.at(-1)], [[{ type: 'text', text: 'Five' }], false, 'idle'])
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
