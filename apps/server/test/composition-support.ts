import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import type { TestContext } from 'node:test'
import type { InstanceProfile } from '@sillage/protocol'
import type { Services } from '../src/composition.js'

/**
 * The daemon's own assembly (`createServices`, `buildApp`, `stopServices`) on a throwaway data
 * directory, listening on a free loopback port: what `main.ts` does, minus signals, the launcher
 * handshake and the periodic services' start.
 *
 * Nothing under `src/` is imported before the environment is set: the instance profile is read
 * once at import, and the paths when the configuration loads. Each test file runs in its own
 * process, so a file boots one profile.
 */
export async function bootRealApp(t: TestContext, profile: InstanceProfile) {
  const root = await mkdtemp(join(tmpdir(), 'sillage-composition-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  Object.assign(process.env, {
    // A missing file: every setting takes its default rather than the developer's own.
    SILLAGE_CONFIG: join(root, 'config.toml'),
    SILLAGE_DATA_DIR: join(root, 'data'),
    SILLAGE_WEB_ROOT: join(root, 'web'),
    XDG_CACHE_HOME: join(root, 'cache'),
    SILLAGE_LOG_LEVEL: 'warn',
  })
  // Inherited from a daemon's agent shell, they would point at another instance.
  for (const name of ['SILLAGE_PROFILE', 'SILLAGE_HANDSHAKE_FD', 'SILLAGE_INSTALL_DIR', 'SILLAGE_UPDATE_CHANNEL', 'SILLAGE_HOST', 'SILLAGE_PORT', 'SILLAGE_PREVIEW_PORT']) {
    delete process.env[name]
  }
  if (profile === 'desktop') process.env.SILLAGE_PROFILE = 'desktop'
  const intervals = trackIntervals()

  const { loadConfig } = await import('../src/config.js')
  const { createServices, stopServices } = await import('../src/composition.js')
  const { buildApp } = await import('../src/http/app.js')
  const { INSTANCE_PROFILE } = await import('../src/instance/profile.js')
  assert.equal(INSTANCE_PROFILE, profile)

  const config = loadConfig()
  // No agent CLI is launched: host sign-in checks and sandbox probes stay off.
  for (const agent of Object.values(config.agents)) agent.enabled = false
  const { services, boot } = await createServices(config)
  const app = await buildApp(services)
  let stopped = false
  const stop = async () => {
    stopped = true
    return stopServices(services, app)
  }
  // A failing assertion must not leave the lock held or the port open for the next test.
  t.after(async () => { if (!stopped) await stop() })
  await app.listen({ host: '127.0.0.1', port: 0 })
  const { port } = app.server.address() as AddressInfo
  return { services, boot, app, port, stop, intervals }
}

const SRC = fileURLToPath(new URL('../src/', import.meta.url))

/**
 * Intervals started by the daemon's own code and not cleared yet, by where they started. Patched
 * on the globals before anything under `src/` runs: periodic loops call them at start time.
 */
function trackIntervals(): () => string[] {
  const live = new Map<unknown, string>()
  const { setInterval: set, clearInterval: clear, clearTimeout: clearOnce } = globalThis
  globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => {
    const timer = set(...args)
    const origin = new Error().stack?.split('\n').find((frame) => frame.includes(SRC))
    if (origin) live.set(timer, origin.trim().replace(SRC, 'src/'))
    return timer
  }) as typeof setInterval
  globalThis.clearInterval = (timer) => { live.delete(timer); clear(timer) }
  // Clears intervals too: some stops use it for every timer they hold.
  globalThis.clearTimeout = (timer) => { live.delete(timer); clearOnce(timer) }
  return () => [...live.values()]
}


/** Every field of the graph is built: a service left out of `createServices` fails here, not in the first request needing it. */
export function assertWholeGraph(services: Services, profile: InstanceProfile): void {
  const missing = Object.entries(services).filter(([name, value]) => value === undefined || (value === null && name !== 'previews'))
  assert.deepEqual(missing.map(([name]) => name), [])
  // Previews have their own listener on Server; Desktop opens ports directly.
  assert.equal(services.previews === null, profile === 'desktop')
}

/**
 * Nothing the services started still runs once they stopped. An interval left by a constructor
 * or by a `start` without its `stop` would keep firing on a closed database, and an unreferenced
 * one does not keep the process alive: `node --test` exiting is no proof. What holds the process
 * (a listener, a referenced timer) gets a moment for closes already under way.
 */
export async function assertNothingRunning(intervals: () => string[]): Promise<void> {
  assert.deepEqual(intervals(), [], 'intervals survived the stop')
  const holding = () => process.getActiveResourcesInfo().filter((kind) => kind === 'Timeout' || kind === 'TCPServerWrap')
  for (let i = 0; i < 60 && holding().length > 0; i++) await delay(50)
  assert.deepEqual(holding(), [], 'a timer or a listener keeps the process alive')
}

/**
 * Opens `/api/ws` over a real upgrade and checks the hub answers a ping, then that the
 * notifications built in `createServices` reach the tab through the presence port the hub
 * filled, and closes the socket.
 */
export async function assertWebSocket(port: number, cookie: string, services: Services): Promise<void> {
  const me = await fetch(`http://127.0.0.1:${port}/api/auth/me`, { headers: { cookie } })
  assert.equal(me.status, 200)
  const { id: userId } = await me.json() as { id: string }
  // Node's client takes headers, as a browser would send its cookie; it sends no Origin, like
  // other non-browser clients.
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/ws`, { headers: { cookie } })
  let waiting: NodeJS.Timeout | undefined
  await new Promise<void>((resolve, reject) => {
    // A port the hub never filled tells nobody: fail rather than wait for the test runner.
    waiting = setTimeout(() => reject(new Error('no pong and settings change within 5 s')), 5000)
    socket.addEventListener('open', () => socket.send(JSON.stringify({ t: 'ping' })))
    socket.addEventListener('message', (event) => {
      const { t } = JSON.parse(String(event.data)) as { t: string }
      // Answered, the connection is registered: settings changed outside the tabs reach it.
      if (t === 'pong') services.notifications.settingsChanged(userId)
      if (t === 'settings-changed') resolve()
    })
    socket.addEventListener('close', (event) => reject(new Error(`socket closed before the pong and the settings change: ${event.code} ${event.reason}`)))
    socket.addEventListener('error', () => reject(new Error('WebSocket upgrade failed')))
  }).finally(() => clearTimeout(waiting))
  const closed = once(socket, 'close')
  socket.close()
  await closed
}
