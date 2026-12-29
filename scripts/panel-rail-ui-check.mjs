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

// Rail on an isolated demo: no production reads/writes.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-git-check-'))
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
  for (let i = 0; i < 300; i++) {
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
    // Demo repository has no identity: git uses environment's identity.
    GIT_AUTHOR_NAME: 'Alex Demo',
    GIT_AUTHOR_EMAIL: 'alex@example.test',
    GIT_COMMITTER_NAME: 'Alex Demo',
    GIT_COMMITTER_EMAIL: 'alex@example.test',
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

  const session = async (viewport, mobile) => {
    const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale: 'fr-FR', serviceWorkers: 'block' })
    await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
    const login = await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
    assert.ok(login.ok())
    const projects = await (await context.request.get(`${base}/api/projects`)).json()
    const project = projects.find((entry) => entry.name === 'Nimbus')
    const conversations = await (await context.request.get(`${base}/api/projects/${project.id}/conversations`)).json()
    const hero = conversations.find((entry) => entry.title === 'Add offline caching for forecasts')
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${base}/p/${project.id}/c/${hero.id}`)
    return { context, page, errors, hero }
  }


  // Under the thumb on a phone: a row of the same eight tabs, the last ones behind « Plus ».
  const verifyStrip = async (page, panel, buttons) => {
    const { width, height } = page.viewportSize()
    // It comes in from the right.
    await panel.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)))
    const title = () => panel.locator('.screen-bar-title').filter({ visible: true }).last().innerText()
    const boxes = await buttons.evaluateAll((nodes) => nodes.map((node) => {
      const r = node.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    }))
    assert.ok(boxes.every((box) => box.y === boxes[0].y && box.width >= 44 && box.height >= 44), JSON.stringify(boxes))
    assert.ok(boxes.every((box, i) => !i || box.x > boxes[i - 1].x))
    assert.ok(boxes.at(-1).x + boxes.at(-1).width <= width && boxes[0].y + boxes[0].height <= height)
    const shown = await buttons.count() - 1
    for (let i = 0; i < shown; i++) {
      const button = buttons.nth(i)
      await button.click()
      assert.equal(await button.getAttribute('aria-pressed'), 'true')
      assert.ok((await title()).length > 0)
    }
    const more = buttons.last()
    await more.click()
    const names = await page.getByRole('dialog').locator('.list-row').evaluateAll((nodes) => nodes.map((node) => node.textContent.trim()))
    assert.equal(shown + names.length, 8, `no tab is lost on the way: ${names}`)
    for (const [i, name] of names.entries()) {
      if (i > 0) await more.click()
      await page.getByRole('dialog').getByRole('button', { name, exact: true }).click()
      await page.locator('.sg-sheet').waitFor({ state: 'detached' })
      assert.equal(await title(), name)
    }
    await buttons.first().click()
    await page.waitForTimeout(250)
    await page.screenshot({ path: `/tmp/sillage-rail-${width}.png` })
    assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth))
    const close = panel.getByRole('button', { name: 'Fermer le panneau', exact: true }).filter({ visible: true })
    const closeBox = await close.boundingBox()
    assert.ok(closeBox.x >= 0 && closeBox.x < 16)
    await close.click()
    await panel.waitFor({ state: 'detached' })
  }

  for (const width of [1440, 390, 320]) {
    const { page, context, errors } = await session({ width, height: 900 }, width < 700)
    await page.getByRole('button', { name: 'Ouvrir le panneau', exact: true }).click()
    const panel = page.locator('[data-panel="workspace"]')
    const rail = panel.getByRole('navigation')
    await rail.waitFor()
    const buttons = rail.getByRole('button')
    if (width < 700) {
      await verifyStrip(page, panel, buttons)
      assert.deepEqual(errors, [])
      await context.close()
      console.log(`Bande vérifiée à ${width}px`)
      continue
    }
    assert.equal(await buttons.count(), 8)
    const boxes = await buttons.evaluateAll((nodes) => nodes.map((node) => {
      const r = node.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    }))
    assert.ok(boxes.every((box) => box.x === boxes[0].x && box.width >= 36 && box.height >= 36))
    assert.ok(boxes.every((box, i) => !i || box.y > boxes[i - 1].y))
    for (let i = 0; i < 8; i++) {
      const button = buttons.nth(i)
      await button.click()
      assert.equal(await button.getAttribute('aria-pressed'), 'true')
      assert.ok((await panel.getByRole('heading', { level: 2 }).first().innerText()).length > 0)
    }
    await rail.getByRole('button', { name: 'Fichiers', exact: true }).click()
    await page.waitForTimeout(250)
    await page.screenshot({ path: `/tmp/sillage-rail-${width}.png` })
    assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth))
    const close = panel.getByRole('button', { name: 'Fermer le panneau', exact: true })
    const closeBox = await close.boundingBox()
    assert.ok(closeBox.x + closeBox.width <= width)
    await close.click()
    await panel.waitFor({ state: 'detached' })
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`Rail vérifié à ${width}px`)
  }
} finally {
  await browser?.close()
  for (const child of processes.reverse()) child.kill('SIGTERM')
  await delay(400)
  await rm(data, { recursive: true, force: true })
}
