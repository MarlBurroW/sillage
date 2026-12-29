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

// Measure all seven empty states in an isolated instance without touching production.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-panel-empty-check-'))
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
  // This check creates a fresh Claude session to get a genuinely empty journal. A disabled CLI refuses new sessions
  // (503 cli_disabled), so Claude stays enabled but points at a binary that does not exist:
  // creating a session never launches the CLI, and nothing can reach the real `claude`.
  await writeFile(config, `[agents.claude]\nbinary = ${JSON.stringify(join(data, 'claude-absent'))}\n[agents.codex]\nenabled = false\n`)
  const env = {
    ...process.env,
    // The demo repository has no identity: git uses the environment's identity.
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
    await context.addInitScript(() => {
      localStorage.setItem('sillage.locale', 'fr')
      localStorage.setItem('sillage.panelTree', '0')
    })
    const login = await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
    assert.ok(login.ok())
    const projects = await (await context.request.get(`${base}/api/projects`)).json()
    const project = projects.find((entry) => entry.name === 'Nimbus')
    const conversations = await (await context.request.get(`${base}/api/projects/${project.id}/conversations`)).json()
    const template = conversations.find((entry) => entry.title === 'Add offline caching for forecasts')
    const created = await context.request.post(`${base}/api/projects/${project.id}/conversations`, {
      data: { agent: template.agent, config: template.config, title: 'Vérifier les états vides' },
    })
    assert.equal(created.status(), 201, await created.text())
    const hero = await created.json()
    // The journal stays genuinely empty; only the missing repository is simulated.
    await context.route('**/git/status', (route) => route.fulfill({ json: { repo: null } }))
    await context.route('**/api/actions', (route) => route.fulfill({ json: [] }))
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${base}/p/${project.id}/c/${hero.id}`)
    return { context, page, errors, hero }
  }


  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 667, height: 320 }]) {
    const { page, context, errors } = await session(viewport, viewport.width < 900)
    await page.getByRole('button', { name: 'Ouvrir le panneau', exact: true }).click()
    const panel = page.locator('[data-panel="workspace"]')
    const rail = panel.getByRole('navigation')
    await rail.waitFor()
    const modes = viewport.width === 1440 ? ['docked', 'expanded', 'fullscreen'] : ['default']
    for (const mode of modes) {
      if (mode === 'expanded') await panel.getByRole('button', { name: 'Passer par-dessus la page', exact: true }).click()
      if (mode === 'fullscreen') await panel.getByRole('button', { name: 'Plein écran', exact: true }).click()
      const tops = new Map()
      for (const tab of ['Fichiers', 'Git', 'Historique', 'Terminaux', 'Actions', 'Agents et tâches de fond', 'MCP']) {
        const slot = rail.getByRole('button', { name: tab, exact: true })
        if (viewport.width === 1440 || await slot.count() > 0) await slot.click()
        else {
          await rail.getByRole('button', { name: 'Plus', exact: true }).click()
          await page.getByRole('dialog').getByRole('button', { name: tab, exact: true }).click()
          await page.locator('.sg-sheet').waitFor({ state: 'detached' })
        }
        // A phone never shows an editor with nothing in it: the tree is there instead.
        if (viewport.width !== 1440 && tab === 'Fichiers') {
          await panel.locator('[data-tree-path]:visible').first().waitFor()
          continue
        }
        // A larger screen says it with the tile of every page, at the same height from tool to tool.
        if (viewport.width === 1440) {
          const tile = panel.locator('.desk-state:visible')
          await tile.waitFor()
          await page.waitForTimeout(250)
          const place = await tile.evaluate((node) => {
            const box = node.getBoundingClientRect()
            const tool = node.closest('[data-panel="workspace"]').querySelector('[data-panel-rail]').getBoundingClientRect()
            const panel = node.closest('[data-panel="workspace"]').getBoundingClientRect()
            const glyph = node.firstElementChild.getBoundingClientRect()
            return { dx: glyph.x + glyph.width / 2 - (tool.right + panel.right) / 2, top: glyph.y, fits: node.scrollWidth <= node.clientWidth && box.right <= panel.right + 0.5 }
          })
          assert.ok(Math.abs(place.dx) <= 1 && place.fits, `${tab}, ${mode}: ${JSON.stringify(place)}`)
          tops.set(tab, place.top)
          await page.screenshot({ path: `/var/tmp/sillage-empty-${viewport.width}-${mode}-${tab}.png` })
          continue
        }
        const empty = panel.locator('[data-panel-empty]:visible')
        await empty.waitFor()
        await page.waitForTimeout(250)
        const geometry = await empty.evaluate((el) => {
          const box = el.getBoundingClientRect()
          const content = el.firstElementChild.getBoundingClientRect()
          const pane = [...el.closest('[data-panel="workspace"]').querySelectorAll('header')].find((node) => node.checkVisibility()).getBoundingClientRect()
          return {
            dx: content.x + content.width / 2 - (box.x + box.width / 2),
            dy: content.y + content.height / 2 - (box.y + box.height / 2),
            paneDx: box.x + box.width / 2 - (pane.x + pane.width / 2),
            fits: el.scrollHeight <= el.clientHeight,
            topVisible: content.top >= box.top,
            noHorizontalOverflow: el.scrollWidth <= el.clientWidth,
          }
        })
        assert.ok(Math.abs(geometry.dx) <= 1, `${tab}: centrage horizontal ${JSON.stringify(geometry)}`)
        assert.ok(Math.abs(geometry.paneDx) <= 1, `${tab}: largeur du panneau ${JSON.stringify(geometry)}`)
        if (geometry.fits) assert.ok(Math.abs(geometry.dy) <= 1, `${tab}: centrage vertical ${JSON.stringify(geometry)}`)
        assert.ok(geometry.topVisible && geometry.noHorizontalOverflow, `${tab}: débordement ${JSON.stringify(geometry)}`)
        await page.screenshot({ path: `/var/tmp/sillage-empty-${viewport.width}-${mode}-${tab}.png` })
      }
      // Under the bar, or under the row of keys of the tools that have one.
      assert.ok(new Set([...tops.values()].map(Math.round)).size <= 2, `${mode}: ${JSON.stringify([...tops])}`)
    }
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`Sept états vides vérifiés à ${viewport.width} × ${viewport.height}`)
  }
} finally {
  await browser?.close()
  for (const child of processes.reverse()) child.kill('SIGTERM')
  await delay(400)
  await rm(data, { recursive: true, force: true })
}
