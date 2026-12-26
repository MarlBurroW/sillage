import assert from 'node:assert/strict'
import { mkdir, symlink } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { eq } from 'drizzle-orm'
import Fastify, { type InjectOptions } from 'fastify'
import { conversations, projects, users } from '@sillage/db'
import type { ClaudeSessionDto, SillageEvent } from '@sillage/protocol'
import { checkAgent } from '../src/agents/acp/generic/handshake.js'
import { AppEvents } from '../src/events/app-events.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerNativeSessionImportRoutes } from '../src/http/routes/native-sessions.js'
import { writeInstructions } from '../src/instructions/store.js'
import { acpSessions, GOOSE } from './acp-session-support.js'

/** Sessions begun with an added agent outside Sillage: which are offered, and what an import journals. */

const KEEPS = { agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } }

type Update = Record<string, unknown>
const asked = (content: unknown, messageId?: string): Update => ({ sessionUpdate: 'user_message_chunk', content, ...(messageId ? { messageId } : {}) })
const words = (text: string) => ({ type: 'text', text })
const said = (text: string): Update => ({ sessionUpdate: 'agent_message_chunk', content: words(text) })
/** An agent that keeps `rows`, and replays `updates` of any session it is asked for. */
const keeper = (rows: unknown[], updates: Update[] = [], replies: object = {}) => ({
  initialize: KEEPS,
  replies: { 'session/list': { result: { sessions: rows } }, 'session/load': { before: updates.map((update) => ({ update })) }, ...replies },
})

async function imports(t: TestContext, scenario: object) {
  const h = await acpSessions(t, checkAgent)
  h.secrets.put('KEY', 'sk-secret-value')
  await h.add(await h.launch({ commands: [], ...scenario }, { env: { API_KEY: '{{secret.KEY}}' } }))
  h.db.insert(users).values({ id: 'other', username: 'other', displayName: 'Other', passwordHash: '', createdAt: 1 }).run()
  const app = Fastify()
  app.addHook('onRequest', async (request) => {
    request.user = h.db.select().from(users).where(eq(users.id, String(request.headers['x-user'] ?? 'owner'))).get()
  })
  registerErrorHandler(app)
  registerNativeSessionImportRoutes(app, h, { sessions: h.sessions, events: new AppEvents(), registry: h.registry })
  t.after(() => app.close())
  const call = async (method: InjectOptions['method'], path: string, user = 'owner') => {
    const response = await app.inject({ method, url: `/api/projects/${path}`, headers: { 'x-user': user } })
    return { status: response.statusCode, body: response.json() }
  }
  const adopt = (sessionId: string, user?: string, agent: string = GOOSE) => call('POST', `p/agent-sessions/${agent}/${encodeURIComponent(sessionId)}/import`, user)
  return {
    ...h,
    call,
    adopt,
    listed: async (): Promise<ClaudeSessionDto[]> => {
      const { status, body } = await call('GET', `p/agent-sessions/${GOOSE}`)
      assert.equal(status, 200, JSON.stringify(body))
      return body.sessions
    },
    /** The journal of the conversation that adopts `sessionId`. */
    adopted: async (sessionId: string) => {
      const { status, body } = await adopt(sessionId)
      assert.equal(status, 201, JSON.stringify(body))
      return { id: body.id as string, title: body.title as string, events: h.journal(body.id) }
    },
    refused: async (answer: ReturnType<typeof call>) => {
      const { status, body } = await answer
      return `${status} ${body.error?.code}`
    },
    received: async (method: string) => (await h.trace()).flatMap(({ received }) => (received?.method === method ? [received.params] : [])),
    rows: () => h.db.select().from(conversations).all(),
  }
}

