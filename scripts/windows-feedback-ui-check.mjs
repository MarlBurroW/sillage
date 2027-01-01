import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Windows user feedback (October 20, 2026): CLI installation progress, hideable
// missing CLIs, table-cell text selection, sidebar right-click. Real components/API,
// temporary database. Codex/Grok are made absent by hiding them from the server's PATH.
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
  // Since 2eface80f, only CLIs configured under their default name are installable: a custom path
  // would not be satisfied by the package Sillage installs, so a missing "/nonexistent/codex" gets
  // no install row. Keep the default names and drop from PATH every directory holding codex or grok
  // (the managed prefix lives in the fresh data directory). Grok also falls back to its official
  // installer's ~/.grok/bin, so the server gets an empty home (with a Git identity, which the demo
  // seed's commits need without the user's ~/.gitconfig). Claude and Antigravity get absolute
  // paths, which are never installable, so exactly the two CLIs under test offer a row whatever
  // this machine has installed; Claude keeps its real binary, so its card stays selectable.
  const home = join(data, 'home')
  await mkdir(home)
  const pathDirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  const holds = (dir, name) => existsSync(join(dir, name))
  const claudeBinary = pathDirs.map((dir) => join(dir, 'claude')).find((file) => existsSync(file)) ?? '/nonexistent/claude'
  await writeFile(config, `[agents.opencode]\nenabled = false\n[agents.claude]\nbinary = ${JSON.stringify(claudeBinary)}\n[agents.antigravity]\nbinary = "/nonexistent/agy_acp_server.par"\n`)
  const env = {
    ...process.env,
    PATH: pathDirs.filter((dir) => !holds(dir, 'codex') && !holds(dir, 'grok')).join(delimiter),
    HOME: home,
    USERPROFILE: home,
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
  delete env.NODE_ENV
  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  await Promise.all([ready(`http://127.0.0.1:${apiPort}/api/health`, server), ready(base, vite)])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  const [seedCode] = await once(seed, 'exit')
  assert.equal(seedCode, 0, seed.diagnostics)

  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'fr-FR', serviceWorkers: 'block' })
  await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  assert.ok((await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
  const projects = await (await context.request.get(`${base}/api/projects`)).json()
  const project = projects.find((entry) => entry.name === 'Nimbus')
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))

  // 1. Deux CLI manquants, deux agents « à installer », chacun masquable.
  await page.goto(`${base}/p/${project.id}/c/new?agent=claude`)
  const agents = page.getByRole('radiogroup', { name: 'Agent' }).getByRole('radio')
  await agents.and(page.getByRole('radio', { name: 'Codex, à installer', exact: true })).click()
  await page.getByText(/Codex n'est pas installé/).waitFor()
  await page.getByRole('button', { name: 'Installer Codex', exact: true }).waitFor()
  await agents.and(page.getByRole('radio', { name: 'Grok Build, à installer', exact: true })).click()
  await page.getByText(/Grok Build n'est pas installé/).waitFor()
  await agents.and(page.locator('[data-choice=codex]')).click()
  assert.equal(await agents.count(), 6, 'All six CLIs are offered')
  await page.screenshot({ path: '/tmp/sillage-wf-install-rows.png', fullPage: true })
  // The missing CLI disappears optimistically. A reload before the PATCH reaches
  // the server can cancel it. Keep the second write pending to check both states.
  let releasePreference
  const preference = new Promise(resolve => { releasePreference = resolve })
  await page.route('**/api/me/settings', async route => {
    const request = route.request()
    if (request.method() === 'PATCH' && request.postDataJSON()?.hiddenAgents?.includes('grok')) {
      await preference
    }
    await route.continue()
  })
  const saving = () => page.waitForResponse(response => {
    const request = response.request()
    return new URL(response.url()).pathname === '/api/me/settings' && request.method() === 'PATCH'
      && Array.isArray(request.postDataJSON()?.hiddenAgents)
  })
  const codexSaved = saving()
  await page.getByRole('button', { name: 'Ne plus proposer' }).click()
  await page.getByText(/Codex n'est pas installé/).waitFor({ state: 'detached' })
  await page.getByText(/Masqués tant qu’ils ne sont pas installés : Codex\./).waitFor()
  assert.equal(await agents.count(), 5, 'Codex is hidden')
  // The field goes back to an agent that can answer.
  assert.equal(await agents.and(page.locator('[data-choice=claude]')).isChecked(), true)
  assert.deepEqual((await (await codexSaved).json()).hiddenAgents, ['codex'])
  await agents.and(page.locator('[data-choice=grok]')).click()
  const grokSaved = saving()
  await page.getByRole('button', { name: 'Ne plus proposer' }).click()
  await page.getByText(/Masqués tant qu’ils ne sont pas installés : Codex, Grok Build\./).waitFor()
  assert.equal(await agents.count(), 4, 'Claude, OpenCode, Antigravity and Copilot remain')
  releasePreference()
  assert.deepEqual((await (await grokSaved).json()).hiddenAgents, ['codex', 'grok'])
  // Hiding belongs to the account and survives reload.
  await page.reload()
  await page.getByText(/Masqués tant qu’ils ne sont pas installés : Codex, Grok Build\./).waitFor()
  const settings = await (await context.request.get(`${base}/api/me/settings`)).json()
  assert.deepEqual(settings.hiddenAgents, ['codex', 'grok'])
  await page.screenshot({ path: '/tmp/sillage-wf-install-hidden.png', fullPage: true })
  await page.getByRole('button', { name: 'Afficher', exact: true }).click()
  await agents.and(page.locator('[data-choice=codex]')).click()
  await page.getByText(/Codex n'est pas installé/).waitFor()
  assert.equal(await agents.count(), 6)

  // 2. Installation progress: inject “running” into probe response because real
  //    installation takes several minutes.
  await page.route('**/api/agents', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    for (const entry of body.agents) {
      if (entry.agent === 'codex') {
        entry.install = { status: 'running', version: entry.preferredVersion, startedAt: Date.now() - 83_000, fetched: 14, current: 'codex-0.163.0.tgz' }
      }
    }
    await route.fulfill({ response, json: body })
  })
  await page.reload()
  await agents.and(page.locator('[data-choice=codex]')).click()
  await page.getByRole('status').getByText(/Installation de Codex/).waitFor()
  await page.getByText('Téléchargement de codex-0.163.0.tgz, 14 fichiers reçus', { exact: true }).waitFor()
  await page.getByText(/^1 min 2[3-6] s$/).waitFor()
  assert.equal(await page.getByRole('button', { name: /^Installer/ }).count(), 0, 'le bouton laisse la place à l’avancement')
  await page.screenshot({ path: '/tmp/sillage-wf-install-progress.png', fullPage: true })
  await page.unroute('**/api/agents')

  // 3. Right-click a sidebar session, then a project header.
  const row = page.getByRole('link', { name: /Radar tile prefetch|prefetch/i }).first()
  await row.waitFor()
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Renommer' }).waitFor()
  await page.getByRole('menuitem', { name: 'Supprimer' }).waitFor()
  await page.screenshot({ path: '/tmp/sillage-wf-context-conversation.png' })
  await page.keyboard.press('Escape')
  await page.getByRole('menuitem', { name: 'Renommer' }).waitFor({ state: 'detached' })
  // A project's actions sit in its column heading.
  await page.locator('[data-nav-column]').getByRole('button', { name: 'Actions du projet Nimbus', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Board' }).waitFor()
  await page.getByRole('menuitem', { name: 'Renommer' }).waitFor()
  await page.screenshot({ path: '/tmp/sillage-wf-context-project.png' })
  await page.keyboard.press('Escape')

  // 4. Selection started in a cell stays inside it.
  await row.click()
  const cell = page.locator('.sg-table-scroll td', { hasText: 'Tablet' }).first()
  await cell.waitFor()
  const from = await cell.boundingBox()
  const target = await page.locator('.sg-table-scroll td', { hasText: '420 ms' }).first().boundingBox()
  await page.mouse.move(from.x + 4, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + 40, from.y + from.height / 2, { steps: 4 })
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 })
  const selected = await page.evaluate(() => document.getSelection()?.toString() ?? '')
  await page.mouse.up()
  assert.equal(selected, 'Tablet (1024×768)', `sélection confinée à la cellule, obtenu « ${selected} »`)
  await page.screenshot({ path: '/tmp/sillage-wf-table-selection.png' })

  // Phone: no right-click, “…” remains the route; the draft and the installation rows, in the sheet
  // of its agent, fit the width.
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'fr-FR', serviceWorkers: 'block' })
  await mobile.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  await mobile.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
  const phone = await mobile.newPage()
  await phone.goto(`${base}/p/${project.id}/c/new?agent=claude`)
  await phone.locator('[data-draft-chip=agent]').tap()
  await phone.getByText(/Codex n'est pas installé/).waitFor()
  await delay(800)
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await phone.screenshot({ path: '/tmp/sillage-wf-mobile.png', fullPage: true })
  await mobile.close()

  // 5. Sillage Desktop: one account, so no private/shared choice at project creation
  //    or badge in settings. Simulate without Electron as onboarding-ui-check does:
  //    SILLAGE_PROFILE=desktop, handshake on descriptor 3; web comes from a build,
  //    desktop window does not use Vite.
  const webDist = join(data, 'web-dist')
  const build = run([join(webDir, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', webDist], webDir, { ...env, NODE_ENV: 'production' })
  const [buildCode] = await once(build, 'exit')
  assert.equal(buildCode, 0, build.diagnostics)
  const desktop = run(['--import', 'tsx', 'src/main.ts'], serverDir, {
    ...env,
    SILLAGE_PROFILE: 'desktop',
    SILLAGE_HANDSHAKE_FD: '3',
    SILLAGE_PORT: String(await freePort()),
    SILLAGE_DATA_DIR: join(data, 'desktop-data'),
    SILLAGE_WEB_ROOT: webDist,
  }, ['pipe', 'pipe', 'pipe', 'pipe'])
  const handshake = await new Promise((resolve, reject) => {
    let buffer = ''
    desktop.stdio[3].setEncoding('utf8')
    desktop.stdio[3].on('data', (chunk) => {
      buffer += chunk
      const end = buffer.indexOf('\n')
      if (end !== -1) resolve(JSON.parse(buffer.slice(0, end)))
    })
    desktop.once('exit', () => reject(new Error(`serveur bureau arrêté : ${desktop.diagnostics}`)))
  })
  const desktopOrigin = `http://127.0.0.1:${handshake.port}`
  const window = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'fr-FR', serviceWorkers: 'block' })
  await window.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  await window.addCookies([{ name: 'sillage_session', value: handshake.session, url: desktopOrigin }])
  const desk = await window.newPage()
  desk.on('pageerror', (error) => errors.push(error.message))
  await desk.goto(`${desktopOrigin}/`)
  await desk.waitForURL(/\/bienvenue$/)
  // The first run's last button closes it, into the welcome conversation or onto the first
  // project without a CLI: navigating by URL beforehand would lead back to it.
  await desk.getByRole('button', { name: 'Commencer' }).click()
  await desk.getByRole('button', { name: /^(Continuer avec |Terminer$)/ }).click()
  await desk.waitForURL(/\/(discussions\/[^/]+|projects\/new)$/)
  if (!desk.url().endsWith('/projects/new')) await desk.goto(`${desktopOrigin}/projects/new`)
  await desk.getByLabel('Nom du projet', { exact: true }).waitFor()
  assert.equal(await desk.locator('[data-start-visibility]').count(), 0, 'pas de choix privé/partagé en bureau')
  await desk.screenshot({ path: '/tmp/sillage-wf-desktop-new-project.png', fullPage: true })
  const workspace = join(data, 'desktop-workspace')
  await mkdir(workspace)
  const created = await (await window.request.post(`${desktopOrigin}/api/projects`, { data: { name: 'Essai', workspacePath: workspace } })).json()
  assert.ok(created.id, JSON.stringify(created))
  await desk.goto(`${desktopOrigin}/p/${created.id}`)
  await desk.getByRole('heading', { level: 1, name: 'Réglages du projet' }).waitFor()
  assert.equal(await desk.locator('main').getByLabel('Nom', { exact: true }).first().inputValue(), 'Essai')
  assert.match(await desk.title(), /Essai/, 'The tab of the browser names the project')
  assert.equal(await desk.getByText(/^(Visibilité|Privé)$/).count(), 0, 'ni badge ni réglage de visibilité en bureau')
  await desk.screenshot({ path: '/tmp/sillage-wf-desktop-project.png', fullPage: true })
  await window.close()

  assert.deepEqual(errors, [])
  console.log('OK : rangs masquables, avancement d’installation, clic droit, sélection en cellule, mobile, bureau sans visibilité.')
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
