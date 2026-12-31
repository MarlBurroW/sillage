import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import cookie from '@fastify/cookie'
import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { apiTokens, conversations, mcpClients, mcpGrants, mcpRefreshTokens, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { MCP_PRESETS, builtinAgentSchema, defaultConfigFor, mcpPresetFor, type McpPermission } from '@sillage/protocol'
import Fastify from 'fastify'
import pkceChallenge from 'pkce-challenge'
import { createSession, SESSION_COOKIE } from '../src/auth/sessions.js'
import { apiTokenToDto, mcpPermissions, operationScopes } from '../src/auth/api-tokens.js'
import type { Config } from '../src/config.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerIdentityHook } from '../src/http/identity.js'
import { loadTaskForToken } from '../src/http/v1/access.js'
import { assertTokenExecution } from '../src/http/v1/execution-policy.js'
import { purgeGrants, resolveMcpToken } from '../src/mcp-provider/grants.js'
import { mcpIssuer, registerMcpProvider } from '../src/mcp-provider/routes.js'
import { assertGrantTool } from '../src/mcp-provider/tools.js'

const redirect = 'https://app.example/callback?app=1'
const decision = { allow: true, projectIds: ['mine'], access: 'read', agent: 'codex' }

async function setup(t: TestContext) {
  const { db, sqlite } = openDatabase(':memory:')
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  for (const id of ['mine', 'other']) {
    db.insert(users).values({ id, username: id, displayName: id, createdAt: 1, passwordHash: '' }).run()
    db.insert(projects).values({ id, name: id, workspacePath: '/' + id, ownerId: id, visibility: 'private', createdAt: 1 }).run()
  }
  const app = Fastify()
  const config = { server: { publicUrl: '' } } as Config
  const ctx = { db, config }
  await app.register(cookie)
  registerErrorHandler(app)
  registerIdentityHook(app, ctx)
  await registerMcpProvider(app, ctx)
  const base = await app.listen({ port: 0, host: '127.0.0.1' })
  t.after(async () => { await app.close(); sqlite.close() })
  config.server.publicUrl = base
  const resource = base + '/api/v1/mcp'
  const session = (await createSession(db, 'mine', undefined)).token
  const consent = (handle: string, choice?: object, token = session, origin = base) => app.inject({
    method: 'POST', url: '/api/mcp-access/' + (choice ? 'decide' : 'review'),
    headers: { origin }, cookies: { [SESSION_COOKIE]: token }, payload: { handle, decision: choice },
  })
  const register = (overrides = {}) => app.inject({
    method: 'POST', url: '/oauth/register',
    payload: { redirect_uris: [redirect], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], ...overrides },
  })
  const submit = (body: Record<string, string>, header?: string, url = '/oauth/token') => app.inject({
    method: 'POST', url, headers: { 'content-type': 'application/x-www-form-urlencoded', ...(header ? { authorization: header } : {}) },
    payload: new URLSearchParams(body).toString(),
  })
  const { code_challenge, code_verifier } = await pkceChallenge()
  const { client_id } = (await register()).json<{ client_id: string }>()
  const client = { client_id }
  const query = { ...client, resource, redirect_uri: redirect, code_challenge, code_challenge_method: 'S256', response_type: 'code', state: 'test&state' }
  const authorize = (overrides = {}) => app.inject({ method: 'GET', url: '/oauth/authorize?' + new URLSearchParams({ ...query, ...overrides }) })
  async function begin(overrides = {}) {
    const start = await authorize(overrides)
    assert.equal(start.statusCode, 303)
    const handle = new URL(start.headers.location!).hash.slice(1)
    assert.ok(handle)
    return handle
  }
  async function approve(overrides = {}, choice: object = decision) {
    const handle = await begin(overrides)
    assert.equal((await consent(handle)).statusCode, 200)
    const response = await consent(handle, choice)
    const params = new URL(response.json().redirect).searchParams
    assert.equal(params.get('state'), query.state)
    assert.equal(params.get('app'), '1')
    assert.equal(params.get('iss'), base)
    return { ...client, resource, grant_type: 'authorization_code', redirect_uri: redirect, code_verifier, code: params.get('code')! }
  }
  return { db, ctx, app, base, resource, register, submit, client, consent, authorize, begin, approve }
}