/** Turns as the thread shows them: the message, then what came of it. */
function thread(events: SillageEvent[]): unknown[][] {
  const turns: unknown[][] = []
  for (const event of events) {
    if (event.type === 'message.completed' && event.role === 'user') turns.push([event.blocks.map((block) => (block.type === 'text' ? block.text : block.type))])
    else if (event.type === 'message.completed') turns.at(-1)!.push(...event.blocks.map((block) => (block.type === 'text' || block.type === 'thinking' ? `${block.type}: ${block.text}` : block.type)))
    else if (event.type === 'tool.completed') turns.at(-1)!.push(`tool: ${event.output}${event.isError ? ' (failed)' : ''}`)
  }
  return turns
}

test('an agent that lists every project’s sessions: only those of this folder are shown, or can be imported', async (t) => {
  const rows: unknown[] = []
  const h = await imports(t, { initialize: KEEPS })
  const [other, link] = [join(h.dir, 'other'), join(h.dir, 'link')]
  await mkdir(other)
  await mkdir(join(h.cwd, 'packages'))
  await symlink(h.cwd, link)
  rows.push(
    { sessionId: 'mine', cwd: h.cwd, title: 'Mine', updatedAt: '2026-12-20T10:00:00.000Z' },
    { sessionId: 'linked', cwd: link, title: 'By a link', updatedAt: '2026-12-21T10:00:00Z' },
    { sessionId: 'slash', cwd: `${h.cwd}/`, title: 'With a slash' },
    { sessionId: 'theirs', cwd: other, title: 'Theirs' },
    { sessionId: 'below', cwd: join(h.cwd, 'packages'), title: 'Below' },
    { sessionId: 'gone', cwd: join(h.dir, 'gone'), title: 'Gone' },
    { sessionId: 'nowhere', title: 'Nowhere' },
    // As this process would read it, which is not where the agent runs.
    { sessionId: 'relative', cwd: relative('.', h.cwd), title: 'Relative' },
    { sessionId: 'number', cwd: 1 },
    { sessionId: '', cwd: h.cwd },
    { cwd: h.cwd },
    null,
  )
  await h.launch(keeper(rows, [asked(words('Hello'))]))

  assert.deepEqual((await h.listed()).map(({ sessionId, lastModified }) => [sessionId, lastModified]), [
    ['linked', Date.parse('2026-12-21T10:00:00Z')], ['mine', Date.parse('2026-12-20T10:00:00Z')], ['slash', 0],
  ])
  assert.deepEqual(await h.received('session/list'), [{ cwd: h.cwd }], 'the folder goes with the request')
  const loads = await h.received('session/load')
  for (const sessionId of ['theirs', 'below', 'gone', 'nowhere', 'relative', 'number', 'unlisted']) {
    assert.equal(await h.refused(h.adopt(sessionId)), '404 transcript_not_found', sessionId)
  }
  assert.deepEqual(await h.received('session/load'), loads, 'none was asked for')
  assert.deepEqual(h.rows(), [])

  // From the other project, it is the one that can be.
  h.db.insert(projects).values({ id: 'q', name: 'Other', workspacePath: other, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  assert.deepEqual((await h.call('GET', `q/agent-sessions/${GOOSE}`)).body.sessions.map(({ sessionId }: ClaudeSessionDto) => sessionId), ['theirs'])
  assert.equal((await h.call('POST', `q/agent-sessions/${GOOSE}/theirs/import`)).status, 201)
  assert.deepEqual((await h.received('session/load')).map(({ sessionId, cwd }) => [sessionId, cwd]), [['theirs', other]])
})

test('sessions are read page by page, the newest first, and none is listed twice', async (t) => {
  const h = await imports(t, { initialize: KEEPS })
  const row = (index: number, more: object = {}) => ({ sessionId: `s${index}`, cwd: h.cwd, updatedAt: new Date(index * 1000).toISOString(), ...more })
  const pages = (...replies: object[]) => h.launch({ initialize: KEEPS, replies: { 'session/list': replies.map((result) => ({ result })) } })

  const all = Array.from({ length: 45 }, (_, index) => row(index + 1))
  await pages({ sessions: all.slice(0, 20), nextCursor: 'two' }, { sessions: all.slice(20, 44), nextCursor: 'three' }, { sessions: all.slice(43), nextCursor: null })
  assert.deepEqual((await h.listed()).map(({ sessionId }) => sessionId), all.slice(5).reverse().map(({ sessionId }) => sessionId))
  assert.deepEqual((await h.received('session/list')).map(({ cursor }) => cursor), [undefined, 'two', 'three'])

  await pages({ sessions: [row(1)], nextCursor: 'again' })
  assert.deepEqual((await h.listed()).map(({ sessionId }) => sessionId), ['s1'], 'an agent that ignores the cursor ends all the same')

  await pages({ sessions: [
    row(5, { title: 'x'.repeat(200) }),
    row(4, { title: 'Fix the login\n<sillage-context>\nAttached files' }),
    row(3, { title: '<sillage-context digest="0123456789abcdef">\nContext supplied by Sillage' }),
    row(2, { title: 'Use sk-secret-value' }),
    row(1, { title: null, updatedAt: 'yesterday' }),
  ] })
  const [long, ...others] = await h.listed()
  assert.deepEqual([long!.title.length, long!.title.at(-1)], [120, '…'])
  assert.deepEqual(others.map(({ title }) => title), ['Fix the login', 's3', 'Use {{secret.KEY}}', 's1'])
  assert.equal(others.at(-1)!.lastModified, 0, 'a date nobody can read')
})

test('an import journals the thread without a prompt, and without what Sillage once added to it', async (t) => {
  const files = '<sillage-context>\nAttached files:\n- /tmp/plan.pdf\n</sillage-context>'
  const context = '<sillage-context digest="24506b09acbb2bea">\nContext supplied by Sillage, not written by the user.\n</sillage-context>'
  const call = (toolCallId: string, more: object): Update => ({ sessionUpdate: 'tool_call', toolCallId, title: 'ls', kind: 'execute', status: 'pending', rawInput: { command: 'ls' }, ...more })
  const option = (currentValue: string) => [{ id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue, options: ['ask', 'auto'].map((value) => ({ value, name: value })) }]
  const updates: Update[] = [
    { sessionUpdate: 'usage_update', used: 10, size: 100 },
    // As goose does: one text, the blocks joined, with an ID.
    asked(words(`Read the plan\n\n${files}${context}`), 'm1'),
    asked({ type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' }, 'm1'),
    asked({ type: 'resource', resource: { uri: 'file:///skills/review/SKILL.md', text: 'The whole skill' } }, 'm1'),
    { sessionUpdate: 'agent_thought_chunk', content: words('Let me see.') },
    call('t1', {}),
    { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', content: [{ type: 'content', content: words('plan.pdf') }] },
    { sessionUpdate: 'config_option_update', configOptions: option('ask') },
    said('It is '), said('short.'),
    // Whole then cut anywhere, without an ID.
    asked(words('And ')), asked(words('now?\n\n<sillage-con')), asked(words('text digest="24506b09acbb2bea">\nRules.\n</sillage-context>')),
    call('t2', {}),
    // Two messages of a turn stopped before a word, then the block of Sillage as a message of its own.
    asked(words('Stop'), 'm3'), asked(words('Go on'), 'm4'), asked(words(context), 'm5'),
    said('Done.'),
  ]
  const h = await imports(t, { initialize: KEEPS })
  await h.launch({ ...keeper([{ sessionId: '20261225_1', cwd: h.cwd, title: 'The plan' }], updates), session: { configOptions: option('auto') } })
  const { id, title, events } = await h.adopted('20261225_1')

  assert.equal(title, 'The plan')
  assert.deepEqual(thread(events), [
    [['Read the plan', 'image', 'file:///skills/review/SKILL.md'], 'thinking: Let me see.', 'tool: plan.pdf', 'text: It is short.'],
    [['And now?'], 'tool: Tool execution interrupted (failed)'],
    [['Stop']],
    [['Go on'], 'text: Done.'],
  ])
  assert.doesNotMatch(JSON.stringify(events), /sillage-context|Attached files|Context supplied/)
  const types = events.map(({ type }) => type)
  assert.equal(types[0], 'session.started')
  assert.deepEqual([types.filter((type) => type === 'turn.started').length, types.filter((type) => type === 'turn.completed').length], [4, 4])
  assert.deepEqual(events.flatMap((event) => (event.type === 'agent_options.updated' ? event.options.map(({ current }) => current) : [])), ['auto'], 'as the session is now')
  assert.ok(types.includes('usage.updated'))

  assert.deepEqual(await h.received('session/prompt'), [])
  assert.deepEqual(await h.received('session/load'), [{ sessionId: '20261225_1', cwd: h.cwd, mcpServers: [] }])
  const row = h.row(id)
  assert.deepEqual([row.agent, row.agentSessionId, row.status, row.titleSetByUser, row.projectId, row.userId], [GOOSE, '20261225_1', 'idle', false, 'p', 'owner'])
  assert.deepEqual(await h.listed(), [], 'it has its conversation')
  assert.equal(await h.refused(h.adopt('20261225_1')), '400 session_already_imported')
})

test('the conversation goes on in the session it adopted, and the agent then reads the instructions', async (t) => {
  const h = await imports(t, { initialize: KEEPS })
  // An agent that holds several sessions may speak of another one meanwhile.
  const elsewhere = { frame: { method: 'session/update', params: { sessionId: 'another', update: said('Not here. ') } } }
  await h.launch(keeper([{ sessionId: 'native', cwd: h.cwd }], [], { 'session/load': { before: [{ update: asked(words('Hello')) }, elsewhere, { update: said('Hi.') }] } }))
  writeInstructions(h.db, null, 'Rule one.', 'owner')
  const { id } = await h.adopted('native')
  await h.say(id, 'Go on')
  assert.deepEqual(thread(h.journal(id)), [[['Hello'], 'text: Hi.'], [['Go on'], 'text: Fixture reply.']], 'the replay of the reopening is not journaled again')
  const [prompt] = await h.received('session/prompt') as { sessionId: string; prompt: { text: string }[] }[]
  assert.equal(prompt!.sessionId, 'native')
  assert.match(prompt!.prompt.at(-1)!.text, /^<sillage-context digest=[\s\S]*Rule one\./)
  assert.deepEqual((await h.received('session/new')).length, 1, 'that of the check')
})

test('an import that fails leaves nothing, and says why as the start of a session does', async (t) => {
  const h = await imports(t, { initialize: KEEPS })
  const rows = [{ sessionId: 'native', cwd: h.cwd }]
  for (const [reply, code] of [
    [{ error: { code: -32603, message: 'Corrupted' } }, 'acp_start_failed'],
    [{ error: { code: -32000, message: 'Authentication required' } }, 'acp_sign_in_required'],
    // Never a new session in place of the one it was asked for.
    [{ error: { code: -32602, message: 'Session not found' } }, 'acp_start_failed'],
    [{ before: [{ update: asked(words('Half')) }, { exit: 3 }] }, 'acp_start_failed'],
  ] as const) {
    await h.launch(keeper(rows, [], { 'session/load': reply }))
    assert.equal(await h.refused(h.adopt('native')), `409 ${code}`)
    assert.deepEqual(h.rows(), [])
    assert.equal(h.agents.list()[0]!.failure?.code, code, 'an administrator reads the cause')
  }
  assert.equal((await h.received('session/new')).length, 1, 'that of the check')

  await h.launch(keeper(rows, [asked(words('Hello'))]))
  await h.adopted('native')
  assert.equal(h.agents.list()[0]!.failure, null)
})

test('a list that cannot be read says why, and nothing of the sessions the agent can open', async (t) => {
  const h = await imports(t, { initialize: KEEPS })
  for (const [scenario, code] of [
    [{ exit: 1, stderr: 'No such module' }, 'acp_start_failed'],
    [{ initialize: { ...KEEPS, protocolVersion: 2 } }, 'acp_protocol_unsupported'],
    [{ initialize: KEEPS, replies: { 'session/list': { error: { code: -32000, message: 'Authentication required' } } } }, 'acp_sign_in_required'],
  ] as const) {
    await h.launch(scenario)
    assert.equal(await h.refused(h.call('GET', `p/agent-sessions/${GOOSE}`)), `409 ${code}`)
    assert.equal(await h.refused(h.adopt('native')), `409 ${code}`)
  }
  const [agent] = h.agents.list()
  assert.deepEqual([agent!.failure, agent!.handshake?.outcome], [null, 'ready'])
})

test('an agent that lists its sessions is not removed under the listing, nor held by one that is over', async (t) => {
  const h = await imports(t, { initialize: KEEPS })
  await h.launch({ initialize: KEEPS, replies: { 'session/list': { before: [{ wait: 1_500 }], result: { sessions: [] } } } })
  const listing = h.listed()
  while ((await h.received('session/list')).length === 0) await delay(10)
  await assert.rejects(h.agents.remove(GOOSE), { code: 'agent_busy' })
  assert.deepEqual(await listing, [])
  await h.agents.remove(GOOSE)
})

test('two agents may each keep a session of the same ID, and each is adopted once', async (t) => {
  const h = await imports(t, { initialize: KEEPS })
  h.agents.create('Kimi', h.agents.list()[0]!.launch!)
  await h.agents.check('acp-kimi')
  await h.launch(keeper([{ sessionId: 'native', cwd: h.cwd }], [asked(words('Hello'))]))
  const answers = await Promise.all([GOOSE, 'acp-kimi', GOOSE].map((agent) => h.adopt('native', undefined, agent)))
  assert.deepEqual(answers.map(({ status, body }) => [status, body.agent ?? body.error.code]), [[201, GOOSE], [201, 'acp-kimi'], [400, 'session_already_imported']])
})

test('only an added agent that lists and reopens its sessions has some to offer, to who reads the project', async (t) => {
  for (const agentCapabilities of [{ loadSession: true }, { sessionCapabilities: { list: {}, resume: {} } }]) {
    const { call, adopt, received } = await imports(t, { initialize: { agentCapabilities } })
    for (const { status, body } of [await call('GET', `p/agent-sessions/${GOOSE}`), await adopt('native')]) {
      assert.deepEqual([status, body.error.code, body.error.params], [409, 'agent_sessions_unsupported', { agent: 'Goose' }])
    }
    assert.deepEqual(await received('session/list'), [])
  }

  const h = await imports(t, { initialize: KEEPS })
  await h.launch(keeper([{ sessionId: 'native', cwd: h.cwd }]))
  const starts = async () => (await h.trace()).filter(({ launch }) => launch).length
  const before = await starts()
  assert.equal(await h.refused(h.call('GET', `p/agent-sessions/${GOOSE}`, 'other')), '404 project_not_found')
  assert.equal(await h.refused(h.adopt('native', 'other')), '404 project_not_found')
  for (const agent of ['acp-unknown', 'copilot', 'claude', 'nothing']) {
    assert.equal(await h.refused(h.call('GET', `p/agent-sessions/${agent}`)), '404 agent_not_found', agent)
    assert.equal(await h.refused(h.adopt('native', undefined, agent)), '404 agent_not_found', agent)
  }
  h.agents.update(GOOSE, { enabled: false })
  assert.equal(await h.refused(h.adopt('native')), '409 agent_disabled')
  await h.agents.remove(GOOSE)
  assert.equal(await h.refused(h.call('GET', `p/agent-sessions/${GOOSE}`)), '409 agent_removed')
  assert.equal(await starts(), before, 'nothing was started to refuse')
})
