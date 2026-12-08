import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createHmac, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

// Browser profiles (card #215), end to end on a temporary demo instance with a real engine: open a
// profile's live view (which launches its browser), check the browser does not announce itself as
// headless, follow and close a sign-in popup, then close the browser and reopen it to check that
// cookies survived, session cookies included. Then an agent, through the pinned Playwright MCP as a
// CLI runs it, switches to the profile as `use_browser_profile` does: it sees the profile's cookies
// in a tab of its own and never the person's tab, and switching back leaves it signed out. Then a
// followed site: checked signed in from its session cookie by a visit no tab list shows, signed out
// once the site drops the cookie (with a notification), and a bot check page reported as such.
// Card #216: passkey requests refused at once, the home page a profile opens on and new tabs show, the history the address bar
// suggests from (never an agent's pages), copying the page's selection, a page the person prepares
// from a conversation's panel reaching its agent (in a profile, and in the conversation's own
// browser opened by the person), cookies exported then imported back, and removing a site with its
// sign-out. Finally delete the profile and check its directory.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
const data = await mkdtemp(join(tmpdir(), 'sillage-browser-profiles-check-'))
const shots = process.env.SILLAGE_CHECK_SHOTS ?? '/var/tmp/sillage-browser-profiles-check'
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

/** Playwright MCP over stdio, as a CLI launches it, reduced to calling a tool and reading its text. */
function playwrightMcp(cli, endpoint, outputDir) {
  const child = spawn(process.execPath, [cli, '--cdp-endpoint', endpoint, '--output-dir', outputDir], { stdio: ['pipe', 'pipe', 'pipe'] })
  let buffer = ''
  let stderr = ''
  let nextId = 1
  const replies = new Map()
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    for (let newline; (newline = buffer.indexOf('\n')) >= 0;) {
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      try { const message = JSON.parse(line); if (message.id !== undefined) replies.get(message.id)?.(message) } catch {}
    }
  })
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-3000) })
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++
    const timer = setTimeout(() => reject(new Error(`${method} timed out: ${stderr}`)), 60000)
    replies.set(id, (message) => { clearTimeout(timer); message.error ? reject(new Error(JSON.stringify(message.error))) : resolve(message.result) })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
  return {
    child,
    ready: async () => {
      await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '0' } })
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
    },
    call: async (name, args) => {
      const result = await rpc('tools/call', { name, arguments: args })
      const text = result.content.map((part) => part.text ?? '').join('\n')
      assert.notEqual(result.isError, true, text)
      return text
    },
  }
}

async function until(what, check, tries = 150) {
  for (let i = 0; i < tries; i++) {
    const value = await check()
    if (value) return value
    await delay(100)
  }
  throw new Error(`Timed out waiting for ${what}`)
}

// The page under test reports what a site would see in its title, so the list API can read it.
// Once true, the site signs everyone out at the next visit of its home.
let signOut = false
const site = createHttpServer((request, response) => {
  const url = new URL(request.url, 'http://x')
  if (url.pathname === '/' && signOut) response.setHeader('set-cookie', ['sess=; Path=/; Max-Age=0'])
  if (url.pathname === '/challenge') {
    response.setHeader('content-type', 'text/html')
    response.end('<title>Just a moment...</title><div id="challenge-stage">Checking your browser</div>')
    return
  }
  if (url.pathname === '/set') {
    response.setHeader('set-cookie', ['sess=a; Path=/', 'keep=b; Max-Age=86400; Path=/'])
    response.writeHead(302, { location: '/' }).end()
    return
  }
  response.setHeader('content-type', 'text/html')
  if (url.pathname === '/popup') {
    response.end('<title>opener</title><button style="position:fixed;inset:0" onclick="window.open(\'/child\', \'signin\', \'width=500,height=600\')">sign in</button>')
    return
  }
  if (url.pathname === '/child') {
    response.end('<title>signin-popup</title><p>popup</p>')
    return
  }
  if (url.pathname === '/home') {
    response.end('<title>home</title><p>home page</p>')
    return
  }
  if (url.pathname === '/passkey') {
    response.end('<title>passkey: waiting</title><script>navigator.credentials.get({ publicKey: { challenge: new Uint8Array(32), timeout: 60000 } }).then(() => { document.title = "passkey: accepted" }, (error) => { document.title = "passkey: " + error.name })</script>')
    return
  }
  if (url.pathname === '/form') {
    response.end('<title>form</title><form><label>Name <input name="name"></label><button>Send</button></form>')
    return
  }
  if (url.pathname === '/select') {
    response.end('<title>select</title><p id="words">Selected words</p><script>getSelection().selectAllChildren(document.getElementById("words"))</script>')
    return
  }
  response.end(`<title>probe</title><script>document.title = JSON.stringify({ ua: navigator.userAgent, webdriver: navigator.webdriver, screen: screen.width, cookies: document.cookie })</script>`)
}).listen(0, '127.0.0.1')
await once(site, 'listening')
const siteUrl = `http://127.0.0.1:${site.address().port}`

