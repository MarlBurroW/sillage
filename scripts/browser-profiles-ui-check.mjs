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
import { chromium } from 'playwright'

// Browser profiles interface (card #215) on a temporary demo instance: the Profiles tab of
// Settings › Browser (create, list), the profile screen (live view in control: typing reaches the
// page), the project page tab, and the Browsers tab of Services, on a large screen in French and a
// phone in English.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
const data = await mkdtemp(join(tmpdir(), 'sillage-browser-profiles-ui-check-'))
const shots = process.env.SILLAGE_CHECK_SHOTS ?? '/var/tmp/sillage-browser-profiles-ui-check'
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

// A sign-in form whose title echoes what is typed, so the check can read it from the list API.
const site = createHttpServer((request, response) => {
  response.setHeader('content-type', 'text/html')
  response.end(`<title>login</title><body style="font:20px system-ui;padding:40px"><h1>Example sign-in</h1>
    <input id="user" placeholder="Email" autofocus style="font-size:20px;padding:8px;width:320px" oninput="document.title = 'typed:' + this.value"></body>`)
}).listen(0, '127.0.0.1')
await once(site, 'listening')
const siteUrl = `http://127.0.0.1:${site.address().port}/`

try {
  const apiPort = await freePort()
  const webPort = await freePort()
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
  run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  const api = `http://127.0.0.1:${apiPort}`
  await Promise.all([ready(`${api}/api/health`, processes[0]), ready(base, vite)])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  const [seedCode] = await once(seed, 'exit')
  assert.equal(seedCode, 0, seed.diagnostics)
  await mkdir(shots, { recursive: true })

  const login = await fetch(`${api}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'alex', password: 'sillage-demo' }) })
  const cookie = login.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
  const call = async (method, path, body) => {
    const response = await fetch(`${api}${path}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return response.status === 204 ? null : response.json()
  }
  let status = await call('POST', '/api/browser/install')
  for (let i = 0; i < 600 && status.installing; i++) {
    await delay(500)
    status = await call('GET', '/api/browser/status')
  }
  assert.ok(status.ready, JSON.stringify(status))
  const db = new Database(join(data, 'data', 'sillage.db'), { readonly: true })
  const project = db.prepare("SELECT p.id FROM projects p JOIN users u ON u.id = p.owner_id WHERE u.username = 'alex' ORDER BY p.created_at LIMIT 1").get()
  db.close()

  const ui = await chromium.launch()
  const errors = []
  try {
    for (const [name, viewport, mobile, locale] of [['desktop', { width: 1440, height: 900 }, false, 'fr-FR'], ['phone', { width: 390, height: 844 }, true, 'en-US']]) {
      const context = await ui.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale, colorScheme: 'dark', deviceScaleFactor: 2, serviceWorkers: 'block' })
      assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
      const page = await context.newPage()
      page.on('pageerror', (error) => errors.push(`${name}: ${error.message}`))

      // Settings › Browser › Profiles: empty, then one profile created through its window.
      await page.goto(`${base}/settings/navigateur?tab=profils`)
      await page.locator('[data-browser-profile-list]').waitFor()
      await page.screenshot({ path: join(shots, `${name}-settings-empty.png`) })
      await page.locator('[data-browser-profile-add]').first().click()
      await page.locator('[data-browser-profile-name]').fill(name === 'desktop' ? 'Perso' : 'Work')
      await page.getByRole('dialog').locator('input').nth(1).fill(name === 'desktop' ? 'GitHub et LinkedIn' : 'Work GitHub')
      await page.screenshot({ path: join(shots, `${name}-create-dialog.png`) })
      await page.getByRole('dialog').locator('button[type=submit]').click()
      await page.locator('[data-browser-profile-open]').first().waitFor()
      await page.screenshot({ path: join(shots, `${name}-settings-list.png`) })

      // The profile screen starts the browser, in control: typing reaches the page.
      const profileName = name === 'desktop' ? 'Perso' : 'Work'
      await page.locator('li', { hasText: profileName }).locator('[data-browser-profile-open]').click()
      await page.locator('[data-browser-profile-page]').waitFor()
      await page.locator('[data-browser-view] img').waitFor({ timeout: 60000 })
      const address = page.getByRole('textbox', { name: /adresse|address/i })
      await address.fill(siteUrl)
      await address.press('Enter')
      const profileId = page.url().split('/').at(-1)
      const titles = async () => ((await call('GET', '/api/browsers')).browsers.find((browser) => browser.profile?.id === profileId)?.tabs ?? []).map((tab) => tab.title)
      for (let i = 0; i < 100 && !(await titles()).includes('login'); i++) await delay(100)
      assert.ok((await titles()).includes('login'), 'the site loaded in the profile browser')
      await delay(800)
      const view = page.locator('[data-browser-view]')
      await view.focus()
      await page.keyboard.type('alex', { delay: 30 })
      for (let i = 0; i < 50 && !(await titles()).includes('typed:alex'); i++) await delay(100)
      assert.ok((await titles()).includes('typed:alex'), `typing reached the page: ${await titles()}`)
      await delay(500)
      await page.screenshot({ path: join(shots, `${name}-profile-screen.png`) })

      // Services lists the profile's browser.
      await page.goto(`${base}/services`)
      await page.getByRole('tab', { name: /navigateurs|browsers/i }).click()
      await page.getByText(name === 'desktop' ? 'Profil Perso' : 'Profile Work').first().waitFor()
      await page.screenshot({ path: join(shots, `${name}-services.png`) })

      // The project page has its own tab, recalling personal profiles.
      await page.goto(`${base}/p/${project.id}?section=browsers`)
      await page.locator('[data-browser-profile-add]').waitFor()
      await page.screenshot({ path: join(shots, `${name}-project.png`) })
      await context.close()
    }
  } finally {
    await ui.close()
  }
  assert.deepEqual(errors, [])
  console.log(`browser profiles UI check passed; captures in ${shots}`)
} finally {
  for (const child of processes) child.kill()
  site.close()
  await delay(500)
  await rm(data, { recursive: true, force: true, maxRetries: 3 })
}
