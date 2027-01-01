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

// Slow first responses must not look like empty projects. Cached data survives refetches.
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

function run(args, cwd, env, stdio = 'pipe') {
  const child = spawn(process.execPath, args, { cwd, env, stdio })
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
  await writeFile(config, ['claude', 'codex', 'opencode', 'grok', 'antigravity', 'copilot'].map(agent => `[agents.${agent}]\nenabled = false\n`).join(''))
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
  const shots = process.env.SILLAGE_UI_SHOTS ?? await mkdtemp(join(tmpdir(), 'sillage-settings-shots-'))
  await mkdir(shots, { recursive: true })

  for (const viewport of [{ name: 'wide', width: 1440, height: 900 }, { name: 'phone', width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, locale: 'fr-FR', serviceWorkers: 'block', hasTouch: viewport.name === 'phone' })
    await context.addInitScript(() => { localStorage.setItem('sillage.locale', 'fr'); localStorage.setItem('sillage.theme', 'dark') })
    // Every load here is a first one: what the device keeps would show at once (continuity-ui-check).
    await context.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }))
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.setDefaultTimeout(12000)
    await page.goto(base)
    await page.getByRole('textbox', { name: "Nom d'utilisateur", exact: true }).fill('alex')
    await page.getByRole('textbox', { name: 'Mot de passe', exact: true }).fill('sillage-demo')
    await page.getByRole('button', { name: 'Se connecter', exact: true }).click()
    // Beside the page, the sessions stand in a column under their count; on a phone they are a page.
    const phone = viewport.name === 'phone'
    await page.waitForURL(phone ? /\/p\/[^/]+\/sessions$/ : /\/p\/[^/]+\/c\/[^/]+$/)
    const projectId = new URL(page.url()).pathname.split('/')[2]
    const column = page.locator(phone ? '[data-project-sessions]' : '[data-nav-column]')
    const known = column.locator(phone ? '[data-phone-session]' : '.sidebar-sessions-heading .nav-count')
    if (phone) await known.first().waitFor()
    const countKnown = async () => (phone ? String(await known.count()) : known.innerText())

    const threadPath = phone ? await known.first().locator('a').getAttribute('href') : new URL(page.url()).pathname
    /** The sessions of the page on screen: a phone's chevron leads there, from a page still loading as well. */
    const openSessions = async () => {
      if (phone) await page.locator('[data-back]:visible').first().click()
    }
    const reopen = () => (phone ? page.goto(`${base}/p/${projectId}/c/new`) : page.reload())
    let releaseProjects
    let releaseSessions
    let projectsGate = new Promise(resolve => { releaseProjects = resolve })
    let sessionsGate = new Promise(resolve => { releaseSessions = resolve })
    let failSessions = false
    let emptySessions = false
    let failProjects = false
    await page.route('**/api/projects', async route => {
      if (route.request().method() !== 'GET') return route.continue()
      await projectsGate
      if (failProjects) return route.fulfill({ status: 503, json: {} })
      await route.continue()
    })
    await page.route('**/api/conversations', async route => {
      if (route.request().method() !== 'GET') return route.continue()
      await sessionsGate
      if (failSessions) return route.fulfill({ status: 503, json: {} })
      if (emptySessions) return route.fulfill({ json: [] })
      await route.continue()
    })

    await page.goto(base + '/p/' + projectId + '/c/new')
    await page.locator('[data-page-loading]').waitFor()
    await openSessions()
    await (phone ? page : column).getByRole('status', { name: 'Chargement du projet…' }).waitFor()
    assert.equal(await known.count(), 0)
    await page.screenshot({ path: join(shots, viewport.name + '-project-loading.png') })
    releaseProjects()
    await column.getByRole('link', { name: 'Réglages', exact: true }).waitFor({ state: 'attached' })
    await column.getByRole('status', { name: 'Chargement des sessions…' }).waitFor()
    assert.equal(await known.count(), 0)
    await page.screenshot({ path: join(shots, viewport.name + '-sessions-loading.png') })
    releaseSessions()
    await known.first().waitFor()
    const count = await countKnown()
    assert.ok(Number(count) > 0)

    // A slow manual refresh keeps the known list and count in place.
    sessionsGate = new Promise(resolve => { releaseSessions = resolve })
    await column.locator(phone ? '[data-screen-header]' : '.nav-column-head').getByRole('button', { name: /Actions/ }).click()
    const refreshingList = page.waitForRequest(request => new URL(request.url()).pathname === '/api/conversations')
    await page.getByRole('menuitem', { name: /Rafraîchir/ }).click()
    await refreshingList
    assert.equal(await countKnown(), count)
    assert.equal(await column.getByRole('status', { name: 'Chargement des sessions…' }).count(), 0)
    releaseSessions()

    // Failure is not emptiness; retry without reloading the app.
    failSessions = true
    await reopen()
    await page.locator('h1', { hasText: 'Nouvelle conversation' }).waitFor()
    await openSessions()
    await column.getByRole('alert').waitFor()
    assert.equal(await known.count(), 0)
    // Answered from the click on: the app asks again by itself too, and the button would be gone.
    await column.getByRole('button', { name: 'Réessayer', exact: true }).click()
    failSessions = false
    await known.first().waitFor()

    emptySessions = true
    await reopen()
    await page.locator('h1', { hasText: 'Nouvelle conversation' }).waitFor()
    await openSessions()
    await (phone ? column.getByText('Aucune conversation', { exact: false }) : known.filter({ hasText: /^0$/ })).first().waitFor()
    if (phone) assert.equal(await known.count(), 0)
    assert.equal(await column.getByRole('status', { name: 'Chargement des sessions…' }).count(), 0)
    emptySessions = false

    // Settings and board wait for projects rather than claim the project is missing.
    for (const suffix of ['', '/board']) {
      projectsGate = new Promise(resolve => { releaseProjects = resolve })
      await page.goto(base + '/p/' + projectId + suffix)
      await page.locator('[data-page-loading]').waitFor()
      releaseProjects()
      await page.locator('[data-page-loading]').waitFor({ state: 'hidden' })
      await page.locator('h1').waitFor()
    }

    // A row from the list is enough to open the conversation. Hold both reads to
    // see a cold start, then let the list alone replace the loading screen.
    sessionsGate = new Promise(resolve => { releaseSessions = resolve })
    let releaseThread
    const threadGate = new Promise(resolve => { releaseThread = resolve })
    await page.route('**/api/conversations/' + threadPath.split('/').at(-1), async route => {
      await threadGate
      await route.continue()
    })
    await page.goto(base + threadPath)
    await page.locator('[data-page-loading]').waitFor()
    await page.screenshot({ path: join(shots, viewport.name + '-thread-loading.png') })
    releaseSessions()
    await page.locator(phone ? '[data-session-line]' : '[data-conversation-toolbar]').first().waitFor()
    await page.locator('[data-page-loading]').waitFor({ state: 'hidden' })
    releaseThread()

    failProjects = true
    await page.goto(base + '/p/' + projectId)
    await page.getByRole('alert').first().waitFor()
    failProjects = false
    await page.getByRole('button', { name: 'Réessayer', exact: true }).first().click()
    await page.locator('h1').waitFor()
    assert.deepEqual(errors, [])
    await context.close()
    console.log('Passed: Server ' + viewport.name)
  }
  // Reuse the seeded database under the real Desktop profile, with its launcher cookie.
  const stopped = once(server, 'exit')
  server.kill()
  await stopped
  const desktop = run(['--import', 'tsx', 'src/main.ts'], serverDir, {
    ...env, SILLAGE_PROFILE: 'desktop', SILLAGE_HANDSHAKE_FD: '3',
    SILLAGE_WEB_ROOT: join(webDir, 'dist'),
  }, ['pipe', 'pipe', 'pipe', 'pipe'])
  const handshake = await new Promise((resolve, reject) => {
    let buffer = ''
    desktop.stdio[3].setEncoding('utf8')
    desktop.stdio[3].on('data', chunk => {
      buffer += chunk
      if (buffer.includes('\n')) resolve(JSON.parse(buffer.split('\n')[0]))
    })
    desktop.once('exit', () => reject(new Error(desktop.diagnostics)))
  })
  const desktopBase = 'http://127.0.0.1:' + handshake.port
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  await context.addCookies([{ name: 'sillage_session', value: handshake.session, url: desktopBase }])
  await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  const instance = await context.request.get(desktopBase + '/api/system/instance').then(response => response.json())
  assert.equal(instance.profile, 'desktop')
  const projects = await context.request.get(desktopBase + '/api/projects').then(response => response.json())
  const desk = await context.newPage()
  let releaseDesktop
  const gate = new Promise(resolve => { releaseDesktop = resolve })
  await desk.route('**/api/projects', async route => { await gate; await route.continue() })
  await desk.goto(desktopBase + '/p/' + projects[0].id + '/c/new')
  await desk.locator('[data-page-loading]').waitFor()
  await desk.screenshot({ path: join(shots, 'desktop-project-loading.png') })
  releaseDesktop()
  await desk.getByRole('heading', { name: 'Nouvelle conversation', exact: true }).waitFor()
  await context.close()
  console.log('Project loading check passed (Server wide/phone + Desktop). Screenshots: ' + shots)
} finally {
  await browser?.close()
  // A last Git refresh can still be writing into the disposable repository.
  await Promise.all(processes.map(async child => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const exited = once(child, 'exit')
    child.kill()
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000)
    try { await exited } finally { clearTimeout(timer) }
  }))
  await rm(data, { recursive: true, force: true, maxRetries: 3 })
}
