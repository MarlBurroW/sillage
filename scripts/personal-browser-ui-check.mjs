import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Real disposable API and Vite, with a simulated extension transport. Actual chrome.debugger and
// Playwright interaction are covered by browser-extension-check.mjs, not by this UI check.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const scratch = await mkdtemp('/var/tmp/sillage-personal-browser-ui-')
const shots = process.env.SILLAGE_CHECK_SHOTS ?? '/var/tmp/sillage-personal-browser-ui-shots'
const processes = []
const sockets = []
let browser
let page

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  await new Promise(resolve => server.close(resolve))
  return port
}
function run(args, cwd, env) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: 'pipe' })
  child.diagnostics = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { child.diagnostics = (child.diagnostics + chunk).slice(-10000) })
  processes.push(child)
  return child
}
async function ready(url, child) {
  for (let i = 0; i < 300; i++) {
    if (child.exitCode !== null) throw new Error(child.diagnostics)
    if (await fetch(url).then(response => response.ok).catch(() => false)) return
    await delay(100)
  }
  throw new Error(`Server did not start: ${child.diagnostics}`)
}
try {
  await mkdir(shots, { recursive: true })
  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(scratch, 'config.toml')
  await writeFile(config, '[agents.codex]\nenabled = false\n[agents.opencode]\nenabled = false\n[agents.grok]\nenabled = false\n[agents.antigravity]\nenabled = false\n[agents.copilot]\nenabled = false\n')
  const data = join(scratch, 'data')
  const env = { ...process.env, NODE_ENV: 'development', SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: data, SILLAGE_WEB_ROOT: join(scratch, 'web') }
  delete env.SILLAGE_PROFILE
  delete env.SILLAGE_HANDSHAKE_FD
  // Optional reuse of an already-installed MCP; never install packages or launch an agent here.
  if (process.env.SILLAGE_CHECK_MCP_PREFIX) {
    await mkdir(join(data, 'browser'), { recursive: true })
    await symlink(process.env.SILLAGE_CHECK_MCP_PREFIX, join(data, 'browser', 'mcp'))
  }
  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  const api = `http://127.0.0.1:${apiPort}`
  await Promise.all([ready(`${api}/api/health`, server), ready(base, vite)])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  assert.equal((await once(seed, 'exit'))[0], 0, seed.diagnostics)

  browser = await chromium.launch({ chromiumSandbox: true })
  const admin = await browser.newContext()
  assert.ok((await admin.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
  assert.ok((await admin.request.patch(`${base}/api/me/settings`, { data: { onboarding: { pending: false } } })).ok())
  const errors = []
  for (const [locale, width, height] of [['fr', 1440, 1000], ['en', 390, 844]]) {
    const fr = locale === 'fr'
    const context = await browser.newContext({ viewport: { width, height }, locale, serviceWorkers: 'block' })
    await context.addInitScript(locale => localStorage.setItem('sillage.locale', locale), locale)
    assert.ok((await context.request.post(base + '/api/auth/login', { data: {username:'alex', password:'sillage-demo'} })).ok())
    page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(base + '/settings/navigateurs')
    const add = fr ? 'Ajouter un navigateur' : 'Add a browser'
    await page.getByRole('link', {name: add, exact:true}).click()
    await page.getByRole('button', {name: fr ? 'Connecter une autre machine' : 'Connect another machine'}).click()
    const link = await page.getByRole('link', {name: fr ? 'Ouvrir dans mon navigateur' : 'Open in my browser'}).getAttribute('href')
    const url = new URL(link)
    assert.equal(url.pathname, '/browser-enrollment')
    assert.equal(url.search, '')
    assert.ok(url.hash.startsWith('#code='))
    // An external Chrome has no Electron cookies. The enrollment page must preserve the fragment.
    const guest = await browser.newContext({locale})
    const landing = await guest.newPage()
    await landing.goto(link)
    await landing.getByText(fr ? 'Ouvre l’extension Sillage pour terminer la connexion de ce navigateur.' : 'Open the Sillage extension to finish connecting this browser.').waitFor()
    assert.equal(landing.url(), link)
    const registered = await guest.request.post(base + '/api/browser-extension/devices/redeem', {data: {code: new URLSearchParams(url.hash.slice(1)).get('code'), name:'Chrome Studio'}})
    assert.equal(registered.status(), 200)
    await guest.close()
    await page.goto(base + '/settings/navigateurs')
    await page.getByText('Chrome Studio', {exact:true}).waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({path:join(shots,'devices-'+locale+'.png')})
    await page.getByRole('button', {name: fr ? 'Déconnecter Chrome Studio ?' : 'Disconnect Chrome Studio?'}).click()
    await page.getByRole('dialog').getByRole('button', {name:fr ? 'Déconnecter mon navigateur' : 'Disconnect my browser'}).click()
    await page.getByText(fr ? 'Aucun navigateur enregistré.' : 'No browsers registered.').waitFor()
    await context.close()
  }
  assert.deepEqual(errors, [])
  console.log('Verified browser settings, enrollment without account cookies and revocation on desktop and phone.')
} catch (error) {
  await page?.screenshot({ path: join(shots, 'failure.png'), fullPage: true }).catch(() => {})
  throw error
} finally {
  for (const socket of sockets) socket.close()
  await browser?.close()
  for (const child of processes.reverse()) child.kill('SIGTERM')
  await delay(300)
  await rm(scratch, { recursive: true, force: true, maxRetries: 5 })
}
