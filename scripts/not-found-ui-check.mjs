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

// Dead links (a deleted session, a removed project, an unknown address) must say so and lead
// somewhere that exists, instead of offering a retry or silently landing on home.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-not-found-check-'))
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
  const missing = '00000000-0000-0000-0000-000000000000'

  for (const [label, viewport, mobile] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 390, height: 844 }, true]]) {
    const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale: 'fr-FR', serviceWorkers: 'block' })
    await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
    const login = await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
    assert.ok(login.ok())
    const projects = await (await context.request.get(`${base}/api/projects`)).json()
    const project = projects.find((entry) => entry.name === 'Nimbus')
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const notFound = page.locator('[data-page-not-found]')
    const expect = async (path, title, button, name) => {
      await page.goto(`${base}${path}`)
      await notFound.getByText(title, { exact: true }).waitFor()
      // The shell's phone header and the page's own bar must not both offer a way out.
      // An address the app does not know has no page above it: its button is the way out.
      if (mobile) assert.equal(await page.locator('[data-back]:visible').count(), path === '/nulle-part' ? 0 : 1, `${path}: one way out`)
      assert.equal(await page.getByRole('button', { name: 'Réessayer' }).count(), 0, `${path}: a 404 offers no retry`)
      if (shots) await page.screenshot({ path: join(shots, `not-found-${label}-${name}.png`) })
      await notFound.getByRole('button', { name: button, exact: true }).click()
      await notFound.waitFor({ state: 'detached' })
    }

    // A deleted session leads to a new conversation in its project, and the dead address leaves history.
    await expect(`/p/${project.id}/c/${missing}`, 'Conversation introuvable', 'Nouvelle conversation', 'conversation')
    assert.equal(new URL(page.url()).pathname, `/p/${project.id}/c/new`)
    await expect(`/discussions/${missing}`, 'Conversation introuvable', 'Nouvelle conversation', 'discussion')
    assert.equal(new URL(page.url()).pathname, '/discussions/new')

    // A removed project: page and column both say it is missing, never that there are no projects.
    for (const [suffix, name] of [['', 'project'], ['/board', 'board'], ['/c/new', 'draft']]) {
      await page.goto(`${base}/p/${missing}${suffix}`)
      await notFound.getByText('Projet introuvable', { exact: true }).waitFor()
      if (mobile) assert.equal(await page.locator('[data-back]:visible').count(), 1, `${suffix}: one way out`)
      if (shots) await page.screenshot({ path: join(shots, `not-found-${label}-${name}.png`) })
      if (!mobile) {
        assert.equal(await page.locator('[data-nav-column]').getByText('Aucun projet', { exact: true }).count(), 0)
        assert.equal(await page.locator('[data-nav-column]').getByText('Projet introuvable', { exact: true }).count(), 1)
      }
    }

    // An unknown address stays put and says so, inside the shell.
    await expect('/nulle-part', 'Page introuvable', 'Retour à l’accueil', 'route')
    assert.notEqual(new URL(page.url()).pathname, '/nulle-part')

    assert.deepEqual(errors, [], `${label}: page errors`)
    await context.close()
  }
  console.log('not-found UI check: OK')
} finally {
  await browser?.close()
  for (const child of processes) child.kill()
  await rm(data, { recursive: true, force: true })
}
