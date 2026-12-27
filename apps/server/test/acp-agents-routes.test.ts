import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { eq } from 'drizzle-orm'
import { acpAgents, conversations } from '@sillage/db'
import {
  defaultConfigFor,
  type AcpAgentDto, type AcpAgentListDto, type AcpCheckDto, type AgentAvailabilityListDto, type AgentModelsDto, type ResourcesDto, type SecretListDto, type ServicesDto,
} from '@sillage/protocol'
import { acpRoutes, assertGone, FIXTURE, GOOSE, traceIn } from './acp-routes-support.js'
import { bootRealApp } from './composition-support.js'

const option = (id: string, ...values: string[]) => ({ id, name: id, category: id, type: 'select', currentValue: values[0], options: values.map((value) => ({ value, name: value })) })

async function until(met: () => boolean | Promise<boolean>, what: string) {
  const deadline = Date.now() + 20_000
  while (!await met()) {
    assert.ok(Date.now() < deadline, `${what} did not happen`)
    await delay(20)
  }
}

test('an agent added over HTTP holds a member’s conversation, then leaves its name and nothing else', async (t) => {
  const { services, port, stop } = await bootRealApp(t, 'server')
  const dir = await mkdtemp(join(tmpdir(), 'sillage-acp-added-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const scenario = join(dir, 'scenario.json')
  await writeFile(scenario, JSON.stringify({ commands: [], env: ['GOOSE_API_KEY'], signIn: { variable: 'GOOSE_API_KEY', error: { code: -32000, message: 'Authentication required' } }, session: { configOptions: [option('model', 'small', 'large')] } }))

  const as = (cookie: string) => async <Body>(method: string, path: string, body?: object) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) })
    const text = await response.text()
    return { status: response.status, text, body: (text ? JSON.parse(text) : null) as Body, cookie: response.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ') }
  }
  const account = { username: 'admin', displayName: 'Admin', password: 'added-agent-test-password' }
  const setup = await as('')('POST', '/api/auth/setup', account)
  assert.equal(setup.status, 201, setup.text)
  const admin = as(setup.cookie)
  assert.equal((await admin('POST', '/api/users', { ...account, username: 'member', isAdmin: false })).status, 201)
  const member = as((await as('')('POST', '/api/auth/login', { username: 'member', password: account.password })).cookie)
  assert.deepEqual([(await as('')('GET', '/api/acp-agents')).status, (await member('GET', '/api/acp-agents')).status], [401, 403])

  const launch = { command: process.execPath, args: [FIXTURE, scenario], env: { GOOSE_API_KEY: '{{secret.ACP_GOOSE_API_KEY}}' } }
  const added = await admin<{ agent: AcpAgentDto }>('POST', '/api/acp-agents', { source: 'command', name: 'Goose', launch, secrets: { ACP_GOOSE_API_KEY: 'k-live-0123456789' } })
  assert.equal(added.status, 201, added.text)
  assert.equal(added.body.agent.key, GOOSE)
  assert.equal((await admin<AcpCheckDto>('POST', `/api/acp-agents/${GOOSE}/check`)).body.outcome, 'ready')
  assert.deepEqual([(await admin('GET', `/api/acp-agents/${GOOSE}/sign-in`)).status, (await admin('GET', '/api/acp-registry')).status], [200, 502])
  const listed = async () => {
    const { agents, retired } = (await member<AgentAvailabilityListDto>('GET', '/api/agents')).body
    return { agents: agents.map(({ agent, custom }) => custom ? [agent, custom.label, custom.state] : agent), retired }
  }
  const six = ['claude', 'codex', 'opencode', 'grok', 'antigravity', 'copilot']
  assert.deepEqual(await listed(), { agents: [...six, [GOOSE, 'Goose', 'ready']], retired: undefined })
  assert.deepEqual((await member<AgentModelsDto>('GET', `/api/agents/${GOOSE}/models`)).body.models.map(({ value }) => value), ['small', 'large'])

  const opened = await member<{ id: string }>('POST', '/api/discussions', {
    agent: GOOSE, config: { ...defaultConfigFor(GOOSE), model: 'large' }, firstMessage: { clientMessageId: randomUUID(), text: 'Hello' },
  })
  assert.equal(opened.status, 201, opened.text)
  const { id } = opened.body
  const journal = () => services.log.read(id, 0, 1000).map(({ event }) => event)
  const status = () => services.db.select().from(conversations).where(eq(conversations.id, id)).get()!.status
  await until(() => journal().some(({ type }) => type === 'turn.completed') && status() === 'idle', 'the turn')
  assert.deepEqual(journal().flatMap((event) => event.type === 'turn.completed' ? [event.outcome] : []), ['completed'])
  assert.deepEqual(journal().flatMap((event) => event.type === 'message.completed' && event.role === 'assistant' ? event.blocks : []), [{ type: 'text', text: 'Fixture reply.' }])
  const session = traceIn(dir).findLast((entry) => entry.launch)!.launch!
  assert.equal(session.env.GOOSE_API_KEY, 'k-live-0123456789')

  // Its process stays, idle, and the pages that list the processes give the member no more of it than its name.
  if (process.platform === 'linux') {
    const shown = await member<ServicesDto>('GET', '/api/services')
    const { name, command } = shown.body.services.find(({ pid }) => pid === session.pid)!
    assert.deepEqual([name, command], ['Goose', null])
    const measured = await member<ResourcesDto>('GET', '/api/resources')
    assert.equal(measured.body.consumers!.find(({ conversationId }) => conversationId === id)!.detail, 'Goose')
    for (const { text } of [shown, measured]) assert.ok(!text.includes('acp-agent.mjs') && !text.includes(dir), text)
  }

  const removed = await admin('DELETE', `/api/acp-agents/${GOOSE}`)
  assert.equal(removed.status, 204, removed.text)
  // Before the server stops: the removal ended its idle session.
  assertGone(t, dir)
  assert.deepEqual(await listed(), { agents: six, retired: [{ agent: GOOSE, label: 'Goose', vendor: null, mark: null }] })
  assert.deepEqual((await admin<SecretListDto>('GET', '/api/secrets')).body, { secrets: [] })
  assert.equal((await member('GET', `/api/conversations/${id}`)).status, 200)
  const again = await member<{ error: { code: string } }>('POST', `/api/conversations/${id}/messages`, { clientMessageId: randomUUID(), text: 'Again' })
  assert.deepEqual([again.status, again.body.error.code], [409, 'agent_removed'])

  assert.deepEqual(await stop(), [])
  assertGone(t, dir)
})

