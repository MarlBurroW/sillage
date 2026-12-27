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

// The shell's keyboard shortcuts: each one acts, none steals a key from a field, a terminal or a dialog.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-shortcuts-check-'))
const shots = process.env.SILLAGE_CHECK_SHOTS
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
  await context.addInitScript(() => {
    localStorage.setItem('sillage.locale', 'fr')
    localStorage.setItem('sillage.tour.done', '1')
  })
  const login = await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
  assert.ok(login.ok())
  const projects = await (await context.request.get(`${base}/api/projects`)).json()
  const project = projects.find((entry) => entry.name === 'Nimbus')
  const conversations = await (await context.request.get(`${base}/api/projects/${project.id}/conversations`)).json()
  const hero = conversations.find((entry) => entry.title === 'Add offline caching for forecasts')
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const path = () => new URL(page.url()).pathname
  const column = page.locator('[data-nav-column]')
  const composer = page.locator('[data-composer-input]:visible')
  const help = page.locator('[data-shortcuts-dialog]')

  await page.goto(`${base}/p/${project.id}/c/${hero.id}`)
  await composer.waitFor()
  const order = () => column.locator('[data-sidebar-session] a').evaluateAll((links) => links.map((link) => link.pathname))
  let rows = await order()
  // The field may be there before the topics, which regroup the column as they come.
  for (let still = 0; still < 5; still++) {
    await page.waitForTimeout(150)
    const now = await order()
    if (now.join() !== rows.join()) still = -1
    rows = now
  }
  const at = rows.indexOf(`/p/${project.id}/c/${hero.id}`)
  assert.ok(at >= 0 && at + 1 < rows.length, rows.join(' '))

  // Alt ↓ / ↑ follow the column's order, from the page and from inside the message field.
  await page.keyboard.press('Alt+ArrowDown')
  await page.waitForURL((url) => url.pathname === rows[at + 1])
  await composer.waitFor()
  await composer.click()
  await page.keyboard.press('Alt+ArrowUp')
  await page.waitForURL((url) => url.pathname === rows[at])
  await composer.waitFor()

  // / reaches the message field, then types itself once there.
  await page.evaluate(() => (document.activeElement instanceof HTMLElement) && document.activeElement.blur())
  await page.keyboard.press('/')
  assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-composer-input')), true, '/ focuses the composer')
  assert.equal(await composer.inputValue(), '', 'the slash that focused the field is not typed')
  await page.keyboard.press('/')
  assert.equal(await composer.inputValue(), '/', 'inside the field, / is a character')
  await page.keyboard.press('Shift+?')
  assert.equal(await help.count(), 0, '? while typing is a character')
  await composer.fill('')

  // Ctrl . opens and closes the panel; Ctrl B folds and unfolds the column.
  const panel = page.locator('[data-panel="workspace"]')
  const panelWas = await panel.isVisible()
  await page.keyboard.press('Control+.')
  await page.waitForFunction((was) => Boolean(document.querySelector('[data-panel="workspace"]')?.checkVisibility()) !== was, panelWas)
  await page.keyboard.press('Control+.')
  await page.waitForFunction((was) => Boolean(document.querySelector('[data-panel="workspace"]')?.checkVisibility()) === was, panelWas)
  await page.keyboard.press('Control+b')
  await column.waitFor({ state: 'detached' })
  await page.keyboard.press('Control+b')
  await column.waitFor()

  // ? opens the list; while it is open, other shortcuts stand still; Escape closes it.
  await page.evaluate(() => (document.activeElement instanceof HTMLElement) && document.activeElement.blur())
  await page.keyboard.press('Shift+?')
  await help.getByText('Raccourcis clavier', { exact: true }).waitFor()
  assert.equal(await help.locator('dt').count(), 9)
  if (shots) await page.screenshot({ path: join(shots, 'shortcuts-help.png') })
  const before = path()
  await page.keyboard.press('Alt+ArrowDown')
  assert.equal(path(), before, 'a dialog owns the keyboard')
  await page.keyboard.press('Escape')
  await help.waitFor({ state: 'detached' })

  // The palette lists the help with its key, and opens it.
  await page.keyboard.press('Control+k')
  const search = page.getByRole('combobox')
  await search.waitFor()
  await search.fill('raccourcis')
  const option = page.getByRole('option', { name: /Raccourcis clavier/ })
  await option.waitFor()
  assert.match(await option.innerText(), /\?/)
  if (shots) await page.screenshot({ path: join(shots, 'shortcuts-palette.png') })
  await page.keyboard.press('Enter')
  await help.waitFor()
  await page.keyboard.press('Escape')
  await help.waitFor({ state: 'detached' })

  // Ctrl Shift O opens a new conversation in the current project.
  await page.keyboard.press('Control+Shift+O')
  await page.waitForURL((url) => url.pathname === `/p/${project.id}/c/new`)

  assert.deepEqual(errors, [])
  console.log('shortcuts UI check: OK')
} finally {
  await browser?.close()
  for (const child of processes) child.kill()
  await rm(data, { recursive: true, force: true })
}
