import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'

// The window shown after an update, on disposable Server and Desktop instances, at desktop and
// phone sizes: highlights then notes, notes alone, the patch toast, switched off, a tour under way,
// and Settings › Release notes. The installed version is a fixture served to the browser; the
// notes are the ones written in scripts/site-changelog. Build apps/web first (`pnpm build`).
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webRoot = join(root, 'apps/web/dist')
const data = await mkdtemp('/var/tmp/sillage-whats-new-ui-')
const shots = process.env.SILLAGE_CHECK_SHOTS ?? '/var/tmp/sillage-whats-new-ui-check'
await mkdir(shots, { recursive: true })
const children = []
let browser

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return port
}
function run(args, env, stdio = 'pipe') {
  const child = spawn(process.execPath, args, { cwd: serverDir, env, stdio })
  child.diagnostics = ''
  children.push(child)
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { child.diagnostics = (child.diagnostics + chunk).slice(-8000) })
  return child
}
async function ready(origin, child) {
  for (let i = 0; i < 300; i++) {
    if (child.exitCode !== null) throw Error(child.diagnostics)
    if (await fetch(`${origin}/api/health`).then((r) => r.ok).catch(() => false)) return
    await delay(100)
  }
  throw Error(child.diagnostics)
}
async function settled(check, what) {
  for (let i = 0; i < 60; i++) {
    if (await check()) return
    await delay(100)
  }
  throw Error(`Never settled: ${what}`)
}

async function stubVersion(context, version) {
  await context.unroute('**/api/system/version*').catch(() => undefined)
  await context.unroute('**/api/system/releases').catch(() => undefined)
  const checkedAt = new Date().toISOString()
  await context.route('**/api/system/version*', (route) => route.fulfill({
    json: { version, channel: 'none', latest: version, updateAvailable: false, releases: [], checkedAt, checkError: null },
  }))
  await context.route('**/api/system/releases', (route) => route.fulfill({
    json: { version, updateAvailable: false, releases: [], checkedAt, checkError: null },
  }))
}

assert.ok(existsSync(join(webRoot, 'index.html')), 'Build apps/web first')

