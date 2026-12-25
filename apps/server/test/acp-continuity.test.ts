import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { conversationHandoffs, mcpServers, projects } from '@sillage/db'
import { ACP_SESSION_NOTICE, type SillageEvent } from '@sillage/protocol'
import { AcpRpcError } from '../src/agents/acp/client.js'
import { isUnknownSession } from '../src/agents/acp/generic/continuity.js'
import { forkConversation } from '../src/conversations/fork.js'
import { buildHandoff, MAX_HANDOFF_TOKENS, type HandoffItem } from '../src/conversations/handoff.js'
import { carryConversation } from '../src/conversations/self-handoff.js'
import { AppEvents } from '../src/events/app-events.js'
import { acpSessions } from './acp-session-support.js'

/**
 * A conversation whose agent starts again: it reopens its native session, or tells a new one the
 * conversation so far (docs/ACP-AGENTS.md, « Reopening fails »). The messages go through the
 * session manager, as those of a person do.
 */

const LOADS = { initialize: { agentCapabilities: { loadSession: true } } }
const RESUMES = { initialize: { agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } } } }
const answers = (error: object, method = 'session/load') => ({ replies: { [method]: { error } } })
const NETWORK = { code: -32603, message: 'Internal error', data: { details: 'getaddrinfo ENOTFOUND example.com' } }
const UNKNOWN = { code: -32002, message: 'Resource not found' }

/** What each agent probed answers when it is asked for a session it does not have. */
const UNKNOWN_SESSIONS: Record<string, (id: string) => object> = {
  goose: (id) => ({ code: -32002, message: 'Resource not found', data: `Session not found: ${id}` }),
  qwen: (id) => ({ code: -32002, message: `Resource not found: session:${id}`, data: { uri: `session:${id}` } }),
  cline: (id) => ({ code: -32002, message: `Resource not found: ${id}`, data: { uri: id } }),
  'fast-agent': (id) => ({ code: -32002, message: `Session not found: ${id}`, data: { uri: id, reason: 'Session not found', details: `Session ${id} could not be resolved` } }),
  kimi: (id) => ({ code: -32602, message: `Invalid params: Unknown sessionId: ${id}`, data: { sessionId: id } }),
  'pi-acp': (id) => ({ code: -32602, message: 'Invalid params', data: `Unknown sessionId: ${id}` }),
  gemini: (id) => ({ code: -32603, message: 'Internal error', data: { details: `Invalid session identifier "${id}".\n  Searched for sessions in /home/me/.gemini` } }),
  'glm-acp-agent and deepagents': (id) => ({ code: -32603, message: 'Internal error', data: { details: `Session not found: ${id}` } }),
}

type Harness = Awaited<ReturnType<typeof acpSessions>>

/** « Goose », installed as this scenario plays it. */
async function goose(t: TestContext, scenario: object): Promise<Harness> {
  const h = await acpSessions(t)
  await h.add(await h.launch(scenario))
  return h
}
/** Its process leaves, and the next one plays this scenario. */
async function startsAgain(h: Harness, scenario: object): Promise<void> {
  assert.equal(await h.sessions.releaseRunner('c'), true)
  await h.launch(scenario)
}
/** What the agent was asked since `from` entries of its trace, but for `initialize`. */
const asked = async (h: Harness, from: number) => (await h.trace()).slice(from).flatMap(({ received }) => (received?.method && received.method !== 'initialize' ? [received as { method: string; params: Record<string, unknown> }] : []))
/** Everything the last message told the agent. */
async function prompt(h: Harness): Promise<string> {
  const { params } = (await asked(h, 0)).findLast(({ method }) => method === 'session/prompt')!
  return (params.prompt as { text: string }[]).map(({ text }) => text).join('\n')
}
const times = (text: string, words: string) => text.split(words).length - 1
const lost = (h: Harness) => h.journal('c').flatMap((event) => (event.type === 'agent.notice' && event.code === ACP_SESSION_NOTICE ? [event] : []))
const failures = (h: Harness) => h.journal('c').flatMap((event) => (event.type === 'error' ? [event.code] : []))
const copy = (h: Harness) => h.db.select().from(conversationHandoffs).all()[0]
/** What the conversation `id` continued, as a handoff leaves it. */
const inherits = (h: Harness, id: string, text: string) => h.db.insert(conversationHandoffs).values({ conversationId: id, fromConversationId: 'earlier', throughSeq: 7, budgetTokens: 1, text, createdAt: 1 }).run()