test('the MCP SDK discovers, registers, authorizes and refreshes against Sillage', async (t) => {
  const h = await setup(t)
  let info: OAuthClientInformationMixed | undefined
  let credentials: OAuthTokens | undefined
  let verifier = ''
  let location = ''
  const provider: OAuthClientProvider = {
    redirectUrl: redirect,
    clientMetadata: { redirect_uris: [redirect], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] },
    clientInformation: () => info,
    saveClientInformation(value) { info = value },
    tokens: () => credentials,
    saveTokens(value) { credentials = value },
    codeVerifier: () => verifier,
    saveCodeVerifier(value) { verifier = value },
    redirectToAuthorization(url) { location = url.href },
  }
  const options = { serverUrl: h.resource }
  assert.equal(await auth(provider, options), 'REDIRECT')
  const response = await fetch(location, { redirect: 'manual' })
  const handle = new URL(response.headers.get('location')!).hash.slice(1)
  assert.equal((await h.consent(handle)).json().origin, 'https://app.example')
  const approval = await h.consent(handle, decision)
  const authorizationCode = new URL(approval.json().redirect).searchParams.get('code')!
  assert.equal(await auth(provider, { ...options, authorizationCode }), 'AUTHORIZED')
  const first = credentials!.access_token
  const row = resolveMcpToken(h.db, first, h.base)!
  assert.deepEqual(JSON.parse(row.token.scopes), ['projects:read', 'tasks:read'])
  assert.deepEqual(JSON.parse(row.token.projectIds), ['mine'])
  assert.equal(resolveMcpToken(h.db, first, 'https://different.example'), null)
  assert.equal(await auth(provider, options), 'AUTHORIZED')
  assert.equal(resolveMcpToken(h.db, first, h.base), null)
  assert.equal(resolveMcpToken(h.db, credentials!.access_token, h.base)?.token.id, row.token.id)
})

test('only configured secure origins issue tokens and only registered callbacks receive errors', async (t) => {
  const h = await setup(t)
  const metadata = (await h.app.inject({ url: '/.well-known/oauth-authorization-server' })).json()
  assert.equal(metadata.issuer, h.base)
  assert.deepEqual(metadata.code_challenge_methods_supported, ['S256'])
  assert.equal(metadata.authorization_response_iss_parameter_supported, true)
  for (const uri of ['javascript:alert(1)', 'http://example.org/cb', 'https://example.org/#x', 'https://user@other.example/cb', 'https://example.org/?code=x']) {
    assert.equal((await h.register({ redirect_uris: [uri] })).statusCode, 400)
  }
  const mismatch = await h.authorize({ redirect_uri: 'https://different.example/' })
  assert.equal(mismatch.statusCode, 400)
  assert.equal(mismatch.headers.location, undefined)
  for (const args of [{ resource: h.base }, { scope: 'tasks:autonomous' }, { code_challenge_method: 'plain' }, { response_type: 'token' }]) {
    const location = new URL((await h.authorize(args)).headers.location!)
    assert.equal(location.origin, 'https://app.example')
    assert.ok(location.searchParams.has('error'))
    assert.equal(location.searchParams.get('iss'), h.base)
  }
  for (const publicUrl of ['', 'http://example.org', 'https://example.org/subpath']) {
    h.ctx.config.server.publicUrl = publicUrl
    assert.equal(mcpIssuer(h.ctx), null)
    assert.equal((await h.register()).statusCode, 404)
  }
})

test('a consent and a code expire independently, and an established client can reconnect after cleanup', async (t) => {
  const h = await setup(t)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const handle = await h.begin()
  assert.equal((await h.consent(handle)).statusCode, 200)
  t.mock.timers.tick(10 * 60_000)
  assert.equal((await h.consent(handle, decision)).statusCode, 400)
  const stale = await h.approve()
  t.mock.timers.tick(60_000)
  assert.equal((await h.submit(stale)).json().error, 'invalid_grant')

  const credentials = (await h.submit(await h.approve())).json()
  assert.ok(resolveMcpToken(h.db, credentials.access_token, h.base))
  const abandoned = (await h.register()).json()
  h.db.update(mcpClients).set({ createdAt: 1 }).run()
  h.db.update(apiTokens).set({ expiresAt: 1 }).run()
  purgeGrants(h.db)
  assert.equal(h.db.select().from(mcpGrants).get(), undefined)
  assert.equal((await h.register()).statusCode, 201)
  assert.equal((await h.authorize({ client_id: abandoned.client_id })).statusCode, 400)
  assert.equal((await h.submit(await h.approve())).statusCode, 200)
})

