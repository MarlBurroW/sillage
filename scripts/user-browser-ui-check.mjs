import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHmac, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { checkChrome } from './checks/check-chrome.mjs'

// The user's own browser on a real instance: the download from Settings links a headed Chrome
// with no typing, a session's browser tools act in a hidden tab, an agent's offer card is
// answered both ways (dismissed, then settled by a new link), the new browser is named in the link
// dialog and its popup shows the name, Settings › Your browser renames, lists and unlinks browsers, the
// agent tells them apart by name, and the extension follows the account's theme. Captures on a large screen and a phone. No agent runs: the tools server is
// launched as a CLI would launch it, and the offer is queued as `sillage-mcp.mjs` queues it.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const require = createRequire(join(serverDir, 'package.json'))
const Database = require('better-sqlite3')
const { chromium } = createRequire(join(root, 'package.json'))('playwright')
const CHROME = checkChrome()
const EXTENSION_ID = 'jlbaifpkndkgaefdmfojadbonjdlmpjd'
const data = await mkdtemp(join(tmpdir(), 'sillage-user-browser-ui-'))
const shots = process.env.SILLAGE_CHECK_SHOTS ?? '/var/tmp/sillage-user-browser-ui-check'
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

/** A headed Chrome with the downloaded extension unpacked into `folder`. */
async function launchChrome(display, folder, profile) {
  const chrome = run(CHROME, [`--user-data-dir=${profile}`, `--load-extension=${folder}`, '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--window-size=1280,860', 'about:blank'], root, { ...process.env, DISPLAY: display })
  const port = await until('DevToolsActivePort', async () => (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0])
  const browser = await cdp(JSON.parse(await (await fetch(`http://127.0.0.1:${port}/json/version`)).text()).webSocketDebuggerUrl)
  const inWorker = async (expression) => {
    const worker = await until('extension worker', async () => (await browser.send('Target.getTargets')).targetInfos
      .find((target) => target.type === 'service_worker' && target.url.startsWith(`chrome-extension://${EXTENSION_ID}/`)))
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId: worker.targetId, flatten: true })
    const { result } = await browser.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)
    await browser.send('Target.detachFromTarget', { sessionId }).catch(() => {})
    return result.value
  }
  /** The user's one gesture: the popup switch. */
  const allow = async () => {
    await inWorker('chrome.storage.local.get("profiles").then(({ profiles }) => chrome.storage.local.set({ profiles: profiles.map(p => ({ ...p, enabled: true })) }))')
  }
  /** The popup, opened as a page: the name its header shows, and a capture of it. */
  const popup = async (file) => {
    const { targetId } = await browser.send('Target.createTarget', { url: `chrome-extension://${EXTENSION_ID}/popup.html` })
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true })
    const evaluate = async (expression) => (await browser.send('Runtime.evaluate', { expression, returnByValue: true }, sessionId)).result.value
    const name = await until('popup rendered', async () => evaluate('document.getElementById("name")?.textContent || null'))
    const height = Math.ceil(await evaluate('document.body.getBoundingClientRect().height'))
    const { data } = await browser.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 320, height, scale: 2 } }, sessionId)
    await writeFile(file, Buffer.from(data, 'base64'))
    await browser.send('Target.closeTarget', { targetId })
    return name
  }
  return { chrome, browser, inWorker, allow, popup }
}

function stdioMcp(args, env) {
  const child = spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } })
  processes.push(child)
  let buffer = ''
  const replies = new Map()
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    let newline
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      try {
        const message = JSON.parse(line)
        if (message.id !== undefined) replies.get(message.id)?.(message)
      } catch {}
    }
  })
  let nextId = 1
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++
    const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 60_000)
    replies.set(id, (message) => { clearTimeout(timer); message.error ? reject(new Error(JSON.stringify(message.error))) : resolve(message.result) })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
  return {
    async start() {
      await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '0' } })
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
    },
    async call(name, args) {
      const result = await rpc('tools/call', { name, arguments: args })
      return { isError: result.isError === true, text: result.content?.filter((part) => part.type === 'text').map((part) => part.text).join('\n') ?? '' }
    },
  }
}

