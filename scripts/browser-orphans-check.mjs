import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, createHmac } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

// The daemon logs the directory as a field: on the next line in pretty output, before the message in JSON.
const RECLAIMED = /closed a browser an earlier run had left\n\s*dir: "[^"]*persistent|"dir":"[^"]*persistent[^"]*".*"msg":"closed a browser an earlier run had left"/

// The browsers' processes (card #253) on a temporary demo instance, with a real engine and real
// ends of the daemon: killed outright, its browsers quit by themselves with their last cookies
// written; a browser left running all the same, as earlier versions did, is closed at the next
// start; a lock of another host is removed; a daemon asked to stop leaves nothing behind, but a
// browser that hangs, which the next one closes. Then a profile a newer browser was last used with
// stays closed, its owner told once, and an agent reads the whole reason through the pinned
// Playwright MCP, until it opens again. Linux and macOS.
// SILLAGE_CHECK_ENGINE names the Chromium to check, instead of the one Sillage finds.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
const data = await mkdtemp(join(tmpdir(), 'sillage-browser-orphans-check-'))
const browserDir = join(data, 'data', 'browser')
const processes = []

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return port
}

async function until(what, check, seconds = 20) {
  for (const started = Date.now(); Date.now() - started < seconds * 1000; await delay(50)) {
    const value = await check()
    if (value) return value
  }
  throw new Error(`Timed out waiting for ${what}`)
}

/** The browsers running on a directory of this check, by `ps` rather than by the code under test. */
function browsers() {
  return execFileSync('ps', ['-A', '-ww', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64_000_000 }).split('\n')
    .filter((line) => line.includes(`--user-data-dir=${browserDir}`) && !line.includes(' --type=') && !line.includes('crashpad'))
    .map((line) => ({ pid: Number(line.trim().split(' ')[0]), dir: line.split('--user-data-dir=')[1].split(' ')[0].slice(browserDir.length + 1), piped: line.includes('--remote-debugging-pipe') }))
}

const site = createHttpServer((request, response) => {
  const name = /^\/set\/(\w+)$/.exec(request.url)?.[1]
  if (name) response.setHeader('set-cookie', `${name}=v; Max-Age=86400; Path=/`)
  response.setHeader('content-type', 'text/html')
  response.end(`<title>cookies: ${request.headers.cookie ?? ''}</title>`)
}).listen(0, '127.0.0.1')
await once(site, 'listening')
const siteUrl = `http://127.0.0.1:${site.address().port}`

const port = await freePort()
const api = `http://127.0.0.1:${port}`
const config = join(data, 'config.toml')
await writeFile(config, '[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n')
const env = { ...process.env, SILLAGE_PORT: String(port), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(data, 'data'), SILLAGE_WEB_ROOT: join(data, 'web') }
// A scratch server must not pass for an installation's.
for (const name of ['SILLAGE_INSTALL_DIR', 'SILLAGE_UPDATE_CHANNEL', 'SILLAGE_BROWSER_EXECUTABLE']) delete env[name]
if (process.env.SILLAGE_CHECK_ENGINE) env.SILLAGE_BROWSER_EXECUTABLE = process.env.SILLAGE_CHECK_ENGINE

async function startServer() {
  const server = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], { cwd: serverDir, env, stdio: ['ignore', 'pipe', 'pipe'] })
  processes.push(server)
  server.output = ''
  for (const stream of [server.stdout, server.stderr]) stream.on('data', (chunk) => { server.output += chunk })
  await until('the server to start', async () => {
    if (server.exitCode !== null) throw new Error(server.output)
    return fetch(`${api}/api/health`).then((response) => response.ok, () => false)
  }, 60)
  return server
}

async function stopServer(server, signal) {
  const exited = once(server, 'exit')
  server.kill(signal)
  const [code] = await exited
  return code
}

/** Playwright MCP over stdio, as a CLI launches it: one tool call, and what the agent reads. */
async function askAgent(endpoint, tool, args) {
  const cli = join(browserDir, 'mcp', 'node_modules', '@playwright', 'mcp', 'cli.js')
  const child = spawn(process.execPath, [cli, '--cdp-endpoint', endpoint, '--output-dir', join(data, 'mcp-output')], { stdio: ['pipe', 'pipe', 'ignore'] })
  processes.push(child)
  let buffer = ''
  const replies = new Map()
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      const message = JSON.parse(line)
      replies.get(message.id)?.(message.result)
    }
  })
  let id = 0
  const rpc = (method, params) => new Promise((resolve) => {
    replies.set(++id, resolve)
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '0' } })
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
  const result = await rpc('tools/call', { name: tool, arguments: args })
  child.kill()
  return { failed: result.isError === true, text: result.content.map((part) => part.text ?? '').join('\n') }
}