try {
  browser = await chromium.launch()
  for (const profile of ['server', 'desktop']) {
    const config = join(data, `${profile}.toml`)
    await writeFile(config, '[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n[agents.opencode]\nenabled = false\n[agents.grok]\nenabled = false\n')
    const port = await freePort()
    const env = { ...process.env, NODE_ENV: 'development', TMPDIR: '/var/tmp', SILLAGE_PORT: String(port), SILLAGE_HOST: '127.0.0.1', SILLAGE_CONFIG: config, SILLAGE_DATA_DIR: join(data, profile), SILLAGE_WEB_ROOT: webRoot, GIT_AUTHOR_NAME: 'Demo', GIT_AUTHOR_EMAIL: 'demo@example.test', GIT_COMMITTER_NAME: 'Demo', GIT_COMMITTER_EMAIL: 'demo@example.test' }
    delete env.SILLAGE_PROFILE
    delete env.SILLAGE_HANDSHAKE_FD
    const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], env)
    assert.equal((await once(seed, 'exit'))[0], 0, seed.diagnostics)
    const desktop = profile === 'desktop'
    const server = run(['--import', 'tsx', 'src/main.ts'], desktop ? { ...env, SILLAGE_PROFILE: 'desktop', SILLAGE_HANDSHAKE_FD: '3' } : env, ['pipe', 'pipe', 'pipe', 'pipe'])
    const handshake = desktop ? new Promise((resolve) => {
      let output = ''
      server.stdio[3].on('data', (chunk) => { output += chunk; if (output.includes('\n')) resolve(JSON.parse(output)) })
    }) : null
    const origin = `http://127.0.0.1:${port}`
    await ready(origin, server)

    for (const width of [1440, 390]) {
      const phone = width < 600
      const tag = `${profile}-${width}`
      const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, locale: 'fr-FR', serviceWorkers: 'block' })
      await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
      if (handshake) {
        const { session } = await handshake
        await context.addCookies([{ name: 'sillage_session', value: session, url: origin, httpOnly: true, sameSite: 'Lax' }])
      } else assert.ok((await context.request.post(`${origin}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
      const api = async (method, url, body) => {
        const response = await context.request.fetch(`${origin}${url}`, { method, ...(body ? { data: body } : {}) })
        assert.ok(response.ok(), `${method} ${url}: ${response.status()} ${await response.text()}`)
        return response.json()
      }
      const settings = await api('GET', '/api/me/settings')
      await api('PATCH', '/api/me/settings', { onboarding: { ...settings.onboarding, pending: false, interfaceTourPending: false } })
      const whatsNew = async () => (await api('GET', '/api/me/settings')).whatsNew
      const seen = async (version) => settled(async () => (await whatsNew()).lastSeenVersion === version, `${tag}: ${version} seen`)
      const reset = (lastSeenVersion, showAfterUpdate = true) => api('PATCH', '/api/me/settings', { whatsNew: { lastSeenVersion, showAfterUpdate } })

      const page = await context.newPage()
      page.setDefaultTimeout(12000)
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      const dialog = page.getByRole('dialog', { name: 'Nouveautés' })
      const slide = (label) => dialog.getByRole('region', { name: label, exact: true })
      /** The slide the track shows, from its scroll position. */
      const shown = () => dialog.locator('.snap-x').evaluate((track) => (track.scrollLeft % track.clientWidth < 1 ? Math.round(track.scrollLeft / track.clientWidth) : -1))
      const absent = async () => {
        // The plan runs once the settings and the version arrive: give it the time to.
        await page.waitForLoadState('networkidle')
        await delay(400)
        assert.equal(await dialog.count(), 0, `${tag}: no window expected`)
      }

      // Highlights first, then the notes; closing records the release.
      await stubVersion(context, '0.52.0')
      await reset('0.51.0')
      await page.goto(origin)
      await dialog.waitFor()
      assert.match(await dialog.innerText(), /0\.51\.0 → 0\.52\.0/)
      await slide('1 sur 3').getByRole('heading', { name: 'Tes agents dans ton navigateur' }).waitFor()
      await slide('1 sur 3').getByRole('button', { name: 'Installer l’extension' }).waitFor()
      const image = slide('1 sur 3').locator('img')
      if (await image.count()) {
        await settled(() => image.evaluate((node) => node.complete), `${tag}: capture loaded`)
        assert.ok(await image.evaluate((node) => node.naturalWidth > 0), `${tag}: capture shown`)
      }
      if (phone) {
        const box = await dialog.boundingBox()
        assert.deepEqual([box.x, box.y, box.width, box.height], [0, 0, 390, 844], 'full screen on a phone')
        assert.equal(await dialog.getByRole('button', { name: 'Précédent' }).isVisible(), false)
      } else {
        // Layout B: the capture on the left of the copy.
        const [figure, heading] = await Promise.all([slide('1 sur 3').locator('figure').boundingBox(), slide('1 sur 3').getByRole('heading').boundingBox()])
        assert.ok(figure.x + figure.width <= heading.x, 'capture beside the copy')
      }
      await page.screenshot({ path: join(shots, `slide-1-${tag}.png`) })
      await dialog.getByRole('button', { name: 'Suivant' }).click()
      await settled(async () => (await shown()) === 1, `${tag}: second slide`)
      await slide('2 sur 3').getByRole('heading', { name: 'Range tes sessions par topics' }).waitFor()
      await page.screenshot({ path: join(shots, `slide-2-${tag}.png`) })
      await dialog.getByRole('button', { name: 'Suivant' }).click()
      await settled(async () => (await shown()) === 2, `${tag}: notes slide`)
      await slide('3 sur 3').getByRole('heading', { name: 'Et aussi' }).waitFor()
      const installed = dialog.locator('article').filter({ has: page.getByRole('heading', { name: 'Sillage 0.52.0', exact: true }) })
      await installed.getByText('Installée', { exact: true }).waitFor()
      await page.screenshot({ path: join(shots, `notes-${tag}.png`) })
      assert.equal(await whatsNew().then((state) => state.lastSeenVersion), '0.51.0', 'not seen before closing')
      await dialog.getByRole('button', { name: 'C’est noté' }).click()
      await dialog.waitFor({ state: 'detached' })
      await seen('0.52.0')
      await page.reload()
      await absent()

      if (!phone) {
        // Arrow keys move between slides; Escape closes, which counts as seen.
        await reset('0.51.0')
        await page.reload()
        await dialog.waitFor()
        await page.keyboard.press('ArrowRight')
        await settled(async () => (await shown()) === 1, `${tag}: arrow key`)
        await page.keyboard.press('Escape')
        await dialog.waitFor({ state: 'detached' })
        await seen('0.52.0')
      }

      // A slide's button leads to the feature and closes the window.
      await reset('0.51.0')
      await page.reload()
      await slide('1 sur 3').getByRole('button', { name: 'Installer l’extension' }).click()
      await page.waitForURL(/\/settings\/navigateur$/)
      await dialog.waitFor({ state: 'detached' })
      await seen('0.52.0')

      // Releases without highlights: the notes alone, the newest open, the others folded.
      await stubVersion(context, '0.51.0')
      await reset('0.49.0')
      await page.goto(origin)
      await dialog.waitFor()
      assert.equal(await dialog.getByRole('button', { name: 'Suivant' }).count(), 0)
      const release = (version) => dialog.locator('article').filter({ has: page.getByRole('heading', { name: `Sillage ${version}`, exact: true }) })
      assert.equal(await release('0.51.0').getByRole('button').first().getAttribute('aria-expanded'), 'true')
      assert.equal(await release('0.50.0').getByRole('button').first().getAttribute('aria-expanded'), 'false')
      await release('0.51.0').getByText('Les messages envoyés pendant qu’un agent travaille', { exact: false }).or(release('0.51.0').getByText("Les messages envoyés pendant qu'un agent travaille", { exact: false })).waitFor()
      await release('0.50.0').getByRole('button').first().click()
      assert.equal(await release('0.50.0').getByRole('button').first().getAttribute('aria-expanded'), 'true')
      await page.screenshot({ path: join(shots, `notes-only-${tag}.png`) })
      await dialog.getByRole('button', { name: 'C’est noté' }).click()
      await seen('0.51.0')

      // A patch release: a toast, seen as soon as shown, the notes one click away.
      await stubVersion(context, '0.46.1')
      await reset('0.46.0')
      await page.goto(origin)
      const toast = page.getByRole('status').filter({ hasText: 'Mise à jour installée' })
      await toast.getByText('Sillage 0.46.1', { exact: true }).waitFor()
      await seen('0.46.1')
      assert.equal(await dialog.count(), 0)
      await page.screenshot({ path: join(shots, `toast-${tag}.png`) })
      await toast.getByRole('button', { name: 'Voir les notes' }).click()
      await dialog.locator('article').filter({ has: page.getByRole('heading', { name: 'Sillage 0.46.1', exact: true }) }).waitFor()
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'detached' })

      // Switched off: the update passes silently.
      await stubVersion(context, '0.52.0')
      await reset('0.51.0', false)
      await page.goto(origin)
      await seen('0.52.0')
      await absent()

      // A tour under way on an account that never saw the window: it starts at the installed release.
      await reset(null, false)
      const before = (await api('GET', '/api/me/settings')).onboarding
      await api('PATCH', '/api/me/settings', { onboarding: { ...before, interfaceTourPending: true } })
      await page.goto(origin)
      await seen('0.52.0')
      await absent()
      await api('PATCH', '/api/me/settings', { onboarding: { ...before, interfaceTourPending: false } })

      // Settings › Release notes: replay the installed line, switch the window back on.
      await page.goto(`${origin}/settings/notes-de-version`)
      await page.getByRole('heading', { name: 'Notes de version', level: 2 }).waitFor()
      const toggle = page.getByRole('switch', { name: 'Montrer les nouveautés après une mise à jour' })
      assert.equal(await toggle.getAttribute('aria-checked'), 'false')
      await toggle.click()
      await settled(async () => (await whatsNew()).showAfterUpdate, `${tag}: switched on`)
      await settled(async () => (await toggle.getAttribute('aria-checked')) === 'true', `${tag}: switch shows on`)
      await page.screenshot({ path: join(shots, `settings-${tag}.png`) })
      await page.getByRole('button', { name: 'Revoir les nouveautés de la 0.52' }).click()
      await slide('1 sur 3').getByRole('heading', { name: 'Tes agents dans ton navigateur' }).waitFor()
      await dialog.getByRole('button', { name: 'Fermer' }).click()
      await dialog.waitFor({ state: 'detached' })
      assert.equal((await whatsNew()).lastSeenVersion, '0.52.0', 'a replay leaves the mark where it was')

      assert.deepEqual(errors, [])
      await context.close()
      console.log(`what's new ok: ${tag}`)
    }
    server.kill('SIGTERM')
  }
} finally {
  await browser?.close()
  for (const child of children) if (child.exitCode === null) child.kill('SIGTERM')
  await rm(data, { recursive: true, force: true })
}