test('a session its agent no longer knows goes on in a new one, told the conversation so far', async (t) => {
  const h = await goose(t, LOADS)
  h.converse('c')
  const said = ['Paint it beige']
  await h.say('c', said[0]!)
  assert.deepEqual([lost(h), copy(h)], [[], undefined], 'a first message has nothing to say of a former session')

  for (const [agent, answer] of Object.entries(UNKNOWN_SESSIONS)) {
    const former = h.row('c').agentSessionId!
    await startsAgain(h, { ...LOADS, ...answers(answer(former)) })
    const from = (await h.trace()).length
    const text = `Asked of ${agent}`
    await h.say('c', text)

    const calls = await asked(h, from)
    assert.deepEqual(calls.map(({ method, params }) => [method, params.sessionId === former]), [['session/load', true], ['session/new', false], ['session/prompt', false]], agent)
    const { agentSessionId } = h.row('c')
    assert.equal(calls.at(-1)!.params.sessionId, agentSessionId, agent)
    const { level, message, details } = lost(h).at(-1)!
    assert.deepEqual({ level, message, details }, {
      level: 'warning', message: 'Goose could not reopen its session: the conversation goes on in a new one, from a copy of its messages', details: { agent: 'Goose', formerSessionId: former },
    }, agent)
    const told = await prompt(h)
    assert.ok(told.startsWith(`${text}\n`), agent)
    for (const words of [...said, text]) assert.equal(times(told, words), 1, `${agent}: « ${words} » once`)
    assert.equal(times(told, 'Fixture reply.'), said.length, agent)
    assert.equal(times(told, '# Continuing a conversation with'), 1, `${agent}: no copy within the copy`)
    said.push(text)
  }
  assert.equal(lost(h).length, Object.keys(UNKNOWN_SESSIONS).length)
  assert.deepEqual(failures(h), [])

  await h.say('c', 'Last')
  assert.equal(await prompt(h), 'Last', 'the session has it all')
  await startsAgain(h, LOADS)
  await h.say('c', 'Reopened')
  assert.doesNotMatch(await prompt(h), /sillage-context digest|Paint it beige/)
})

test('an unknown session is told by the answer of the agent, not by the words of a failure', () => {
  for (const answer of Object.values(UNKNOWN_SESSIONS)) {
    const { message, code, data } = answer('former') as { message: string; code: number; data: unknown }
    assert.equal(isUnknownSession(new AcpRpcError(message, code, data)), true, message)
  }
  assert.equal(isUnknownSession(new Error('session/load: no answer in 60 s. Session not found')), false)
  assert.equal(isUnknownSession(new AcpRpcError(NETWORK.message, NETWORK.code, NETWORK.data)), false)
})

test('any other failure keeps the session, and the next message asks for it again', async (t) => {
  const h = await goose(t, LOADS)
  h.converse('c')
  await h.say('c', 'Paint it beige')
  const former = h.row('c').agentSessionId!

  for (const [what, scenario, code] of [
    ['a sign-in', { signIn: { variable: 'NONE', error: { code: -32000, message: 'Session not found: authentication required' } } }, 'acp_sign_in_required'],
    ['an unreachable network', answers(NETWORK), 'acp_start_failed'],
    ['an agent that leaves', { replies: { 'session/load': { before: [{ stderr: 'Session not found\n' }, { exit: 3 }] } } }, 'acp_start_failed'],
  ] as const) {
    await startsAgain(h, { ...LOADS, ...scenario })
    const from = (await h.trace()).length
    const failed = failures(h).length
    await h.say('c', `During ${what}`)
    assert.deepEqual(failures(h).slice(failed), [code], what)
    assert.equal(h.row('c').agentSessionId, former, what)
    assert.ok((await asked(h, from)).every(({ method }) => method === 'session/load'), `${what}: no other session`)

    await h.launch(LOADS)
    await h.say('c', `After ${what}`)
    assert.equal(failures(h).length, failed + 1, what)
    const reopened = (await asked(h, from)).slice(-2).map(({ method, params }) => [method, params.sessionId])
    assert.deepEqual(reopened, [['session/load', former], ['session/prompt', former]], what)
  }
  assert.deepEqual([lost(h), copy(h)], [[], undefined])
})

