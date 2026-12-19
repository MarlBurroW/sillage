import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { conversations, mcpServers, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { DEFAULT_CLAUDE_CONFIG, type McpServer, type McpServerListDto } from '@sillage/protocol'
import { resolveMcpServers } from '../src/agents/mcp-registry.js'
import type { Config } from '../src/config.js'
import { registerMcpRoutes } from '../src/http/routes/mcp.js'
import { registerMcpOAuthRoutes, relayedServer } from '../src/mcp-oauth/routes.js'
import { McpOAuthService } from '../src/mcp-oauth/service.js'
import { SecretStore } from '../src/secrets/store.js'

/**
 * OAuth sign-in to an MCP server, end to end against a provider that, like Atlassian, publishes
 * authorization server metadata without protected resource metadata and registers clients
 * dynamically. The CLI side is played by plain requests to the relay.
 */

interface Provider {
  url: string
  /** Access tokens the MCP endpoint still accepts. */
  valid: Set<string>
  refuseRefresh: boolean
  seen: { authorization?: string; extra?: string }[]
  registrations: number
}

async function provider(t: TestContext): Promise<Provider> {
  const challenges = new Map<string, string>()
  let issued = 0
  const state: Provider = { url: '', valid: new Set(), refuseRefresh: false, seen: [], registrations: 0 }
  const body = (request: IncomingMessage) => new Promise<string>((resolve) => {
    let text = ''
    request.on('data', (chunk: Buffer) => { text += chunk.toString() })
    request.on('end', () => resolve(text))
  })
  const tokens = () => {
    issued += 1
    const access = `access-${issued}`
    state.valid.add(access)
    return { access_token: access, token_type: 'Bearer', expires_in: 3600, refresh_token: `refresh-${issued}` }
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', state.url)
    const json = (status: number, value: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify(value))
    }
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      return json(200, {
        issuer: state.url,
        authorization_endpoint: `${state.url}/authorize`,
        token_endpoint: `${state.url}/token`,
        registration_endpoint: `${state.url}/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        token_endpoint_auth_methods_supported: ['none'],
        code_challenge_methods_supported: ['S256'],
      })
    }
    if (url.pathname === '/register') {
      state.registrations += 1
      const metadata = JSON.parse(await body(request)) as Record<string, unknown>
      return json(201, { ...metadata, client_id: `client-${state.registrations}` })
    }
    if (url.pathname === '/authorize') {
      const code = `code-${challenges.size + 1}`
      challenges.set(code, url.searchParams.get('code_challenge') ?? '')
      const back = new URL(url.searchParams.get('redirect_uri') ?? '')
      back.searchParams.set('code', code)
      back.searchParams.set('state', url.searchParams.get('state') ?? '')
      response.writeHead(302, { location: back.toString() })
      return response.end()
    }
    if (url.pathname === '/token') {
      const form = new URLSearchParams(await body(request))
      if (form.get('grant_type') === 'authorization_code') {
        const challenge = challenges.get(form.get('code') ?? '')
        const verifier = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url')
        if (!challenge || challenge !== verifier) return json(400, { error: 'invalid_grant' })
        return json(200, tokens())
      }
      if (state.refuseRefresh) return json(400, { error: 'invalid_grant', error_description: 'revoked' })
      return json(200, tokens())
    }
    if (url.pathname === '/mcp') {
      const authorization = request.headers.authorization
      state.seen.push({ authorization, extra: request.headers['x-extra'] as string | undefined })
      await body(request)
      if (!authorization || !state.valid.has(authorization.replace(/^Bearer /, ''))) {
        response.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${state.url}/nowhere"` })
        return response.end()
      }
      // A streamed answer, as streamable HTTP servers send: the relay must pass it through.
      response.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 'session-1' })
      response.write('event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{}}\n\n')
      return response.end()
    }
    response.writeHead(404)
    response.end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())))
  state.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return state
}