const refOf = (text, pattern) => text.split('\n').find((line) => pattern.test(line))?.match(/\[ref=(\w+)\]/)?.[1] ?? null

try {
  await mkdir(shots, { recursive: true })
  execFileSync(process.execPath, [join(root, 'apps/browser-extension/scripts/build.mjs')], { stdio: 'inherit' })

  // A disposable instance with the demo data, and the interface in development.
  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(data, 'config.toml')
  await writeFile(config, '[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n')
  const env = { ...process.env, SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(data, 'data'), SILLAGE_WEB_ROOT: join(data, 'web') }
  const server = run(process.execPath, ['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run(process.execPath, [join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const api = `http://127.0.0.1:${apiPort}`
  const base = `http://127.0.0.1:${webPort}`
  await until('daemon', async () => (await fetch(`${api}/api/health`)).ok && server.exitCode === null, 60_000).catch(() => { throw new Error(server.diagnostics) })
  await until('vite', async () => (await fetch(base)).ok, 60_000)
  const seed = run(process.execPath, ['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  const [seedCode] = await once(seed, 'exit')
  assert.equal(seedCode, 0, seed.diagnostics)
  const login = await fetch(`${api}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'alex', password: 'sillage-demo' }) })
  assert.ok(login.ok)
  const cookie = login.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
  const call = async (method, path) => {
    const response = await fetch(`${api}${path}`, { method, headers: { cookie } })
    return { status: response.status, body: response.status === 204 ? null : await response.json() }
  }
  // No browser yet, and Sillage serves no extension: the Chrome Web Store does.
  assert.deepEqual((await call('GET', '/api/user-browser/devices')).body, { devices: [] })
  assert.equal((await call('GET', '/api/user-browser/extension.zip')).status, 404, 'no download any more')

  // A page for the agent to act on.
  const site = createHttpServer((request, response) => {
    response.setHeader('content-type', 'text/html')
    response.end(`<!doctype html><title>Form</title><label>Name <input id="name"></label><button id="go">Greet</button><p id="out"></p>
<script>document.getElementById('go').addEventListener('click', () => { document.getElementById('out').textContent = 'Hello ' + document.getElementById('name').value })</script>`)
  }).listen(0, '127.0.0.1')
  await once(site, 'listening')
  processes.push({ kill: () => site.close() })
  const page = `http://127.0.0.1:${site.address().port}/`

  // A test browser links with no typing: the built extension plus a `config.json` holding a link
  // ticket, as the link page would spend it. The store scenario below goes through the link page.
  const download = async (folder) => {
    const response = await fetch(`${api}/api/user-browser/link-ticket`, { method: 'POST', headers: { cookie } })
    assert.equal(response.status, 200)
    const link = await response.json()
    assert.equal(link.instance, api, 'the ticket names the address it came from')
    const unpacked = join(folder, 'sillage-extension')
    await mkdir(folder, { recursive: true })
    await cp(join(root, 'apps/browser-extension/dist'), unpacked, { recursive: true })
    await writeFile(join(unpacked, 'config.json'), JSON.stringify(link))
    return unpacked
  }
  const xvfb = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1280x860x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] })
  processes.push(xvfb)
  let announced = ''
  xvfb.stdio[3].on('data', (chunk) => { announced += chunk })
  const display = `:${await until('Xvfb display', async () => /\n/.test(announced) && announced.trim(), 10_000)}`
  const first = await launchChrome(display, await download(join(data, 'first')), join(data, 'profile-first'))
  const linked = await until('first browser linked', async () => (await call('GET', '/api/user-browser/devices')).body.devices.find((device) => device.online))
  log('linked:', linked.label, linked.version)
  await first.allow()
  await until('switch reported on', async () => (await call('GET', '/api/user-browser/devices')).body.devices.find((device) => device.enabled))

  // The account's look reaches the linked extension as soon as it changes in Sillage, and its worker
  // can draw the toolbar icon in that hue.
  const themed = await fetch(`${api}/api/me/settings`, { method: 'PATCH', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ appearance: { theme: 'dark', syntax: null, values: { hue: 200, tint: 0.5 } } }) })
  assert.equal(themed.status, 200)
  await until('theme in the extension', async () => (await first.inWorker('chrome.storage.local.get("profiles").then(({ profiles: [s] }) => s.theme && s.theme.mode + " " + s.theme.hue)')) === 'dark 200')
  assert.equal(await first.inWorker('(() => { const c = new OffscreenCanvas(16, 16).getContext("2d"); c.fill(new Path2D("M4 79C28 79 20 21 46 21H59Z")); return c.getImageData(0, 0, 16, 16).data.length })()'), 1024)
  log('theme followed: dark, hue 200')

  // A session's browser tools, launched as a CLI launches them, act in a hidden tab.
  const db = new Database(join(data, 'data', 'sillage.db'))
  const conversations = db.prepare("SELECT c.id, c.project_id AS projectId FROM conversations c JOIN users u ON u.id = c.user_id WHERE u.username = 'alex' AND c.project_id IS NOT NULL ORDER BY c.updated_at DESC LIMIT 3").all()
  assert.ok(conversations.length >= 3, 'the demo has conversations')
  const key = Buffer.from((await readFile(join(data, 'data', 'user-browser', 'key'), 'utf8')).trim(), 'hex')
  const token = (id) => createHmac('sha256', key).update(`user-browser:${id}`).digest('hex')
  const tools = stdioMcp([join(serverDir, 'src/mcp/user-browser-mcp.mjs')], { SILLAGE_USER_BROWSER_URL: api, SILLAGE_USER_BROWSER_CONVERSATION: conversations[0].id, SILLAGE_USER_BROWSER_TOKEN: token(conversations[0].id) })
  await tools.start()
  const opened = await tools.call('browser_navigate', { url: page })
  assert.ok(!opened.isError, opened.text)
  await tools.call('browser_type', { element: 'Name', target: refOf(opened.text, /textbox "Name"/), text: 'Sillage' })
  const clicked = await tools.call('browser_click', { element: 'Greet', target: refOf(opened.text, /button "Greet"/) })
  assert.match(clicked.text, /Hello Sillage/, clicked.text)
  log('tools: hidden-tab click reached the page')
  const forged = await fetch(`${api}/api/user-browser/agent/${conversations[0].id}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token(conversations[1].id)}` }, body: '{"tool":"browser_snapshot"}' })
  assert.equal(forged.status, 401, 'another conversation\'s token is refused')

  // Offers, queued as `sillage-mcp.mjs` queues them, then answered in the interface.
  const offer = (conversation) => {
    const id = randomUUID()
    db.prepare('INSERT INTO agent_requests (id, project_id, conversation_id, user_id, kind, payload, created_at) VALUES (?, ?, ?, (SELECT user_id FROM conversations WHERE id = ?), ?, ?, ?)')
      .run(id, conversation.projectId, conversation.id, conversation.id, 'offer_user_browser', JSON.stringify({ purpose: 'To read your invoices on your accounting site.' }), Date.now())
    return until('offer settled', async () => db.prepare('SELECT result, is_error AS isError FROM agent_requests WHERE id = ? AND settled_at IS NOT NULL').get(id))
  }
  const settled = await offer(conversations[1])
  assert.equal(settled.isError, 0, settled.result)
  assert.match(settled.result, /shown to the user/)
  const again = await offer(conversations[1])
  assert.equal(again.isError, 1, 'one open offer per conversation')

  const ui = await chromium.launch()
  // The phone first, to capture the card still waiting; the large screen then answers it.
  for (const [name, viewport] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1440, height: 900 }]]) {
    const context = await ui.newContext({ viewport, deviceScaleFactor: 2, colorScheme: 'dark', serviceWorkers: 'block' })
    await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
    const tab = await context.newPage()
    await tab.goto(`${base}/p/${conversations[1].projectId}/c/${conversations[1].id}`)
    const card = tab.locator('[data-user-browser-offer]')
    await card.waitFor({ timeout: 30_000 })
    await card.scrollIntoViewIfNeeded()
    await tab.screenshot({ path: join(shots, `offer-${name}.png`) })
    if (name === 'desktop') {
      await card.locator('[data-user-browser-offer-install]').click()
      await tab.locator('[data-user-browser-install]').waitFor()
      await tab.screenshot({ path: join(shots, 'install-dialog.png') })
      await tab.keyboard.press('Escape')
      await card.getByRole('button', { name: /Decline|Refuser/ }).click()
      await card.getByText(/Declined|Refusé/).waitFor()
      log('offer dismissed from the card')
    }
    await context.close()
  }

  // Without the extension, the dialog offers the Chrome Web Store, its only source. Back from the
  // store it finds the extension by itself: here the probe of the link page starts answering, as it
  // does once the store has installed the extension. The public link page, which the Desktop app
  // opens in the user's browser, says the same without a session.
  for (const [name, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    const context = await ui.newContext({ viewport, deviceScaleFactor: 2, colorScheme: 'dark', serviceWorkers: 'block' })
    await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
    await context.route('https://chromewebstore.google.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Chrome Web Store</title>' }))
    await context.addInitScript(() => {
      const real = window.fetch
      window.fetch = (input, init) => (String(input).startsWith('chrome-extension://') && window.__storeInstalled ? Promise.resolve(new Response(null)) : real(input, init))
    })
    const tab = await context.newPage()
    await tab.goto(`${base}/settings/navigateur`)
    await tab.locator('[data-user-browser-add]').first().click()
    const storeLink = tab.locator('[data-user-browser-store]')
    await storeLink.waitFor({ timeout: 15_000 })
    assert.equal(await storeLink.getAttribute('href'), `https://chromewebstore.google.com/detail/${EXTENSION_ID}`)
    assert.equal(await storeLink.getAttribute('target'), '_blank')
    assert.equal(await tab.locator('[data-user-browser-download], [data-user-browser-method]').count(), 0, 'no download, no other way')
    await tab.screenshot({ path: join(shots, `install-store-${name}.png`) })
    if (name === 'desktop') {
      const [store] = await Promise.all([context.waitForEvent('page'), storeLink.click()])
      await store.waitForLoadState()
      await tab.evaluate(() => { window.__storeInstalled = true })
      await store.close()
      await tab.bringToFront()
      await tab.locator('[data-user-browser-link-here]').waitFor({ timeout: 10_000 })
      await tab.screenshot({ path: join(shots, 'install-store-found.png') })
    }
    // Signed out, as the Desktop app's browser is: without a ticket the page says so; with one and
    // no extension it offers the store, and the ticket leaves the address bar.
    const visitor = await ui.newContext({ viewport, deviceScaleFactor: 2, colorScheme: 'dark', serviceWorkers: 'block' })
    const linkPage = await visitor.newPage()
    await linkPage.goto(`${base}/link-browser`)
    await linkPage.getByText(/This link is incomplete|Ce lien est incomplet/).waitFor({ timeout: 15_000 })
    // A fresh tab, as the Desktop app opens it: a fragment change alone reloads nothing.
    const ticketPage = await visitor.newPage()
    await ticketPage.goto(`${base}/link-browser#ticket=${'t'.repeat(32)}`)
    await ticketPage.locator('[data-link-browser-store]').waitFor({ timeout: 15_000 })
    assert.equal(new URL(ticketPage.url()).hash, '', 'the ticket leaves the address bar')
    await ticketPage.screenshot({ path: join(shots, `link-browser-${name}.png`) })
    await visitor.close()
    await context.close()
  }
  log('without the extension: the store, its only source; back from the store, the dialog finds it; the link page works signed out')

  // A new link settles every waiting offer of the account, and the agent hears it. The link
  // dialog, open in Settings meanwhile, offers to name the new browser.
  await offer(conversations[2])
  const naming = await ui.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark', serviceWorkers: 'block' })
  await naming.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
  const settings = await naming.newPage()
  await settings.goto(`${base}/settings/navigateur`)
  await settings.locator('[data-user-browser-add]').first().click()
  await settings.locator('[data-user-browser-install]').waitFor()
  const second = await launchChrome(display, await download(join(data, 'second')), join(data, 'profile-second'))
  await until('second browser linked', async () => (await call('GET', '/api/user-browser/devices')).body.devices.length === 2)
  const autoNames = (await call('GET', '/api/user-browser/devices')).body.devices.map((device) => device.label)
  assert.equal(new Set(autoNames.map((label) => label.toLowerCase())).size, 2, `two browsers of one kind get distinct names: ${autoNames.join(', ')}`)
  const nameField = settings.locator('[data-user-browser-install-name]')
  await nameField.waitFor({ timeout: 15_000 })
  await nameField.fill('PC de test')
  await settings.screenshot({ path: join(shots, 'install-name.png') })
  await settings.locator('[data-user-browser-install-done]').click()
  await settings.locator('[data-user-browser-install]').waitFor({ state: 'detached' })
  await settings.getByText('PC de test', { exact: true }).waitFor()
  await until('the extension learns its name', async () => (await second.inWorker('chrome.storage.local.get("profiles").then(s => s.profiles?.[0]?.label)')) === 'PC de test')
  assert.equal(await second.popup(join(shots, 'popup-named.png')), 'PC de test')
  log('second browser named in the link dialog; its popup shows the name')

  // Renaming from Settings › Your browser; names stay distinct within the account.
  await settings.locator('[data-user-browser-list] li').first().locator('[data-user-browser-menu]').click()
  await settings.locator('[data-user-browser-rename-open]').click()
  const renameField = settings.locator('[data-user-browser-rename]')
  await renameField.fill('pc DE test')
  await renameField.press('Enter')
  await settings.getByText(/already has this name|porte déjà ce nom/).waitFor()
  await settings.screenshot({ path: join(shots, 'rename-taken.png') })
  await renameField.fill('Bureau')
  await renameField.press('Enter')
  await renameField.waitFor({ state: 'detached' })
  await settings.getByText('Bureau', { exact: true }).waitFor()
  await naming.close()
  assert.equal(await first.popup(join(shots, 'popup-renamed.png')), 'Bureau', 'a rename reaches a connected extension')
  log('first browser renamed from Settings; a taken name is refused')

  // The agent sees both browsers by name and asks for the one it needs.
  const listed = await tools.call('browser_tabs', { action: 'list' })
  assert.match(listed.text, /### Tabs in "Bureau" \(default browser/, listed.text)
  assert.match(listed.text, /- "PC de test": its switch is off/, listed.text)
  const refused = await tools.call('browser_tabs', { action: 'take', tabId: 1, browser: 'pc de test' })
  assert.ok(refused.isError && /"PC de test" is switched off/.test(refused.text), refused.text)
  await until('the named browser rings', async () => (await second.inWorker('chrome.storage.session.get(null).then(s => Object.values(s).flatMap(v => v.rings ?? []).length)')) > 0)
  log('agent: browsers listed by name; the one it named rang')
  const resolved = await until('offer resolved by the link', async () => {
    const context = await ui.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', serviceWorkers: 'block' })
    await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
    const tab = await context.newPage()
    await tab.goto(`${base}/p/${conversations[2].projectId}/c/${conversations[2].id}`)
    const card = tab.locator('[data-user-browser-offer]')
    await card.waitFor({ timeout: 15_000 })
    const done = await card.getByText(/Linked|Lié/).first().isVisible().catch(() => false)
    if (done) await card.screenshot({ path: join(shots, 'offer-linked.png') })
    await context.close()
    return done
  }, 30_000)
  assert.ok(resolved)
  log('offer settled by linking a second browser')

  // Settings › Your browser lists both, with their state, and unlinks one.
  for (const [name, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    const context = await ui.newContext({ viewport, deviceScaleFactor: 2, colorScheme: 'dark', serviceWorkers: 'block' })
    await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
    const tab = await context.newPage()
    await tab.goto(`${base}/settings/navigateur`)
    await tab.locator('[data-user-browser-list] li').nth(1).waitFor({ timeout: 30_000 })
    await tab.screenshot({ path: join(shots, `settings-${name}.png`) })
    await context.close()
  }
  // A browser turned away for its old extension is offered the store, and the popup's link button
  // lands on Settings with the link dialog already open (`?link=1`).
  {
    const context = await ui.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark', serviceWorkers: 'block' })
    await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
    const tab = await context.newPage()
    await tab.route('**/api/user-browser/devices', async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      body.devices = body.devices.map((device, index) => (index === 0 ? { ...device, version: '0.1.0', outdated: true } : device))
      await route.fulfill({ response, json: body })
    })
    await tab.goto(`${base}/settings/navigateur`)
    await tab.locator('[data-user-browser-update]').click()
    await tab.locator('[data-user-browser-install]').waitFor()
    await tab.locator('[data-user-browser-store]').waitFor()
    await tab.keyboard.press('Escape')
    await tab.locator('[data-user-browser-install]').waitFor({ state: 'detached' })
    await tab.screenshot({ path: join(shots, 'settings-update.png') })
    await tab.goto(`${base}/settings/navigateur?link=1`)
    await tab.locator('[data-user-browser-install]').waitFor()
    assert.ok(!new URL(tab.url()).searchParams.has('link'), 'the link parameter is consumed')
    await context.close()
    log('an outdated browser is offered the store; ?link=1 opens the dialog')
  }

  const devices = (await call('GET', '/api/user-browser/devices')).body.devices
  const secondDevice = devices.find((device) => device.id !== linked.id)
  assert.ok(secondDevice, JSON.stringify(devices))
  assert.equal((await call('DELETE', `/api/user-browser/devices/${secondDevice.id}`)).status, 204)
  await until('unlinked browser refused', async () => (await second.inWorker('chrome.storage.session.get(null).then(s => Object.values(s).find(v => v.status)?.status ?? "unlinked")')) === 'refused')
  assert.equal((await call('GET', '/api/user-browser/devices')).body.devices.length, 1)
  log('unlinked: the extension now reports its link refused')

  // An extension with nothing stamped in it, as the Chrome Web Store installs it: its popup takes
  // the Sillage address (B), whose link dialog finds the extension and opens its link page (A).
  const store = await launchChrome(display, join(root, 'apps/browser-extension/dist'), join(data, 'profile-store'))
  const storeStatus = () => store.inWorker('chrome.storage.session.get(null).then(s => Object.values(s).find(v => v.status)?.status ?? "unlinked")')
  await until('store install unlinked', async () => (await storeStatus()) === 'unlinked')
  // Signed in to Sillage in that browser, as its user would be.
  await store.browser.send('Storage.setCookies', { cookies: cookie.split('; ').map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), domain: '127.0.0.1', path: '/' })) })
  const tabAt = async (prefix, type = 'page') => {
    const target = await until(`${type} ${prefix}`, async () => (await store.browser.send('Target.getTargets')).targetInfos.find((info) => info.type === type && info.url.startsWith(prefix)), 30_000)
    const { sessionId } = await store.browser.send('Target.attachToTarget', { targetId: target.targetId, flatten: true })
    const evaluate = async (expression, userGesture = false) => (await store.browser.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture }, sessionId)).result.value
    const shot = async (file, clip) => {
      const { data: png } = await store.browser.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 2 } } : {}) }, sessionId)
      await writeFile(join(shots, file), Buffer.from(png, 'base64'))
    }
    return { evaluate, shot }
  }
  const popupPage = `chrome-extension://${EXTENSION_ID}/popup.html`
  await store.browser.send('Target.createTarget', { url: popupPage })
  const popupTab = await tabAt(popupPage)
  await until('address form', async () => popupTab.evaluate('!document.getElementById("find").hidden'))
  await popupTab.shot('store-popup-unlinked.png', { x: 0, y: 0, width: 320, height: Math.ceil(await popupTab.evaluate('document.body.getBoundingClientRect().height')) })
  await popupTab.evaluate(`document.getElementById('address').value = ${JSON.stringify(base)}; document.getElementById('find').requestSubmit(); true`)
  const sillageTab = await tabAt(`${base}/settings/navigateur`)
  await until('the dialog finds the extension', async () => sillageTab.evaluate('Boolean(document.querySelector("[data-user-browser-link-here]"))'), 30_000)
  await sillageTab.shot('store-dialog.png')
  await sillageTab.evaluate('document.querySelector("[data-user-browser-link-here]").click(); true', true)
  const linkPage = `chrome-extension://${EXTENSION_ID}/link.html`
  const linkTab = await tabAt(linkPage)
  const host = await until('the link page asks', async () => linkTab.evaluate('!document.getElementById("confirm-view").hidden && document.getElementById("host").textContent'))
  assert.equal(host, new URL(base).host, 'the link page names the Sillage it links to')
  assert.equal(await linkTab.evaluate('location.hash'), '', 'the ticket leaves the address bar')
  await linkTab.shot('store-link-page.png')
  await linkTab.evaluate('document.getElementById("confirm").click(); true', true)
  await until('the link page reports the link', async () => linkTab.evaluate('!document.getElementById("done-view").hidden'))
  await linkTab.shot('store-link-done.png').catch(() => log('the link page closed before its capture'))
  // It closes by itself, and Chrome comes back to the Sillage tab, whose dialog names the browser.
  await until('the link page closes', async () => !(await store.browser.send('Target.getTargets')).targetInfos.some((info) => info.type === 'page' && info.url.startsWith(linkPage)))
  assert.equal(await sillageTab.evaluate('document.visibilityState'), 'visible', 'back on the Sillage tab')
  await until('the dialog names the new browser', async () => sillageTab.evaluate('Boolean(document.querySelector("[data-user-browser-install-name]"))'), 30_000)
  await sillageTab.shot('store-dialog-linked.png')
  await until('store install connected', async () => (await storeStatus()) === 'connected')
  assert.equal((await call('GET', '/api/user-browser/devices')).body.devices.length, 2)
  // Inside a frame, where a site could lure the click, the link page shows nothing at all.
  await sillageTab.evaluate(`(() => { const frame = document.createElement('iframe'); frame.src = ${JSON.stringify(`${linkPage}#instance=http://evil.test&ticket=${'a'.repeat(32)}`)}; document.body.append(frame); return true })()`)
  const framed = await tabAt(linkPage, 'iframe')
  // Under load the target can still answer from a document before link.html, complete and with a
  // visible body: wait for one of the page's own elements before reading what it shows.
  await until('framed link page loaded', async () => framed.evaluate('document.readyState === "complete" && Boolean(document.getElementById("confirm-view"))'))
  assert.equal(await framed.evaluate('document.body.hidden && document.getElementById("confirm-view").hidden'), true, 'nothing to click in a frame')
  log('store install: the popup opens Sillage, whose dialog links the browser through the extension page')
  await ui.close()
  db.close()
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
