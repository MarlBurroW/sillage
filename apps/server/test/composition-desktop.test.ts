import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertNothingRunning, assertStarted, assertWebSocket, assertWholeGraph, bootRealApp } from './composition-support.js'

/** The Desktop edition assembled as `main.ts` does: no preview listener, the launcher's session opens the hub. */

test('the Desktop daemon builds every service but previews, answers health and the hub, and stops cleanly', async (t) => {
  const { services, app, port, stop, timers } = await bootRealApp(t, 'desktop')
  assertWholeGraph(services, 'desktop')
  assertStarted(services, app, timers)

  const health = await fetch(`http://127.0.0.1:${port}/api/health`)
  assert.equal(health.status, 200)
  assert.equal((await health.json() as { status: string }).status, 'ok')

  // No password on Desktop: the launcher receives the sole account's session, as `main.ts` announces it.
  const { openDesktopSession } = await import('../src/instance/desktop.js')
  await assertWebSocket(port, `sillage_session=${await openDesktopSession(services.db)}`, services)

  assert.deepEqual(await stop(), [], 'every shutdown step succeeds')
  await assertNothingRunning(timers)
})