async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-mcp-oauth-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())

  for (const id of ['owner', 'member']) {
    db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', isAdmin: id === 'owner', createdAt: 1 }).run()
  }
  db.insert(projects).values({ id: 'project', name: 'project', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  for (const [id, userId] of [['c-owner', 'owner'], ['c-member', 'member']] as const) {
    db.insert(conversations).values({
      id, projectId: 'project', userId, title: id, agent: 'claude', config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), status: 'idle', createdAt: 1, updatedAt: 1,
    }).run()
  }

  const upstream = await provider(t)
  const secrets = new SecretStore(db, randomBytes(32))
  secrets.put('EXTRA', 'extra-value')
  const oauth = new McpOAuthService(db, randomBytes(32), secrets)
  db.insert(mcpServers).values({
    id: 'atlassian', name: 'Atlassian', enabled: true, projectId: null, createdAt: 1, updatedAt: 1,
    transport: JSON.stringify({ type: 'http', url: `${upstream.url}/mcp`, headers: { 'X-Extra': '{{secret.EXTRA}}' }, oauth: {} }),
  }).run()

  const config = { server: { host: '127.0.0.1', port: 0, publicUrl: '' }, mcp: { sillageServer: false } } as unknown as Config
  const ctx = { db, config }
  const app = Fastify()
  // The identity hook stands in for sessions: `x-user` names the caller.
  app.addHook('onRequest', async (request) => {
    const id = request.headers['x-user']
    if (typeof id === 'string') request.user = db.select().from(users).where(eq(users.id, id)).get()
  })
  const changed: string[] = []
  registerMcpRoutes(app, ctx, (serverId) => changed.push(serverId), undefined, oauth)
  await registerMcpOAuthRoutes(app, ctx, oauth, secrets, (serverId) => changed.push(serverId))
  await app.listen({ host: '127.0.0.1', port: 0 })
  t.after(() => app.close())
  config.server.port = (app.server.address() as AddressInfo).port
  const base = `http://127.0.0.1:${config.server.port}`

  const resolve = (conversationId: string, userId: string) => resolveMcpServers(db, secrets, ['atlassian'], 'project', {
    userId,
    connected: (serverId, user) => oauth.connected(serverId, user),
    relay: (server) => relayedServer(config, oauth, server, conversationId),
  })

  /** Plays the browser: start, follow the provider's consent, land on the callback. */
  const signIn = async (userId: string) => {
    const started = await fetch(`${base}/api/mcp/servers/atlassian/oauth`, { method: 'POST', headers: { 'x-user': userId, 'content-type': 'application/json' }, body: '{}' })
    assert.equal(started.status, 200)
    const { authorizationUrl } = await started.json() as { authorizationUrl: string }
    const consent = await fetch(authorizationUrl, { redirect: 'manual' })
    const callback = consent.headers.get('location') ?? ''
    assert.ok(callback.startsWith(`${base}/api/mcp/oauth/callback?`), callback)
    // No session cookie: on Desktop the system browser carries none.
    return fetch(callback)
  }

  const callRelay = (server: McpServer) => {
    const transport = server.transport
    if (transport.type !== 'http') throw new Error('expected the relay')
    return fetch(transport.url, {
      method: 'POST',
      headers: { ...transport.headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    })
  }

  return { db, base, oauth, secrets, upstream, resolve, signIn, callRelay, changed }
}

test('an account signs in once and its sessions reach the server through the relay', async (t) => {
  const h = await harness(t)

  // Before signing in, the server is withheld with a reason the composer can act on.
  const before = h.resolve('c-owner', 'owner')
  assert.deepEqual(before.servers, [])
  assert.equal(before.failures[0]?.state, 'needs-auth')

  const page = await h.signIn('owner')
  assert.equal(page.status, 200)
  assert.match(await page.text(), /Signed in to Atlassian/)
  assert.equal(h.upstream.registrations, 1)
  assert.deepEqual(h.changed, ['atlassian'])

  const list = await (await fetch(`${h.base}/api/mcp/servers`, { headers: { 'x-user': 'owner' } })).json() as McpServerListDto
  assert.ok(list.connections.atlassian)
  assert.equal(list.connections.atlassian?.error, null)

  // The CLI gets the relay and a token naming its conversation, never the provider's token.
  const [relayed] = h.resolve('c-owner', 'owner').servers
  assert.ok(relayed)
  assert.equal(relayed.transport.type, 'http')
  const transport = relayed.transport as { url: string; headers: Record<string, string> }
  assert.equal(transport.url, `${h.base}/api/mcp/proxy/c-owner/atlassian`)
  assert.doesNotMatch(JSON.stringify(relayed), /access-1|refresh-1|extra-value/)

  const answer = await h.callRelay(relayed)
  assert.equal(answer.status, 200)
  assert.equal(answer.headers.get('mcp-session-id'), 'session-1')
  assert.match(await answer.text(), /"result"/)
  assert.deepEqual(h.upstream.seen.at(-1), { authorization: 'Bearer access-1', extra: 'extra-value' })

  // Personal: the member of the same project still has to sign in.
  assert.equal(h.resolve('c-member', 'member').failures[0]?.state, 'needs-auth')
  const memberList = await (await fetch(`${h.base}/api/mcp/servers`, { headers: { 'x-user': 'member' } })).json() as McpServerListDto
  assert.equal(memberList.connections.atlassian, undefined)
})

test('the relay refuses tokens of other conversations and replayed callbacks', async (t) => {
  const h = await harness(t)
  await h.signIn('owner')
  const [relayed] = h.resolve('c-owner', 'owner').servers
  assert.ok(relayed)
  const transport = relayed.transport as { url: string; headers: Record<string, string> }

  const forged = await fetch(transport.url.replace('c-owner', 'c-member'), { method: 'POST', headers: transport.headers, body: '{}' })
  assert.equal(forged.status, 401)
  // The CLI's MCP client goes by the status and shows the body as text: the standard body, worded in full.
  assert.deepEqual(await forged.json(), { error: { code: 'invalid_relay_token', message: 'Invalid relay token.' } })

  const stale = await fetch(`${h.base}/api/mcp/oauth/callback?state=unknown&code=x`)
  assert.equal(stale.status, 400)
  // A repeated key is no JSON refusal either: the browser still gets the page.
  const repeated = await fetch(`${h.base}/api/mcp/oauth/callback?state=a&state=b&code=x`)
  assert.equal(repeated.status, 400)
  assert.match(await repeated.text(), /This sign-in is no longer pending/)
})

test('a provider error on the callback cancels the sign-in, even repeated', async (t) => {
  const h = await harness(t)
  const started = await fetch(`${h.base}/api/mcp/servers/atlassian/oauth`, { method: 'POST', headers: { 'x-user': 'owner', 'content-type': 'application/json' }, body: '{}' })
  const state = new URL((await started.json() as { authorizationUrl: string }).authorizationUrl).searchParams.get('state')!
  const refused = await fetch(`${h.base}/api/mcp/oauth/callback?state=${state}&code=x&error=access_denied&error=consent_required`)
  assert.equal(refused.status, 400)
  assert.match(await refused.text(), /access_denied, consent_required/)
  assert.equal(h.oauth.pendingFor(state), null)
  assert.equal(h.oauth.connected('atlassian', 'owner'), false)
})

test('the relay answers its own refusals with the standard error body', async (t) => {
  const h = await harness(t)
  const relay = (conversationId: string, serverId: string) => fetch(`${h.base}/api/mcp/proxy/${conversationId}/${serverId}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${h.oauth.proxyToken(conversationId, serverId)}`, 'content-type': 'application/json' },
    body: '{}',
  })

  const unknown = await relay('c-owner', 'nowhere')
  assert.equal(unknown.status, 404)
  assert.deepEqual(await unknown.json(), { error: { code: 'mcp_server_not_found', message: 'Unknown MCP server.' } })

  const unsigned = await relay('c-member', 'atlassian')
  assert.equal(unsigned.status, 401)
  assert.deepEqual(await unsigned.json(), { error: { code: 'mcp_oauth_sign_in_required', message: "Sign in to Atlassian from Sillage's MCP servers." } })

  h.secrets.delete('EXTRA')
  const unresolved = await relay('c-owner', 'atlassian')
  assert.equal(unresolved.status, 502)
  assert.deepEqual(await unresolved.json(), { error: { code: 'missing_secret', message: 'Missing secrets for Atlassian: EXTRA.', params: { missing: 'EXTRA' } } })
})

