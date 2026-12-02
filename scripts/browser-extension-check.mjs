import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { access, cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { popupSession } from './browser-extension-popup-session.mjs'

// Real extension → disposable daemon → pinned Playwright MCP, without an agent/model account.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const extensionSource = join(root, 'apps/browser-extension/public')
const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
const scratch = await mkdtemp(join(tmpdir(), 'sillage-extension-check-'))
const data = join(scratch, 'data')
const shots = process.env.SILLAGE_CHECK_SHOTS ?? join(scratch, 'shots')
const desktop = process.env.SILLAGE_CHECK_PROFILE === 'desktop'
const quick = process.env.SILLAGE_CHECK_QUICK === '1'
const processes = []
const browsers = []
let fixture

async function until(test, message, timeout = 30_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const result = await test()
    if (result) return result
    await delay(100)
  }
  throw new Error(message)
}

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  return port
}

function run(args, cwd, env, stdio = 'pipe') {
  const child = spawn(process.execPath, args, { cwd, env, stdio })
  processes.push(child)
  child.diagnostics = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { child.diagnostics = (child.diagnostics + chunk).slice(-6000) })
  return child
}

function mcpClient(args, env = process.env) {
  const child = run(args, scratch, env)
  let buffer = ''
  let nextId = 0
  const pending = new Map()
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    for (let newline; (newline = buffer.indexOf('\n')) >= 0;) {
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      try { const message = JSON.parse(line); pending.get(message.id)?.(message) } catch { /* Non-protocol diagnostics. */ }
    }
  })
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = ++nextId
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out: ${child.diagnostics}`)) }, 30_000)
    pending.set(id, (message) => {
      clearTimeout(timer)
      pending.delete(id)
      if (message.error) reject(new Error(JSON.stringify(message.error)))
      else resolve(message.result)
    })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
  return { child, rpc, async start() {
    await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'extension-check', version: '1' } })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
  }, async tool(name, args = {}) {
    const result = await rpc('tools/call', { name, arguments: args })
    assert.notEqual(result.isError, true, JSON.stringify(result))
    return result
  } }
}

try {
  await mkdir(shots, { recursive: true })
  const apiPort = await freePort()
  const config = join(scratch, 'config.toml')
  await writeFile(config, ['claude', 'codex', 'opencode', 'grok', 'antigravity', 'copilot'].map((agent) => `[agents.${agent}]\nenabled = false\n`).join(''))
  const env = { ...process.env, NODE_ENV: 'development', SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: data, SILLAGE_WEB_ROOT: join(root, 'apps/web/dist') }
  delete env.SILLAGE_PROFILE
  delete env.SILLAGE_HANDSHAKE_FD
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  assert.equal((await once(seed, 'exit'))[0], 0, seed.diagnostics)

  const installed = process.env.SILLAGE_TEST_MCP ?? join(homedir(), '.local/share/sillage/browser/mcp')
  await access(join(installed, 'node_modules/@playwright/mcp/cli.js'))
  await mkdir(join(data, 'browser'), { recursive: true })
  await symlink(installed, join(data, 'browser/mcp'), 'dir')
  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, desktop ? { ...env, SILLAGE_PROFILE: 'desktop', SILLAGE_HANDSHAKE_FD: '3' } : env, desktop ? ['pipe', 'pipe', 'pipe', 'pipe'] : 'pipe')
  let cookie
  let api = `http://127.0.0.1:${apiPort}`
  if (desktop) {
    const handshake = await new Promise((resolve, reject) => {
      let buffer = ''
      const timer = setTimeout(() => reject(new Error(server.diagnostics)), 30_000)
      server.stdio[3].on('data', (chunk) => {
        buffer += chunk
        if (buffer.includes('\n')) { clearTimeout(timer); resolve(JSON.parse(buffer.split('\n')[0])) }
      })
    })
    api = `http://127.0.0.1:${handshake.port}`
    cookie = `sillage_session=${handshake.session}`
  }
  await until(async () => {
    if (server.exitCode !== null) throw new Error(server.diagnostics)
    return fetch(`${api}/api/health`).then((r) => r.ok).catch(() => false)
  }, 'Server startup failed')
  if (!desktop) {
    const login = await fetch(`${api}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'alex', password: 'sillage-demo' }) })
    assert.ok(login.ok)
    cookie = login.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
  }
  const call = async (method, path, body) => {
    const response = await fetch(`${api}${path}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    assert.ok(response.ok, `${method} ${path}: ${response.status} ${response.ok ? '' : await response.text()}`)
    return response.status === 204 ? null : response.json()
  }
  const me = await call('GET', '/api/auth/me')
  const db = new Database(join(data, 'sillage.db'))
  const conversation = db.prepare("SELECT id, project_id AS projectId FROM conversations WHERE project_id IS NOT NULL AND status = 'idle' AND archived_at IS NULL ORDER BY updated_at DESC LIMIT 1").get()
  db.prepare('UPDATE conversations SET user_id = ? WHERE id = ?').run(me.id, conversation.id)
  db.prepare("UPDATE projects SET owner_id = ?, visibility = 'private', agent_tools = ? WHERE id = ?")
    .run(me.id, JSON.stringify({ browser: false, personalBrowser: true }), conversation.projectId)
  db.close()
  const archive = await fetch(`${api}/api/browser-extension/download`, { headers: { cookie } })
  assert.equal(archive.status, 200)
  assert.equal(archive.headers.get('content-type'), 'application/zip')
  assert.ok((await archive.arrayBuffer()).byteLength > 1000)

  fixture = createServer((request, response) => {
    const title = request.url === '/notes' ? 'Notes' : 'Calendar'
    response.setHeader('content-type', 'text/html')
    response.end(`<title>${title}</title><h1>${title}</h1><label>Name <input></label><button onclick="document.querySelector('output').textContent=document.querySelector('input').value">Greet</button><output></output>`)
  }).listen(0, '127.0.0.1')
  await once(fixture, 'listening')
  const fixtureBase = `http://127.0.0.1:${fixture.address().port}`
  // Pregrant only this test instance: Chrome's native host permission bubble cannot be accepted
  // headlessly. The extension's enrollment, switch and per-tab controls are the code we ship.
  const extensionDir = join(scratch, 'extension')
  await cp(extensionSource, extensionDir, { recursive: true })
  const manifest = JSON.parse(await readFile(join(extensionDir, 'manifest.json'), 'utf8'))
  manifest.host_permissions = ['http://127.0.0.1/*']
  await writeFile(join(extensionDir, 'manifest.json'), JSON.stringify(manifest))

  async function enroll(name, nativePopup) {
    const browser = await chromium.launchPersistentContext(join(scratch, name), {
      channel: 'chromium', chromiumSandbox: true, headless: !quick, viewport: { width: 1440, height: 900 },
      args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
    })
    browsers.push(browser)
    const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent('serviceworker')
    const popupUrl = `chrome-extension://${new URL(worker.url()).host}/popup.html`
    const notes = await browser.newPage()
    await notes.goto(`${fixtureBase}/notes`)
    const calendar = await browser.newPage()
    await calendar.goto(`${fixtureBase}/calendar`)
    const popup = await browser.newPage()
    const pair = () => call('POST', '/api/me/browser-devices/pair')
    if (nativePopup) {
      // Electron's cookie does not exist in Chrome. Desktop hands over a single-use ticket.
      const page = await browser.newPage()
      if (desktop) {
        const { code } = await pair()
        await page.goto(`${api}/browser-enrollment#code=${code}`)
      } else {
        await browser.addCookies([{ name: 'sillage_session', value: cookie.split('=')[1], url: api }])
        await page.goto(`${api}/settings`)
      }
      await page.bringToFront()
      const cdp = await browser.browser().newBrowserCDPSession()
      await worker.evaluate(async () => { await chrome.action.openPopup() })
      const target = await until(async () => (await cdp.send('Target.getTargets')).targetInfos.find((info) => info.url === popupUrl), 'Native popup did not open')
      const send = await popupSession(cdp, target.targetId)
      await until(async () => (await send('Runtime.evaluate', { expression: "document.querySelector('#quick-connect')?.checkVisibility() && !document.querySelector('#quick-connect').disabled", returnByValue: true })).result.value, 'Direct enrollment unavailable')
      await send('Runtime.evaluate', { expression: "document.querySelector('#quick-connect').click()", userGesture: true })
      await until(async () => (await send('Runtime.evaluate', { expression: "document.querySelector('#availability')?.checkVisibility()", returnByValue: true })).result.value, 'Direct enrollment failed')
      await send('Runtime.evaluate', { expression: 'window.close()' }).catch(() => {})
      await cdp.detach()
      await page.close()
      await popup.goto(popupUrl)
    } else {
      await popup.goto(popupUrl)
      await popup.locator('#manual-connection > summary').click()
      await popup.locator('#server').fill(api)
      await popup.locator('#code').fill((await pair()).code)
      await popup.locator('#device-name').fill(name)
      await popup.locator('#pair-button').click()
    }
    const available = popup.locator('#availability')
    await available.waitFor()
    assert.equal(await available.isChecked(), false, 'Enrollment alone exposed the inventory')
    return { worker, popup, available, notes, calendar }
  }

  const laptop = await enroll('Laptop', quick)
  const desktopBrowser = await enroll('Workstation', false)
  const toolEnv = { ...process.env, SILLAGE_MCP_DB: join(data, 'sillage.db'), SILLAGE_MCP_PROJECT: conversation.projectId, SILLAGE_MCP_CONVERSATION: conversation.id }
  const sillage = mcpClient([join(serverDir, 'src/mcp/sillage-mcp.mjs')], toolEnv)
  await sillage.start()
  const inventory = async () => JSON.parse((await sillage.tool('list_browser_tabs')).content[0].text).devices
  const devicesWithTabs = async () => (await inventory()).filter((d) => d.tabs.length)
  assert.deepEqual(await devicesWithTabs(), [])
  await laptop.available.check()
  await desktopBrowser.available.check()
  const devices = await until(async () => {
    const list = await devicesWithTabs()
    return list.length === 2 && list
  }, 'Both available devices did not publish tabs')
  for (const device of devices) assert.deepEqual(device.tabs.map(tab => tab.title).sort(), ['Calendar', 'Notes'])
  const second = devices.find(d => d.name === 'Workstation')
  assert.ok(second)
  const first = devices.find(d => d.deviceId !== second.deviceId)
  const claim = (device, title) => sillage.tool('control_browser_tab', { deviceId: device.deviceId, targetId: device.tabs.find(t => t.title === title).targetId })
  const badge = (worker, url) => worker.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find(t => t.url === url)
    return chrome.action.getBadgeText({ tabId: tab.id })
  }, url)

  await claim(first, 'Notes')
  const key = Buffer.from((await readFile(join(data, 'browser/key'), 'utf8')).trim(), 'hex')
  const endpoint = `${api.replace('http:', 'ws:')}/api/browser-cdp/${conversation.id}?token=${createHmac('sha256', key).update(conversation.id).digest('hex')}`
  const client = mcpClient([join(installed, 'node_modules/@playwright/mcp/cli.js'), '--cdp-endpoint', endpoint, '--output-dir', join(scratch, 'mcp-output')])
  await client.start()
  const snapshot = async () => (await client.tool('browser_snapshot')).content.filter(i => i.type === 'text').map(i => i.text).join('\n')
  const notesSnapshot = await snapshot()
  assert.match(notesSnapshot, /heading "Notes"/)
  assert.doesNotMatch(JSON.stringify(await client.tool('browser_tabs', { action: 'list' })), /Calendar/)
  await until(async () => (await badge(laptop.worker, laptop.notes.url())) === 'LIVE', 'Missing control indicator')
  assert.notEqual(await badge(laptop.worker, laptop.calendar.url()), 'LIVE')
  const indicator = page => page.locator('html > span[aria-hidden="true"]')
  await indicator(laptop.notes).waitFor({ state: 'visible' })
  assert.equal(await indicator(laptop.calendar).count(), 0)
  await laptop.notes.screenshot({ path: join(shots, 'controlled-tab.png') })
  await laptop.popup.screenshot({ path: join(shots, 'controlled-extension.png') })
  const field = /textbox "Name" \[ref=([^\]]+)\]/.exec(notesSnapshot)
  const button = /button "Greet" \[ref=([^\]]+)\]/.exec(notesSnapshot)
  assert.ok(field && button, notesSnapshot)
  await client.tool('browser_type', { target: field[1], text: 'Sillage' })
  await client.tool('browser_click', { target: button[1] })
  assert.equal(await laptop.notes.locator('output').innerText(), 'Sillage')
  await client.tool('browser_take_screenshot', { scale: 'css' })

  await claim(second, 'Calendar')
  assert.match(await snapshot(), /heading "Calendar"/, 'The same Playwright MCP process kept the previous CDP target')
  await until(async () => (await badge(laptop.worker, laptop.notes.url())) !== 'LIVE', 'Old control indicator remained on the laptop')
  await indicator(laptop.notes).waitFor({ state: 'detached' })
  await indicator(desktopBrowser.calendar).waitFor({ state: 'visible' })
  await until(async () => (await badge(desktopBrowser.worker, desktopBrowser.calendar.url())) === 'LIVE', 'Missing workstation control indicator')
  await sillage.tool('release_browser_tab')
  assert.equal(desktopBrowser.calendar.isClosed(), false)
  const denied = async () => (await client.rpc('tools/call', { name: 'browser_snapshot', arguments: {} })).isError === true
  await until(denied, 'Hosted browser was launched despite its disabled family')
  await claim(second, 'Notes')
  assert.match(await snapshot(), /heading "Notes"/)
  await desktopBrowser.available.uncheck()
  await until(async () => (await devicesWithTabs()).every(d => d.deviceId !== second.deviceId), 'An unavailable browser still advertises tabs')
  await until(denied, 'Switching off did not revoke CDP')
  await claim(first, 'Notes')
  assert.match(await snapshot(), /heading "Notes"/)
  // Flip the project setting while both MCP processes are live.
  await call('PATCH', `/api/projects/${conversation.projectId}`, { agentTools: { personalBrowser: false } })
  assert.equal((await sillage.rpc('tools/call', { name: 'list_browser_tabs', arguments: {} })).isError, true)
  await until(denied, 'Sillage family switch did not revoke personal tab control')
  assert.equal(laptop.notes.isClosed(), false)
  console.log(`ok — ${desktop ? 'Desktop' : 'Server'}: two real Chrome profiles, enrollment, availability, visible in-tab indicator, selected-tab isolation, same-process CDP handover, release, device and Sillage switches`)
} catch (error) {
  for (const [index, browser] of browsers.entries()) {
    for (const [i, page] of browser.pages().entries()) await page.screenshot({ path: join(shots, `failure-${index}-${i}.png`) }).catch(() => {})
  }
  throw error
} finally {
  for (const browser of browsers) await browser.close()
  for (const child of processes) if (child.exitCode === null) child.kill()
  fixture?.closeAllConnections()
  fixture?.close()
  await delay(300)
  await rm(scratch, { recursive: true, force: true, maxRetries: 5 })
}