try {
  let server = await startServer()
  const seed = spawn(process.execPath, ['--import', 'tsx', 'src/cli/demo-seed.ts'], { cwd: serverDir, env, stdio: 'ignore' })
  assert.equal((await once(seed, 'exit'))[0], 0)
  const login = await fetch(`${api}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'alex', password: 'sillage-demo' }) })
  const cookie = login.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
  const call = async (method, path, body) => {
    const response = await fetch(`${api}${path}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return response.status === 204 ? null : response.json()
  }
  await call('POST', '/api/browser/install', {})
  const { engine } = await until('the browser tools', async () => {
    const status = await call('GET', '/api/browser/status')
    if (status.error) throw new Error(status.error)
    return status.ready && !status.installing ? status : null
  }, 300)
  console.log(`engine ${engine.version} (${engine.source}), update: ${engine.update}`)

  const profile = await call('POST', '/api/browser-profiles', { name: 'Perso', description: '', homeUrl: siteUrl })
  const profileDir = join(browserDir, 'persistent', profile.id)
  const db = new Database(join(data, 'data', 'sillage.db'))
  const conversationId = db.prepare("SELECT c.id FROM conversations c JOIN users u ON u.id = c.user_id WHERE u.username = 'alex' AND c.project_id IS NOT NULL LIMIT 1").get().id

  /** A live view, as the profile's screen or a conversation's panel opens it. */
  const watch = async (path) => {
    const view = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers: { cookie } })
    view.errors = []
    view.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data))
      if (message.t === 'state') view.state = message
      if (message.t === 'error') view.errors.push(message)
    })
    await once(view, 'open')
    return view
  }
  const openProfile = async () => {
    const view = await watch(`/api/browser-profiles/${profile.id}/live`)
    await until('the profile to open', () => view.errors.length > 0 || view.state?.browser)
    assert.deepEqual(view.errors, [])
    return view
  }
  const openConversation = async () => {
    const view = await watch(`/api/conversations/${conversationId}/browser/live`)
    view.send(JSON.stringify({ t: 'open' }))
    await until('the conversation\'s browser to open', () => view.state?.browser)
    return view
  }
  const titled = (view, text) => until(`a page titled with ${text}`, async () => {
    const tabs = (await call('GET', '/api/browsers')).browsers.find((browser) => browser.profile?.id === profile.id)?.tabs ?? []
    return tabs.some((tab) => tab.title.includes(text))
  })
  const signIn = async (view, name) => {
    view.send(JSON.stringify({ t: 'navigate', url: `${siteUrl}/set/${name}` }))
    await until('the sign-in page', async () => view.state?.browser?.tabs.some((tab) => tab.url.endsWith(`/set/${name}`)))
    view.send(JSON.stringify({ t: 'navigate', url: siteUrl }))
    await titled(view, `${name}=v`)
  }
  const stillSignedIn = async (view, ...names) => {
    view.send(JSON.stringify({ t: 'navigate', url: `${siteUrl}/?${Math.random()}` }))
    for (const name of names) await titled(view, `${name}=v`)
  }

  // Killed outright, with two browsers open and a cookie set the moment before.
  let view = await openProfile()
  await openConversation()
  assert.deepEqual(browsers().map((entry) => [entry.dir.split('/')[0], entry.piped]).sort(), [['persistent', true], ['profiles', true]])
  await signIn(view, 'first')
  await stopServer(server, 'SIGKILL')
  const killed = Date.now()
  await until('the browsers to quit by themselves', () => browsers().length === 0)
  console.log(`daemon killed: its browsers quit by themselves in ${Date.now() - killed} ms`)
  server = await startServer()
  view = await openProfile()
  await stillSignedIn(view, 'first')
  assert.equal(existsSync(join(browserDir, 'profiles', conversationId)), false, 'the conversation\'s throwaway directory is gone')

  // Left running all the same, as by the versions before the pipe: closed when the daemon starts.
  await stopServer(server, 'SIGKILL')
  await until('the browser to quit', () => browsers().length === 0)
  await rm(join(profileDir, 'DevToolsActivePort'), { force: true })
  const orphan = spawn(engine.path, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`, '--password-store=basic', '--use-mock-keychain', 'about:blank'], { stdio: 'ignore', detached: true })
  processes.push(orphan)
  await until('the orphan', () => existsSync(join(profileDir, 'DevToolsActivePort')))
  server = await startServer()
  view = await openProfile()
  assert.match(server.output, RECLAIMED)
  assert.deepEqual(browsers().map((entry) => entry.piped), [true], 'one browser on the directory, the daemon\'s')
  await stillSignedIn(view, 'first')
  console.log('an orphan on the profile was closed, its sign-ins kept')

  // Asked to stop, as by an update: nothing stays, and the last cookie neither goes.
  await openConversation()
  await signIn(view, 'second')
  const asked = Date.now()
  await stopServer(server, 'SIGTERM')
  assert.deepEqual(browsers(), [])
  console.log(`daemon stopped with two browsers open in ${Date.now() - asked} ms`)

  // One that hangs is not waited for past the 12 s the daemon gives itself, which it would end by
  // exiting 1. Nor is it killed, as it may only be slow to write its cookies: the next one does.
  server = await startServer()
  view = await openProfile()
  process.kill(browsers()[0].pid, 'SIGSTOP')
  const hung = Date.now()
  assert.equal(await stopServer(server, 'SIGTERM'), 0, server.output.slice(-1500))
  console.log(`daemon stopped with a browser that hangs in ${Date.now() - hung} ms`)
  server = await startServer()
  view = await openProfile()
  assert.match(server.output, RECLAIMED)
  assert.equal(browsers().length, 1)
  await stillSignedIn(view, 'first', 'second')
  console.log('the next one closed it, its sign-ins kept')
  await stopServer(server, 'SIGTERM')
  assert.deepEqual(browsers(), [])

  // A container recreated under another name, or a Mac whose name follows its network.
  await rm(join(profileDir, 'SingletonLock'), { force: true })
  await symlink('a-former-name-12345', join(profileDir, 'SingletonLock'))
  server = await startServer()
  view = await openProfile()
  await stillSignedIn(view, 'first', 'second')
  console.log('a lock of another host did not keep the profile closed')

  // Last used with a newer browser: not opened, which could erase its cookies.
  view.close()
  await call('DELETE', `/api/browser-profiles/${profile.id}/browser`)
  const lastVersion = await readFile(join(profileDir, 'Last Version'), 'utf8')
  await writeFile(join(profileDir, 'Last Version'), '999.0.0.0')
  view = await watch(`/api/browser-profiles/${profile.id}/live`)
  await until('the refusal', () => view.errors.length > 0)
  assert.equal(view.errors[0].code, 'engine_outdated')
  view.close()
  assert.deepEqual(browsers(), [])

  // Nobody watching: its agent reads the whole reason, and its owner is told, once.
  db.prepare('INSERT INTO conversation_browser_profiles (conversation_id, profile_id, created_at) VALUES (?, ?, ?)').run(conversationId, profile.id, Date.now())
  db.close()
  const key = Buffer.from((await readFile(join(browserDir, 'key'), 'utf8')).trim(), 'hex')
  const endpoint = `ws://127.0.0.1:${port}/api/browser-cdp/${conversationId}?token=${createHmac('sha256', key).update(conversationId).digest('hex')}`
  const reply = await askAgent(endpoint, 'browser_tabs', { action: 'list' })
  console.log(`the agent reads: ${reply.text.replaceAll('\n', ' ').slice(0, 330)}`)
  assert.ok(reply.failed)
  assert.match(reply.text, /last opened with Chromium 999, and the most recent browser of this server is Chromium \d+: .* An administrator /)
  await askAgent(endpoint, 'browser_tabs', { action: 'list' })
  const notices = async () => (await call('GET', '/api/notifications')).notifications.filter((entry) => entry.data?.state === 'unopened')
  const [notice, ...more] = await until('the notification', async () => { const found = await notices(); return found.length > 0 ? found : null })
  assert.deepEqual(more, [])
  assert.deepEqual([notice.data.profileName, notice.data.domain, notice.data.reason, notice.resolvedAt ?? null], ['Perso', null, 'engine_outdated', null])

  await writeFile(join(profileDir, 'Last Version'), lastVersion)
  const opened = await askAgent(endpoint, 'browser_navigate', { url: siteUrl })
  assert.ok(!opened.failed && /first=v/.test(opened.text), opened.text)
  const after = (await notices())[0]
  assert.ok(!after || after.resolvedAt, 'settled once it opens')
  console.log('browser orphans check passed')
} finally {
  for (const child of processes) child.kill('SIGKILL')
  site.close()
  await delay(1000)
  for (const { pid } of browsers()) process.kill(pid, 'SIGKILL')
  // An engine of the machine's Playwright cache was marked as used by this instance.
  const links = join(process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright'), '.links')
  await rm(join(links, createHash('sha1').update(join(browserDir, 'engine-in-use')).digest('hex')), { force: true })
  await rm(data, { recursive: true, force: true, maxRetries: 3 })
}
