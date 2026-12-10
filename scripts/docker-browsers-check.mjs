import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// The agents' browsers in the Docker image (card #254), as whoever runs it meets them. With Docker's
// own options, the image downloads a Chromium that finds its libraries but no sandbox, and the
// settings show what to add. With that added and the same volume, in a container of another name, a
// profile opens and keeps its sign-ins, even when the one before was killed. Then the options of the
// Helm chart, and those that look more open and are not on Ubuntu. Linux, with Docker.
//
// Run it after changing the Dockerfile, its base image or the version of Playwright MCP, whose
// Chromium may need other libraries. SILLAGE_CHECK_IMAGE names an image to check instead of building
// this tree's. Containers use the machine's network: the interface Docker would create for them
// tells every browser running here that the network changed, and their pages fail to load.
const root = fileURLToPath(new URL('../', import.meta.url))
const shots = process.env.SILLAGE_CHECK_SHOTS ?? '/var/tmp/sillage-docker-browsers-check'
const name = `sillage-browsers-check-${randomBytes(3).toString('hex')}`
const image = process.env.SILLAGE_CHECK_IMAGE ?? name
const DATA = '/home/node/.local/share/sillage'
/** Away from where an AppArmor profile of this machine, made for Sillage's own browsers, would find them. */
const ELSEWHERE = '/home/node/elsewhere'
const PROFILE = ['--security-opt', `seccomp=${join(root, 'deploy/sillage-seccomp.json')}`]
/** Ubuntu since 23.10, for everything inside its containers as well. */
const ubuntu = await readFile('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8').then((text) => text.trim() === '1', () => false)

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', maxBuffer: 64_000_000 }).trim()

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const { port } = socket.address()
  await new Promise((resolve) => socket.close(resolve))
  return port
}

async function until(what, check, seconds = 60) {
  for (const started = Date.now(); Date.now() - started < seconds * 1000; await delay(250)) {
    const value = await check()
    if (value) return value
  }
  throw new Error(`Timed out waiting for ${what}:\n${docker('logs', '--tail', '40', name)}`)
}

// Signs in whoever comes, and tells them apart from then on. In scripts the image has few fonts for.
let visits = []
const site = createHttpServer((request, response) => {
  if (request.url !== '/') return response.writeHead(404).end()
  visits.push(request.headers.cookie ?? '')
  response.setHeader('set-cookie', 'session=kept; Max-Age=86400; Path=/')
  response.setHeader('content-type', 'text/html; charset=utf-8')
  response.end(`<title>${request.headers.cookie ? 'Signed in' : 'Welcome'}</title><body style="font:22px sans-serif;margin:32px;line-height:1.7">
    <h1>${request.headers.cookie ? 'Signed in' : 'Welcome'}</h1><p>Été à Łódź · Καλημέρα · Привет · שלום · مرحبا</p><p>こんにちは · 你好 · 안녕하세요 · สวัสดี · नमस्ते</p><p style="font-size:32px">🎉 🚀 ✅ 👩‍💻</p></body>`)
}).listen(0, '127.0.0.1')
await once(site, 'listening')
const siteUrl = `http://127.0.0.1:${site.address().port}/`

const port = await freePort()
const base = `http://127.0.0.1:${port}`
const environment = { SILLAGE_HOST: '127.0.0.1', SILLAGE_PORT: port, SILLAGE_PREVIEW_PORT: await freePort() }
let containers = 0
/** A container of the image on the check's volume, under a name of its own as each new container gets. */
async function start(options = [], data = DATA) {
  docker('run', '--detach', '--name', name, '--network', 'host', '--hostname', `${name}-${++containers}`, '--volume', `${name}:${data}`,
    ...Object.entries({ ...environment, SILLAGE_DATA_DIR: data }).flatMap(([key, value]) => ['--env', `${key}=${value}`]), ...options, image)
  await until('the server', () => fetch(`${base}/api/health`).then((response) => response.ok, () => false))
}
/** As `docker compose up` does with the container it replaces, or as a machine that loses its power. */
function end(how = 'stop') {
  docker(how, name)
  docker('rm', name)
}