test('a server that breaks the reopening is left out, not the session', async (t) => {
  // glm-acp-agent repeats what the server answered, which may read as an answer of the agent.
  const breaks = (details: string) => ({ mcp: { breaks: { notes: { code: -32603, message: 'Internal error', data: { details } } } } })
  const refusals = [
    'notes: connection refused',
    'MCP notes tools/list failed: HTTP 404: {"jsonrpc":"2.0","error":{"code":-32001,"message":"Session not found"},"id":null}',
    'MCP notes initialize failed: HTTP 401: {"error":"invalid_token","error_description":"Authentication required"}',
  ]
  const h = await goose(t, LOADS)
  h.converse('c')
  await h.say('c', 'Paint it beige')
  const former = h.row('c').agentSessionId!
  h.db.insert(mcpServers).values({ id: 'notes', name: 'notes', projectId: 'p', enabled: true, transport: JSON.stringify({ type: 'stdio', command: 'true', args: [], env: {} }), createdAt: 1, updatedAt: 1 }).run()
  const states = () => h.journal('c').flatMap((event) => (event.type === 'mcp.updated' ? [event.servers] : [])).at(-1)!.map(({ name, state }) => `${name}: ${state}`).sort()
  /** What the agent was asked, and with which servers. */
  const calls = async (from: number) => (await asked(h, from)).map(({ method, params }) => [method, ...((params.mcpServers as { name: string }[] | undefined) ?? []).map(({ name }) => name)].join(' '))

  for (const details of refusals) {
    await startsAgain(h, { ...LOADS, ...breaks(details) })
    const from = (await h.trace()).length
    await h.say('c', details)
    assert.deepEqual(await calls(from), ['session/load notes sillage', 'session/load sillage', 'session/prompt'], details)
    assert.equal(h.row('c').agentSessionId, former, details)
    assert.deepEqual([lost(h), failures(h)], [[], []], details)
    assert.deepEqual(states(), ['notes: failed', 'sillage: configured'], details)
  }

  // Found unknown only once the server is out of the way: the new session goes without it too.
  await startsAgain(h, { ...LOADS, ...breaks(refusals[0]!), replies: { 'session/load': [{}, { error: UNKNOWN }] } })
  const from = (await h.trace()).length
  await h.say('c', 'Three')
  assert.deepEqual(await calls(from), ['session/load notes sillage', 'session/load sillage', 'session/new sillage', 'session/prompt'])
  assert.equal(lost(h).length, 1)
  assert.deepEqual(states(), ['notes: failed', 'sillage: configured'])
})

test('a server that the answer of an unknown session happens to name is not lost with it', async (t) => {
  const h = await goose(t, LOADS)
  h.converse('c')
  await h.say('c', 'Paint it beige')
  await startsAgain(h, { ...LOADS, ...answers({ code: -32603, message: 'Internal error', data: { details: 'Invalid session identifier "x".\n  Searched for sessions in /home/me/.gemini/tmp/sillage/chats' } }) })
  const from = (await h.trace()).length
  await h.say('c', 'Then the ceiling')
  const calls = (await asked(h, from)).flatMap(({ method, params }) => (method === 'session/prompt' ? [] : [[method, (params.mcpServers as unknown[]).length]]))
  assert.deepEqual(calls, [['session/load', 1], ['session/load', 0], ['session/new', 1]])
  assert.equal(lost(h).length, 1)
  assert.deepEqual(h.journal('c').flatMap((event) => (event.type === 'agent.notice' ? [event.code] : [])), [ACP_SESSION_NOTICE], 'no server is said to be missing')
})

test('a new session that does not open leaves the former one, and the next to open says what happened', async (t) => {
  const h = await goose(t, LOADS)
  h.converse('c')
  await h.say('c', 'Paint it beige')
  const former = h.row('c').agentSessionId!

  await startsAgain(h, { ...LOADS, replies: { 'session/load': { error: UNKNOWN }, 'session/new': { error: NETWORK } } })
  await h.say('c', 'Two')
  assert.deepEqual([failures(h), h.row('c').agentSessionId, lost(h)], [['acp_start_failed'], former, []])

  await h.launch({ ...LOADS, ...answers(UNKNOWN) })
  await h.say('c', 'Three')
  assert.deepEqual(lost(h).map(({ details }) => details), [{ agent: 'Goose', formerSessionId: former }])
  const told = await prompt(h)
  for (const words of ['Paint it beige', 'Two', 'Three']) assert.equal(times(told, words), 1, words)
})

