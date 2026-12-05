import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

// The Desktop app links this machine's Chrome with no download: Settings › Your browser writes the
// extension to the app's data folder and the app shows it; Chrome loads that folder in place.
// Simulated without Electron, as scripts/onboarding-ui-check.mjs does: desktop profile, handshake
// on descriptor 3, the interface from a build, and a stand-in for the preload's bridge. Chrome
// first finds an expired ticket in the folder, so the check also proves that opening the dialog
// again stamps a new one, which the waiting extension picks up by itself.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const { chromium } = createRequire(join(root, 'package.json'))('playwright')
const CHROME = process.env.SILLAGE_CHECK_CHROME ?? join(homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome')
const EXTENSION_ID = 'jlbaifpkndkgaefdmfojadbonjdlmpjd'
const data = await mkdtemp('/var/tmp/sillage-user-browser-desktop-')
const shots = process.env.SILLAGE_CHECK_SHOTS ?? '/var/tmp/sillage-user-browser-desktop-check'
const processes = []
const log = (...args) => console.log(new Date().toISOString().slice(11, 23), ...args)

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return port
}

function run(command, args, cwd, env) {
  const child = spawn(command, args, { cwd, env, stdio: 'pipe' })
  processes.push(child)
  child.diagnostics = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { child.diagnostics = (child.diagnostics + chunk).slice(-6000) })
  return child
}

async function until(label, check, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await check().catch(() => null)
    if (value) return value
    await delay(200)
  }
  throw new Error(`timed out waiting for ${label}`)
}

/** DevTools client for the harness itself, to drive the extension's worker and settings page. */
async function cdp(url) {
  const socket = new WebSocket(url)
  await once(socket, 'open')
  let nextId = 1
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data))
    if (message.id === undefined) return
    const entry = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) entry?.reject(new Error(message.error.message))
    else entry?.resolve(message.result)
  })
  return {
    send: (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve, reject })
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    }),
  }
}

/** A headed Chrome that loads the extension from `folder`, as “Load unpacked” does. */
async function launchChrome(display, folder, profile) {
  run(CHROME, [`--user-data-dir=${profile}`, `--load-extension=${folder}`, '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--window-size=1280,860', 'about:blank'], root, { ...process.env, DISPLAY: display })
  const port = await until('DevToolsActivePort', async () => (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0])
  const browser = await cdp(JSON.parse(await (await fetch(`http://127.0.0.1:${port}/json/version`)).text()).webSocketDebuggerUrl)
  return async (expression) => {
    const worker = await until('extension worker', async () => (await browser.send('Target.getTargets')).targetInfos
      .find((target) => target.type === 'service_worker' && target.url === `chrome-extension://${EXTENSION_ID}/background.js`))
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId: worker.targetId, flatten: true })
    const { result } = await browser.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)
    await browser.send('Target.detachFromTarget', { sessionId }).catch(() => {})
    return result.value
  }
}