try {
  const apiPort = await freePort()
  const config = join(data, 'config.toml')
  await writeFile(config, '[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n')
  const env = {
    ...process.env,
    SILLAGE_PORT: String(apiPort),
    SILLAGE_HOST: '127.0.0.1',
    SILLAGE_CONFIG: config,
    SILLAGE_DATA_DIR: join(data, 'data'),
    SILLAGE_WEB_ROOT: join(data, 'web'),
  }
  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const api = `http://127.0.0.1:${apiPort}`
  await ready(`${api}/api/health`, server)
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  const [seedCode] = await once(seed, 'exit')
  assert.equal(seedCode, 0, seed.diagnostics)
  await mkdir(shots, { recursive: true })

  const login = await fetch(`${api}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'alex', password: 'sillage-demo' }) })
  assert.ok(login.ok)
  const cookie = login.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
  const call = async (method, path, body) => {
    const response = await fetch(`${api}${path}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: response.status, body: response.status === 204 ? null : await response.json() }
  }

  let status = (await call('POST', '/api/browser/install')).body
  for (let i = 0; i < 600 && status.installing; i++) {
    await delay(500)
    status = (await call('GET', '/api/browser/status')).body
  }
  assert.ok(status.ready, JSON.stringify(status))
  console.log('engine', status.engine.path)

  const home = `${siteUrl}/home`
  const created = await call('POST', '/api/browser-profiles', { name: 'Perso', description: 'test', homeUrl: home })
  assert.equal(created.status, 201, JSON.stringify(created.body))
  const profile = created.body
  assert.equal(profile.homeUrl, home)
  const dir = join(data, 'data', 'browser', 'persistent', profile.id)
  if (process.platform !== 'win32') assert.equal((await stat(dir)).mode & 0o777, 0o700, 'profile directory is owner-only')

  const profileBrowser = async () => (await call('GET', '/api/browsers')).body.browsers.find((browser) => browser.profile?.id === profile.id) ?? null
  const openLive = async () => {
    const live = new WebSocket(`ws://127.0.0.1:${apiPort}/api/browser-profiles/${profile.id}/live`, { headers: { cookie } })
    live.state = null
    live.frames = []
    live.loading = []
    live.clipboard = []
    live.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data))
      if (message.t === 'state') live.state = message
      if (message.t === 'frame') live.frames.push(message)
      if (message.t === 'loading') live.loading.push(message.value)
      if (message.t === 'clipboard') live.clipboard.push(message.text)
      if (message.t === 'error') console.error('live error', message)
    })
    await once(live, 'open')
    await until('the profile browser to start', () => live.state?.browser, 300)
    return live
  }
  // A conversation's panel: the browser its agent works in, as the conversation page shows it.
  const openPanel = async (conversationId) => {
    const panel = new WebSocket(`ws://127.0.0.1:${apiPort}/api/conversations/${conversationId}/browser/live`, { headers: { cookie } })
    panel.state = null
    panel.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data))
      if (message.t === 'state') panel.state = message
      if (message.t === 'error') console.error('panel error', message)
    })
    await once(panel, 'open')
    await until('the panel state', () => panel.state)
    return panel
  }
  const probe = async () => {
    const title = await until('the probe page', async () => (await profileBrowser())?.tabs.find((tab) => tab.title.startsWith('{'))?.title)
    return JSON.parse(title)
  }

  // Opening the live view starts the browser on its home page; a site sees a desktop Chrome.
  let live = await openLive()
  assert.equal((await call('GET', '/api/browser-profiles')).body.profiles[0].running, true)
  await until('the home page on opening', () => live.state?.browser?.tabs.length === 1 && live.state.browser.tabs[0].url === home)
  live.send(JSON.stringify({ t: 'navigate', url: `${siteUrl}/set` }))
  const first = await probe()
  console.log('seen by the site', first)
  assert.doesNotMatch(first.ua, /Headless/, 'user agent without HeadlessChrome')
  assert.equal(first.webdriver, false)
  assert.equal(first.screen, 1920)
  assert.match(first.cookies, /sess=a/)

  // A popup opened from the watched tab is followed, then closed back to its opener.
  live.send(JSON.stringify({ t: 'navigate', url: `${siteUrl}/popup` }))
  await until('the opener page', async () => (await profileBrowser())?.tabs.some((tab) => tab.title === 'opener'))
  const opener = (await profileBrowser()).tabs.find((tab) => tab.title === 'opener').targetId
  live.send(JSON.stringify({ t: 'watch', targetId: opener }))
  await until('the opener to be watched', () => live.state?.watching === opener && live.frames.length > 0)
  await delay(500)
  for (const type of ['mousePressed', 'mouseReleased']) live.send(JSON.stringify({ t: 'mouse', type, x: 200, y: 140, button: 'left', clickCount: 1 }))
  const popup = await until('the popup', async () => (await profileBrowser())?.tabs.find((tab) => tab.title === 'signin-popup')?.targetId)
  await until('the view to follow the popup', () => live.state?.watching === popup)
  await writeFile(join(shots, 'popup-frame.jpg'), Buffer.from(live.frames.at(-1).data, 'base64'))
  live.send(JSON.stringify({ t: 'closeTab', targetId: popup }))
  await until('the view to return to the opener', () => live.state?.watching === opener)

  // A new tab opens on the home page and is shown; closing it returns to the opener.
  live.send(JSON.stringify({ t: 'newTab' }))
  const blank = await until('the new tab', () => live.state?.browser?.tabs.find((tab) => tab.targetId !== opener && tab.url === home && live.state?.watching === tab.targetId)?.targetId)
  live.send(JSON.stringify({ t: 'closeTab', targetId: blank }))
  await until('the new tab to close', () => !live.state?.browser?.tabs.some((tab) => tab.targetId === blank))

  // Loading the watched tab is reported, then its end.
  live.loading.length = 0
  live.send(JSON.stringify({ t: 'watch', targetId: opener }))
  live.send(JSON.stringify({ t: 'history', action: 'reload' }))
  await until('the reload to start and finish', () => live.loading.includes(true) && live.loading.at(-1) === false)
  live.close()

  // Closing from the interface ends the browser; reopening finds the cookies.
  assert.equal((await call('DELETE', `/api/browser-profiles/${profile.id}/browser`)).status, 204)
  await until('the browser to close', async () => !(await profileBrowser()))
  assert.equal((await call('GET', '/api/browser-profiles')).body.profiles[0].running, false)
  live = await openLive()
  const restored = (await profileBrowser()).tabs
  console.log('tabs after restart', restored.map((tab) => tab.url))
  assert.ok(restored.length === 1 && ['about:blank', home].includes(restored[0].url), 'only the launch tab comes back, on its way home')
  live.send(JSON.stringify({ t: 'navigate', url: siteUrl }))
  const second = await probe()
  console.log('after restart', second.cookies)
  assert.match(second.cookies, /sess=a/, 'session cookie kept across a restart')
  assert.match(second.cookies, /keep=b/, 'persistent cookie kept across a restart')
  await writeFile(join(shots, 'after-restart.jpg'), Buffer.from(live.frames.at(-1)?.data ?? '', 'base64'))

  // Home goes back to the home page; copying reads the page's selection for this device.
  live.send(JSON.stringify({ t: 'home' }))
  await until('the home button', () => live.state?.browser?.tabs.some((tab) => tab.targetId === live.state.watching && tab.url === home))
  live.send(JSON.stringify({ t: 'navigate', url: `${siteUrl}/select` }))
  await until('the selection page', async () => (await profileBrowser())?.tabs.some((tab) => tab.title === 'select'))
  live.send(JSON.stringify({ t: 'copy' }))
  assert.equal(await until('the copied text', () => live.clipboard[0]), 'Selected words')
  // A page asking for a passkey is refused at once, as a person declining would: there is no key
  // on the server, and the request used to block the page.
  live.send(JSON.stringify({ t: 'navigate', url: `${siteUrl}/passkey` }))
  await until('the passkey refusal', async () => (await profileBrowser())?.tabs.some((tab) => tab.title === 'passkey: NotAllowedError'))
  live.close()

  // The pages opened here feed the address bar, the host first.
  const suggested = (await call('GET', `/api/browser-profiles/${profile.id}/suggestions?q=127.0.0.1`)).body.suggestions.map((entry) => entry.url)
  console.log('suggestions', suggested)
  assert.equal(suggested[0], `${siteUrl}/`)
  assert.ok([`${siteUrl}/popup`, `${siteUrl}/select`, home].every((url) => suggested.includes(url)), `suggestions: ${suggested}`)
  // An icon is never fetched from a private address.
  assert.equal((await fetch(`${api}/api/browser-favicons?host=127.0.0.1`, { headers: { cookie } })).status, 404)

  // An agent of one of alex's sessions switches to the profile, through the daemon request the
  // Sillage MCP server deposits for `use_browser_profile`.
  const db = new Database(join(data, 'data', 'sillage.db'))
  const [conversation, other] = db.prepare("SELECT c.id, c.project_id AS projectId, c.user_id AS userId FROM conversations c JOIN users u ON u.id = c.user_id WHERE u.username = 'alex' AND c.project_id IS NOT NULL ORDER BY c.updated_at DESC LIMIT 2").all()
  const ask = async (kind, payload, from = conversation) => {
    const id = randomUUID()
    db.prepare('INSERT INTO agent_requests (id, project_id, conversation_id, user_id, kind, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, from.projectId, from.id, from.userId, kind, JSON.stringify(payload), Date.now())
    return until(`${kind} to be handled`, () => {
      const row = db.prepare('SELECT settled_at, result, is_error FROM agent_requests WHERE id = ?').get(id)
      return row?.settled_at ? row : null
    })
  }
  assert.match((await ask('list_browser_profiles', {})).result, /“Perso” \(personal: test\)/)
  const chose = await ask('use_browser_profile', { profile: 'perso' })
  assert.equal(chose.is_error, 0, chose.result)
  console.log('use_browser_profile →', chose.result.split('\n')[0])

  const key = Buffer.from((await readFile(join(data, 'data', 'browser', 'key'), 'utf8')).trim(), 'hex')
  const endpointOf = (id) => `ws://127.0.0.1:${apiPort}/api/browser-cdp/${id}?token=${createHmac('sha256', key).update(id).digest('hex')}`
  const cli = join(data, 'data', 'browser', 'mcp', 'node_modules', '@playwright', 'mcp', 'cli.js')
  const mcp = playwrightMcp(cli, endpointOf(conversation.id), join(data, 'mcp-output'))
  processes.push(mcp.child)
  await mcp.ready()
  const asAgent = await mcp.call('browser_navigate', { url: siteUrl })
  assert.match(asAgent, /sess=a/, 'the agent sees the profile sign-in')
  const agentTabs = await mcp.call('browser_tabs', { action: 'list' })
  assert.equal((agentTabs.match(/^- \d+:/gm) ?? []).length, 1, `the agent sees only its own tab:\n${agentTabs}`)
  const shared = await until('the agent tab in the profile browser', async () => {
    const browser = await profileBrowser()
    return browser && browser.tabs.length >= 2 && browser.agentConversationIds.includes(conversation.id) ? browser : null
  })
  console.log('profile browser tabs while the agent works', shared.tabs.length)

  // A second session in the same profile: its own tab, never the first agent's.
  assert.equal((await ask('use_browser_profile', { profile: 'Perso' }, other)).is_error, 0)
  const peer = playwrightMcp(cli, endpointOf(other.id), join(data, 'mcp-output-2'))
  processes.push(peer.child)
  await peer.ready()
  assert.match(await peer.call('browser_navigate', { url: `${siteUrl}?second` }), /sess=a/)
  const secondTabs = await peer.call('browser_tabs', { action: 'list' })
  assert.equal((secondTabs.match(/^- \d+:/gm) ?? []).length, 1, `the second agent sees only its own tab:\n${secondTabs}`)
  assert.doesNotMatch(await mcp.call('browser_tabs', { action: 'list' }), /\?second/, 'the first agent does not see the second one\'s tab')
  await until('three tabs in the profile browser', async () => (await profileBrowser())?.tabs.length === 3)
  peer.child.kill()
  // Its tab outlives its connection: it belongs to its conversation, whose panel shows it (card #234).
  await until('the second agent to leave', async () => !(await profileBrowser())?.agentConversationIds.includes(other.id))
  assert.equal((await profileBrowser()).tabs.find((tab) => tab.url.includes('?second'))?.conversationId, other.id, 'the second agent\'s tab stays its conversation\'s')
  const afterAgents = (await call('GET', `/api/browser-profiles/${profile.id}/suggestions?q=127.0.0.1`)).body.suggestions.map((entry) => entry.url)
  assert.ok(!afterAgents.some((url) => url.includes('?second')), `an agent's pages stay out of the history: ${afterAgents}`)

  // The person prepares a page from the conversation's panel, which shows the conversation's tabs
  // only. Its agent, connected, sees the page at once without reconnecting, and stays on its own
  // tab (card #234).
  let panel = await openPanel(conversation.id)
  assert.equal(panel.state.browser?.profile?.id, profile.id, 'the panel shows the profile the agent works in')
  panel.send(JSON.stringify({ t: 'newTab', url: `${siteUrl}/form` }))
  const form = await until('the prepared page', async () => (await profileBrowser())?.tabs.find((tab) => tab.title === 'form')?.targetId)
  const handed = await until('the agent to see the prepared page', async () => {
    const listed = await mcp.call('browser_tabs', { action: 'list' })
    return /form/.test(listed) ? listed : null
  })
  assert.equal((handed.match(/^- \d+:/gm) ?? []).length, 2, `its own tab is kept beside it:\n${handed}`)
  assert.match(handed.split('\n').find((line) => line.includes('(current)')) ?? '', new RegExp(siteUrl.replace(/[.:/]/g, '\\$&')), `the agent stays on its own tab:\n${handed}`)
  await until('the panel to show the conversation\'s tabs only', () => {
    const urls = panel.state.browser?.tabs.map((tab) => tab.url) ?? []
    return urls.length === 2 && urls.some((url) => url.endsWith('/form')) && !urls.some((url) => url.includes('?second')) ? urls : null
  })
  // The person's page stays theirs: closing it is theirs too.
  panel.send(JSON.stringify({ t: 'closeTab', targetId: form }))
  await until('the prepared page to close', async () => !(await profileBrowser())?.tabs.some((tab) => tab.targetId === form))
  panel.close()

  // Back to its own browser: its next call there is signed out.
  assert.equal((await ask('use_browser_profile', { profile: 'none' })).is_error, 0)
  const own = await mcp.call('browser_navigate', { url: siteUrl })
  assert.doesNotMatch(own, /sess=a/, 'its own browser holds no sign-in')
  mcp.child.kill()
  db.close()

  // The conversation's own browser, opened by the person from the panel before the agent uses it:
  // the panel joins it as it starts, and the agent finds the page prepared there.
  assert.equal((await call('DELETE', `/api/conversations/${conversation.id}/browser`)).status, 204)
  const ownBrowser = async () => (await call('GET', '/api/browsers')).body.browsers.find((browser) => browser.conversationId === conversation.id) ?? null
  await until('the conversation browser to close', async () => !(await ownBrowser()))
  panel = await openPanel(conversation.id)
  assert.equal(panel.state.browser, null)
  panel.send(JSON.stringify({ t: 'open' }))
  await until('the panel to join the browser it opened', () => panel.state?.browser?.conversationId === conversation.id, 300)
  panel.send(JSON.stringify({ t: 'newTab', url: `${siteUrl}/form` }))
  await until('the prepared page', async () => (await ownBrowser())?.tabs.some((tab) => tab.title === 'form'))
  const later = playwrightMcp(cli, endpointOf(conversation.id), join(data, 'mcp-output-3'))
  processes.push(later.child)
  await later.ready()
  assert.match(await later.call('browser_tabs', { action: 'list' }), /form/, 'the agent finds the page prepared in its own browser')
  later.child.kill()
  panel.close()

  // The export holds the profile's cookies with their values, as a Cookie-Editor file.
  const exportResponse = await fetch(`${api}/api/browser-profiles/${profile.id}/cookies/export`, { headers: { cookie } })
  assert.match(exportResponse.headers.get('content-disposition') ?? '', /attachment/)
  const exportedCookies = await exportResponse.json()
  assert.deepEqual(exportedCookies.filter((entry) => entry.domain === '127.0.0.1').map((entry) => `${entry.name}=${entry.value}`).sort(), ['keep=b', 'sess=a'])

  // The test site's session-like cookie makes it a detected site, offered to follow (not followed:
  // only common sites follow by themselves).
  const listed = (await call('GET', `/api/browser-profiles/${profile.id}/sites`)).body
  assert.deepEqual(listed.sites, [])
  assert.deepEqual(listed.detected.find((site) => site.domain === '127.0.0.1')?.url, `${siteUrl}/`, `detected: ${JSON.stringify(listed.detected)}`)

  // A followed site: its first check finds the session cookie, and no tab list shows the visit.
  const followed = await call('POST', `/api/browser-profiles/${profile.id}/sites`, { url: siteUrl })
  assert.equal(followed.status, 201, JSON.stringify(followed.body))
  const tabsSeen = new Set()
  let watching = true
  const watcher = (async () => {
    while (watching) {
      for (const tab of (await profileBrowser())?.tabs ?? []) tabsSeen.add(tab.url)
      await delay(50)
    }
  })()
  const checked = await call('POST', `/api/browser-profiles/${profile.id}/sites/${followed.body.id}/refresh`)
  watching = false
  await watcher
  console.log('site check', checked.body.status, checked.body.sessionCookie, checked.body.sessionOnly ? 'session cookie' : checked.body.expiresAt)
  assert.equal(checked.body.status, 'signed_in', JSON.stringify(checked.body))
  assert.equal(checked.body.sessionCookie, 'sess')
  assert.ok(![...tabsSeen].some((url) => url.includes('sillage-visit')), `the visit tab stays hidden: ${[...tabsSeen]}`)

  // The site drops the cookie: signed out, and the profile's owner is told.
  signOut = true
  const out = await call('POST', `/api/browser-profiles/${profile.id}/sites/${followed.body.id}/refresh`)
  assert.equal(out.body.status, 'signed_out', JSON.stringify(out.body))
  const history = (await call('GET', '/api/notifications')).body
  const notice = (history.items ?? history.notifications ?? []).find((entry) => entry.kind === 'browserSite')
  assert.ok(notice, `a browserSite notification was kept: ${JSON.stringify(history).slice(0, 300)}`)
  console.log('notification', notice.title)
  // A bot check page is reported as one, after giving it time to clear.
  const guarded = await call('POST', `/api/browser-profiles/${profile.id}/sites`, { url: `http://localhost:${site.address().port}/challenge` })
  const stopped = await call('POST', `/api/browser-profiles/${profile.id}/sites/${guarded.body.id}/refresh`)
  assert.equal(stopped.body.status, 'challenge', JSON.stringify(stopped.body))
  assert.equal((await call('GET', `/api/browser-profiles/${profile.id}`)).body.sites.attention, 2)

  // Cookies exported earlier come back with an import; removing the site with its sign-out
  // deletes them again, and the site may be followed anew.
  const imported = await call('POST', `/api/browser-profiles/${profile.id}/cookies/import`, { cookies: exportedCookies })
  assert.equal(imported.status, 200, JSON.stringify(imported.body))
  assert.ok(imported.body.imported >= 2, JSON.stringify(imported.body))
  live = await openLive()
  live.send(JSON.stringify({ t: 'navigate', url: `${siteUrl}/probe` }))
  await until('the imported cookies', async () => (await profileBrowser())?.tabs.some((tab) => tab.title.includes('keep=b') && tab.title.includes('sess=a')))
  assert.equal((await call('DELETE', `/api/browser-profiles/${profile.id}/sites/${followed.body.id}?signOut=1`)).status, 204)
  live.send(JSON.stringify({ t: 'navigate', url: `${siteUrl}/probe?after` }))
  await until('the cookies to be gone', async () => (await profileBrowser())?.tabs.some((tab) => tab.title.startsWith('{') && JSON.parse(tab.title).cookies === ''))
  live.close()
  assert.ok(!(await call('GET', `/api/browser-profiles/${profile.id}/sites`)).body.sites.some((entry) => entry.domain === '127.0.0.1'))
  assert.equal((await call('POST', `/api/browser-profiles/${profile.id}/sites`, { url: siteUrl })).status, 201, 'signed out is not stopped by a person')

  // Deleting the profile closes its browser and removes its sign-ins.
  assert.equal((await call('DELETE', `/api/browser-profiles/${profile.id}`)).status, 204)
  assert.equal(await profileBrowser(), null)
  assert.equal(existsSync(dir), false, 'profile directory removed')
  console.log('browser profiles check passed')
} finally {
  for (const child of processes) child.kill()
  site.close()
  await delay(500)
  await rm(data, { recursive: true, force: true, maxRetries: 3 })
}