test('a rejected token is refreshed once; a refused refresh asks for a new sign-in', async (t) => {
  const h = await harness(t)
  await h.signIn('owner')
  const [relayed] = h.resolve('c-owner', 'owner').servers
  assert.ok(relayed)

  // Revoked early: the relay refreshes and retries without the CLI noticing.
  h.upstream.valid.delete('access-1')
  const retried = await h.callRelay(relayed)
  assert.equal(retried.status, 200)
  await retried.text()
  assert.equal(h.upstream.seen.at(-1)?.authorization, 'Bearer access-2')

  // Revoked for good: the answer stands and the sign-in is marked expired.
  h.upstream.valid.delete('access-2')
  h.upstream.refuseRefresh = true
  const refused = await h.callRelay(relayed)
  assert.equal(refused.status, 401)
  // The upstream challenge would send the CLI to a sign-in it cannot finish.
  assert.equal(refused.headers.get('www-authenticate'), null)
  assert.equal(h.oauth.connected('atlassian', 'owner'), false)
  assert.equal(h.resolve('c-owner', 'owner').failures[0]?.state, 'needs-auth')

  // Signing in again reuses the registered client.
  h.upstream.refuseRefresh = false
  await h.signIn('owner')
  assert.equal(h.upstream.registrations, 1)
  assert.equal(h.oauth.connected('atlassian', 'owner'), true)
})

test('signing out removes only the caller’s sign-in', async (t) => {
  const h = await harness(t)
  await h.signIn('owner')
  await h.signIn('member')

  const out = await fetch(`${h.base}/api/mcp/servers/atlassian/oauth`, { method: 'DELETE', headers: { 'x-user': 'member' } })
  assert.equal(out.status, 204)
  assert.equal(h.oauth.connected('atlassian', 'member'), false)
  assert.equal(h.oauth.connected('atlassian', 'owner'), true)

  // Deleting the server takes every sign-in with it.
  h.db.delete(mcpServers).where(eq(mcpServers.id, 'atlassian')).run()
  assert.deepEqual(h.oauth.connections('owner'), {})
})