test('consent is single-use, session-bound, explicit about writes and never accepts an empty project filter', async (t) => {
  const h = await setup(t)
  const handle = await h.begin()
  assert.equal((await h.consent(handle, decision)).statusCode, 400)
  assert.equal((await h.consent(handle, undefined, undefined, 'https://other.example')).statusCode, 403)
  assert.equal((await h.consent(handle)).statusCode, 200)
  const other = (await createSession(h.db, 'other', undefined)).token
  assert.equal((await h.consent(handle, decision, other)).statusCode, 400)
  assert.equal((await h.consent(handle, { ...decision, projectIds: [] })).statusCode, 400)
  assert.equal((await h.consent(handle, { ...decision, projectIds: ['other'] })).statusCode, 404)
  assert.equal((await h.consent(handle, { ...decision, scopes: ['tasks:autonomous'] })).statusCode, 400)
  const denied = await h.consent(handle, { allow: false })
  assert.equal(new URL(denied.json().redirect).searchParams.get('error'), 'access_denied')
  assert.equal((await h.consent(handle, decision)).statusCode, 400)
  assert.equal(h.db.select().from(apiTokens).all().length, 0)
})

test('a client without a refresh grant receives one hour of task access and no project tools', async (t) => {
  const h = await setup(t)
  const { client_id, grant_types } = (await h.register({ grant_types: undefined })).json()
  assert.deepEqual(grant_types, ['authorization_code'])
  const grant = { ...await h.approve({ client_id }, { ...decision, access: 'tasks' }), client_id }
  const credentials = (await h.submit(grant)).json()
  assert.ok(credentials.expires_in > 3590 && credentials.expires_in <= 3600)
  assert.equal(credentials.refresh_token, undefined)
  const row = resolveMcpToken(h.db, credentials.access_token, h.base)!
  assert.deepEqual(JSON.parse(row.token.scopes), ['projects:read', 'tasks:read', 'tasks:write'])
  assert.deepEqual(JSON.parse(row.token.executionPolicy!).agents.map((rule: { agent: string }) => rule.agent), ['codex'])
  assert.equal(h.db.select().from(mcpRefreshTokens).get(), undefined)
})

test('consent binds the default to a nonempty selection of distinct built-in CLIs', async (t) => {
  const h = await setup(t)
  const handle = await h.begin()
  await h.consent(handle)
  const choice = { ...decision, access: 'tools', agents: ['claude', 'codex'] }
  for (const agents of [[], ['claude'], ['codex', 'codex'], ['codex', 'acp-custom']]) {
    assert.equal((await h.consent(handle, { ...choice, agents })).statusCode, 400)
  }
  assert.equal((await h.consent(handle, { ...choice, access: 'read' })).statusCode, 400)
  const credentials = (await h.submit(await h.approve({}, choice))).json()
  const token = resolveMcpToken(h.db, credentials.access_token, h.base)!.token
  assert.equal(token.agent, 'codex')
  assert.deepEqual(JSON.parse(token.config), defaultConfigFor('codex'))
  assertTokenExecution(token, defaultConfigFor('claude'))
  assertTokenExecution(token, defaultConfigFor('codex'))
  assert.throws(() => assertTokenExecution(token, defaultConfigFor('grok')), { code: 'token_agent_denied' })
})