test('every route of the administrator refuses a member and whoever is not signed in, and changes nothing', async (t) => {
  const h = await acpRoutes(t)
  const launch = await h.launch({})
  await h.add(launch)
  const before = h.stored()
  const starts = h.starts()
  const routes = h.routes.filter(({ url }) => url.startsWith('/api/acp-'))
  assert.deepEqual(routes.filter(({ method }) => method !== 'HEAD').map(({ method, url }) => `${method} ${url}`).sort(), [
    'DELETE /api/acp-agents/:key', 'DELETE /api/acp-agents/:key/install', 'DELETE /api/acp-agents/:key/sign-in', 'GET /api/acp-agents',
    'GET /api/acp-agents/:key/sign-in', 'GET /api/acp-registry', 'GET /api/acp-registry/:id/plan', 'PATCH /api/acp-agents/:key', 'POST /api/acp-agents',
    'POST /api/acp-agents/:key/check', 'POST /api/acp-agents/:key/install', 'POST /api/acp-agents/:key/restore', 'POST /api/acp-agents/:key/rollback',
    'POST /api/acp-agents/:key/sign-in', 'POST /api/acp-agents/:key/sign-in/callback', 'POST /api/acp-agents/:key/sign-in/input', 'POST /api/acp-agents/test',
  ])
  // Bodies each route accepts: the account is what refuses. A read again starts the agent too.
  const bodies: Record<string, object> = {
    'POST /api/acp-agents': { source: 'command', name: 'Kimi', launch }, 'PATCH /api/acp-agents/:key': { enabled: false }, 'POST /api/acp-agents/test': { launch },
  }
  for (const { method, url } of [...routes, { method: 'GET' as const, url: '/api/agents/:key/models?refresh=1' }]) {
    for (const [user, status] of [['member', 403], [null, 401]] as const) {
      const response = await h.call(method, url.replace(':key', GOOSE), bodies[`${method} ${url}`], user)
      assert.equal(response.status, status, `${method} ${url}, ${user}`)
      if (method !== 'HEAD') assert.deepEqual((response.body as { error: { code: string } }).error.code, user ? 'admin_only' : 'unauthorized', `${method} ${url}`)
    }
  }
  assert.deepEqual([h.stored(), h.starts()], [before, starts])
})

