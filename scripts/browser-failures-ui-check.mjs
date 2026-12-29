import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// What people see when a browser stops or does not open (card #253), from real failures on a
// temporary demo instance: a page that crashes, the profile's browser killed under their eyes,
// closed from elsewhere, kept shut because a newer one was last used on it, a directory the server
// may not write, an engine that stops at launch, the same in a conversation's panel and as cookies
// are exported, then a site visited with nobody watching, whose owner is told. An error is gone
// once what it was about is. Settings › Agent tools names the engine, its problem and its update;
// refused its sandbox, also what allows it on each kind of server (card #254), and tries it again.
// On a large screen in French and a phone in English. The engine is this repository's Chromium,
// behind a script that can be broken at will. Linux and macOS.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const Database = createRequire(join(serverDir, 'package.json'))('better-sqlite3')
const data = await mkdtemp(join(tmpdir(), 'sillage-browser-failures-ui-check-'))
const shots = process.env.SILLAGE_CHECK_SHOTS ?? '/var/tmp/sillage-browser-failures-ui-check'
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

const engine = join(data, 'chrome')
/** The engine: working, or stopping at launch with these words. */
async function setEngine(words = null) {
  const refusal = words ? `[ "$1" = --version ] || { echo '${words}' >&2; exit 1; }\n` : ''
  await writeFile(engine, `#!/bin/sh\n${refusal}exec '${chromium.executablePath()}' "$@"\n`)
  await chmod(engine, 0o755)
}
const LAST_WORDS = '[1:1:1210/120000.000000:FATAL:content/app/example.cc(42)] Example library is broken. Goodbye.'
const NO_SANDBOX = '[1:1:1210/120000.000000:FATAL:content/browser/zygote_host/zygote_host_impl_linux.cc:129] No usable sandbox!'

