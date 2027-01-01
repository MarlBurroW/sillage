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
import { t } from './checks/harness.mjs'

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
      await api('PATCH', '/api/me/settings', { onboarding: { ...settings.onboarding, pending: false } })
      const whatsNew = async () => (await api('GET', '/api/me/settings')).whatsNew
      const seen = async (version) => settled(async () => (await whatsNew()).lastSeenVersion === version, `${tag}: ${version} seen`)
      const reset = (lastSeenVersion, showAfterUpdate = true) => api('PATCH', '/api/me/settings', { whatsNew: { lastSeenVersion, showAfterUpdate } })

      const page = await context.newPage()
      page.setDefaultTimeout(12000)
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      const dialog = page.getByRole('dialog', { name: 'Nouveautés' })
      const slide = (label) => dialog.getByRole('region', { name: label, exact: true })
      /** The slide in view: a phone's track by its scroll position, a computer's one page by its name. */
      const shown = () => phone
        ? dialog.locator('.snap-x').evaluate((track) => (track.scrollLeft % track.clientWidth < 1 ? Math.round(track.scrollLeft / track.clientWidth) : -1))
        : dialog.getByRole('region').evaluate((page) => parseInt(page.getAttribute('aria-label'), 10) - 1)
      const next = dialog.getByRole('button', { name: 'Suivant' })
      const absent = async () => {
        // The plan runs once the settings and the version arrive: give it the time to.
        await page.waitForLoadState('networkidle')
        await delay(400)
        assert.equal(await dialog.count(), 0, `${tag}: no window expected`)
      }

      // A long update still leaves a usable way to finish on the narrowest screens.
      const viewport = page.viewportSize()
      await page.setViewportSize({ width: phone ? 320 : 768, height: phone ? 640 : 768 })
      await stubVersion(context, '0.64.0')
      await reset('0.63.1')
      await page.goto(origin)
      await dialog.waitFor()
      const keysFit = async () => {
        await dialog.evaluate((node) => Promise.allSettled(node.getAnimations().map((animation) => animation.finished)))
        assert.ok(await dialog.locator('footer').evaluate((footer) => {
          const box = footer.getBoundingClientRect()
          return [...footer.querySelectorAll('button')].every((button) => {
            const key = button.getBoundingClientRect()
            return !key.width || (key.width >= 24 && key.left >= box.left && key.right <= box.right && key.right <= innerWidth)
          })
        }), `${tag}: all page controls fit`)
      }
      await keysFit()
      await next.click()
      await settled(async () => (await shown()) === 1, `${tag}: second slide`)
      await keysFit()
      const picker = dialog.getByRole('button', { name: /Les nouveautés, page par page/ })
      await picker.click()
      const choices = page.getByRole('menuitemradio')
      await choices.first().waitFor()
      assert.equal(await choices.count(), 10)
      if (!phone) {
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('ArrowRight')
        await page.keyboard.press('Escape')
        await choices.first().waitFor({ state: 'detached' })
        await settled(() => picker.evaluate((button) => button === document.activeElement), `${tag}: the menu restores focus`)
        assert.equal(await shown(), 1, 'The menu keeps arrow keys to itself')
        await picker.press('Enter')
      }
      await page.getByRole('menuitemradio', { name: 'Limite la mémoire de chaque session' }).click()
      await settled(async () => (await shown()) === 8, `${tag}: jump to a feature`)
      await slide('9 sur 10').getByRole('heading', { name: 'Limite la mémoire de chaque session' }).waitFor()
      await next.click()
      await settled(async () => (await shown()) === 9, `${tag}: last of ten`)
      await keysFit()
      await picker.click()
      await choices.first().click()
      await settled(async () => (await shown()) === 0, `${tag}: back to the start`)
      await dialog.getByRole('button', { name: 'Fermer' }).click()
      await dialog.waitFor({ state: 'detached' })
      await seen('0.64.0')
      await page.setViewportSize(viewport)

      // These views share a release, even when upgrading straight from the last patch.
      await stubVersion(context, '0.65.0')
      await reset('0.64.0')
      await page.goto(origin)
      await dialog.waitFor()
      for (const [index, id] of ['machines', 'oauth', 'goal'].entries()) {
        await settled(async () => (await shown()) === index, tag + ': ' + id)
        const region = slide((index + 1) + ' sur 4')
        const key = 'whatsNew.highlight.' + id
        await region.getByRole('heading', { name: t(key + '.title'), exact: true }).waitFor()
        const shot = region.getByRole('img', { name: t(key + '.alt'), exact: true })
        await shot.waitFor()
        await settled(() => shot.evaluate(node => node.complete && node.naturalWidth > 0), tag + ': ' + id + ' capture')
        assert.match(await shot.getAttribute('src'), new RegExp('/0[.]65[.]0/' + id + '-(light|dark)-fr[.]webp$'))
        if (!index) await region.getByRole('button', { name: t(key + '.action') }).waitFor()
        await keysFit()
        await page.screenshot({ path: join(shots, id + '-' + tag + '.png') })
        await next.click()
      }
      await settled(async () => (await shown()) === 3, tag + ': release notes')
      await slide('4 sur 4').getByRole('heading', { name: 'Sillage 0.65.0', exact: true }).waitFor()
      await dialog.getByRole('button', { name: 'Fermer' }).click()
      await dialog.waitFor({ state: 'detached' })
      await seen('0.65.0')

      // Highlights first, then the notes; closing records the release.
      await stubVersion(context, '0.63.0')
      await reset('0.62.0')
      await page.goto(origin)
      await dialog.waitFor()
      assert.match(await dialog.innerText(), /0\.62\.0 → 0\.63\.0/)
      // The release's other highlights, in order: none this time.
      const later = []
      const of = later.length + 2
      await slide(`1 sur ${of}`).getByRole('heading', { name: 'Les agents suivent leurs PR' }).waitFor()
      await slide(`1 sur ${of}`).getByRole('button', { name: 'Ajouter un jeton GitHub' }).waitFor()
      const image = slide(`1 sur ${of}`).locator('img')
      if (await image.count()) {
        await settled(() => image.evaluate((node) => node.complete), `${tag}: capture loaded`)
        assert.ok(await image.evaluate((node) => node.naturalWidth > 0), `${tag}: capture shown`)
      }
      if (phone) {
        // It slides in from below.
        await dialog.evaluate((node) => Promise.allSettled(node.getAnimations().map((animation) => animation.finished)))
        const box = await dialog.boundingBox()
        assert.ok(box.x === 0 && box.width === 390 && box.y < 20 && Math.abs(box.y + box.height - 844) < 1, `a sheet of the full height on a phone: ${JSON.stringify(box)}`)
        assert.equal(await dialog.getByRole('button', { name: 'Précédent' }).isVisible(), false)
      } else {
        // Layout B: the capture on the left of the copy.
        const [figure, heading] = await Promise.all([slide(`1 sur ${of}`).locator('figure').boundingBox(), slide(`1 sur ${of}`).getByRole('heading').boundingBox()])
        assert.ok(figure.x + figure.width <= heading.x, 'capture beside the copy')
        // The keyboard starts on what turns the page.
        await settled(() => next.evaluate((key) => key === document.activeElement), `${tag}: the focus on Suivant`)
      }
      await page.screenshot({ path: join(shots, `slide-1-${tag}.png`) })
      for (const [offset, title] of later.entries()) {
        await dialog.getByRole('button', { name: 'Suivant' }).click()
        await settled(async () => (await shown()) === offset + 1, `${tag}: slide ${offset + 2}`)
        await slide(`${offset + 2} sur ${of}`).getByRole('heading', { name: title }).waitFor()
        await page.screenshot({ path: join(shots, `slide-${offset + 2}-${tag}.png`) })
      }
      const before = await next.boundingBox()
      await next.click()
      await settled(async () => (await shown()) === of - 1, `${tag}: notes slide`)
      if (!phone) {
        // The keys stand still from page to page, and keep the focus.
        const after = await dialog.getByRole('button', { name: 'C’est noté' }).boundingBox()
        assert.ok(after.y === before.y && after.x + after.width === before.x + before.width, `the key moved: ${JSON.stringify([before, after])}`)
        assert.equal(await page.evaluate(() => document.activeElement.textContent), 'C’est noté')
      }
      await slide(`${of} sur ${of}`).getByRole('heading', { name: 'Et aussi' }).waitFor()
      const installed = dialog.locator('article').filter({ has: page.getByRole('heading', { name: 'Sillage 0.63.0', exact: true }) })
      await installed.getByText('Installée', { exact: true }).waitFor()
      await page.screenshot({ path: join(shots, `notes-${tag}.png`) })
      assert.equal(await whatsNew().then((state) => state.lastSeenVersion), '0.62.0', 'not seen before closing')
      await dialog.getByRole('button', { name: 'C’est noté' }).click()
      await dialog.waitFor({ state: 'detached' })
      await seen('0.63.0')
      await page.reload()
      await absent()

      if (!phone) {
        // Arrow keys move between slides; Escape closes, which counts as seen.
        await reset('0.62.0')
        await page.reload()
        await dialog.waitFor()
        await page.keyboard.press('ArrowRight')
        await settled(async () => (await shown()) === 1, `${tag}: arrow key`)
        await page.keyboard.press('ArrowLeft')
        await settled(async () => (await shown()) === 0, `${tag}: and back`)
        await page.keyboard.press('Escape')
        await dialog.waitFor({ state: 'detached' })
        await seen('0.63.0')
      }

      // A slide's button leads to the feature and closes the window.
      await reset('0.62.0')
      await page.reload()
      await slide(`1 sur ${of}`).getByRole('button', { name: 'Ajouter un jeton GitHub' }).click()
      await page.waitForURL(/\/settings\/git$/)
      await dialog.waitFor({ state: 'detached' })
      await seen('0.63.0')

      // Releases without highlights: the notes alone, the newest open, the others folded. Taken
      // among the newest notes, the ones the web bundles (BUNDLED_RELEASES in vite.config.ts).
      await stubVersion(context, '0.61.0')
      await reset('0.59.0')
      await page.goto(origin)
      await dialog.waitFor()
      assert.equal(await dialog.getByRole('button', { name: 'Suivant' }).count(), 0)
      const release = (version) => dialog.locator('article').filter({ has: page.getByRole('heading', { name: `Sillage ${version}`, exact: true }) })
      assert.equal(await release('0.61.0').getByRole('button').first().getAttribute('aria-expanded'), 'true')
      assert.equal(await release('0.60.0').getByRole('button').first().getAttribute('aria-expanded'), 'false')
      await release('0.61.0').getByText('Ouvre le mode vocal à côté du micro', { exact: false }).waitFor()
      await release('0.60.0').getByRole('button').first().click()
      assert.equal(await release('0.60.0').getByRole('button').first().getAttribute('aria-expanded'), 'true')
      await page.screenshot({ path: join(shots, `notes-only-${tag}.png`) })
      await dialog.getByRole('button', { name: 'C’est noté' }).click()
      await seen('0.61.0')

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
      await stubVersion(context, '0.63.0')
      await reset('0.62.0', false)
      await page.goto(origin)
      await seen('0.63.0')
      await absent()

      // Settings › Release notes: replay the installed line, switch the window back on.
      await page.goto(`${origin}/settings/notes-de-version`)
      // The section's name is the title of the page itself on a phone.
      await page.getByRole('heading', { name: 'Notes de version', level: 1 }).waitFor()
      const toggle = page.getByRole('switch', { name: 'Montrer les nouveautés après une mise à jour' })
      assert.equal(await toggle.getAttribute('aria-checked'), 'false')
      await toggle.click()
      await settled(async () => (await whatsNew()).showAfterUpdate, `${tag}: switched on`)
      await settled(async () => (await toggle.getAttribute('aria-checked')) === 'true', `${tag}: switch shows on`)
      await page.screenshot({ path: join(shots, `settings-${tag}.png`) })
      await page.getByRole('button', { name: 'Revoir les nouveautés de la 0.63' }).click()
      await slide(`1 sur ${of}`).getByRole('heading', { name: 'Les agents suivent leurs PR' }).waitFor()
      await dialog.getByRole('button', { name: 'Fermer' }).click()
      await dialog.waitFor({ state: 'detached' })
      assert.equal((await whatsNew()).lastSeenVersion, '0.63.0', 'a replay leaves the mark where it was')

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