test('an administrator reads all of an agent but its secrets, a member its name, its state and what it can do', async (t) => {
  const h = await acpRoutes(t)
  process.env.SILLAGE_TEST_WITHHELD_TOKEN = 'withheld-value'
  process.env.SILLAGE_TEST_PASSED_TOKEN = 'passed-value'
  t.after(() => { delete process.env.SILLAGE_TEST_WITHHELD_TOKEN; delete process.env.SILLAGE_TEST_PASSED_TOKEN })
  const env = { GOOSE_API_KEY: '{{secret.ACP_GOOSE_API_KEY}}', GOOSE_MODE: 'auto' }
  const initialize = { agentCapabilities: { loadSession: true, promptCapabilities: { image: true } }, authMethods: [{ id: 'login', name: 'Log in', type: 'terminal', args: ['--private-login'] }] }
  await h.add(await h.launch({ initialize }, { env, passEnv: ['SILLAGE_TEST_PASSED_TOKEN'] }), { secrets: { ACP_GOOSE_API_KEY: 'typed-value' } })
  const administered = async () => {
    const { text, body: { agents: [agent] } } = await h.call<AcpAgentListDto>('GET', '/api/acp-agents')
    assert.doesNotMatch(text, /typed-value|withheld-value|passed-value|private-login/)
    return agent!
  }
  /** What everybody reads, a refreshed list included, which starts nothing. */
  const described = async () => {
    const starts = h.starts()
    const { text, body } = await h.call<AgentAvailabilityListDto>('GET', '/api/agents?refresh=1', undefined, 'member')
    assert.equal(h.starts(), starts)
    for (const hidden of [h.dir, process.execPath, 'acp-agent.mjs', 'GOOSE_', 'typed-value', 'the cause']) assert.ok(!text.includes(hidden), `${hidden}: ${text}`)
    const { agent, installed, enabled, version, binary, path, preferredVersion, reason, install, custom } = body.agents.at(-1)!
    assert.deepEqual([body.agents.length, agent, binary, path, preferredVersion, install, body.retired], [7, GOOSE, '', null, null, { status: 'idle' }, undefined])
    return { installed, enabled, version, reason, custom }
  }

  const ready = await administered()
  const { withheldEnv, handshake, launch, createdAt, updatedAt, ...rest } = ready
  assert.deepEqual([withheldEnv.includes('SILLAGE_TEST_WITHHELD_TOKEN'), withheldEnv.includes('SILLAGE_TEST_PASSED_TOKEN')], [true, false])
  assert.deepEqual([handshake!.outcome, handshake!.authMethods.map(({ kind }) => kind), launch.env], ['ready', ['terminal'], env])
  assert.ok(createdAt <= updatedAt)
  assert.deepEqual(rest, {
    key: GOOSE, name: 'Goose', source: 'command', enabled: true, state: 'ready', resolvedPath: process.execPath, missingSecrets: [],
    install: null, installState: { status: 'idle' }, update: null, failure: null, vendor: null, description: null, website: null, mark: null, runningTurns: 0,
  })
  const custom = { label: 'Goose', vendor: null, description: null, mark: null, source: 'command', state: 'ready', abilities: { image: true, embeddedContext: false, additionalDirectories: false } }
  assert.deepEqual(await described(), { installed: true, enabled: true, version: '1.0.0', reason: null, custom })

  // The cause of a failure is told apart: the state to everybody, the words to administrators.
  await h.launch({ stderr: 'the cause: typed-value\n', exit: 3 })
  assert.equal((await h.call<AcpCheckDto>('POST', `/api/acp-agents/${GOOSE}/check`)).body.outcome, 'failed')
  const failed = await administered()
  assert.deepEqual([failed.state, failed.failure!.stderr], ['check_failed', 'the cause: {{secret.ACP_GOOSE_API_KEY}}'])
  assert.deepEqual((await described()).custom, { ...custom, state: 'check_failed' })

  h.converse()
  h.db.update(conversations).set({ status: 'running' }).run()
  assert.equal((await administered()).runningTurns, 1)

  // Turned off, it is still named, and nobody is offered it.
  const off = await h.call<{ agent: AcpAgentDto }>('PATCH', `/api/acp-agents/${GOOSE}`, { enabled: false })
  assert.deepEqual([off.status, off.body.agent.state, off.body.agent.enabled], [200, 'disabled', false])
  assert.deepEqual(await described(), { installed: false, enabled: false, version: null, reason: 'disabled', custom: { ...custom, state: 'disabled' } })

  h.secrets.delete('ACP_GOOSE_API_KEY')
  await h.call('PATCH', `/api/acp-agents/${GOOSE}`, { enabled: true })
  await h.agents.check(GOOSE)
  const missing = await administered()
  assert.deepEqual([missing.missingSecrets, missing.failure!.code], [['ACP_GOOSE_API_KEY'], 'agent_secret_missing'])
})

