import assert from 'node:assert/strict'
import { request as httpRequest } from 'node:http'
import { test } from 'node:test'
import { users } from '@sillage/db'
import { defaultConfigFor } from '@sillage/protocol'
import { assertNothingRunning, assertStarted, assertWebSocket, assertWholeGraph, bootRealApp } from './composition-support.js'

/** The Server edition assembled as `main.ts` does: health, a signed-in WebSocket, an ordered stop that leaves nothing running. */

test('the Server daemon builds every service, answers health and the hub, and stops cleanly', async (t) => {
  const { services, boot, app, port, stop, timers } = await bootRealApp(t, 'server')
  assertWholeGraph(services, 'server')
  assertStarted(services, app, timers)
  assert.deepEqual(boot, { heapReport: null, recovered: [], orphans: 0, orphanOutputs: 0 })

  const health = await fetch(`http://127.0.0.1:${port}/api/health`)
  assert.equal(health.status, 200)
  const body = await health.json() as { status: string; schema: string }
  assert.equal(body.status, 'ok')
  assert.equal(body.schema, 'current')

  // The authentication hook runs: anything but the public routes wants a session.
  const anonymous = await fetch(`http://127.0.0.1:${port}/api/system/version`)
  assert.equal(anonymous.status, 401)

  // The first account, as the onboarding creates it; its session cookie opens the hub.
  const setup = await fetch(`http://127.0.0.1:${port}/api/auth/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'owner', displayName: 'Owner', password: 'composition-smoke-test' }),
  })
  assert.equal(setup.status, 201, await setup.clone().text())
  const cookie = setup.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
  assert.match(cookie, /sillage_session=/)
  await assertWebSocket(port, cookie, services)

  // A token stays inside /api/v1, however the address of another route is written. Not `fetch`,
  // which rewrites it.
  const { createApiToken } = await import('../src/auth/api-tokens.js')
  const { secret } = createApiToken(services.db, {
    userId: services.db.select().from(users).get()!.id, label: 'smoke', scopes: ['tasks:read'], projectIds: [], agent: 'claude', config: defaultConfigFor('claude'), expiresAt: null, webhookUrl: null,
  })
  const get = (path: string, headers: Record<string, string>) => new Promise<number>((resolve, reject) => {
    httpRequest({ host: '127.0.0.1', port, path, headers }, (response) => { response.resume(); resolve(response.statusCode!) }).on('error', reject).end()
  })
  for (const path of ['/api/users', '/%61pi/users', '/%61p%69/users?x=1', `http://127.0.0.1:${port}/api/users`]) {
    assert.deepEqual([await get(path, { authorization: `Bearer ${secret}` }), await get(path, {}), await get(path, { cookie })], [403, 401, 200], path)
  }
  assert.equal(await get('/api/v1/access', { authorization: `Bearer ${secret}` }), 200)
  assert.equal(await get('/api/nothing-here', {}), 401, 'an unknown route tells a stranger nothing')

  assert.deepEqual(await stop(), [], 'every shutdown step succeeds')
  await assertNothingRunning(timers)
})