test('a new session whose first message failed is told the conversation with the next one', async (t) => {
  const h = await goose(t, LOADS)
  h.converse('c')
  await h.say('c', 'Paint it beige')
  // From here on, what a session was told includes a former conversation.
  await startsAgain(h, { ...LOADS, ...answers(UNKNOWN) })
  await h.say('c', 'Then the ceiling')
  await startsAgain(h, { ...LOADS, replies: { 'session/load': { error: UNKNOWN }, 'session/prompt': { error: NETWORK } } })
  await h.say('c', 'Then the door')
  assert.deepEqual(failures(h), ['acp_turn_failed'])
  const { agentSessionId } = h.row('c')

  await startsAgain(h, LOADS)
  await h.say('c', 'Then the shutters')
  assert.equal(h.row('c').agentSessionId, agentSessionId)
  const told = await prompt(h)
  for (const words of ['Paint it beige', 'Then the ceiling', 'Then the shutters']) assert.equal(times(told, words), 1, words)
})

test('a message sent again reaches the new session once, and what was said since with it', async (t) => {
  const h = await goose(t, LOADS)
  h.converse('c')
  await h.say('c', 'Paint it beige')
  await startsAgain(h, { ...LOADS, ...answers(NETWORK) })
  await h.say('c', 'Then the ceiling')
  await h.launch(LOADS)
  await h.say('c', 'Start with the door')
  const ended = () => h.journal('c').filter(({ type }) => type === 'turn.completed').length
  const sendAgain = async () => {
    const held = h.journal('c').findLast((event): event is Extract<SillageEvent, { type: 'message.queued' }> => event.type === 'message.queued')!
    const before = ended()
    assert.equal(h.sessions.resumeQueued('c', held.queueId, held.recoveryToken!), true)
    await h.until(() => ended() > before && h.row('c').status === 'idle', 'the turn')
  }

  await startsAgain(h, { ...LOADS, ...answers(NETWORK) })
  await sendAgain()
  assert.deepEqual(failures(h), ['acp_start_failed', 'acp_start_failed'])
  await h.launch({ ...LOADS, ...answers(UNKNOWN) })
  await sendAgain()
  const told = await prompt(h)
  assert.ok(told.startsWith('Then the ceiling\n'))
  for (const words of ['Paint it beige', 'Then the ceiling', 'Start with the door']) assert.equal(times(told, words), 1, words)
  assert.doesNotMatch(told, /Turn ended in error/, 'both failures were those of the message left out')
})

test('an agent that reopens nothing starts over each time, and keeps what the conversation continued', async (t) => {
  const h = await goose(t, {})
  h.converse('c')
  inherits(h, 'c', '# Continuing a conversation with Codex\n\nThe house has two floors.')
  const said = ['Paint it beige']
  await h.say('c', said[0]!)
  for (const text of ['Then the ceiling', 'Then the door', 'Then the shutters']) {
    await startsAgain(h, {})
    await h.say('c', text)
    said.push(text)
    const told = await prompt(h)
    for (const words of [...said, 'The house has two floors.', 'id="earlier" and before=8']) assert.equal(times(told, words), 1, `${text}: « ${words} »`)
    assert.equal(times(told, '# Continuing a conversation with'), 2, 'the conversation it continues, and this one')
  }
  assert.equal(lost(h).length, 3)
  assert.equal((await asked(h, 0)).filter(({ method }) => method === 'session/new').length, 4)
  assert.deepEqual(failures(h), [])
})

test('a new session opens without a word when nothing was said before the message', async (t) => {
  const h = await goose(t, {})
  h.converse('c', { agentSessionId: 'former', instructionsSent: '{"platform":"told"}' })
  await h.say('c', 'Paint it beige')
  assert.deepEqual([lost(h), failures(h), copy(h)], [[], [], undefined])
  assert.notEqual(h.row('c').agentSessionId, 'former')
  assert.match(await prompt(h), /<sillage-context digest/, 'what the former session was told is told again')
})

