import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createHmac, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

// One browser per conversation, and who has the hand (card #234, lot 2), end to end on a temporary
// demo instance with a real engine. Two conversations work in one browser profile, each agent
// played by the pinned Playwright MCP as a CLI runs it. Each conversation's panel shows its own
// tabs only, both views get frames at once, and the profile's screen sees every tab with its
// conversation. A page the person prepares from a panel reaches that agent at once, without
// reconnecting it or moving its current tab. A person acting in the page takes the hand: the
// agent's actions are refused with a message it reads while it can still read the page, and
// handing back lets it act again. The view shows the agent at work while it sends commands.
// Lot 3: a sign-in made in a conversation's own browser is kept in a new profile from the panel,
// and the conversation goes on there on the same page; an agent's request that the user sign in
// opens the page in its browser and is answered from the conversation.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
const data = await mkdtemp(join(tmpdir(), 'sillage-browser-hand-check-'))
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

/** Playwright MCP over stdio, as a CLI launches it: a tool call gives its text and whether it failed. */
function playwrightMcp(cli, endpoint, outputDir) {
  const child = spawn(process.execPath, [cli, '--cdp-endpoint', endpoint, '--output-dir', outputDir], { stdio: ['pipe', 'pipe', 'pipe'] })
  processes.push(child)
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
  const attempt = async (name, args = {}) => {
    const result = await rpc('tools/call', { name, arguments: args })
    return { text: result.content.map((part) => part.text ?? '').join('\n'), failed: result.isError === true }
  }
  return {
    ready: async () => {
      await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '0' } })
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
    },
    attempt,
    call: async (name, args) => {
      const { text, failed } = await attempt(name, args)
      assert.equal(failed, false, text)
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

// Pages that keep drawing (a counter), so both views get frames while they watch.
const site = createHttpServer((request, response) => {
  const url = new URL(request.url, 'http://x')
  response.setHeader('content-type', 'text/html')
  if (url.pathname === '/set') {
    response.writeHead(302, { 'set-cookie': 'sess=kept; Path=/', location: '/signed' }).end()
    return
  }
  if (url.pathname === '/form') {
    response.end('<title>form</title><form><label>Name <input id="name" name="name" style="font-size:30px"></label><button>Send</button></form>')
    return
  }
  response.end(`<title>page ${url.pathname.slice(1)}</title><p id="n" style="font:40px sans-serif">0</p><button id="go" style="font-size:30px">Go</button><script>let n=0;setInterval(()=>{document.getElementById('n').textContent=++n},100)</script>`)
}).listen(0, '127.0.0.1')
await once(site, 'listening')
const siteUrl = `http://127.0.0.1:${site.address().port}`

try {
  const apiPort = await freePort()
  const config = join(data, 'config.toml')
  await writeFile(config, '[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n')
  // A scratch server must never take the production install for its own: drop what the daemon's
  // environment passes down.
  const { SILLAGE_INSTALL_DIR: _installDir, SILLAGE_UPDATE_CHANNEL: _channel, ...inherited } = process.env
  const env = {
    ...inherited,
    SILLAGE_PORT: String(apiPort),
    SILLAGE_HOST: '127.0.0.1',
    SILLAGE_CONFIG: config,
    SILLAGE_DATA_DIR: join(data, 'data'),
    SILLAGE_WEB_ROOT: join(data, 'web'),
  }
  run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const api = `http://127.0.0.1:${apiPort}`
  await ready(`${api}/api/health`, processes[0])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  const [seedCode] = await once(seed, 'exit')
  assert.equal(seedCode, 0, seed.diagnostics)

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
  const profile = (await call('POST', '/api/browser-profiles', { name: 'Travail', homeUrl: `${siteUrl}/home` })).body

  // Two of alex's sessions switch to the profile, as `use_browser_profile` does.
  const db = new Database(join(data, 'data', 'sillage.db'))
  const [a, b, c] = db.prepare("SELECT c.id, c.project_id AS projectId, c.user_id AS userId FROM conversations c JOIN users u ON u.id = c.user_id WHERE u.username = 'alex' AND c.project_id IS NOT NULL ORDER BY c.updated_at DESC LIMIT 3").all()
  const ask = async (kind, payload, from) => {
    const id = randomUUID()
    db.prepare('INSERT INTO agent_requests (id, project_id, conversation_id, user_id, kind, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, from.projectId, from.id, from.userId, kind, JSON.stringify(payload), Date.now())
    return until(`${kind} to be handled`, () => {
      const row = db.prepare('SELECT settled_at, result, is_error FROM agent_requests WHERE id = ?').get(id)
      return row?.settled_at ? row : null
    })
  }
  for (const conversation of [a, b]) assert.equal((await ask('use_browser_profile', { profile: 'Travail' }, conversation)).is_error, 0)

  const key = Buffer.from((await readFile(join(data, 'data', 'browser', 'key'), 'utf8')).trim(), 'hex')
  const endpointOf = (id) => `ws://127.0.0.1:${apiPort}/api/browser-cdp/${id}?token=${createHmac('sha256', key).update(id).digest('hex')}`
  const cli = join(data, 'data', 'browser', 'mcp', 'node_modules', '@playwright', 'mcp', 'cli.js')
  const agentA = playwrightMcp(cli, endpointOf(a.id), join(data, 'out-a'))
  const agentB = playwrightMcp(cli, endpointOf(b.id), join(data, 'out-b'))
  await agentA.ready()
  await agentB.ready()
  await agentA.call('browser_navigate', { url: `${siteUrl}/a` })
  await agentB.call('browser_navigate', { url: `${siteUrl}/b` })

  const view = async (path, { running = true } = {}) => {
    const socket = new WebSocket(`ws://127.0.0.1:${apiPort}${path}`, { headers: { cookie } })
    socket.state = null
    socket.frames = 0
    socket.states = []
    socket.errors = []
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data))
      if (message.t === 'state') {
        socket.state = message
        socket.states.push(message)
      }
      if (message.t === 'frame') socket.frames++
      if (message.t === 'error') socket.errors.push(message)
    })
    await once(socket, 'open')
    await until(`the state of ${path}`, () => (running ? socket.state?.browser : socket.state))
    return socket
  }
  const panelA = await view(`/api/conversations/${a.id}/browser/live`)
  const panelB = await view(`/api/conversations/${b.id}/browser/live`)
  const screen = await view(`/api/browser-profiles/${profile.id}/live`)
  const urls = (socket) => socket.state.browser.tabs.map((tab) => tab.url)

  // Each panel shows its conversation's tabs only; the profile's screen, all of them, each with its conversation.
  await until('panel A to show its tab only', () => urls(panelA).length === 1 && urls(panelA)[0].endsWith('/a'))
  await until('panel B to show its tab only', () => urls(panelB).length === 1 && urls(panelB)[0].endsWith('/b'))
  await until('the profile screen to show every tab', () => ['/a', '/b'].every((end) => screen.state.browser.tabs.some((tab) => tab.url.endsWith(end))))
  assert.equal(screen.state.browser.tabs.find((tab) => tab.url.endsWith('/a')).conversationId, a.id)
  console.log('panels', urls(panelA), urls(panelB), 'screen', screen.state.browser.tabs.length)

  // Both panels watch their own tab at once and both get frames: each tab draws in a window of its own.
  const before = [panelA.frames, panelB.frames]
  await delay(1500)
  assert.ok(panelA.frames > before[0] + 2 && panelB.frames > before[1] + 2, `frames A ${panelA.frames - before[0]}, B ${panelB.frames - before[1]}`)
  assert.notEqual(panelA.state.watching, panelB.state.watching)

  // The view shows the agent at work while it sends commands.
  panelA.states.length = 0
  await agentA.call('browser_snapshot', {})
  await until('panel A to show the agent at work', () => panelA.states.some((state) => state.browser?.agentActive === true))

  // A page prepared from A's panel reaches A's agent at once, its current tab unchanged.
  panelA.send(JSON.stringify({ t: 'newTab', url: `${siteUrl}/form` }))
  const prepared = await until('agent A to see the prepared page', async () => {
    const listed = await agentA.call('browser_tabs', { action: 'list' })
    return /\/form/.test(listed) ? listed : null
  })
  assert.match(prepared.split('\n').find((line) => line.includes('(current)')) ?? '', /\/a\)/, `agent A stays on its own tab:\n${prepared}`)
  assert.doesNotMatch(await agentB.call('browser_tabs', { action: 'list' }), /\/form/, 'agent B never sees A\'s page')
  await until('panel B to keep its single tab', () => urls(panelB).length === 1)
  assert.equal(panelA.state.browser.control, 'mine', 'preparing a tab takes the hand')

  // While the person has the hand, the agent's actions wait, with a message it reads; reading goes on.
  const refused = await agentA.attempt('browser_navigate', { url: `${siteUrl}/a2` })
  assert.equal(refused.failed, true, refused.text)
  assert.match(refused.text, /The user has taken the hand/, refused.text)
  assert.doesNotMatch((await agentA.call('browser_snapshot', {})), /Error/)
  assert.equal((await agentB.attempt('browser_navigate', { url: `${siteUrl}/b2` })).failed, false, 'the other conversation\'s agent is not held')

  // Handing back lets the agent act again; the person's next action takes the hand again.
  panelA.send(JSON.stringify({ t: 'control', take: false }))
  await until('the hand back to the agent', () => panelA.state.browser.control === null)
  assert.equal((await agentA.attempt('browser_navigate', { url: `${siteUrl}/a3` })).failed, false)
  panelA.send(JSON.stringify({ t: 'mouse', type: 'mousePressed', x: 50, y: 50, button: 'left', clickCount: 1, modifiers: 0 }))
  panelA.send(JSON.stringify({ t: 'mouse', type: 'mouseReleased', x: 50, y: 50, button: 'left', clickCount: 1, modifiers: 0 }))
  await until('a click to take the hand', () => panelA.state.browser.control === 'mine')
  // Another view of the same conversation sees someone else has it.
  const panelA2 = await view(`/api/conversations/${a.id}/browser/live`)
  assert.equal(panelA2.state.browser.control, 'other')
  panelA2.close()

  // The profile's screen only watches a conversation's tab: driving it is refused.
  screen.send(JSON.stringify({ t: 'watch', targetId: screen.state.browser.tabs.find((tab) => tab.conversationId === b.id).targetId }))
  await delay(500)
  screen.send(JSON.stringify({ t: 'navigate', url: `${siteUrl}/nope` }))
  await until('the refusal on the profile screen', () => screen.errors.some((error) => error.code === 'tab_of_conversation'))

  // Closing the panel's socket gives the hand back.
  panelA.close()
  await until('the hand back once nobody holds it', async () => (await agentA.attempt('browser_navigate', { url: `${siteUrl}/a4` })).failed === false)
  panelB.close()
  screen.close()

  // Lot 3. A person signs in from a conversation's own browser, then keeps it in a new profile.
  const ownPanel = await view(`/api/conversations/${c.id}/browser/live`, { running: false })
  ownPanel.send(JSON.stringify({ t: 'open' }))
  await until('the conversation\'s own browser', () => ownPanel.state?.browser?.conversationId === c.id, 300)
  ownPanel.send(JSON.stringify({ t: 'navigate', url: `${siteUrl}/set` }))
  const signins = await until('the sign-in to show', async () => {
    const sites = (await call('GET', `/api/conversations/${c.id}/browser/signins`)).body.sites
    return sites.some((site) => site.domain === '127.0.0.1') ? sites : null
  })
  console.log('sign-ins to keep', signins.map((site) => site.domain))
  const kept = (await call('POST', '/api/browser-profiles', { name: 'Gardé' })).body
  const keep = await call('POST', `/api/conversations/${c.id}/browser/keep-signins`, { profileId: kept.id, domains: ['127.0.0.1'] })
  assert.equal(keep.status, 200, JSON.stringify(keep.body))
  assert.ok(keep.body.imported >= 1, JSON.stringify(keep.body))
  assert.equal((await call('GET', `/api/conversations/${c.id}/browser/profiles`)).body.current, kept.id, 'the conversation now works in that profile')
  const exported = await (await fetch(`${api}/api/browser-profiles/${kept.id}/cookies/export`, { headers: { cookie } })).json()
  assert.ok(exported.some((entry) => entry.name === 'sess' && entry.value === 'kept'), 'the sign-in is in the profile')
  await until('the page carried over in the profile', async () => {
    const browser = (await call('GET', '/api/browsers')).body.browsers.find((entry) => entry.profile?.id === kept.id)
    return browser?.tabs.some((tab) => tab.url.endsWith('/signed') && tab.conversationId === c.id)
  })
  await until('its own browser closed', async () => !(await call('GET', '/api/browsers')).body.browsers.some((entry) => entry.conversationId === c.id))
  ownPanel.close()

  // The agent asks the user to sign in: the page opens in its browser, and the user answers.
  const asked = await ask('request_browser_signin', { url: `${siteUrl}/login`, reason: 'Le tableau de bord demande ton compte' }, a)
  assert.equal(asked.is_error, 0, asked.result)
  const requested = await until('the request in the thread', () => db.prepare("SELECT payload FROM events WHERE conversation_id = ? AND type = 'browser.signin_requested' ORDER BY seq DESC LIMIT 1").get(a.id))
  const request = JSON.parse(requested.payload)
  assert.equal(request.site, '127.0.0.1')
  await until('the page open in the agent\'s browser', async () => {
    const browser = (await call('GET', '/api/browsers')).body.browsers.find((entry) => entry.profile?.id === profile.id)
    return browser?.tabs.some((tab) => tab.url.endsWith('/login') && tab.conversationId === a.id)
  })
  assert.equal((await ask('request_browser_signin', { site: 'autre' }, a)).is_error, 1, 'one request at a time')
  assert.equal((await call('POST', `/api/conversations/${a.id}/browser/signin/${request.requestId}`, { outcome: 'done' })).status, 204)
  assert.ok(db.prepare("SELECT 1 FROM events WHERE conversation_id = ? AND type = 'browser.signin_resolved'").get(a.id), 'answered')
  db.close()
  console.log('browser hand check passed')
} finally {
  for (const child of processes) child.kill()
  site.close()
  await delay(500)
  await rm(data, { recursive: true, force: true, maxRetries: 5 }).catch((err) => console.error('cleanup:', err.message))
}