/** Crashes the page a browser of this check has open at an address, its other tabs going on. */
async function crashPage(dir, url) {
  const [port, path] = (await readFile(join(dir, 'DevToolsActivePort'), 'utf8')).split('\n')
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`)
  await once(socket, 'open')
  let last = 0
  const ask = (method, params, sessionId) => new Promise((resolve) => {
    const id = ++last
    socket.addEventListener('message', (event) => { const message = JSON.parse(String(event.data)); if (message.id === id) resolve(message.result) })
    socket.send(JSON.stringify({ id, method, params, sessionId }))
  })
  const { targetInfos } = await ask('Target.getTargets', {})
  const { sessionId } = await ask('Target.attachToTarget', { targetId: targetInfos.find((target) => target.url === url).targetId, flatten: true })
  // Never answered: nobody is left in there to.
  void ask('Page.crash', {}, sessionId)
  await delay(500)
  socket.close()
}

const site = createHttpServer((_request, response) => {
  response.setHeader('content-type', 'text/html')
  response.end('<title>Example</title><body style="font:20px system-ui;margin:40px"><h1>Example site</h1></body>')
}).listen(0, '127.0.0.1')
await once(site, 'listening')
const siteUrl = `http://127.0.0.1:${site.address().port}/`

try {
  await setEngine()
  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(data, 'config.toml')
  await writeFile(config, '[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n')
  // A scratch server must never take the production install for its own.
  const { SILLAGE_INSTALL_DIR: _installDir, SILLAGE_UPDATE_CHANNEL: _channel, ...inherited } = process.env
  const env = {
    ...inherited,
    SILLAGE_PORT: String(apiPort),
    SILLAGE_HOST: '127.0.0.1',
    SILLAGE_CONFIG: config,
    SILLAGE_DATA_DIR: join(data, 'data'),
    SILLAGE_WEB_ROOT: join(data, 'web'),
    // The only engine then: Sillage would open another one the machine has rather than fail.
    SILLAGE_BROWSER_EXECUTABLE: engine,
  }
  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  const api = `http://127.0.0.1:${apiPort}`
  await Promise.all([ready(`${api}/api/health`, server), ready(base, vite)])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  const [seedCode] = await once(seed, 'exit')
  assert.equal(seedCode, 0, seed.diagnostics)
  await mkdir(shots, { recursive: true })

  const login = await fetch(`${api}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'alex', password: 'sillage-demo' }) })
  const cookie = login.headers.getSetCookie().map((line) => line.split(';')[0]).join('; ')
  const call = async (method, path, body) => {
    const response = await fetch(`${api}${path}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    const result = response.status === 204 ? null : await response.json()
    assert.ok(response.ok, `${method} ${path}: ${JSON.stringify(result)}`)
    return result
  }
  await call('PATCH', '/api/settings', { agentTools: { browser: true } })
  let status = await call('POST', '/api/browser/install', {})
  for (let i = 0; i < 600 && status.installing; i++) {
    await delay(500)
    status = await call('GET', '/api/browser/status')
  }
  assert.ok(status.ready, JSON.stringify(status))
  assert.equal(status.engine.path, engine)
  const db = new Database(join(data, 'data', 'sillage.db'), { readonly: true })
  const idle = db.prepare("SELECT c.id, c.project_id AS projectId FROM conversations AS c JOIN users AS u ON u.id = c.user_id WHERE u.username = 'alex' AND c.project_id IS NOT NULL AND c.status = 'idle' AND c.schedule_id IS NULL AND c.archived_at IS NULL ORDER BY c.updated_at DESC LIMIT 1").get()
  db.close()

  const ui = await chromium.launch()
  const errors = []
  try {
    for (const [name, viewport, mobile, locale, theme] of [['desktop', { width: 1440, height: 900 }, false, 'fr-FR', 'light'], ['phone', { width: 390, height: 844 }, true, 'en-US', 'dark']]) {
      const french = locale === 'fr-FR'
      const context = await ui.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale, colorScheme: theme, deviceScaleFactor: 2, serviceWorkers: 'block' })
      assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
      const page = await context.newPage()
      page.on('pageerror', (error) => errors.push(`${name}: ${error.message}`))
      const shot = async (label) => {
        // Colours and tooltips fade over 150 ms.
        await page.waitForTimeout(300)
        await page.screenshot({ path: join(shots, `${name}-${label}.png`) })
      }
      const live = page.locator('[data-browser-view] img')
      const open = page.locator('[data-browser-open]')
      const error = (code) => page.locator(`[data-browser-error="${code}"]`)
      const says = async (code, text, detail) => {
        await error(code).waitFor({ timeout: 60000 })
        assert.match(await error(code).innerText(), text)
        // Whatever went wrong, the next try is a click away.
        await page.waitForFunction(() => document.querySelector('[data-browser-open]')?.matches(':not(:disabled):not([aria-busy="true"])'), null, { timeout: 10000 })
        if (detail) {
          const info = error(code).getByRole('button', { name: french ? 'Détails' : 'Details' })
          await (mobile ? info.tap() : info.hover())
          await page.getByText(detail).last().waitFor({ timeout: 5000 })
        } else {
          assert.equal(await error(code).getByRole('button').count(), 0, 'nothing more to say')
        }
      }

      const profile = await call('POST', '/api/browser-profiles', { name: french ? 'Perso' : 'Work', description: '', homeUrl: siteUrl })
      const profileDir = join(data, 'data', 'browser', 'persistent', profile.id)
      const pid = () => execFileSync('ps', ['-A', '-ww', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64_000_000 }).split('\n')
        .filter((line) => line.includes(`--user-data-dir=${profileDir}`) && !line.includes(' --type=') && !line.includes('crashpad'))
        .map((line) => Number(line.trim().split(' ')[0]))[0]

      // Its page crashes: said over the last picture, whatever is clicked there, until it loads again.
      const home = async () => {
        await live.waitFor({ timeout: 60000 })
        await page.waitForFunction((url) => document.querySelector('[data-browser-profile-page] input')?.value.includes(new URL(url).host), siteUrl, { timeout: 30000 })
      }
      await page.goto(`${base}/browser-profiles/${profile.id}`)
      await home()
      await crashPage(profileDir, siteUrl)
      await error('page_crashed').waitFor({ timeout: 15000 })
      assert.match(await error('page_crashed').innerText(), french ? /Cette page a planté/ : /This page crashed/)
      await (mobile ? live.tap() : live.click())
      await page.waitForTimeout(500)
      assert.equal(await page.locator('[data-browser-error]').count(), 1)
      await error('page_crashed').waitFor()
      await shot('page-crashed')
      await page.getByRole('button', { name: french ? 'Recharger' : 'Reload', exact: true }).first().click()
      await error('page_crashed').waitFor({ state: 'detached', timeout: 15000 })
      await shot('page-reloaded')

      // Its browser dies under their eyes: said, and opened again in a click.
      process.kill(pid(), 'SIGKILL')
      await says('browser_crashed', french ? /s'est arrêté tout seul/ : /stopped by itself/)
      await shot('crashed')
      await open.click()
      await home()
      assert.equal(await page.locator('[data-browser-error]').count(), 0)

      // Closed from elsewhere, as from Services: no error, not even its page's, and no endless
      // "starting" either.
      await crashPage(profileDir, siteUrl)
      await error('page_crashed').waitFor({ timeout: 15000 })
      await call('DELETE', `/api/browser-profiles/${profile.id}/browser`)
      await open.waitFor({ timeout: 15000 })
      assert.match(await page.locator('[data-browser-profile-page]').innerText(), french ? /Ce navigateur est fermé/ : /This browser is closed/)
      assert.equal(await page.locator('[data-browser-error]').count(), 0)
      await shot('closed')

      // Last used with a newer browser: kept shut, and why.
      const lastVersion = await readFile(join(profileDir, 'Last Version'), 'utf8')
      await writeFile(join(profileDir, 'Last Version'), '999.0.0.0')
      await open.click()
      await says('engine_outdated', french ? /pourrait effacer ses connexions/ : /could erase its sign-ins/, /Chromium 999/)
      await shot('outdated')
      await writeFile(join(profileDir, 'Last Version'), lastVersion)

      // A directory nobody may write, as on a full disk.
      await page.mouse.move(0, 0)
      await chmod(profileDir, 0o500)
      await open.click()
      await says('data_unwritable', french ? /disque est peut-être plein/ : /disk may be full/, /EACCES/)
      await shot('unwritable')
      await chmod(profileDir, 0o700)

      // An engine that stops at launch, with its own words behind the icon.
      await page.mouse.move(0, 0)
      await setEngine(LAST_WORDS)
      await open.click()
      await says('engine_exited', french ? /s'est arrêté au démarrage/ : /stopped as it started/, /Example library is broken\. Goodbye\./)
      await shot('engine-exited')

      // The same in a conversation's panel, where its agent or a person opens the browser.
      await page.goto(`${base}/p/${idle.projectId}/c/${idle.id}`)
      await page.getByRole('button', { name: french ? /^(Ouvrir|Fermer) le panneau$/ : /^(Open|Close) (the )?panel$/ }).first().waitFor({ timeout: 30000 })
      const toggle = page.getByRole('button', { name: french ? 'Ouvrir le panneau' : /^Open (the )?panel$/ }).first()
      if (await toggle.isVisible()) await toggle.click()
      await page.getByRole('button', { name: french ? /^Navigateur/ : /^Browser/ }).first().click()
      await open.click()
      await says('engine_exited', french ? /s'est arrêté au démarrage/ : /stopped as it started/, /Example library is broken/)
      await shot('panel-engine-exited')
      // Nor does the profile they choose there, which its view learns of by connecting again.
      await page.mouse.move(0, 0)
      await page.getByRole('combobox', { name: french ? 'Profil' : 'Profile', exact: true }).click()
      await page.getByRole('option', { name: profile.name }).click()
      await open.click()
      await error('engine_exited').waitFor({ state: 'detached' })
      await says('engine_exited', french ? /s'est arrêté au démarrage/ : /stopped as it started/, /Example library is broken/)
      await shot('panel-profile-engine-exited')
      await page.mouse.move(0, 0)
      await open.click()
      await error('engine_exited').waitFor({ state: 'detached' })
      await says('engine_exited', french ? /s'est arrêté au démarrage/ : /stopped as it started/, /Example library is broken/)
      // Back in a browser of its own, from elsewhere: the other's failure is no longer news.
      await call('PUT', `/api/conversations/${idle.id}/browser/profile`, { profileId: null })
      await error('engine_exited').waitFor({ state: 'detached', timeout: 15000 })

      // Cookies come from the profile's browser: an export that failed took the interface away.
      await page.goto(`${base}/browser-profiles/${profile.id}?tab=sites`)
      const exporting = page.locator('[data-browser-cookies-export]')
      await exporting.click()
      await error('engine_exited').waitFor({ timeout: 30000 })
      assert.match(page.url(), new RegExp(`/browser-profiles/${profile.id}\\?tab=sites$`))
      await shot('export-engine-exited')

      // Who can fix it finds the engine's version and the same problem, with an update: the rest of
      // the status is the server's, but a configured engine has none, and a real one is 170 MB.
      const reported = await call('GET', '/api/browser/status')
      assert.equal(reported.engine.problem.code, 'engine_exited')
      const asked = []
      let installing = false
      await page.route('**/api/browser/status', (route) => route.fulfill({ json: { ...reported, engine: { ...reported.engine, update: 999 }, installing, progress: installing ? 'playwright install chromium' : null } }))
      await page.route('**/api/browser/install', (route) => {
        asked.push(route.request().postDataJSON())
        installing = true
        return route.fulfill({ status: 202, json: { ...reported, engine: { ...reported.engine, update: 999 }, installing, progress: 'playwright install chromium' } })
      })
      await page.goto(`${base}/settings/outils-agents`)
      const update = page.locator('[data-browser-engine-update]')
      await update.waitFor({ timeout: 30000 })
      assert.match(await update.innerText(), /Chromium 999/)
      await page.getByText(reported.engine.version).first().waitFor()
      await error('engine_exited').scrollIntoViewIfNeeded()
      await shot('settings-engine')
      await update.click()
      await page.getByText(french ? 'Installation : playwright install chromium' : 'Installing: playwright install chromium').waitFor({ timeout: 10000 })
      assert.deepEqual(asked, [{ update: true }])
      assert.equal(await update.isDisabled(), true)
      await shot('settings-engine-updating')
      await page.unroute('**/api/browser/status')
      await page.unroute('**/api/browser/install')

      // Refused its sandbox: each server is told what to paste, for the engine it has.
      await setEngine(NO_SANDBOX)
      await page.goto(`${base}/settings/outils-agents`)
      const check = page.locator('[data-browser-engine-check]')
      await check.click()
      await error('no_sandbox').waitFor({ timeout: 30000 })
      const refused = await call('GET', '/api/browser/status')
      assert.equal(refused.engine.problem.code, 'no_sandbox')
      const path = '/data/browser/engines/chromium-1255/chrome-linux64/chrome'
      for (const [allowWith, ...lines] of [
        ['docker', /curl -fsSLO https:\/\/raw\.githubusercontent\.com\/\S+\/deploy\/sillage-seccomp\.json/, /seccomp=\.\/sillage-seccomp\.json/],
        ['helm', /seccompProfile:\s+type: Unconfined/],
        ['apparmor', /"\/data\/browser\/engines\/chromium-\*\/chrome-linux\*\/chrome"/, /sudo apparmor_parser -r/],
        [null],
      ]) {
        await page.route('**/api/browser/status', (route) => route.fulfill({ json: { ...refused, engine: { ...refused.engine, path, problem: { ...refused.engine.problem, allowWith } } } }))
        await page.reload()
        await error('no_sandbox').waitFor({ timeout: 30000 })
        const show = page.locator('[data-browser-sandbox]')
        assert.equal(await show.count(), allowWith ? 1 : 0, 'nothing to show where Sillage cannot tell')
        if (allowWith) {
          await error('no_sandbox').scrollIntoViewIfNeeded()
          if (allowWith === 'docker') await shot('settings-no-sandbox')
          await show.click()
          const dialog = page.getByRole('dialog', { name: french ? 'Autoriser le bac à sable du navigateur' : 'Allow the browser’s sandbox' })
          await dialog.waitFor()
          for (const line of lines) assert.match(await dialog.innerText(), line)
          await shot(`settings-sandbox-${allowWith}`)
          await page.keyboard.press('Escape')
          await dialog.waitFor({ state: 'detached' })
        }
        await page.unroute('**/api/browser/status')
      }
      // Allowed since: seen at the next try, without waiting for an agent to need a browser.
      await page.reload()
      await error('no_sandbox').waitFor({ timeout: 30000 })
      await setEngine()
      await check.click()
      await error('no_sandbox').waitFor({ state: 'detached', timeout: 30000 })
      assert.equal(await check.count(), 0)
      await shot('settings-sandbox-allowed')
      await setEngine(LAST_WORDS)

      // Nobody watching: the owner is told once, in the app, with the way to the profile.
      const followed = await call('POST', `/api/browser-profiles/${profile.id}/sites`, { url: siteUrl })
      const title = french ? 'Un profil de navigateur ne s’ouvre pas' : 'A browser profile does not open'
      await call('POST', `/api/browser-profiles/${profile.id}/sites/${followed.id}/refresh`)
      await page.getByText(title).first().waitFor({ timeout: 20000 })
      await shot('toast')
      const entries = (await call('GET', '/api/notifications')).notifications.filter((entry) => entry.data?.state === 'unopened' && entry.data.profileId === profile.id)
      assert.equal(entries.length, 1)
      await page.goto(`${base}/notifications/${entries[0].id}`)
      const detail = page.locator('[data-notification-detail="browserSite"]')
      await detail.waitFor({ timeout: 15000 })
      // The profile is the message's sender, named above it: in the message's own bar beside a list.
      await page.getByRole('heading', { name: profile.name, exact: true }).waitFor()
      assert.match(await detail.innerText(), french ? /s'est arrêté au démarrage/ : /stopped as it started/)
      await shot('notification')
      await setEngine()
      await page.locator('main').getByRole('link', { name: french ? 'Ouvrir le profil' : 'Open the profile' }).click()
      await page.waitForURL(new RegExp(`/browser-profiles/${profile.id}`))
      await live.waitFor({ timeout: 60000 })
      await page.goto(`${base}/browser-profiles/${profile.id}?tab=sites`)
      const [file] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), exporting.click()])
      assert.equal(file.suggestedFilename(), `${profile.name}-cookies.json`)
      assert.ok(Array.isArray(JSON.parse(await readFile(await file.path(), 'utf8'))))
      await call('DELETE', `/api/browser-profiles/${profile.id}/browser`)
      await context.close()
    }
  } finally {
    await ui.close()
  }
  assert.deepEqual(errors, [])
  console.log(`browser failures UI check passed; captures in ${shots}`)
} finally {
  for (const child of processes) child.kill()
  site.close()
  await delay(1500)
  await rm(data, { recursive: true, force: true, maxRetries: 5 }).catch((err) => console.error('cleanup:', err.message))
}
