import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

// Browser profiles (card #215), end to end on a temporary demo instance with a real engine: open a
// profile's live view (which launches its browser), check the browser does not announce itself as
// headless, follow and close a sign-in popup, then close the browser and reopen it to check that
// cookies survived, session cookies included. Finally delete the profile and check its directory.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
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

async function until(what, check, tries = 150) {
  for (let i = 0; i < tries; i++) {
    const value = await check()
    if (value) return value
    await delay(100)
  }
  throw new Error(`Timed out waiting for ${what}`)
}

// The page under test reports what a site would see in its title, so the list API can read it.
const site = createHttpServer((request, response) => {
  const url = new URL(request.url, 'http://x')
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

  const created = await call('POST', '/api/browser-profiles', { name: 'Perso', description: 'test' })
  assert.equal(created.status, 201, JSON.stringify(created.body))
  const profile = created.body
  const dir = join(data, 'data', 'browser', 'persistent', profile.id)
  if (process.platform !== 'win32') assert.equal((await stat(dir)).mode & 0o777, 0o700, 'profile directory is owner-only')

  const profileBrowser = async () => (await call('GET', '/api/browsers')).body.browsers.find((browser) => browser.profile?.id === profile.id) ?? null
  const openLive = async () => {
    const live = new WebSocket(`ws://127.0.0.1:${apiPort}/api/browser-profiles/${profile.id}/live`, { headers: { cookie } })
    live.state = null
    live.frames = []
    live.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data))
      if (message.t === 'state') live.state = message
      if (message.t === 'frame') live.frames.push(message)
      if (message.t === 'error') console.error('live error', message)
    })
    await once(live, 'open')
    await until('the profile browser to start', () => live.state?.browser, 300)
    return live
  }
  const probe = async () => {
    const title = await until('the probe page', async () => (await profileBrowser())?.tabs.find((tab) => tab.title.startsWith('{'))?.title)
    return JSON.parse(title)
  }

  // Opening the live view starts the browser; a site sees a desktop Chrome.
  let live = await openLive()
  assert.equal((await call('GET', '/api/browser-profiles')).body.profiles[0].running, true)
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
  live.close()

  // Closing from the interface ends the browser; reopening finds the cookies.
  assert.equal((await call('DELETE', `/api/browser-profiles/${profile.id}/browser`)).status, 204)
  await until('the browser to close', async () => !(await profileBrowser()))
  assert.equal((await call('GET', '/api/browser-profiles')).body.profiles[0].running, false)
  live = await openLive()
  const restored = (await profileBrowser()).tabs
  console.log('tabs after restart', restored.map((tab) => tab.url))
  assert.ok(restored.every((tab) => tab.url === 'about:blank'), 'only a blank tab comes back')
  live.send(JSON.stringify({ t: 'navigate', url: siteUrl }))
  const second = await probe()
  console.log('after restart', second.cookies)
  assert.match(second.cookies, /sess=a/, 'session cookie kept across a restart')
  assert.match(second.cookies, /keep=b/, 'persistent cookie kept across a restart')
  await writeFile(join(shots, 'after-restart.jpg'), Buffer.from(live.frames.at(-1)?.data ?? '', 'base64'))
  live.close()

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
