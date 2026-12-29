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
import { t } from './checks/harness.mjs'
import { fingerOn } from './checks/touch.mjs'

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
  await writeFile(config, ['claude', 'codex', 'opencode', 'grok'].map(agent => `[agents.${agent}]\nenabled = false\n`).join(''))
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
    if (window === window.top && location.origin === origin) { localStorage.setItem('sillage.locale', 'fr'); localStorage.setItem('sillage.theme', 'dark') }
  }, new URL(base).origin)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(12000)
  // Exercise the browser login and its cookie before entering a known conversation.
  await page.goto(base)
  await page.getByRole('textbox', { name: "Nom d'utilisateur", exact: true }).fill('alex')
  await page.getByRole('textbox', { name: 'Mot de passe', exact: true }).fill('sillage-demo')
  await page.getByRole('button', { name: 'Se connecter', exact: true }).click()
  await page.waitForURL(/\/p\/[^/]+\/c\/[^/]+$/)
  assert.equal(await page.evaluate(() => fetch('/api/auth/me').then(response => response.status)), 200)
  const projects = await (await context.request.get(`${base}/api/projects`)).json()
  const project = projects.find((entry) => entry.name === 'Nimbus')
  const conversations = await (await context.request.get(`${base}/api/projects/${project.id}/conversations`)).json()
  const hero = conversations.find((entry) => entry.title === 'Add offline caching for forecasts')
  // Demo titles are pinned by their author; allow this fixture to exercise agent naming first.
  const unpin = run(['--input-type=module', '-e', "import Database from 'better-sqlite3'; const db = new Database(process.argv[1]); db.prepare('UPDATE conversations SET title_set_by_user = 0 WHERE id = ?').run(process.argv[2]); db.close()", join(data, 'data/sillage.db'), hero.id], serverDir, env)
  assert.equal((await once(unpin, 'exit'))[0], 0, unpin.diagnostics)
  const agentRename = async title => {
    const child = run(['src/mcp/sillage-mcp.mjs'], serverDir, { ...env, SILLAGE_MCP_DB: join(data, 'data/sillage.db'), SILLAGE_MCP_PROJECT: project.id, SILLAGE_MCP_CONVERSATION: hero.id })
    try {
      const response = new Promise((resolve, reject) => {
        let output = ''
        const timeout = setTimeout(() => reject(new Error(`MCP timeout: ${child.diagnostics}`)), 20000)
        child.stdout.on('data', chunk => {
          output += chunk.toString()
          if (output.includes('\n')) { clearTimeout(timeout); resolve(JSON.parse(output.split('\n')[0]).result) }
        })
        child.once('exit', () => { clearTimeout(timeout); reject(new Error(child.diagnostics)) })
      })
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'rename_session', arguments: { title } } }) + '\n')
      return await response
    } finally { child.kill() }
  }
  const shots = process.env.SILLAGE_UI_SHOTS ?? await mkdtemp(join(tmpdir(), 'sillage-sidebar-shots-'))
  await mkdir(shots, { recursive: true })
  const states = ['dirty', 'unmerged', 'merged', 'missing', 'unknown']
  const fixtures = Array.from({ length: 30 }, (_, i) => ({ ...hero,
    id: `fixture-${i}`, title: `Session de travail ${i + 1}`,
    agent: ['codex', 'claude', 'opencode', 'grok'][i % 4],
    favorite: false, archivedAt: null, status: 'cold', worktreeId: `tree-${i}`,
  }))
  await context.route('**/api/conversations', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ json: [...await response.json(), ...fixtures] })
  })
  await context.route(`**/api/projects/${project.id}/worktrees/status`, route => route.fulfill({ json: {
    base: 'main', fresh: true, computedAt: Date.now(), worktrees: fixtures.slice(0, 4).map((entry, i) => ({
      id: entry.worktreeId, name: `design/session-${i}`, path: `/tmp/worktrees/session-${i}`,
      branch: `design/session-${i}`, state: states[i], ahead: 2, behind: 0, modified: 3,
      untracked: 0, conflicts: 0, lastCommitAt: Date.now(), lastEditAt: Date.now(),
      conversations: [{ id: entry.id, link: 'worktree' }],
    })),
  } }))
  await page.goto(`${base}/p/${project.id}/c/${hero.id}`)
  const sidebar = page.locator('.sidebar-layout:visible')
  const rail = sidebar.locator('[data-nav-rail]')
  const column = sidebar.locator('[data-nav-column]')
  const entry = space => rail.locator(`[data-nav-space="${space}"]`)
  // Navigations render in a transition: wait for the state rather than read it once.
  const current = space => rail.locator(`[data-nav-space="${space}"][aria-current="page"]`).waitFor()
  const listed = space => sidebar.locator(`[data-nav-column="${space}"]`).waitFor()
  // The column heading stands where the project switcher was: it must not move with the list.
  const switcher = column.locator('.nav-column-head')
  await switcher.waitFor()
  await sidebar.locator(`[data-sidebar-session="${hero.id}"]`).waitFor()
  await page.screenshot({ path: join(shots, 'desktop.png') })
  const row = id => sidebar.locator(`[data-sidebar-session="${id}"]`)
  const details = id => row(id).locator('[data-session-details]')
  assert.equal((await agentRename('Prévisions météo hors ligne')).isError, undefined)
  await row(hero.id).getByText('Prévisions météo hors ligne', { exact: true }).waitFor()
  await agentRename(hero.title)
  await row(hero.id).getByText(hero.title, { exact: true }).waitFor()
  // The whole list is there: nothing sits above a project's sessions to make it fold.
  await row('fixture-29').waitFor()
  assert.equal(await sidebar.getByRole('button', { name: /Voir les .* sessions/ }).count(), 0)
  const start = column.getByRole('link', { name: t('draft.title'), exact: true })
  assert.equal(await start.innerText(), t('draft.title'))
  const startBox = await start.boundingBox()
  const before = await switcher.boundingBox()
  await sidebar.locator('[data-sidebar-session-scroll]').evaluate(el => { el.scrollTop = el.scrollHeight })
  assert.deepEqual(await switcher.boundingBox(), before)
  assert.deepEqual(await start.boundingBox(), startBox)
  await sidebar.locator('[data-sidebar-session-scroll]').evaluate(el => { el.scrollTop = 0 })

  // Hover and keyboard reveal full metadata. Git is identical in the list and preview.
  for (const [i, state] of states.entries()) {
    const id = `fixture-${i}`
    const button = details(id)
    await button.scrollIntoViewIfNeeded()
    const icon = await button.locator('svg').getAttribute('class')
    const location = page.url()
    // The keys of a line answer the pointer once it is there.
    await row(id).hover()
    await button.click()
    const preview = page.locator('.session-preview-popover')
    await preview.waitFor()
    await preview.locator(`[data-preview-git="${state}"]`).waitFor()
    assert.equal(await preview.locator('[data-preview-git] svg').getAttribute('class'), icon)
    assert.equal(page.url(), location)
    await page.keyboard.press('Escape')
    await preview.waitFor({ state: 'detached' })
    await page.waitForFunction(id => document.activeElement?.getAttribute('data-session-details') === id, id)
  }
  const firstLink = row('fixture-0').locator('.desk-open')
  await entry(`project:${project.id}`).focus()
  await page.mouse.move(800, 20)
  await firstLink.hover()
  await page.getByRole('tooltip').filter({ hasText: 'design/session-0' }).waitFor()
  await page.screenshot({ path: join(shots, 'tooltip.png') })
  await switcher.hover()
  await page.keyboard.press('Escape')
  await page.getByRole('tooltip').waitFor({ state: 'detached' })
  await firstLink.focus()
  await page.getByRole('tooltip').filter({ hasText: 'design/session-0' }).waitFor()
  await page.keyboard.press('Escape')
  await sidebar.getByRole('button', { name: 'Filtrer les sessions' }).click()
  await sidebar.getByRole('searchbox').fill('design/session-1')
  await row('fixture-1').waitFor()
  assert.equal(await sidebar.locator('[data-sidebar-session]').count(), 1)
  await sidebar.getByRole('searchbox').fill('introuvablexyz')
  await sidebar.getByRole('status').filter({ hasText: 'Aucune session ne correspond' }).waitFor()
  // The field stands where the heading was: Escape gives the heading back, with the focus on its key.
  assert.equal(await sidebar.getByRole('button', { name: 'Filtrer les sessions' }).count(), 0)
  await page.keyboard.press('Escape')
  await row('fixture-2').waitFor()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Filtrer les sessions')
  await page.keyboard.press('Enter')
  await sidebar.getByRole('searchbox').fill('design/session-1')
  await row('fixture-2').waitFor({ state: 'detached' })
  await sidebar.getByRole('button', { name: t('shell.sessions.clear'), exact: true }).click()
  await row('fixture-2').waitFor()

  // The rail selects a space: every project is reachable from its last entry, which also chooses
  // the ones the rail keeps (rail-projects-ui-check covers that panel).
  const atlas = projects.find((item) => item.name === 'Atlas API')
  await rail.locator('[data-nav-add-project]').click()
  const picker = page.getByRole('dialog', { name: 'Projets du rail' })
  await picker.getByRole('searchbox', { name: 'Rechercher un projet…' }).fill('atlas')
  await picker.getByRole('button', { name: 'Atlas API', exact: true }).click()
  await switcher.filter({ hasText: 'Atlas API' }).waitFor()
  await current(`project:${atlas.id}`)
  await entry(`project:${project.id}`).click()
  await page.waitForURL(`**/c/${hero.id}`)
  await listed(`project:${project.id}`)
  // Pressing the current space folds its column and keeps the rail; pressing again restores it.
  await entry(`project:${project.id}`).click()
  await column.waitFor({ state: 'detached' })
  assert.ok(await rail.isVisible())
  assert.equal(await page.locator('[data-sidebar-restore]').count(), 0)
  await entry(`project:${project.id}`).click()
  await column.waitFor()
  // Activity lists across projects beside its wall; a row opens its session over it without leaving.
  await entry('activity').click()
  await column.locator('[data-nav-activity]').waitFor()
  await page.waitForURL('**/wall')
  await page.screenshot({ path: join(shots, 'activity.png') })
  const waiting = column.locator('[data-nav-activity] [data-sidebar-session]').first()
  const waitingId = await waiting.getAttribute('data-sidebar-session')
  await waiting.locator('.desk-open').click()
  await page.waitForURL(`**/wall?*tile=${waitingId}`)
  await page.locator('.wall-session-frame [data-composer-input]').waitFor()
  await current('activity')
  await listed('activity')
  // The pages of the settings are listed where the sessions were.
  await entry('settings').click()
  await page.waitForURL('**/settings/**')
  await listed('settings')
  await current('settings')
  // The project comes back where it was left: the wall did not change its last session.
  await entry(`project:${project.id}`).click()
  await page.waitForURL(`**/c/${hero.id}`)
  await row(hero.id).waitFor()
  await row(hero.id).hover()
  await row(hero.id).locator('[data-session-menu]').click()
  await page.getByRole('menuitem', { name: /Renommer/ }).waitFor()
  await page.getByRole('menuitem', { name: /Archiver/ }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'detached' })

  await row(hero.id).hover()
  await row(hero.id).locator('[data-session-menu]').click()
  await page.getByRole('menuitem', { name: 'Renommer', exact: true }).click()
  const rename = sidebar.getByRole('textbox')
  await rename.fill('Cache hors ligne')
  await rename.press('Enter')
  await row(hero.id).getByText('Cache hors ligne', { exact: true }).waitFor()
  assert.match((await agentRename('Remplacement par le LLM')).content[0].text, /The user chose the title/)
  const protectedSession = await (await context.request.get(`${base}/api/conversations/${hero.id}`)).json()
  assert.equal(protectedSession.title, 'Cache hors ligne')
  await row(hero.id).hover()
  await row(hero.id).locator('[data-session-menu]').click()
  await page.getByRole('menuitem', { name: 'Mettre en favori', exact: true }).click()
  await entry('activity').click()
  await sidebar.locator('#sidebar-favorites').getByText('Cache hors ligne', { exact: true }).waitFor()
  // A row outside its project names it.
  await sidebar.locator('#sidebar-favorites [data-session-project]').filter({ hasText: 'Nimbus' }).waitFor()
  await entry(`project:${project.id}`).click()
  // Leaving the wall is a navigation: the project's list replaces Activity's once it renders.
  await listed(`project:${project.id}`)
  await row(hero.id).hover()
  await row(hero.id).locator('[data-session-menu]').click()
  await page.getByRole('menuitem', { name: 'Retirer des favoris', exact: true }).click()
  await row(hero.id).hover()
  await row(hero.id).locator('[data-session-menu]').click()
  await page.getByRole('menuitem', { name: 'Renommer', exact: true }).click()
  await rename.fill(hero.title)
  await rename.press('Enter')
  await row(hero.id).getByText(hero.title, { exact: true }).waitFor()
  // The column's menu takes its project off the rail: still open, it shows apart until kept again.
  await column.getByRole('button', { name: 'Actions du projet Nimbus' }).click()
  await page.getByRole('menuitem', { name: 'Retirer du rail', exact: true }).click()
  await rail.locator(`[data-nav-visiting][data-nav-space="project:${project.id}"]`).waitFor()
  await column.getByRole('button', { name: 'Actions du projet Nimbus' }).click()
  await page.getByRole('menuitem', { name: 'Ajouter au rail', exact: true }).click()
  await page.waitForFunction(() => document.querySelectorAll('[data-nav-rail] [data-nav-visiting]').length === 0)

  for (const width of [200, 264, 320, 480]) {
    await page.evaluate(width => document.documentElement.style.setProperty('--sidebar-desktop-width', `${width}px`), width)
    assert.ok(await sidebar.evaluate(el => el.scrollWidth <= el.clientWidth), `Sidebar fits ${width}px`)
    assert.ok(await start.evaluate(link => {
      const label = link.querySelector('span').getBoundingClientRect()
      const box = link.getBoundingClientRect()
      return box.width >= link.parentElement.clientWidth - 24 && label.left >= box.left && label.right <= box.right
        && label.top >= box.top && label.bottom <= box.bottom
    }), `New conversation stays legible at ${width}px`)
    await page.screenshot({ path: join(shots, `width-${width}.png`) })
  }
  // Navigation does not reopen the project panel.
  await page.evaluate(() => localStorage.setItem('sillage.panelOpen', '0'))
  await page.reload()
  const other = conversations.find(entry => entry.id !== hero.id && !entry.archivedAt && !entry.scheduleId)
  await row(other.id).locator('.desk-open').click()
  await page.waitForURL(`**/c/${other.id}`)
  assert.equal(await page.locator('[data-panel="workspace"]').count(), 0)

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'fr-FR', serviceWorkers: 'block', storageState: await context.storageState() })
  const phone = await mobile.newPage()
  phone.setDefaultTimeout(12000)
  phone.on('pageerror', error => errors.push(error.message))
  await phone.goto(`${base}/p/${project.id}/c/${hero.id}`)
  // A phone has pages for the rail and its column: the bar under the lists, and the sessions as a list.
  await phone.locator('[data-back]').first().tap()
  await phone.locator('[data-tab=activity]').tap()
  await phone.waitForURL('**/wall')
  await phone.screenshot({ path: join(shots, 'mobile-activity.png') })
  await phone.locator('[data-tab=projects]').tap()
  const phoneRow = phone.locator(`[data-phone-session="${hero.id}"]`)
  const finger = await fingerOn(phone)
  const preview = phone.locator('[data-session-details-sheet]')
  const openDetails = async () => {
    await finger.hold(phoneRow)
    await phone.getByRole('menuitem', { name: 'Détails', exact: true }).tap()
    await preview.waitFor()
    // Measured once risen, however busy the machine.
    await preview.evaluate((sheet) => Promise.all(sheet.getAnimations().map((animation) => animation.finished)))
  }
  await openDetails()
  await phone.screenshot({ path: join(shots, 'mobile-preview.png') })
  const box = await preview.boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844.5, JSON.stringify(box))
  await phone.screenshot({ path: join(shots, 'mobile-preview.png') })
  await phone.keyboard.press('Escape')
  await preview.waitFor({ state: 'detached' })
  assert.ok(await phoneRow.isVisible(), 'Closing details must leave the list')
  await finger.hold(phoneRow)
  await phone.getByRole('menuitem', { name: /Renommer/ }).waitFor()
  await phone.keyboard.press('Escape')
  await phone.screenshot({ path: join(shots, 'mobile.png') })
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await phone.getByRole('menu').waitFor({ state: 'detached' })
  await phone.setViewportSize({ width: 320, height: 568 })
  await openDetails()
  await phone.screenshot({ path: join(shots, 'mobile-small.png') })
  const small = await preview.boundingBox()
  assert.ok(small.x >= 0 && small.x + small.width <= 320 && small.y >= 0 && small.y + small.height <= 568.5, JSON.stringify(small))
  await preview.getByRole('button', { name: 'Fermer', exact: true }).tap()
  await preview.waitFor({ state: 'detached' })
  await phone.locator('[data-new-conversation]').tap()
  await phone.waitForURL(`**/p/${project.id}/c/new`)
  // Reopen the disposable database with the Desktop launcher contract. No Electron required.
  await mobile.close()
  await context.close()
  const stopped = once(server, 'exit')
  server.kill('SIGTERM')
  await stopped
  const webDist = join(data, 'web-dist')
  const build = run([join(webDir, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', webDist], webDir, { ...env, NODE_ENV: 'production' })
  const [buildCode] = await once(build, 'exit')
  assert.equal(buildCode, 0, build.diagnostics)
  const desktopPort = await freePort()
  const desktop = run(['--import', 'tsx', 'src/main.ts'], serverDir, {
    ...env, SILLAGE_PROFILE: 'desktop', SILLAGE_HANDSHAKE_FD: '3',
    SILLAGE_PORT: String(desktopPort), SILLAGE_WEB_ROOT: webDist,
  }, ['pipe', 'pipe', 'pipe', 'pipe'])
  const handshake = await new Promise((resolve, reject) => {
    let buffer = ''
    desktop.stdio[3].setEncoding('utf8')
    desktop.stdio[3].on('data', chunk => {
      buffer += chunk
      if (buffer.includes('\n')) resolve(JSON.parse(buffer.slice(0, buffer.indexOf('\n'))))
    })
    desktop.once('exit', () => reject(new Error(desktop.diagnostics)))
  })
  const desktopBase = `http://127.0.0.1:${handshake.port}`
  const local = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
  await local.addCookies([{ name: 'sillage_session', value: handshake.session, url: desktopBase }])
  await local.addInitScript(() => { localStorage.setItem('sillage.locale', 'fr'); localStorage.setItem('sillage.theme', 'dark') })
  const desk = await local.newPage()
  desk.on('pageerror', error => errors.push(error.message))
  await desk.goto(`${desktopBase}/p/${project.id}/c/${hero.id}`)
  const localSidebar = desk.locator('.sidebar-layout')
  await localSidebar.locator(`[data-sidebar-session="${hero.id}"]`).waitFor()
  assert.equal(await localSidebar.getByRole('button', { name: 'Menu du compte' }).count(), 0)
  await localSidebar.locator(`[data-sidebar-session="${hero.id}"]`).hover()
  await localSidebar.locator(`[data-session-details="${hero.id}"]`).click()
  await desk.locator('.session-preview-popover').waitFor()
  await desk.keyboard.press('Escape')
  await desk.screenshot({ path: join(shots, 'desktop-edition.png') })
  assert.deepEqual(errors, [])
  console.log(`Navigation verified: rail, columns, folding, activity, symbols, rich previews, keyboard, touch, filtering, panel navigation. Screenshots: ${shots}`)
} finally {
  await browser?.close()
  await Promise.all(processes.map(async (child) => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const stopped = once(child, 'exit')
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000)
    await stopped
    clearTimeout(timer)
  }))
  await rm(data, { recursive: true, force: true })
}