try {
  await mkdir(shots, { recursive: true })
  execFileSync(process.execPath, [join(root, 'apps/browser-extension/scripts/build.mjs')], { stdio: 'inherit' })
  // The interface from a build: the desktop app serves it through its server, not Vite.
  const webDist = join(data, 'web-dist')
  const build = run(process.execPath, [join(webDir, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', webDist], webDir, { ...process.env, NODE_ENV: 'production' })
  const [buildCode] = await once(build, 'exit')
  assert.equal(buildCode, 0, build.diagnostics)

  const config = join(data, 'config.toml')
  await writeFile(config, '[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n')
  const dataDir = join(data, 'desktop-data')
  const server = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
    cwd: serverDir,
    env: { ...process.env, SILLAGE_PROFILE: 'desktop', SILLAGE_HANDSHAKE_FD: '3', SILLAGE_PORT: String(await freePort()), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: dataDir, SILLAGE_WEB_ROOT: webDist },
    // The app keeps the server's stdin open: the server quits when it closes.
    stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
  })
  processes.push(server)
  let diagnostics = ''
  for (const stream of [server.stdout, server.stderr]) stream.on('data', (chunk) => { diagnostics = (diagnostics + chunk).slice(-6000) })
  const handshake = await new Promise((resolve, reject) => {
    let buffer = ''
    server.stdio[3].setEncoding('utf8')
    server.stdio[3].on('data', (chunk) => {
      buffer += chunk
      const end = buffer.indexOf('\n')
      if (end !== -1) resolve(JSON.parse(buffer.slice(0, end)))
    })
    server.once('exit', () => reject(new Error(diagnostics)))
  })
  const origin = `http://127.0.0.1:${handshake.port}`
  await until('desktop server', async () => (await fetch(`${origin}/api/health`)).ok, 60_000)

  // The app's window: its session cookie, and a stand-in for the preload's bridge.
  const ui = await chromium.launch()
  processes.push({ kill: () => void ui.close() })
  const context = await ui.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2, colorScheme: 'dark', serviceWorkers: 'block' })
  await context.addCookies([{ name: 'sillage_session', value: handshake.session, url: origin }])
  await context.addInitScript(() => {
    window.__revealed = 0
    window.sillageDesktop = {
      updates: { state: async () => ({ status: 'idle', checkedAt: null }), subscribe: () => () => {}, check: async () => {}, install: async () => {} },
      browserExtension: { reveal: async () => { window.__revealed += 1; return true } },
    }
  })
  const page = await context.newPage()
  // A new desktop account starts with the first-run tour: end it as its last step does.
  await page.goto(origin)
  const ended = await page.evaluate(() => fetch('/api/me/settings', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ onboarding: { pending: false, step: 0, answers: { permission: 'auto' }, skipped: [], visited: [], interfaceTourPending: false } }),
  }).then((response) => response.status))
  assert.equal(ended, 200)
  const openDialog = async () => {
    await page.goto(`${origin}/settings/navigateur`)
    await page.locator('[data-user-browser-add]').first().click().catch(async (err) => {
      await page.screenshot({ path: join(shots, 'failure.png') })
      throw err
    })
    await page.locator('[data-user-browser-install]').waitFor()
    return (await page.locator('[data-user-browser-folder]').textContent({ timeout: 15_000 })).trim()
  }

  // Opening the dialog writes the folder, stamped with this address and a ticket; no download.
  const folder = await openDialog()
  assert.equal(folder, join(dataDir, 'sillage-extension'))
  assert.equal(await page.locator('[data-user-browser-download]').count(), 0, 'no download in the app')
  const stamped = JSON.parse(await readFile(join(folder, 'config.json'), 'utf8'))
  assert.equal(stamped.instance, origin)
  assert.ok(stamped.ticket)
  assert.equal(JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8')).key !== undefined, true)
  await page.locator('[data-user-browser-reveal]').click()
  assert.equal(await page.evaluate(() => window.__revealed), 1, 'the app is asked to show the folder')
  await page.screenshot({ path: join(shots, 'desktop-dialog.png') })
  await page.keyboard.press('Escape')
  log('dialog wrote', folder)

  // Chrome loads the folder only once its ticket has expired: the link is refused...
  await writeFile(join(folder, 'config.json'), `${JSON.stringify({ ...stamped, ticket: `expired-${'x'.repeat(24)}` }, null, 2)}\n`)
  const xvfb = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1280x860x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] })
  processes.push(xvfb)
  let announced = ''
  xvfb.stdio[3].on('data', (chunk) => { announced += chunk })
  const display = `:${await until('Xvfb display', async () => /\n/.test(announced) && announced.trim(), 10_000)}`
  const inWorker = await launchChrome(display, folder, join(data, 'profile'))
  await until('expired ticket refused', async () => (await inWorker('chrome.storage.session.get("status").then((s) => s.status)')) === 'refused', 30_000)
  log('expired ticket refused')

  // ...until the dialog opens again: its new ticket reaches the waiting extension on its own.
  await openDialog()
  const reopened = Date.now()
  const nameField = page.locator('[data-user-browser-install-name]')
  await nameField.waitFor({ timeout: 70_000 })
  log(`linked by itself ${Math.round((Date.now() - reopened) / 1000)} s after the new ticket`)
  await nameField.fill('Poste de bureau')
  await page.screenshot({ path: join(shots, 'desktop-linked.png') })
  await page.locator('[data-user-browser-install-done]').click()
  await page.getByText('Poste de bureau', { exact: true }).waitFor()
  await until('name in the extension', async () => (await inWorker('chrome.storage.local.get("label").then((s) => s.label)')) === 'Poste de bureau')
  log('named; the extension knows its name')
  console.log(`ok — captures in ${shots}`)
} catch (err) {
  console.error(err)
  process.exitCode = 1
} finally {
  for (const child of processes) child.kill()
  await delay(500)
  await rm(data, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
  process.exit()
}
