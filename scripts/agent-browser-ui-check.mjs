import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createHmac } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

// Agent browser interface on a temporary demo instance: the thread shortcut on a browser tool call,
// the conversation panel's Browser tab (live view, takeover), and the Browsers tab of Services, on
// a large screen and a phone. The browser itself is opened by Playwright MCP, as an agent would.
// Another conversation's panel, with no browser yet, opens one for the person to prepare a page:
// first without a profile (badged so), closed again, then in a profile chosen beside the button.
// Before any of it (card #234): the family switched on with nothing installed. Sillage installs the
// MCP server by itself and the panel says so; a conversation with strict MCP says why its agent
// cannot act in the browser.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
const data = await mkdtemp(join(tmpdir(), 'sillage-agent-browser-ui-check-'))
const shots = process.env.SILLAGE_CHECK_SHOTS ?? '/var/tmp/sillage-agent-browser-ui-check'
const processes = []

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return port
}

function run(args, cwd, env) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: 'pipe' })
  processes.push(child)
  child.diagnostics = ''
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => { child.diagnostics = (child.diagnostics + chunk).slice(-6000) })
  }
  return child
}

async function ready(url, child) {
  for (let i = 0; i < 300; i++) {
    if (child.exitCode !== null) throw new Error(child.diagnostics)
    if (await fetch(url).then((response) => response.ok).catch(() => false)) return
    await delay(100)
  }
  throw new Error(`Server did not start: ${child.diagnostics}`)
}