let cookie = ''
async function call(method, path, body) {
  const response = await fetch(`${base}${path}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const result = response.status === 204 ? null : await response.json()
  assert.ok(response.ok, `${method} ${path}: ${JSON.stringify(result)}`)
  if (!cookie) cookie = response.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
  return result
}
/** The engine, after what the settings' Install and Check again buttons ask for. */
async function engine() {
  await call('POST', '/api/browser/install', {})
  const status = await until('the engine', async () => {
    const current = await call('GET', '/api/browser/status')
    return !current.installing && current
  }, 600)
  assert.equal(status.error, null)
  return status.engine
}
/** Runs with these options: what the engine says of them. */
async function tried(options, data) {
  await start(options, data)
  const { problem } = await engine()
  end()
  return problem
}

const ui = await chromium.launch()
try {
  if (image === name) execFileSync('docker', ['build', '--network', 'host', '--tag', image, root], { stdio: ['ignore', 'ignore', 'inherit'] })
  await mkdir(shots, { recursive: true })
  docker('volume', 'create', name)

  await start()
  await call('POST', '/api/auth/setup', { username: 'alex', displayName: 'Alex', password: randomBytes(12).toString('hex') })
  // The first-run tour would cover the page: taken as ended.
  await call('PATCH', '/api/me/settings', { onboarding: { pending: false } })
  await call('PATCH', '/api/settings', { agentTools: { browser: true } })
  const refused = await engine()
  assert.deepEqual([refused.source, refused.problem?.code, refused.problem?.allowWith], ['sillage', 'no_sandbox', 'docker'], JSON.stringify(refused))
  console.log(`Chromium ${refused.version} downloaded; refused its sandbox with Docker's default options`)

  const context = await ui.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US', serviceWorkers: 'block' })
  await context.addCookies(cookie.split('; ').map((pair) => ({ name: pair.split('=')[0], value: pair.slice(pair.indexOf('=') + 1), url: base })))
  const page = await context.newPage()
  await page.goto(`${base}/settings/outils-agents`)
  await page.locator('[data-browser-sandbox="docker"]').click()
  await page.getByRole('dialog').getByText('seccomp=./sillage-seccomp.json').waitFor()
  await page.screenshot({ path: join(shots, 'settings.png'), animations: 'disabled' })
  end()

  // What it says to add, and the engine downloaded before.
  await start(PROFILE)
  const allowed = await engine()
  assert.deepEqual([allowed.path, allowed.problem], [refused.path, null])
  const profile = await call('POST', '/api/browser-profiles', { name: 'Work', description: '', homeUrl: siteUrl })
  const open = async (label) => {
    visits = []
    await page.goto(`${base}/browser-profiles/${profile.id}`)
    await page.locator('[data-browser-view] img').waitFor({ timeout: 60_000 })
    await until('the site to be visited', () => visits.length > 0)
    await delay(1500)
    await page.screenshot({ path: join(shots, `${label}.png`) })
    return visits[0]
  }
  assert.equal(await open('first-visit'), '')
  const commands = docker('exec', name, 'sh', '-c', 'cat /proc/[0-9]*/cmdline 2>/dev/null | tr "\\0" " "')
  assert.match(commands, /--type=renderer/)
  assert.doesNotMatch(commands, /--no-sandbox|--disable-setuid-sandbox/)
  const stopping = Date.now()
  end()
  const took = Date.now() - stopping
  assert.ok(took < 10_000, `stopped in ${took} ms: Docker kills a container that takes 10 s, its browsers' last cookies with it`)
  await start(PROFILE)
  assert.equal(await open('signed-in'), 'session=kept')
  console.log(`The profile opened and kept its sign-in in a new container (the old one stopped in ${took} ms)`)

  // Killed, it leaves the lock of a browser of another machine, as its name changed too.
  await delay(31_000) // Chromium writes cookies every thirty seconds.
  end('kill')
  await start(PROFILE)
  assert.equal(await open('after-a-kill'), 'session=kept')
  console.log('And after that one was killed')
  await page.goto('about:blank')
  end()

  // The chart's containers: no capability, no new privilege. Then the profile where policies refuse
  // an unconfined one, under the same.
  const chart = ['--cap-drop', 'ALL', '--security-opt', 'no-new-privileges']
  assert.equal(await tried([...chart, '--security-opt', 'seccomp=unconfined']), null)
  assert.equal(await tried([...chart, ...PROFILE]), null)
  console.log('And with the options of the Helm chart')
  if (ubuntu) {
    const privileged = await tried(['--privileged'], ELSEWHERE)
    assert.deepEqual([privileged?.code, privileged?.allowWith], ['no_sandbox', null])
    assert.match(privileged.message, /by leaving the container Docker's own, which --privileged/)
    assert.equal(await tried(PROFILE, ELSEWHERE), null)
    console.log('--privileged refused by Ubuntu, and told apart')
  }
  console.log(`docker browsers check passed; captures in ${shots}`)
} finally {
  await ui.close()
  site.close()
  for (const args of [['rm', '--force', name], ['volume', 'rm', '--force', name], ...(image === name ? [['image', 'rm', image]] : [])]) spawnSync('docker', args)
}