test('OAuth keeps the precise actions and all selected CLI rules across renewal', async (t) => {
  const h = await setup(t)
  const choice = { ...decision, access: MCP_PRESETS.manager, agents: builtinAgentSchema.options }
  const handle = await h.begin()
  await h.consent(handle)
  for (const access of [[], ['tasks:autonomous'], ['mcp'], ['mcp:delegate', 'mcp:delegate'],
    ['mcp:approve'], ['mcp:autonomous'], ['mcp:delegate', 'mcp:control'], ['mcp:delegate', 'mcp:memory:write'],
    ['mcp:delegate', 'mcp:board:write'], MCP_PRESETS.observer]) {
    assert.equal((await h.consent(handle, { ...choice, access })).statusCode, 400)
  }
  assert.equal((await h.consent(handle, { ...decision, access: MCP_PRESETS.manager })).statusCode, 400)
  const initial = (await h.submit(await h.approve({}, choice))).json()
  const renewed = (await h.submit({ ...h.client, resource: h.resource, grant_type: 'refresh_token', refresh_token: initial.refresh_token })).json()
  const { token } = resolveMcpToken(h.db, renewed.access_token, h.base)!
  assert.deepEqual(JSON.parse(token.scopes), ['projects:read', ...MCP_PRESETS.manager])
  assert.deepEqual(mcpPermissions(token), MCP_PRESETS.manager)
  assert.deepEqual(apiTokenToDto(token).mcpPermissions, MCP_PRESETS.manager)
  assert.equal(mcpPresetFor([...MCP_PRESETS.manager].reverse()), 'manager')
  assert.equal(mcpPresetFor([...MCP_PRESETS.manager, 'mcp:approve']), 'custom')
  assert.ok(!operationScopes(token).includes('tasks:autonomous'))
  assert.equal(mcpPresetFor([...MCP_PRESETS.manager, 'mcp:autonomous']), 'manager')
  for (const agent of builtinAgentSchema.options) assertTokenExecution(token, defaultConfigFor(agent))
  const newer = { ...token, scopes: JSON.stringify(['projects:read', 'mcp:unknown']) }
  assert.throws(() => operationScopes(newer), { code: 'token_unreadable' })
  assert.equal(apiTokenToDto(newer).unreadable, true)
})

test('session history and session control are independent of managing a connection’s own work', async (t) => {
  const h = await setup(t)
  const credentials = (await h.submit(await h.approve({}, { ...decision, agents: ['codex'], access: MCP_PRESETS.manager }))).json()
  const { token } = resolveMcpToken(h.db, credentials.access_token, h.base)!
  for (const id of ['own', 'other']) h.db.insert(conversations).values({
    id, userId: 'mine', projectId: 'mine', agent: 'codex', config: JSON.stringify(defaultConfigFor('codex')),
    title: id, createdByTokenId: id === 'own' ? token.id : null, status: 'idle', createdAt: 1, updatedAt: 1,
  } as typeof conversations.$inferInsert).run()
  const read = { ...token, scopes: JSON.stringify([...MCP_PRESETS.manager, 'mcp:history']) }
  const control = { ...token, scopes: JSON.stringify([...MCP_PRESETS.manager, 'mcp:history', 'mcp:control']) }
  for (const action of ['read', 'control'] as const) {
    assert.equal(loadTaskForToken(h.ctx, token, 'mine', 'own', action).id, 'own')
    assert.throws(() => loadTaskForToken(h.ctx, token, 'mine', 'other', action), { code: 'task_not_found' })
    assert.equal(loadTaskForToken(h.ctx, control, 'mine', 'other', action).id, 'other')
  }
  assert.equal(loadTaskForToken(h.ctx, read, 'mine', 'other', 'read').id, 'other')
  assert.throws(() => loadTaskForToken(h.ctx, read, 'mine', 'other', 'control'), { code: 'task_not_found' })
})

test('a permission reply always requires an explicit grant, even for the developer preset', () => {
  const denied = { code: 'scope_missing' }
  for (const preset of [MCP_PRESETS.manager, MCP_PRESETS.developer]) {
    assert.deepEqual(assertGrantTool('create_card', { title: 'Local' }, preset), { title: 'Local', github: false })
    assert.throws(() => assertGrantTool('add_card_note', { github: true }, preset), denied)
    assert.throws(() => assertGrantTool('update_card', {}, preset), denied)
    assert.throws(() => assertGrantTool('start_session', { card: 1 }, preset), denied)
    assertGrantTool('update_card', {}, [...preset, 'mcp:board:write'])
    assertGrantTool('reply_task', { kind: 'question' }, preset)
    for (const kind of ['permission', 'plan', 'elicitation', undefined]) {
      assert.throws(() => assertGrantTool('reply_task', { kind }, preset), denied)
    }
    assertGrantTool('reply_task', { kind: 'permission' }, [...preset, 'mcp:approve'])
    for (const name of ['reply_session', 'run_action', 'message_session', 'create_project', 'unknown']) {
      assert.throws(() => assertGrantTool(name, {}, preset), denied)
    }
  }
  const minimal: McpPermission[] = ['mcp:delegate']
  assertGrantTool('start_session', {}, minimal)
  assert.throws(() => assertGrantTool('start_session', { card: 1 }, minimal), denied)
  assert.throws(() => assertGrantTool('list_tasks', { scope: 'user' }, minimal), denied)
  assert.throws(() => assertGrantTool('read_memory', {}, minimal), denied)
  assert.throws(() => assertGrantTool('create_task', {}, MCP_PRESETS.observer), denied)
})