try {
  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(data, 'config.toml')
  await writeFile(config, '[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n')
  // A scratch server must never take the production install for its own (update channel, About's
  // Update button): drop what the daemon's environment passes down.
  const { SILLAGE_INSTALL_DIR: _installDir, SILLAGE_UPDATE_CHANNEL: _channel, ...inherited } = process.env
  const env = {
    ...inherited,
    SILLAGE_PORT: String(apiPort),
    SILLAGE_HOST: '127.0.0.1',
    SILLAGE_CONFIG: config,
    SILLAGE_DATA_DIR: join(data, 'data'),
    SILLAGE_WEB_ROOT: join(data, 'web'),
  }
  let server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ready(base, vite)])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  const [seedCode] = await once(seed, 'exit')
  assert.equal(seedCode, 0, seed.diagnostics)

  const projects = await (await fetch(`http://127.0.0.1:${apiPort}/api/health`)).ok
  assert.ok(projects)
  await mkdir(shots, { recursive: true })

  // A browser tool call in a thread, as Claude names it, written with the server stopped.
  server.kill()
  await once(server, 'exit')
  const db = new Database(join(data, 'data', 'sillage.db'))
  const [conversation, idle] = db.prepare("SELECT c.id, c.project_id AS projectId FROM conversations AS c WHERE c.project_id IS NOT NULL AND c.status = 'idle' AND c.schedule_id IS NULL AND c.archived_at IS NULL AND EXISTS (SELECT 1 FROM events AS e WHERE e.conversation_id = c.id) ORDER BY c.updated_at DESC LIMIT 2").all()
  // A Claude conversation for strict MCP, which only Claude has.
  const strictOne = db.prepare("SELECT c.id, c.project_id AS projectId FROM conversations AS c WHERE c.project_id IS NOT NULL AND c.agent = 'claude' AND c.status = 'idle' AND c.schedule_id IS NULL AND c.archived_at IS NULL AND c.id NOT IN (?, ?) ORDER BY c.updated_at DESC LIMIT 1").get(conversation.id, idle.id)
  assert.ok(strictOne, 'the demo has an idle Claude conversation')
  let seq = db.prepare('SELECT max(seq) AS seq FROM events WHERE conversation_id = ?').get(conversation.id).seq
  const insert = (payload) => db.prepare('INSERT INTO events (conversation_id, seq, ts, type, payload) VALUES (?, ?, ?, ?, ?)').run(conversation.id, ++seq, Date.now(), payload.type, JSON.stringify(payload))
  insert({ type: 'tool.started', toolCallId: 'browser-check', name: 'mcp__sillage-browser__browser_navigate', input: { url: 'http://example.test/' }, parentToolCallId: null })
  insert({ type: 'tool.completed', toolCallId: 'browser-check', output: 'Navigated', isError: false, durationMs: 420 })
  // The agent asks the user to sign in (card #234): its card in the thread.
  insert({ type: 'browser.signin_requested', requestId: 'signin-check', site: 'spark.example.com', url: null, reason: 'Pour télécharger les classeurs des services.' })
  db.prepare('UPDATE conversations SET last_seq = ? WHERE id = ?').run(seq, conversation.id)
  db.close()
  server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  await ready(`http://127.0.0.1:${apiPort}/api/health`, server)

  const api = `http://127.0.0.1:${apiPort}`
  const login = await fetch(`${api}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'alex', password: 'sillage-demo' }) })
  const cookie = login.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
  const call = async (method, path, body) => {
    const response = await fetch(`${api}${path}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: response.status, body: response.status === 204 ? null : await response.json() }
  }
  // The family on first, nothing installed: asking whether an agent has the tools starts the MCP
  // server's installation, never the engine's download (found in Playwright's cache here).
  assert.equal((await call('PATCH', '/api/settings', { agentTools: { browser: true } })).status, 200)
  const accessOf = async (id) => (await call('GET', `/api/conversations/${id}/browser/agent-access`)).body
  let access = await accessOf(idle.id)
  if (access.reason === 'no_engine') await call('POST', '/api/browser/install')
  else assert.equal(access.reason, 'installing', JSON.stringify(access))
  const accessBrowser = await chromium.launch()
  try {
    const context = await accessBrowser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'fr-FR', serviceWorkers: 'block' })
    assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
    const page = await context.newPage()
    const openBrowserTab = async (target) => {
      await page.goto(`${base}/p/${target.projectId}/c/${target.id}`)
      // A fresh context starts with the panel closed; it stays open across pages once opened.
      await page.getByRole('button', { name: /^(Ouvrir|Fermer) le panneau$/ }).first().waitFor({ timeout: 30000 })
      const toggle = page.getByRole('button', { name: 'Ouvrir le panneau', exact: true }).first()
      if (await toggle.isVisible()) await toggle.click()
      await page.getByRole('button', { name: /^Navigateur/ }).first().click()
      await page.locator('[data-browser-open]').waitFor({ timeout: 30000 })
    }
    await mkdir(shots, { recursive: true })
    await openBrowserTab(idle)
    // Caught while it installs, unless the package came from npm's cache faster than the page.
    const banner = page.locator('[data-browser-agent-access]')
    if (await banner.isVisible()) {
      assert.match(await banner.innerText(), /Installation des outils navigateur/)
      await page.screenshot({ path: join(shots, 'access-installing-desktop.png') })
    }
    for (let i = 0; i < 600 && !access.available; i++) { await delay(500); access = await accessOf(idle.id) }
    assert.ok(access.available, JSON.stringify(access))
    // The banner goes by itself once the tools are there; no CLI runs, so nothing is left to hand over.
    await banner.waitFor({ state: 'detached', timeout: 20000 })

    // Strict MCP keeps the browser server out: the panel says so, and where to change it.
    const strictConfig = (await call('GET', `/api/conversations/${strictOne.id}`)).body.config
    assert.equal((await call('PATCH', `/api/conversations/${strictOne.id}`, { config: { ...strictConfig, strictMcp: true } })).status, 200)
    for (const [name, viewport] of [['desktop', { width: 1440, height: 1000 }], ['phone', { width: 390, height: 844 }]]) {
      await page.setViewportSize(viewport)
      await openBrowserTab(strictOne)
      await page.locator('[data-browser-agent-access="strict_mcp"]').waitFor({ timeout: 20000 })
      assert.match(await page.locator('[data-browser-agent-access]').innerText(), /MCP strict/)
      await page.screenshot({ path: join(shots, `access-strict-${name}.png`) })
      // A pointer that hovers gets the explanation as a tooltip.
      await page.getByRole('button', { name: 'Pourquoi ?' }).hover()
      await page.getByText("N'utiliser que les serveurs déclarés dans Sillage", { exact: false }).last().waitFor({ timeout: 5000 })
      await page.screenshot({ path: join(shots, `access-strict-hint-${name}.png`) })
      // Escape on a phone navigates back through the panel history, which
      // can cancel the next page load while the tooltip is disappearing.
      await page.mouse.move(0, 0)
    }
    assert.equal((await call('PATCH', `/api/conversations/${strictOne.id}`, { config: { ...strictConfig, strictMcp: false } })).status, 200)

    // Each account picks the engine its address bars search with, under Sillage browsers.
    await page.goto(`${base}/settings/navigateurs-sillage`)
    await page.getByRole('combobox', { name: 'Moteur de recherche' }).click()
    await page.getByRole('option', { name: 'DuckDuckGo' }).click()
    for (let i = 0; i < 50 && (await call('GET', '/api/me/settings')).body.searchEngine !== 'duckduckgo'; i++) await delay(100)
    assert.equal((await call('GET', '/api/me/settings')).body.searchEngine, 'duckduckgo')
    await page.screenshot({ path: join(shots, 'search-engine-phone.png') })

    // States a check cannot reach without a real CLI or a machine without Chromium, answered by
    // Playwright instead: a running session that started without the tools, and no engine.
    await page.setViewportSize({ width: 1440, height: 1000 })
    for (const [state, body] of [
      ['apply', { available: true, reason: null, error: null, warm: true, given: false, canInstall: true, canApply: true }],
      ['no_engine', { available: false, reason: 'no_engine', error: null, warm: false, given: null, canInstall: true, canApply: true }],
    ]) {
      await page.route('**/browser/agent-access', (route) => route.fulfill({ json: body }))
      await openBrowserTab(strictOne)
      await page.locator(`[data-browser-agent-access="${state}"]`).waitFor({ timeout: 20000 })
      await page.locator(state === 'apply' ? '[data-browser-give-access]' : '[data-browser-install-engine]').waitFor()
      await page.screenshot({ path: join(shots, `access-${state}-desktop.png`) })
      await page.unroute('**/browser/agent-access')
    }
    await context.close()
  } finally {
    await accessBrowser.close()
  }
  let status = (await call('GET', '/api/browser/status')).body
  for (let i = 0; i < 600 && status.installing; i++) { await delay(500); status = (await call('GET', '/api/browser/status')).body }
  assert.ok(status.ready, JSON.stringify(status))

  // The agent opens a page through Playwright MCP.
  const site = createHttpServer((request, response) => {
    // A sign-in, by a session-like cookie, for the panel to offer keeping it.
    if (request.url === '/set') {
      response.writeHead(302, { 'set-cookie': 'sess=kept; Path=/', location: '/' }).end()
      return
    }
    response.setHeader('content-type', 'text/html')
    response.end('<title>Login</title><body style="font:20px sans-serif"><h1 style="position:absolute;left:40px;top:20px;margin:0">Sign in</h1><input id="name" placeholder="Name" style="position:absolute;left:40px;top:100px;width:200px;height:40px;font-size:20px"><button id="b" style="position:absolute;left:260px;top:100px;height:40px;font-size:20px" onclick="document.title=\'hello \'+document.getElementById(\'name\').value">Continue</button></body>')
  }).listen(0, '127.0.0.1')
  await once(site, 'listening')
  processes.push({ kill: () => site.close() })
  const key = Buffer.from((await readFile(join(data, 'data', 'browser', 'key'), 'utf8')).trim(), 'hex')
  const endpoint = `ws://127.0.0.1:${apiPort}/api/browser-cdp/${conversation.id}?token=${createHmac('sha256', key).update(conversation.id).digest('hex')}`
  // As in production (browser/manager.ts): without an output directory the MCP writes its
  // snapshots into `.playwright-mcp/` under the current directory, the repository here.
  const mcp = spawn(process.execPath, [join(data, 'data', 'browser', 'mcp', 'node_modules', '@playwright', 'mcp', 'cli.js'), '--cdp-endpoint', endpoint, '--output-dir', join(data, 'mcp-output')], { stdio: ['pipe', 'pipe', 'pipe'] })
  processes.push(mcp)
  let buffer = ''
  const replies = new Map()
  mcp.stdout.on('data', (chunk) => {
    buffer += chunk
    for (let newline; (newline = buffer.indexOf('\n')) >= 0;) {
      const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1)
      try { const message = JSON.parse(line); if (message.id !== undefined) replies.get(message.id)?.(message) } catch {}
    }
  })
  let nextId = 1
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++
    const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 60000)
    replies.set(id, (message) => { clearTimeout(timer); message.error ? reject(new Error(JSON.stringify(message.error))) : resolve(message.result) })
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '0' } })
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  const navigated = await rpc('tools/call', { name: 'browser_navigate', arguments: { url: `http://127.0.0.1:${site.address().port}/` } })
  assert.notEqual(navigated.isError, true, JSON.stringify(navigated))

  const browser = await chromium.launch()
  const errors = []
  let first = true
  try {
    for (const [name, viewport, mobile] of [['desktop', { width: 1440, height: 1000 }, false], ['phone', { width: 390, height: 844 }, true]]) {
      for (const theme of ['light', 'dark']) {
        const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale: 'fr-FR', colorScheme: theme, serviceWorkers: 'block' })
        assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
        const page = await context.newPage()
        page.on('pageerror', (error) => errors.push(`${name}/${theme}: ${error.message}`))

        // Thread shortcut → panel Browser tab with the live page.
        await page.goto(`${base}/p/${conversation.projectId}/c/${conversation.id}`)
        // The line above the composer says a browser is open, whatever opened it.
        const reminder = page.locator('[data-browser-activity]')
        await reminder.waitFor({ timeout: 60000 })
        assert.match(await reminder.innerText(), /L'agent utilise un navigateur/)
        const shortcut = page.getByRole('button', { name: 'Voir le navigateur' }).last()
        await shortcut.waitFor({ timeout: 60000 })
        await shortcut.scrollIntoViewIfNeeded()
        await page.screenshot({ path: join(shots, `thread-${name}-${theme}.png`) })
        if (first) {
          const card = page.locator('[data-browser-signin]')
          await card.scrollIntoViewIfNeeded()
          assert.match(await card.innerText(), /spark\.example\.com/)
          await card.screenshot({ path: join(shots, `signin-card-${name}-${theme}.png`) })
        }
        await shortcut.click()
        const view = page.locator('[data-browser-view] img')
        await view.waitFor({ timeout: 30000 })
        await page.waitForTimeout(500)
        await page.screenshot({ path: join(shots, `panel-${name}-${theme}.png`) })

        if (first) {
          // Take over: type a name and press the button, as a person finishing a login would.
          // The view takes the panel's initial focus, so the close button's tooltip does not cover the toolbar.
          assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-browser-view')), true)
          // The agent is idle: acting on the page takes the hand (card #234). Clicking its field does.
          const fieldPoint = async () => {
            const box = await view.boundingBox()
            const frame = await view.evaluate((img) => ({ w: img.naturalWidth, h: img.naturalHeight }))
            // The page places its field at fixed page pixels; map them through the letterboxed image.
            const scale = Math.min(box.width / frame.w, box.height / frame.h)
            return { x: box.x + (box.width - frame.w * scale) / 2 + 140 * scale, y: box.y + (box.height - frame.h * scale) / 2 + 120 * scale }
          }
          // While the agent is still at work (its navigation a moment ago), the page ignores clicks:
          // the strip's button takes the hand.
          const takeButton = page.locator('[data-browser-take]')
          if (await takeButton.isVisible()) {
            await page.screenshot({ path: join(shots, `agent-busy-${name}-${theme}.png`) })
            // Gone three seconds after the agent's last call, maybe meanwhile: the click below takes the hand then.
            await takeButton.click({ timeout: 3000 }).catch(() => {})
          }
          const before = await fieldPoint()
          await page.mouse.click(before.x, before.y)
          await page.locator('[data-browser-hand="mine"]').waitFor({ timeout: 10000 })
          // Driven from a panel narrower than the page, the page is laid out at the panel's width.
          await page.waitForFunction(() => {
            const img = document.querySelector('[data-browser-view] img')
            return img instanceof HTMLImageElement && img.naturalWidth > 0 && img.naturalWidth / devicePixelRatio < 700
          }, null, { timeout: 10000 })
          await page.waitForTimeout(300)
          const after = await fieldPoint()
          await page.mouse.click(after.x, after.y)
          await page.keyboard.type('Ada')
          await page.keyboard.press('Enter')
          await page.screenshot({ path: join(shots, `control-${name}-${theme}.png`) })
          await page.locator('[data-browser-view]').focus()
          const snapshot = await rpc('tools/call', { name: 'browser_snapshot', arguments: {} })
          const text = JSON.stringify(snapshot)
          assert.match(text, /Ada/, 'typed text did not reach the page')
          await page.locator('[data-browser-release]').click()
          await page.locator('[data-browser-hand="mine"]').waitFor({ state: 'detached' })

          // Another conversation, no browser yet: the panel opens one for the person, in control,
          // with tabs to prepare a page for the agent; without a profile, badged so.
          const demo = (await call('POST', '/api/browser-profiles', { name: 'Démo', homeUrl: `http://127.0.0.1:${site.address().port}/` })).body
          await page.goto(`${base}/p/${idle.projectId}/c/${idle.id}`)
          await page.getByRole('button', { name: /^Navigateur/ }).first().click()
          await page.locator('[data-browser-open]').click()
          await page.locator('[data-browser-view] img').waitFor({ timeout: 60000 })
          await page.locator('[data-browser-new-tab]').waitFor()
          // Opened to prepare a page: the hand is the person's.
          await page.locator('[data-browser-release]').waitFor()
          assert.match(await page.locator('[data-browser-profile-badge]').innerText(), /Sans profil/)
          await page.waitForTimeout(500)
          await page.screenshot({ path: join(shots, `open-${name}-${theme}.png`) })
          // Signed in there: the panel offers to keep it; closing first asks (card #234, lot 3).
          await page.locator('[data-browser-address]').fill(`http://127.0.0.1:${site.address().port}/set`)
          await page.locator('[data-browser-address]').press('Enter')
          await page.locator('[data-browser-keep]').waitFor({ timeout: 20000 })
          await page.screenshot({ path: join(shots, `keep-chip-${name}-${theme}.png`) })
          await page.locator('[data-browser-close]').click()
          await page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: 'Fermer sans garder' }).waitFor()
          await page.screenshot({ path: join(shots, `close-unsaved-${name}-${theme}.png`) })
          await page.keyboard.press('Escape')
          await page.locator('[data-browser-profile-badge]').click()
          await page.getByRole('menuitem', { name: /Garder mes connexions/ }).waitFor()
          await page.screenshot({ path: join(shots, `profile-menu-${name}-${theme}.png`) })
          await page.getByRole('menuitem', { name: /Garder mes connexions/ }).click()
          await page.locator('[data-keep-signins-name]').fill('Spark')
          await page.screenshot({ path: join(shots, `keep-dialog-${name}-${theme}.png`) })
          await page.getByRole('button', { name: 'Garder', exact: true }).click()
          await page.locator('[data-browser-profile-badge]').filter({ hasText: 'Spark' }).waitFor({ timeout: 60000 })
          await page.waitForTimeout(800)
          await page.screenshot({ path: join(shots, `kept-${name}-${theme}.png`) })
          // Closed when no longer needed; then opened in the profile chosen beside the button.
          await page.locator('[data-browser-close]').click()
          await page.locator('[data-browser-open]').waitFor({ timeout: 30000 })
          await page.getByRole('combobox', { name: 'Profil' }).click()
          await page.getByRole('option', { name: /Démo/ }).click()
          await page.screenshot({ path: join(shots, `open-choice-${name}-${theme}.png`) })
          await page.locator('[data-browser-open]').click()
          await page.locator('[data-browser-profile-badge]').filter({ hasText: 'Démo' }).waitFor({ timeout: 60000 })
          // Opened on the profile's home page, the test site.
          await page.waitForFunction(() => document.querySelector('[data-browser-address]')?.value.startsWith('http://127.0.0.1:'), null, { timeout: 30000 })
          await page.waitForTimeout(800)
          await page.screenshot({ path: join(shots, `open-profile-${name}-${theme}.png`) })
          // A local address typed without its scheme opens over plain HTTP (card #234 audit, n°3).
          await page.locator('[data-browser-address]').fill(`localhost:${site.address().port}/`)
          await page.locator('[data-browser-address]').press('Enter')
          // The hand is on the page that opens, not lost with the field.
          if (!mobile) await page.waitForFunction(() => document.activeElement?.closest('[data-browser-view]'))
          await page.waitForFunction(() => document.querySelector('[data-browser-address]')?.value.startsWith('http://localhost:'), null, { timeout: 30000 })
          await page.locator('[data-browser-close]').click()
          await page.locator('[data-browser-open]').waitFor({ timeout: 30000 })
          assert.equal((await call('GET', `/api/browser-profiles/${demo.id}`)).body.running, false, 'the profile browser closed')
          first = false
        }

        // Services › Navigateurs lists it.
        await page.goto(`${base}/services`)
        await page.getByRole('tab', { name: /Navigateurs/ }).click()
        await page.getByRole('button', { name: 'Regarder en direct' }).first().waitFor()
        assert.equal(await page.getByRole('tab', { name: /Navigateurs/ }).getAttribute('aria-selected'), 'true')
        // Tab underlines fade over 150 ms.
        await page.waitForTimeout(300)
        await page.screenshot({ path: join(shots, `services-${name}-${theme}.png`) })
        await context.close()
      }
    }
  } finally {
    await browser.close()
  }
  assert.deepEqual(errors, [])
  console.log(`ok — captures in ${shots}`)
} finally {
  for (const child of processes) child.kill()
  await delay(500)
  await rm(data, { recursive: true, force: true, maxRetries: 5 }).catch((err) => console.error('cleanup:', err.message))
}
