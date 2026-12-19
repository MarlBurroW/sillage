import assert from 'node:assert/strict'
import { test } from 'node:test'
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

  assert.deepEqual(await stop(), [], 'every shutdown step succeeds')
  await assertNothingRunning(timers)
})