test('duplicate parameters and redirects with a changed query fail before any redirect', async (t) => {
  const h = await setup(t)
  const duplicate = await h.app.inject({ method: 'GET', url: '/oauth/authorize?client_id=a&client_id=b' })
  assert.equal(duplicate.statusCode, 400)
  assert.equal(duplicate.headers.location, undefined)
  const changed = await h.authorize({ redirect_uri: redirect + '&other=1' })
  assert.equal(changed.statusCode, 400)
  assert.equal(changed.headers.location, undefined)
  const grant = await h.approve()
  const response = await h.app.inject({
    method: 'POST', url: '/oauth/token', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams(grant).toString() + '&code=second',
  })
  assert.equal(response.json().error, 'invalid_request')
  assert.equal((await h.submit(grant)).statusCode, 200)
})

test('PKCE, resource, client, redirect and concurrent code redemption are enforced', async (t) => {
  const h = await setup(t)
  const grant = await h.approve({}, { ...decision, access: 'tools' })
  const other = (await h.register()).json()
  for (const changes of [{ resource: h.base }, { code_verifier: 'a'.repeat(43) }, { client_id: other.client_id }, { redirect_uri: redirect + '2' }]) {
    assert.equal((await h.submit({ ...grant, ...changes })).statusCode, 400)
  }
  const results = await Promise.all([h.submit(grant), h.submit(grant)])
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 400])
  const credentials = results.find((r) => r.statusCode === 200)!.json()
  const identity = resolveMcpToken(h.db, credentials.access_token, h.base)!
  assert.deepEqual(JSON.parse(identity.token.scopes), ['projects:read', 'tasks:read', 'tasks:write', 'mcp'])
  const refresh = { ...h.client, grant_type: 'refresh_token', refresh_token: credentials.refresh_token }
  assert.equal((await h.submit({ ...refresh, client_id: other.client_id })).statusCode, 400)
  assert.equal((await h.submit({ ...refresh, scope: 'projects:write' })).statusCode, 400)
  const renewed = (await h.submit(refresh)).json()
  assert.ok(resolveMcpToken(h.db, renewed.access_token, h.base))
  assert.equal((await h.submit(refresh)).statusCode, 400)
  assert.equal(resolveMcpToken(h.db, renewed.access_token, h.base), null)
  purgeGrants(h.db)
  assert.equal(h.db.select().from(mcpRefreshTokens).all().length, 0)
  assert.ok(h.db.select().from(apiTokens).get()?.revokedAt)
})

test('confidential clients authenticate with the registered method, secrets are hashed and revocation survives expiry', async (t) => {
  const h = await setup(t)
  for (const method of ['client_secret_basic', 'client_secret_post']) {
    const { client_id, client_secret } = (await h.register({ token_endpoint_auth_method: method })).json()
    const grant = { ...await h.approve({ client_id }), client_id }
    assert.equal((await h.submit(grant)).statusCode, 400)
    const header = 'Basic ' + Buffer.from(client_id + ':' + client_secret).toString('base64')
    const basic = method === 'client_secret_basic'
    const form: Record<string, string> = basic ? { client_id } : { client_id, client_secret }
    const response = await h.submit({ ...grant, ...form }, basic ? header : undefined)
    assert.equal(response.statusCode, 200)
    const { access_token, refresh_token } = response.json()
    const serialized = JSON.stringify([h.db.select().from(mcpClients).all(), h.db.select().from(mcpGrants).all(), h.db.select().from(mcpRefreshTokens).all()])
    for (const secret of [client_secret, access_token, refresh_token]) assert.ok(!serialized.includes(secret))
    h.db.update(mcpGrants).set({ accessExpiresAt: 1 }).run()
    assert.equal(resolveMcpToken(h.db, access_token, h.base), null)
    const revoke = await h.submit({ ...form, token: refresh_token }, basic ? header : undefined, '/oauth/revoke')
    assert.equal(revoke.statusCode, 200)
    assert.equal((await h.submit({ ...form, grant_type: 'refresh_token', refresh_token }, basic ? header : undefined)).statusCode, 400)
  }
})
