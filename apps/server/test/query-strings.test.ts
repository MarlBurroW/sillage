import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import Fastify from 'fastify'
import websocket from '@fastify/websocket'
import { z } from 'zod'
import type { UserRow } from '@sillage/db'
import { USER_BROWSER_AGENT_PREFIX } from '@sillage/protocol'
import type { Config } from '../src/config.js'
import type { AppContext } from '../src/context.js'
import { registerWebClient } from '../src/http/app.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { lenientQueryText, parseQuery, queryFlag } from '../src/http/query.js'
import { registerSearchRoutes } from '../src/http/routes/search.js'
import type { UserBrowserHub } from '../src/user-browser/hub.js'
import { registerUserBrowserRoutes } from '../src/user-browser/routes.js'

/**
 * Query strings go through zod like bodies (`http/query.ts`). Fastify hands a route a string per
 * parameter and an array for a repeated key; a cast let that array reach code expecting text.
 */
function app(t: TestContext) {
  const server = Fastify()
  registerErrorHandler(server)
  t.after(() => server.close())
  return server
}

test('a refused query answers with the body a refused request body gets', async (t) => {
  const server = app(t)
  const schema = z.object({ q: z.string().optional() })
  server.get('/query', async (request) => parseQuery(schema, request))
  server.post('/body', async (request) => schema.parse(request.body))
  server.post('/whole', async (request) => z.object({}).parse(request.body))

  const query = await server.inject({ url: '/query?q=a&q=b' })
  const body = await server.inject({ method: 'POST', url: '/body', payload: { q: ['a', 'b'] } })
  assert.equal(query.statusCode, 400)
  assert.equal(query.body, '{"error":{"code":"validation_failed","message":"q: Expected string, received array","params":{"detail":"q: Expected string, received array"}}}')
  assert.equal(query.body, body.body)
  assert.deepEqual((await server.inject({ url: '/query?q=a' })).json(), { q: 'a' })

  // A refusal of the whole input names it in English, like the rest of the detail.
  const whole = await server.inject({ method: 'POST', url: '/whole', payload: 'null', headers: { 'content-type': 'application/json' } })
  assert.equal(whole.json().error.message, 'body: Expected object, received null')
})

test('flags and lenient parameters fall back instead of refusing, as routes always read them', async (t) => {
  const server = app(t)
  server.get('/flag', async (request) => parseQuery(z.object({ refresh: queryFlag }), request))
  server.get('/lenient', async (request) => ({ cursor: parseQuery(z.object({ cursor: lenientQueryText }), request).cursor ?? null }))

  const flag = async (query: string) => (await server.inject({ url: `/flag${query}` })).json().refresh
  assert.equal(await flag('?refresh=1'), true)
  for (const query of ['', '?refresh=', '?refresh=true', '?refresh=0', '?refresh=1&refresh=1']) {
    assert.equal(await flag(query), false, query)
  }

  const cursor = async (query: string) => {
    const response = await server.inject({ url: `/lenient${query}` })
    assert.equal(response.statusCode, 200, query)
    return response.json().cursor
  }
  assert.equal(await cursor('?cursor=12:n1'), '12:n1')
  assert.equal(await cursor('?cursor='), '')
  assert.equal(await cursor('?cursor=a&cursor=b'), null)
  assert.equal(await cursor(''), null)
})

test('message search refuses a repeated query instead of failing on it', async (t) => {
  const server = app(t)
  const user = { id: 'u1' } as UserRow
  server.addHook('onRequest', async (request) => { request.user = user })
  // Neither answer below reaches the database.
  registerSearchRoutes(server, { db: {} } as AppContext)

  const repeated = await server.inject({ url: '/api/search?q=hello&q=world' })
  assert.equal(repeated.statusCode, 400)
  assert.equal(repeated.json().error.code, 'validation_failed')
  assert.equal(repeated.json().error.params.detail, 'q: Expected string, received array')
  // Too short to search: an empty list, as before.
  assert.deepEqual((await server.inject({ url: '/api/search?q=a' })).json(), [])
})

test('the error contract speaks English and the browser tools get the standard body', async (t) => {
  const server = app(t)
  await server.register(websocket)
  registerUserBrowserRoutes(server, { verify: () => false } as unknown as UserBrowserHub)
  server.get('/api/crash', async () => { throw new Error('boom') })
  const webRoot = mkdtempSync(join(tmpdir(), 'sillage-query-strings-'))
  t.after(() => rmSync(webRoot, { recursive: true, force: true }))
  writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>Sillage</title>')
  await registerWebClient(server, { config: { paths: { webRoot } } as Config })

  const missing = await server.inject({ url: '/api/missing' })
  assert.deepEqual([missing.statusCode, missing.body], [404, '{"error":{"code":"not_found","message":"Unknown route."}}'])
  const crash = await server.inject({ url: '/api/crash' })
  assert.deepEqual([crash.statusCode, crash.body], [500, '{"error":{"code":"internal_error","message":"Internal server error."}}'])

  // `user-browser-mcp.mjs` reads only the status; the body is now the one every route sends.
  const refused = await server.inject({ method: 'POST', url: `${USER_BROWSER_AGENT_PREFIX}c1`, payload: { tool: 'browser_tabs' } })
  assert.deepEqual([refused.statusCode, refused.body], [401, '{"error":{"code":"unauthorized","message":"Authentication required."}}'])
})
