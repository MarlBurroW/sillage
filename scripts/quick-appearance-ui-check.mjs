import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { pinRailEntries } from './checks/toolbar.mjs'

// Appearance panel opened from the rail: a popover beside the page, a sheet on a phone. Each
// control acts on the app behind and reaches the account. Server and Desktop, desktop and phone.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-ui-check-'))
const shots = process.env.SILLAGE_SHOTS ?? '/var/tmp/sillage-quick-appearance-ui'
await mkdir(shots, { recursive: true })
const processes = []
let browser

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  return port
}

function run(args, cwd, env, stdio = 'pipe', executable = process.execPath) {
  const child = spawn(executable, args, { cwd, env, stdio })
  processes.push(child)
  child.diagnostics = ''
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => { child.diagnostics = (child.diagnostics + chunk).slice(-6000) })
  }
  return child
}

async function ready(url, child) {
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null) throw new Error(child.diagnostics)
    if (await fetch(url).then((response) => response.ok).catch(() => false)) return
    await delay(100)
  }
  throw new Error(`Server did not start: ${child.diagnostics}`)
}

/** Moves a range input the way a drag would: React reads the native input event. */
async function slide(locator, value) {
  await locator.evaluate((input, next) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(next))
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
}

try {
  // Desktop serves the build on its own port: origin checks reject Vite. Built into this check's
  // folder rather than apps/web/dist, which other checks rebuild: a server started while it is
  // being rewritten finds no index.html and serves no web for the rest of its life.
  const webDist = join(data, 'web-dist')
  const build = run([join(webDir, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', webDist], webDir, { ...process.env, NODE_ENV: 'production' })
  const [buildCode] = await once(build, 'exit')
  assert.equal(buildCode, 0, build.diagnostics)
  browser = await chromium.launch()
  const only = process.env.SILLAGE_QUICK_ONLY?.split(':')
  for (const profile of ['server', 'desktop'].filter((entry) => !only || entry === only[0])) {
    const apiPort = await freePort()
    const webPort = await freePort()
    const config = join(data, `${profile}.toml`)
    await writeFile(config, '[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n[agents.opencode]\nenabled = false\n[agents.grok]\nenabled = false\n')
    const env = { ...process.env, NODE_ENV: 'development', SILLAGE_CONFIG: config,
      SILLAGE_PORT: String(apiPort), SILLAGE_HOST: '127.0.0.1',
      SILLAGE_DATA_DIR: join(data, profile), SILLAGE_WEB_ROOT: profile === 'desktop' ? webDist : join(data, 'web') }
    delete env.SILLAGE_PROFILE
    delete env.SILLAGE_HANDSHAKE_FD
    // Inherited from the production daemon: a scratch server must never act on its install.
    delete env.SILLAGE_INSTALL_DIR
    delete env.SILLAGE_UPDATE_CHANNEL
    const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
    const [seedCode] = await once(seed, 'exit')
    assert.equal(seedCode, 0, seed.diagnostics)
    const serverEnv = profile === 'desktop' ? { ...env, SILLAGE_PROFILE: 'desktop', SILLAGE_HANDSHAKE_FD: '3' } : env
    const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, serverEnv, ['pipe', 'pipe', 'pipe', 'pipe'])
    const handshake = profile === 'desktop' ? new Promise(resolve => {
      let output = ''
      server.stdio[3].on('data', chunk => { output += chunk; if (output.includes('\n')) resolve(JSON.parse(output)) })
    }) : null
    const base = `http://127.0.0.1:${profile === 'desktop' ? apiPort : webPort}`
    await ready(`http://127.0.0.1:${apiPort}/api/health`, server)
    if (profile === 'server') {
      const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
      await ready(base, vite)
    }
    for (const [size, viewport] of [['desktop', { width: 1440, height: 1000 }], ['phone', { width: 390, height: 844 }]].filter(([entry]) => !only?.[1] || entry === only[1])) {
      const phone = size === 'phone'
      const context = await browser.newContext({ viewport, locale: 'fr-FR', serviceWorkers: 'block', hasTouch: phone, isMobile: phone })
      await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
      if (handshake) {
        const { session } = await handshake
        await context.addCookies([{ name: 'sillage_session', value: session, url: base, httpOnly: true, sameSite: 'Lax' }])
      } else assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
      // The check is about the panel from its own entry; the rail's « More » is toolbars-ui's.
      await pinRailEntries(context.request, ['appearance'], { base, headers: { origin: base } })
      const api = async (method, url, body) => {
        const response = await context.request.fetch(`${base}${url}`, { method, ...(body ? { data: body } : {}) })
        assert.ok(response.ok(), `${method} ${url}: ${response.status()} ${await response.text()}`)
        return response.status() === 204 ? null : response.json()
      }
      const tag = `${profile}-${size}`
      const project = (await api('GET', '/api/projects')).find(p => p.name === 'Nimbus')
      const open = (await api('GET', `/api/projects/${project.id}/conversations`)).find(s => !s.archivedAt && !s.scheduleId)

      const page = await context.newPage()
      page.setDefaultTimeout(12000)
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      const html = (read) => page.evaluate(read)
      const panel = page.locator('[data-quick-appearance-panel]')
      const entry = page.locator('[data-quick-appearance]:visible')

      await page.goto(`${base}/p/${project.id}/c/${open.id}`)
      await page.locator('[data-thread-scroll], main').first().waitFor()
      if (phone) {
        await page.locator('[data-navigation-trigger]').first().click()
        await page.waitForFunction(() => (document.querySelector('aside')?.getBoundingClientRect().left ?? -1) >= 0)
      }
      await entry.click()
      await panel.waitFor()

      if (phone) {
        // The drawer leaves so the page shows above the sheet.
        await page.waitForFunction(() => (document.querySelector('aside')?.getBoundingClientRect().right ?? 1) <= 0)
        const sheet = await page.getByRole('dialog', { name: 'Apparence' }).boundingBox()
        assert.ok(sheet && sheet.y >= viewport.height * 0.38, `the sheet keeps the upper page visible (top at ${sheet?.y})`)
        assert.equal(Math.round(sheet.y + sheet.height), viewport.height, 'the sheet sits on the bottom edge')
      } else {
        // Opens beside the rail and leaves the thread in view.
        const box = await page.getByRole('dialog', { name: 'Apparence' }).boundingBox()
        const rail = await page.locator('[data-nav-rail]').boundingBox()
        assert.ok(box && box.x >= rail.x + rail.width, 'the panel opens to the right of the rail')
        assert.ok(box.x + box.width < viewport.width / 2, 'the panel stays clear of the thread')
      }
      await page.waitForTimeout(250)
      await page.screenshot({ path: join(shots, `open-${tag}.png`) })

      // Theme and colors.
      await panel.locator('[data-segment="light"]').click()
      assert.equal(await html(() => document.documentElement.dataset.theme), 'light')
      await slide(panel.getByRole('slider', { name: 'Teinte' }), 200)
      assert.equal(await html(() => document.documentElement.style.getPropertyValue('--sg-hue')), '200')
      await slide(panel.getByRole('slider', { name: 'Intensité' }), 1)
      await panel.locator('[data-segment="dark-contrast"]').click()
      assert.equal(await panel.getByRole('slider', { name: 'Teinte' }).count(), 0, 'contrast hides the hue, as in Settings')
      assert.equal(await panel.getByRole('slider', { name: 'Luminosité' }).count(), 1, 'contrast keeps brightness')
      await panel.locator('[data-segment="light"]').click()

      // Reading: width only where a conversation can be wider than the screen.
      await slide(panel.getByRole('slider', { name: 'Taille du texte' }), 1.0625)
      assert.equal(await html(() => document.documentElement.style.getPropertyValue('--sg-read-size')), '1.0625')
      const width = panel.getByRole('slider', { name: 'Largeur de la conversation' })
      assert.equal(await width.count(), phone ? 0 : 1, 'conversation width on wide screens only')
      if (!phone) {
        await slide(width, 1024)
        assert.equal(await html(() => document.documentElement.style.getPropertyValue('--sg-conversation-width')), '1024')
      }

      // Conversation: tools, thinking, indicator.
      await panel.getByRole('combobox', { name: 'Outils dans les conversations' }).click()
      await page.getByRole('option', { name: 'Console compacte' }).click()
      assert.ok(await panel.isVisible(), 'choosing in the list keeps the panel open')
      await panel.locator('[data-segment="live"]').click()
      await panel.locator('[data-segment="wave"]').click()
      assert.deepEqual(await html(() => ['toolStyle', 'thinkingDisplay', 'typingIndicator'].map((key) => localStorage.getItem(`sillage.${key}`))), ['console', 'live', 'wave'])

      if (phone) {
        // Touching the thread leaves the sheet in place: the point is to look at the page.
        // A paragraph of the thread between the header and the sheet, away from any link.
        const spot = await page.evaluate(() => {
          const sheet = document.querySelector('[role=dialog]').getBoundingClientRect().top
          for (const node of document.querySelectorAll('main p')) {
            const box = node.getBoundingClientRect()
            if (box.top > 140 && box.bottom < sheet && !node.querySelector('a, button')) return { x: box.left + 8, y: box.top + box.height / 2 }
          }
          return null
        })
        assert.ok(spot, 'a paragraph of the thread shows above the sheet')
        await page.touchscreen.tap(spot.x, spot.y)
        assert.match(page.url(), /\/c\//, 'the tap stayed on the thread')
        await page.waitForTimeout(200)
        assert.ok(await panel.isVisible(), 'the sheet stays while the page is touched')
      }
      await page.waitForTimeout(250)
      await page.screenshot({ path: join(shots, `changed-${tag}.png`) })

      // Everything followed the account, like a change made in Settings.
      await expectSettled(async () => {
        const prefs = (await api('GET', '/api/me/settings')).appearance
        return prefs?.theme === 'light' && prefs.toolStyle === 'console' && prefs.thinkingDisplay === 'live'
          && prefs.typingIndicator === 'wave' && prefs.values?.hue === 200 && prefs.values?.readingSize === 1.0625
      })

      // The way out to the full settings.
      await page.getByRole('button', { name: 'Tous les réglages d’apparence' }).click()
      await page.waitForURL(/\/settings\/apparence$/)
      assert.equal(await panel.count(), 0, 'the panel closes on its way to Settings')

      // Back to the defaults for the next pass, which shares this account.
      if (phone) {
        await page.locator('[data-navigation-trigger]').first().click()
        await page.waitForFunction(() => (document.querySelector('aside')?.getBoundingClientRect().left ?? -1) >= 0)
      }
      await entry.click()
      await panel.waitFor()
      await panel.locator('[data-segment="dark"]').click()
      await slide(panel.getByRole('slider', { name: 'Teinte' }), 318)
      await slide(panel.getByRole('slider', { name: 'Intensité' }), 0.25)
      await slide(panel.getByRole('slider', { name: 'Taille du texte' }), 0.9375)
      if (!phone) await slide(panel.getByRole('slider', { name: 'Largeur de la conversation' }), 768)
      await panel.getByRole('combobox', { name: 'Outils dans les conversations' }).click()
      await page.getByRole('option', { name: 'Lignes discrètes' }).click()
      await panel.locator('[data-segment="folded"]').click()
      await panel.locator('[data-segment="sillage"]').click()
      if (phone) await page.getByRole('button', { name: 'Fermer' }).click()
      else await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'detached' })
      await expectSettled(async () => (await api('GET', '/api/me/settings')).appearance?.typingIndicator === 'sillage')

      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow')
      assert.deepEqual(errors, [])
      await context.close()
    }
    for (const child of processes.splice(0)) child.kill()
  }
  console.log(`Quick appearance UI check passed; screenshots in ${shots}`)
} finally {
  await browser?.close()
  for (const child of processes) child.kill()
  await rm(data, { recursive: true, force: true })
}

async function expectSettled(check) {
  for (let i = 0; i < 50; i++) {
    if (await check()) return
    await delay(100)
  }
  assert.fail('state did not settle')
}
