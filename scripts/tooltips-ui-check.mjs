import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Real components and API, temporary database. No CLI enabled.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-ui-check-'))
const processes = []
let browser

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
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null) throw new Error(child.diagnostics)
    if (await fetch(url).then((response) => response.ok).catch(() => false)) return
    await delay(100)
  }
  throw new Error(`Server did not start: ${child.diagnostics}`)
}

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
  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ready(base, vite)])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  const [seedCode] = await once(seed, 'exit')
  assert.equal(seedCode, 0, seed.diagnostics)

  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', serviceWorkers: 'block' })
  await context.addInitScript((origin) => {
    // Browser PDF viewer does not expose application storage.
    if (window === window.top && location.origin === origin) localStorage.setItem('sillage.locale', 'fr')
  }, new URL(base).origin)
  const login = await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
  assert.ok(login.ok())
  const projects = await (await context.request.get(`${base}/api/projects`)).json()
  const project = projects.find((entry) => entry.name === 'Nimbus')
  const conversations = await (await context.request.get(`${base}/api/projects/${project.id}/conversations`)).json()
  const hero = conversations.find((entry) => entry.title === 'Add offline caching for forecasts')
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`${base}/p/${project.id}/c/${hero.id}`)
  // The loading column has the same button, which leaves with it from under a pointer at rest.
  await page.locator('[data-sidebar-session]').first().waitFor()
  const trigger = page.getByRole('button', { name: 'Replier la liste', exact: true })
  await trigger.waitFor()
  await trigger.hover()
  const tooltip = page.getByRole('tooltip')
  await tooltip.waitFor()
  // Its name, then the keys that do the same.
  assert.equal(await tooltip.textContent(), 'Replier la listeCtrlB')
  assert.deepEqual(await tooltip.locator('kbd').allTextContents(), ['Ctrl', 'B'])
  assert.equal(await trigger.getAttribute('title'), null)
  await page.keyboard.press('Escape')
  await tooltip.waitFor({ state: 'hidden' })
  await page.mouse.move(700, 450)
  await trigger.focus()
  await tooltip.waitFor()
  await page.keyboard.press('Escape')
  await tooltip.waitFor({ state: 'hidden' })

  const menu = page.getByRole('button', { name: 'Actions du projet Nimbus', exact: true })
  await menu.focus()
  await page.keyboard.press('Enter')
  await page.getByRole('menu').waitFor()
  await tooltip.waitFor({ state: 'hidden' })
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'hidden' })
  assert.equal(await menu.evaluate((element) => element === document.activeElement), true)

  // A dialog opened by a click focuses its first control, never its Close button: no tooltip until
  // the keyboard moves focus.
  await page.getByRole('button', { name: 'Personnaliser la barre d’état', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  const close = dialog.getByRole('button', { name: 'Fermer', exact: true }).first()
  const onClose = () => close.evaluate((element) => element === document.activeElement)
  assert.equal(await dialog.evaluate((element) => element.contains(document.activeElement)), true)
  assert.equal(await onClose(), false)
  await delay(700)
  assert.equal(await tooltip.count(), 0)
  for (let step = 0; step < 4 && !await onClose(); step++) await page.keyboard.press('Shift+Tab')
  await tooltip.filter({ hasText: 'Fermer' }).waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })

  // Rail entries are icons: the tooltip names them and says what they lead to.
  await page.mouse.move(700, 450)
  const entry = page.locator('[data-nav-rail] [data-nav-space="discussions"]')
  await entry.hover()
  // A hand makes more than one move: the first may only end the way out of the tooltip before it.
  await entry.hover({ position: { x: 12, y: 12 } })
  // The menu button keeps focus and its own tooltip until this one replaces it.
  await tooltip.filter({ hasText: 'Discussions' }).waitFor()
  assert.equal(await tooltip.textContent(), 'DiscussionsHors projet')
  const box = await tooltip.boundingBox()
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1440)
  await page.screenshot({ path: '/tmp/sillage-tooltips-desktop.png' })

  // Under the pointer, a list that ends its glide: the name waits for the last pixel, then stays.
  await page.mouse.move(700, 450)
  const copy = page.locator('.sg-conversation-content').getByRole('button', { name: 'Copier', exact: false }).last()
  // What a message offers shows once the pointer is on it.
  await copy.locator('xpath=ancestor::*[@data-by][1]').hover()
  await copy.hover()
  await copy.evaluate(async (button) => {
    let list = button
    while (list && !(list.scrollHeight > list.clientHeight && getComputedStyle(list).overflowY !== 'visible')) list = list.parentElement
    for (let step = 0; step < 8; step++) {
      list.scrollTop -= 1
      await new Promise((done) => setTimeout(done, 45))
      if (document.querySelector('[role=tooltip]')) throw new Error('a tooltip opened on a list that still moves')
    }
  })
  await tooltip.waitFor()
  await delay(300)
  assert.equal(await tooltip.count(), 1)

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'fr-FR', serviceWorkers: 'block' })
  await mobile.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  await mobile.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
  const phone = await mobile.newPage()
  await phone.goto(`${base}/p/${project.id}/sessions`)
  // The bar has icons alone: a tap acts and shows no name, a finger that rests reads it.
  await phone.locator('[data-tab=more]').tap()
  await phone.locator('[data-more-sheet]').waitFor()
  assert.equal(await phone.getByRole('tooltip').count(), 0)
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await phone.keyboard.press('Escape')
  await phone.locator('[data-more-sheet]').waitFor({ state: 'detached' })
  await delay(300)
  await phone.screenshot({ path: '/tmp/sillage-tooltips-mobile.png' })
  await mobile.close()
  assert.deepEqual(errors, [])
  console.log('OK : survol, clavier, Échap, menus, liens et affichage mobile.')
} finally {
  await browser?.close()
  await Promise.all(processes.map(async (child) => {
    if (child.exitCode !== null) return
    const stopped = once(child, 'exit')
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000)
    await stopped
    clearTimeout(timer)
  }))
  await rm(data, { recursive: true, force: true })
}