test('a conversation that changed projects keeps what the move said, and its thread once', async (t) => {
  const h = await goose(t, {})
  for (const id of ['second', 'third']) h.db.insert(projects).values({ id, name: id, workspacePath: h.cwd, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  h.converse('c')
  inherits(h, 'c', '# Continuing a conversation with Codex\n\nThe house has two floors.')
  const said: string[] = []
  const say = async (text: string, id = 'c') => {
    await h.say(id, text)
    said.push(text)
    const told = await prompt(h)
    for (const words of [...said, 'The house has two floors.']) assert.equal(times(told, words), 1, `${text}: « ${words} »`)
    return told
  }
  const again = async (text: string, id = 'c') => {
    assert.equal(await h.sessions.releaseRunner(id), true)
    return say(text, id)
  }

  await say('Paint it beige')
  await h.sessions.moveToProject('c', 'owner', 'second')
  for (const told of [await say('After the move'), await again('Then the ceiling'), await again('Then the door')]) {
    for (const words of ['now belongs to “second”', 'id="earlier" and before=8']) assert.equal(times(told, words), 1, words)
    assert.doesNotMatch(told, /id="c"/, 'the thread is there: nothing to read elsewhere')
  }
  await h.sessions.moveToProject('c', 'owner', 'third')
  for (const told of [await say('After the second move'), await again('Then the shutters'), await again('Then the roof')]) {
    for (const project of ['second', 'third']) assert.equal(times(told, `now belongs to “${project}”`), 1)
  }

  // The journal of a fork has the thread of its source, which its handoff and then its move repeat.
  const fork = await forkConversation({ db: h.db, log: h.log, sessions: h.sessions, events: new AppEvents() }, h.row('c'), 'owner', { throughSeq: h.row('c').lastSeq })
  await h.sessions.moveToProject(fork.id, 'owner', 'p')
  await h.say(fork.id, 'In the fork')
  await h.sessions.releaseRunner(fork.id)
  await h.say(fork.id, 'Then the garden')
  const told = await prompt(h)
  for (const words of [...said, 'In the fork', 'Then the garden', 'now belongs to “Project”']) assert.equal(times(told, words), 1, `the fork: « ${words} »`)
  assert.deepEqual(failures(h), [])
})

test('a move before the first message leaves all that the conversation continued', async (t) => {
  const h = await goose(t, {})
  h.db.insert(projects).values({ id: 'second', name: 'second', workspacePath: h.cwd, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  h.converse('c')
  // The conversation it continues had moved too: what a move wrote then is not the thread of this one.
  inherits(h, 'c', '# This session moved to another project\n\nIt belongs to “First”.\n\nContinue.\n\n\n\n## Original thread\n\nThe house has two floors.')
  await h.sessions.moveToProject('c', 'owner', 'second')
  await h.say('c', 'Paint it beige')
  await startsAgain(h, {})
  await h.say('c', 'Then the ceiling')
  const told = await prompt(h)
  for (const words of ['now belongs to “second”', 'The house has two floors.', 'Paint it beige', 'Then the ceiling']) assert.equal(times(told, words), 1, words)
})

test('what the conversation continued goes along whole while the thread leaves room, then cut in its middle', async (t) => {
  const h = await goose(t, {})
  const say = (id: string, role: 'user' | 'assistant', text: string) => h.log.append(id, { type: 'message.completed', messageId: `${id}-${h.row(id).lastSeq}`, role, blocks: [{ type: 'text', text }], parentToolCallId: null })
  const decision = (index: number) => `Decision ${index} stands`
  const earlier = Array.from({ length: 300 }, (_, index): HandoffItem => ({ kind: index % 2 ? 'assistant' : 'user', seq: index + 1, text: `${decision(index)}.${' It was weighed at length.'.repeat(17)}` }))
  for (const budget of [32_000, MAX_HANDOFF_TOKENS]) {
    const id = `budget-${budget}`
    h.converse(id)
    const handoff = buildHandoff(earlier, { id: 'earlier', title: 'Earlier', agent: 'codex' }, 'acp-goose', budget, new Map()).text
    inherits(h, id, handoff)
    const context = () => h.db.select().from(conversationHandoffs).all().find((row) => row.conversationId === id)!.text
    const kept = () => earlier.filter((_, index) => context().includes(decision(index))).length
    const handed = kept()

    say(id, 'user', 'Go on')
    for (let restart = 0; restart < 4; restart++) {
      assert.equal(carryConversation(h.db, h.log, id), true)
      assert.equal(context().includes(handoff), budget === 32_000, 'whole when it fits')
      assert.ok(kept() > handed * 0.9, `${kept()} of ${handed}`)
      say(id, 'assistant', `Reply ${restart}`)
    }
    // A long thread leaves half: the request and the last decisions stay, with where to read the rest.
    for (let index = 0; index < 300; index++) say(id, 'assistant', `Step ${index}: ${'é'.repeat(150)}`)
    for (let restart = 0; restart < 3; restart++) {
      assert.equal(carryConversation(h.db, h.log, id), true)
      for (const words of [decision(0), decision(299), 'id="earlier" and before=8', 'Go on', 'Step 299']) assert.equal(times(context(), words), 1, words)
      assert.equal(times(context(), 'the middle of this text is left out'), 1)
      assert.ok(Buffer.byteLength(context()) < MAX_HANDOFF_TOKENS + 2_000)
      assert.doesNotMatch(context(), /\uFFFD/, 'no character is cut')
    }
  }
})

test('a first request goes along whole while it fits, and is cut rather than in the way of the session', async (t) => {
  const h = await goose(t, {})
  h.converse('c')
  const request = `Paint ${'é'.repeat(20_000)} it all beige`
  await h.say('c', request)
  await startsAgain(h, {})
  await h.say('c', 'Then the ceiling')
  assert.equal(times(await prompt(h), request), 1)

  h.converse('long')
  await h.say('long', `Paint ${'é'.repeat(70_000)} it all beige`)
  await h.sessions.releaseRunner('long')
  await h.say('long', 'Then the ceiling')
  assert.deepEqual([...failures(h), ...h.journal('long').filter(({ type }) => type === 'error')], [])
  assert.match(await prompt(h), /\nPaint é+\n\[\.\.\. the middle of this text is left out \.\.\.\]\né+ it all beige\n/)
})

test('what starts with a slash takes the copy along, unless the agent listed it as a command', async (t) => {
  const h = await goose(t, { commands: [{ name: 'plan', description: '' }] })
  h.converse('c')
  await h.say('c', 'Paint it beige')
  await startsAgain(h, { commands: [{ name: 'plan', description: '' }] })
  await h.say('c', '/plan the door')
  assert.equal(await prompt(h), '/plan the door')
  await h.say('c', '/review the door')
  const told = await prompt(h)
  assert.ok(told.startsWith('/review the door\n'))
  assert.equal(times(told, 'Paint it beige'), 1)
  assert.equal(lost(h).length, 1)
})

test('an agent that takes instructions apart gets the copy with them, when it opens the new session', async (t) => {
  const APART = { initialize: { agentCapabilities: { loadSession: true, sessionCapabilities: { systemPrompt: {} } } } }
  const h = await goose(t, APART)
  h.converse('c')
  await h.say('c', 'Paint it beige')
  await startsAgain(h, { ...APART, ...answers(UNKNOWN) })
  const from = (await h.trace()).length
  await h.say('c', 'Then the ceiling')
  const [load, opened] = await asked(h, from)
  assert.doesNotMatch(JSON.stringify(load!.params), /Paint it beige/)
  assert.match(JSON.stringify(opened!.params.systemPrompt), /Paint it beige/)
  assert.doesNotMatch(JSON.stringify(opened!.params.systemPrompt), /Then the ceiling/)
  assert.doesNotMatch(await prompt(h), /sillage-context digest|Paint it beige/)
})

test('an agent that leaves during a turn goes on in a new session, whose calls may have the IDs of the former', async (t) => {
  const h = await goose(t, RESUMES)
  h.converse('c')
  const call = { update: { sessionUpdate: 'tool_call', toolCallId: 'call-1', title: 'Read', kind: 'read', status: 'completed' } }
  await h.sessions.sendMessage('c', 'message-0', `fixture:${JSON.stringify({ steps: [call, { exit: 3 }] })}`)
  await h.until(() => h.row('c').status === 'error', 'the end of the agent')
  await h.launch({ ...RESUMES, ...answers(UNKNOWN, 'session/resume') })
  const from = (await h.trace()).length
  await h.say('c', `fixture:${JSON.stringify({ steps: [call] })}`)
  assert.deepEqual((await asked(h, from)).map(({ method }) => method), ['session/resume', 'session/new', 'session/prompt'])
  assert.equal(lost(h).length, 1)
  assert.deepEqual(h.journal('c').flatMap((event) => (event.type === 'tool.completed' ? [[event.toolCallId, event.isError]] : [])), [['call-1', false], ['call-1', false]])
})