test('the lists of an agent are read again for an administrator, by a check', async (t) => {
  const h = await acpRoutes(t)
  await h.add(await h.launch({ session: { configOptions: [option('model', 'small')] } }))
  const models = async (path: string, user = 'admin') => {
    const { status, body } = await h.call<AgentModelsDto>('GET', path, undefined, user)
    assert.equal(status, 200)
    return body.models.map(({ value }) => value)
  }
  const state = async () => (await h.call<AgentAvailabilityListDto>('GET', '/api/agents')).body.agents.at(-1)!.custom!.state
  await h.launch({ session: { configOptions: [option('model', 'small', 'large')] } })
  assert.deepEqual(await models(`/api/agents/${GOOSE}/models`), ['small'], 'reading starts nothing')
  assert.deepEqual(await models(`/api/agents/${GOOSE}/models?refresh=1`), ['small', 'large'])
  assert.deepEqual(await models(`/api/agents/${GOOSE}/models`, 'member'), ['small', 'large'])
  await h.launch({ exit: 1 })
  assert.deepEqual(await models(`/api/agents/${GOOSE}/models?refresh=1`), ['small', 'large'], 'a check that fails leaves the last lists')
  assert.equal(await state(), 'check_failed')
})

test('a definition is tried without being stored, whatever comes of it', async (t) => {
  const h = await acpRoutes(t)
  h.secrets.put('STORED', 'stored-value')
  h.secrets.put('TYPED', 'former-value')
  const before = h.stored()
  const env = { ONE: '{{secret.STORED}}', TWO: '{{secret.TYPED}}' }
  const tried = async (scenario: object, extra = {}) => {
    const { status, text, body } = await h.call<AcpCheckDto>('POST', '/api/acp-agents/test', { launch: await h.launch({ env: Object.keys(env), ...scenario }, { env, ...extra }), secrets: { TYPED: 'typed-value' } })
    assert.equal(status, 200, text)
    assert.doesNotMatch(text, /stored-value|typed-value/)
    return body
  }
  const ready = await tried({ initialize: { agentInfo: { name: 'goose', version: 'typed-value' } } })
  assert.ok(ready.outcome === 'ready')
  assert.deepEqual([ready.handshake.revision, ready.handshake.agent!.version], [0, '{{secret.TYPED}}'])
  const { launch } = h.trace()[0]!
  assert.deepEqual(launch!.env, { ONE: 'stored-value', TWO: 'typed-value' }, 'the value typed, not the one stored under that name')
  assert.ok(launch!.cwd.startsWith(join(h.root, '.check')))

  assert.equal((await tried({ signIn: { error: { code: -32000, message: 'Authentication required' }, variable: 'NEVER_SET' } })).outcome, 'sign_in')
  assert.equal((await tried({ initialize: { protocolVersion: 2 } })).outcome, 'protocol')
  const failed = await tried({}, { command: 'sillage-test-no-such-agent' })
  assert.ok(failed.outcome === 'failed')
  assert.equal(failed.failure.code, 'agent_not_installed')
  assert.deepEqual([h.stored(), await readdir(join(h.root, '.check'))], [before, []])
  assert.deepEqual((await h.refusal('POST', '/api/acp-agents/test', { launch: { command: ' ' } })).params, { detail: 'launch.command: Required' })

  // The end of the server is the end of what it was trying.
  const starts = h.starts()
  const silent = h.call('POST', '/api/acp-agents/test', { launch: await h.launch({ replies: { initialize: { silent: true } } }) })
  await until(() => h.trace().slice(-1)[0]?.received?.method === 'initialize' && h.starts() === starts + 1, 'the start')
  await h.agents.close()
  assertGone(t, h.dir)
  await silent
  assert.deepEqual([h.stored(), await readdir(join(h.root, '.check'))], [before, []])
})

