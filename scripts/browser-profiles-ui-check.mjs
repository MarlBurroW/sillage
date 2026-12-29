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

// Browser profiles interface (cards #215, #216) on a temporary demo instance: Settings › Sillage
// browsers (create with a home page, list), the profile screen (live view in control: typing
// reaches the page), its address bar suggestions, copying the page's selection to this device,
// the followed sites as a bookmarks bar, unfolded under the profile in the list and removed with a
// sign-out there, the project page tab, and the Browsers tab of Services, on a large screen in
// French and a phone in English. On the phone, the page is laid out at the screen's width, a tap in
// a field opens the keyboard field whose typing reaches the page, and a finger drag scrolls it.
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

// A sign-in form whose title reports the layout width, what is typed and the scroll, so the check
// can read them from the list API. The field spans the top; the page is tall enough to scroll.
// Once true, the site drops its session cookie at the next visit: the profile is signed out.
let signOut = false
const site = createHttpServer((request, response) => {
  // Signing in sets a session cookie, as a real site's would: anonymous visitors never get it, so
  // the followed site shows signed in with an expiry.
  if (signOut) response.setHeader('set-cookie', 'session_id=; Max-Age=0; Path=/')
  if (request.url === '/login') {
    response.writeHead(302, { 'set-cookie': 'session_id=demo; Max-Age=1209600; Path=/; HttpOnly', location: '/' }).end()
    return
  }
  response.setHeader('content-type', 'text/html')
  response.end(`<title>login</title><body style="font:20px system-ui;margin:0">
    <input id="user" placeholder="Email" style="position:fixed;top:0;left:0;right:0;height:80px;font-size:20px;padding:8px;box-sizing:border-box" oninput="document.title = 'typed:' + this.value">
    <div style="height:4000px;padding:120px 20px;background:linear-gradient(#fff,#88c)"><h1>Example sign-in</h1></div>
    <script>document.title = 'w:' + innerWidth; addEventListener('resize', () => { document.title = 'w:' + innerWidth }); addEventListener('scroll', () => { document.title = 'scrolled:' + Math.round(scrollY) })</script></body>`)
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
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base })
      assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
      const page = await context.newPage()
      page.on('pageerror', (error) => errors.push(`${name}: ${error.message}`))

      // Settings › Sillage browsers: empty, then one profile created through its window, opening on
      // the test site rather than Google. The old address of the list still leads there.
      await page.goto(`${base}/settings/navigateur?tab=profils`)
      await page.waitForURL(/\/settings\/navigateurs-sillage/)
      await page.locator('[data-browser-profile-add]').first().waitFor()
      await page.screenshot({ path: join(shots, `${name}-settings-empty.png`) })
      await page.locator('[data-browser-profile-add]').first().click()
      await page.locator('[data-browser-profile-name]').fill(name === 'desktop' ? 'Perso' : 'Work')
      await page.getByRole('dialog').locator('input').nth(1).fill(name === 'desktop' ? 'GitHub et LinkedIn' : 'Work GitHub')
      await page.locator('[data-browser-profile-home]').fill(siteUrl)
      await page.screenshot({ path: join(shots, `${name}-create-dialog.png`) })
      await page.getByRole('dialog').locator('button[type=submit]').click()
      await page.locator('[data-browser-profile-open]').first().waitFor()
      await page.screenshot({ path: join(shots, `${name}-settings-list.png`) })

      // The profile screen starts the browser, in control: typing reaches the page.
      const profileName = name === 'desktop' ? 'Perso' : 'Work'
      await page.locator('li', { hasText: profileName }).locator('[data-browser-profile-open]').click()
      await page.locator('[data-browser-profile-page]').waitFor()
      await page.locator('[data-browser-view] img').waitFor({ timeout: 60000 })
      const address = page.locator('[data-browser-address]')
      // Opened on its home page.
      await page.waitForFunction((url) => document.querySelector('[data-browser-address]')?.value === url, siteUrl, { timeout: 30000 })
      await address.fill(`${siteUrl}login`)
      await address.press('Enter')
      const profileId = page.url().split('/').at(-1)
      const titles = async () => ((await call('GET', '/api/browsers')).browsers.find((browser) => browser.profile?.id === profileId)?.tabs ?? []).map((tab) => tab.title)
      const waitTitle = async (what, test) => {
        for (let i = 0; i < 100; i++) {
          const found = (await titles()).find(test)
          if (found) return found
          await delay(100)
        }
        throw new Error(`${what}: ${await titles()}`)
      }
      const width = Number((await waitTitle('the site loaded', (title) => title.startsWith('w:'))).slice(2))
      await delay(800)
      if (mobile) {
        // Laid out at the screen's width rather than shrunk from 1280 pixels.
        const fitted = Number((await waitTitle('the page fitted to the phone', (title) => title.startsWith('w:') && Number(title.slice(2)) < 700)).slice(2))
        assert.ok(fitted > 300, `fitted width ${fitted}`)
        await delay(800)
        const box = await page.locator('[data-browser-view] img').boundingBox()
        // A tap in the field opens the keyboard field; what the keyboard types reaches the page.
        await page.touchscreen.tap(box.x + box.width / 2, box.y + 30)
        await page.waitForFunction(() => document.activeElement?.hasAttribute('data-browser-keyboard'), null, { timeout: 10000 })
        await page.keyboard.type('alex', { delay: 30 })
        await waitTitle('typing reached the page', (title) => title === 'typed:alex')
        await page.keyboard.press('Backspace')
        await waitTitle('a backspace reached the page', (title) => title === 'typed:ale')
        await page.screenshot({ path: join(shots, `${name}-profile-keyboard.png`) })
        // A finger drag scrolls the page.
        const touch = await context.newCDPSession(page)
        const x = box.x + box.width / 2
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: box.y + box.height - 60 }] })
        for (let step = 1; step <= 10; step++) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: box.y + box.height - 60 - step * 30 }] })
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        const scrolled = Number((await waitTitle('the drag scrolled the page', (title) => title.startsWith('scrolled:') && Number(title.slice(9)) > 100)).slice(9))
        console.log(`phone: page ${fitted} px wide, scrolled ${scrolled} px`)
      } else {
        // A profile's screen lays the page out at the size of the view, like a browser window.
        const fitted = Number((await waitTitle('the page fitted to the view', (title) => title.startsWith('w:') && Number(title.slice(2)) > 1000 && Number(title.slice(2)) !== 1280)).slice(2))
        console.log(`desktop: page ${fitted} px wide (was laid out at ${width} first)`)
        await delay(800)
        const box = await page.locator('[data-browser-view] img').boundingBox()
        await page.mouse.click(box.x + box.width / 2, box.y + 20)
        await delay(300)
        await page.keyboard.type('alex', { delay: 30 })
        await waitTitle('typing reached the page', (title) => title === 'typed:alex')
        // Copying takes the page's selection to this device's clipboard.
        // Upper case as Caps Lock types it: still the page's selection, never Sillage's.
        await page.keyboard.press('Control+A')
        await page.keyboard.press('Control+c')
        assert.equal(await page.evaluate(() => String(getSelection())), '', 'Sillage itself stays unselected')
        await page.waitForFunction(async () => (await navigator.clipboard.readText()) === 'alex', null, { timeout: 10000, polling: 250 })
      }
      await delay(500)
      await page.screenshot({ path: join(shots, `${name}-profile-screen.png`) })

      // Tabs side by side: a new one opens on the home page, shown, and closes back.
      const tabCount = () => page.locator('[data-browser-tab]').count()
      const before = await tabCount()
      await page.locator('[data-browser-new-tab]').click()
      await page.waitForFunction((count) => document.querySelectorAll('[data-browser-tab]').length === count + 1, before, { timeout: 15000 })
      await page.waitForFunction(() => document.querySelector('[data-browser-tab]:is([aria-selected="true"], [aria-current="true"])')?.textContent?.startsWith('w:'), null, { timeout: 15000 })
      await page.screenshot({ path: join(shots, `${name}-new-tab.png`) })
      await page.locator('[data-browser-tab]:is([aria-selected="true"], [aria-current="true"])').locator('xpath=..').locator('[data-browser-close-tab]').click()
      await page.waitForFunction((count) => document.querySelectorAll('[data-browser-tab]').length === count, before, { timeout: 15000 })

      // The address bar suggests the pages opened in the profile while typing.
      await address.click()
      await address.fill('127.0')
      await page.locator('[data-browser-suggestion]').first().waitFor({ timeout: 15000 })
      await page.screenshot({ path: join(shots, `${name}-suggestions.png`) })
      await address.press('Escape')
      await address.press('Escape')
      await page.locator('[data-browser-suggestions]').waitFor({ state: 'detached' })

      // Followed sites: follow this one, whose first check finds its session cookie.
      await page.getByRole('tab', { name: /sites suivis|followed sites/i }).click()
      await page.locator('[data-browser-sites]').waitFor()
      if (mobile) {
        await page.locator('[data-browser-site-add]').click()
        await page.locator('[data-browser-site-url]').fill(siteUrl)
        await page.getByRole('dialog').locator('button[type=submit]').click()
      } else {
        // Its session-like cookie makes it a detected site, followed in one click.
        await page.locator('[data-browser-site-follow]').first().waitFor({ timeout: 15000 })
        await page.screenshot({ path: join(shots, `${name}-detected.png`) })
        await page.locator('[data-browser-site-follow]').first().click()
      }
      await page.getByText(mobile ? 'Signed in' : 'Connecté', { exact: true }).waitFor({ timeout: 60000 })
      await page.screenshot({ path: join(shots, `${name}-sites.png`) })
      await page.locator('[data-browser-site-edit]').first().click()
      await page.getByText('session_id').first().waitFor({ timeout: 30000 })
      await page.screenshot({ path: join(shots, `${name}-site-settings.png`) })
      await page.keyboard.press('Escape')

      // Back in the browser, the followed site is a bookmark under the toolbar.
      await page.getByRole('tab', { name: /^navigateur$|^browser$/i }).click()
      await page.locator('[data-browser-bookmark]').first().waitFor({ timeout: 15000 })
      await page.locator('[data-browser-view] img').waitFor({ timeout: 30000 })
      await delay(600)
      await page.screenshot({ path: join(shots, `${name}-bookmarks.png`) })
      await page.getByRole('tab', { name: /sites suivis|followed sites/i }).click()
      await page.locator('[data-browser-sites]').waitFor()

      // The site signs the profile out: the check says so, and the owner is told in the app.
      signOut = true
      await page.locator('[data-browser-site-test]').first().click()
      await page.getByText(mobile ? 'Signed out' : 'Déconnecté', { exact: true }).waitFor({ timeout: 60000 })
      await page.getByText(mobile ? 'A site signed a profile out' : 'Un site a déconnecté un profil').first().waitFor({ timeout: 15000 })
      await page.screenshot({ path: join(shots, `${name}-site-signed-out.png`) })
      await page.goto(`${base}/notifications`)
      const row = page.locator('[data-notification-row="browserSite"]').first()
      await row.waitFor({ timeout: 15000 })
      assert.match(await row.innerText(), mobile ? /signed a profile out[\s\S]*127\.0\.0\.1/ : /déconnecté un profil[\s\S]*127\.0\.0\.1/)
      await page.screenshot({ path: join(shots, `${name}-notification-history.png`) })
      signOut = false

      // In the list, the profile's sites unfold under it; removing one there signs out of it.
      await page.goto(`${base}/settings/navigateurs-sillage`)
      await page.locator('li', { hasText: profileName }).locator('[data-browser-profile-sites-toggle]').click()
      await page.locator('[data-browser-profile-site]').first().waitFor()
      await page.screenshot({ path: join(shots, `${name}-settings-sites.png`) })
      await page.locator('[data-browser-profile-sites] [data-browser-site-remove]').first().click()
      assert.equal(await page.locator('[data-browser-site-sign-out]').isChecked(), true, 'signing out is the default')
      await page.screenshot({ path: join(shots, `${name}-remove-site.png`) })
      await page.getByRole('dialog').getByRole('button', { name: /déconnecter et retirer|sign out and remove/i }).click()
      await page.locator('[data-browser-profile-sites-toggle]').waitFor({ state: 'detached', timeout: 30000 })
      // The profile's window: its home page and the history behind the suggestions.
      if (mobile) await page.locator('li', { hasText: profileName }).locator('[data-browser-profile-edit]').click()
      else {
        await page.locator('li', { hasText: profileName }).locator('[data-browser-profile-menu]').click()
        await page.getByRole('menuitem', { name: 'Modifier', exact: false }).click()
      }
      await page.locator('[data-browser-profile-history-count]').filter({ hasText: /\d/ }).waitFor()
      await page.screenshot({ path: join(shots, `${name}-edit-profile.png`) })
      await page.keyboard.press('Escape')
      // On a phone, closing it gives back the step it took in the history: a page opened meanwhile would be given up.
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      await delay(300)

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