test('an agent is edited, removed and restored, and an unknown one says so', async (t) => {
  const h = await acpRoutes(t)
  const launch = await h.launch({})
  await h.add(launch)
  const edited = await h.call<{ agent: AcpAgentDto }>('PATCH', `/api/acp-agents/${GOOSE}`, { name: 'Wild goose', launch: { ...launch, env: { GOOSE_MODE: 'auto' } } })
  assert.deepEqual([edited.status, edited.body.agent.key, edited.body.agent.name, edited.body.agent.launch.env], [200, GOOSE, 'Wild goose', { GOOSE_MODE: 'auto' }])
  await h.agents.check(GOOSE)

  h.converse()
  assert.deepEqual(await h.call('DELETE', `/api/acp-agents/${GOOSE}`), { status: 204, text: '', body: null })
  const uses = { conversations: 1, tokens: 0, schedules: 0 }
  const list = async () => {
    const { agents, removed } = (await h.call<AcpAgentListDto>('GET', '/api/acp-agents')).body
    return { agents: agents.map(({ key }) => key), removed: removed.map(({ removedAt, ...agent }) => ({ ...agent, dated: removedAt > 0 })) }
  }
  assert.deepEqual(await list(), { agents: [], removed: [{ key: GOOSE, name: 'Wild goose', source: 'command', registryId: null, dated: true, ...uses }] })
  const body = { source: 'command', name: 'Goose', launch }
  assert.deepEqual(await h.refusal('POST', '/api/acp-agents', { ...body, secrets: { NEW: 'value' } }), { refused: '409 agent_restorable', params: { agent: 'Wild goose', key: GOOSE, ...uses } })
  assert.equal(h.secrets.has('NEW'), false)
  assert.equal((await h.call<{ agent: AcpAgentDto }>('POST', '/api/acp-agents', { ...body, asNew: true })).body.agent.key, 'acp-goose-2')
  const restored = await h.call<{ agent: AcpAgentDto }>('POST', `/api/acp-agents/${GOOSE}/restore`, body)
  assert.deepEqual([restored.status, restored.body.agent.key, restored.body.agent.name], [201, GOOSE, 'Goose'])
  await Promise.all([GOOSE, 'acp-goose-2'].map((key) => h.call('POST', `/api/acp-agents/${key}/check`)))
  assert.deepEqual(await list(), { agents: [GOOSE, 'acp-goose-2'], removed: [] })

  // One this version cannot read takes nothing from the others, and can still be removed. Its row is read again when it changes.
  h.db.update(acpAgents).set({ launch: 'unreadable' }).where(eq(acpAgents.key, 'acp-goose-2')).run()
  assert.equal((await h.call('PATCH', '/api/acp-agents/acp-goose-2', { name: 'Goose' })).status, 200)
  const states = (await h.call<AcpAgentListDto>('GET', '/api/acp-agents')).body.agents.map(({ key, state }) => [key, state])
  assert.deepEqual(states, [[GOOSE, 'ready'], ['acp-goose-2', 'check_failed']])

  // One that no conversation names is on no screen but the administrator's.
  await h.call('DELETE', '/api/acp-agents/acp-goose-2')
  assert.equal('retired' in (await h.call('GET', '/api/agents')).body, false)

  const before = h.stored()
  const typed = { secrets: { NEW: 'value' } }
  const unknown = { refused: '404 agent_not_found', params: { agent: 'acp-ghost' } }
  assert.deepEqual(await h.refusal('PATCH', '/api/acp-agents/acp-ghost', typed), unknown)
  assert.deepEqual(await h.refusal('DELETE', '/api/acp-agents/acp-ghost'), unknown)
  assert.deepEqual(await h.refusal('POST', '/api/acp-agents/acp-ghost/check'), unknown)
  assert.deepEqual(await h.refusal('POST', '/api/acp-agents/acp-ghost/restore', { ...body, ...typed }), unknown)
  assert.equal((await h.refusal('POST', `/api/acp-agents/acp-goose-2/check`)).refused, '409 agent_removed')
  // Nothing answers for the registry here, nor is any sign-in there.
  const entry = { source: 'registry', registryId: 'goose', version: '1.0.0', fingerprint: '', ...typed }
  for (const [method, url, payload] of [['POST', '/api/acp-agents', entry], ['POST', '/api/acp-agents/acp-goose-2/restore', entry], ['GET', '/api/acp-registry']] as const) {
    assert.equal((await h.refusal(method, url, payload)).refused, '502 agent_registry_unavailable')
  }
  assert.deepEqual(await h.call('GET', `/api/acp-agents/${GOOSE}/sign-in`), { status: 200, text: 'null', body: null })
  assert.equal(h.stored(), before)
})
