import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

// Worktree state on board cards, drawn as in the session list: real server and git on the demo board. The seed already has an
// uncommitted tree (#2) and an unmerged one (#4); this adds a tree just launched (#1, untouched),
// a delivered one (#5), a card with two trees (#6) and a card worked from the main tree (#8).
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-board-worktrees-'))
const shots = process.env.BOARD_SHOTS ?? join(tmpdir(), 'sillage-board-worktrees-shots')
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
  await mkdir(shots, { recursive: true })
  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(data, 'config.toml')
  await writeFile(config, '[agents.claude]\nenabled = false\n[agents.codex]\nenabled = false\n')
  const env = {
    ...process.env,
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

  const repo = join(data, 'data', 'demo', 'nimbus')
  const trees = join(data, 'trees')
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, stdio: 'pipe' }).toString().trim()
  const commit = async (tree, file, message) => {
    await writeFile(join(tree, file), `${message}\n`)
    git(tree, 'add', '-A')
    git(tree, 'commit', '-m', message)
  }
  // Delivered: committed in its tree, then merged.
  const delivered = join(trees, 'onboarding')
  git(repo, 'worktree', 'add', '-b', 'feat/5-onboarding-flow', delivered, 'main')
  await commit(delivered, 'ONBOARDING.md', 'Add the onboarding flow')
  git(repo, 'merge', '--no-ff', 'feat/5-onboarding-flow', '-m', 'Merge feat/5-onboarding-flow')
  // A first attempt left unmerged, and the retry just created next to it.
  const attempt = join(trees, 'dark-map')
  git(repo, 'worktree', 'add', '-b', 'feat/6-dark-map', attempt, 'main')
  await commit(attempt, 'DARK.md', 'Try dark radar tiles')
  const retry = join(trees, 'dark-map-retry')
  git(repo, 'worktree', 'add', '-b', 'feat/6-dark-map-retry', retry, 'main')
  // Launched from the board a minute ago: nothing done yet.
  const fresh = join(trees, 'alerts')
  git(repo, 'worktree', 'add', '-b', 'feat/1-severe-weather-alerts', fresh, 'main')

  const fixture = run(['--import', 'tsx', '--input-type=module', '-e', `
    import { randomUUID } from 'node:crypto'
    import { and, eq } from 'drizzle-orm'
    import { cards, conversations, openDatabase, projects, worktrees } from '@sillage/db'
    import { loadConfig } from './src/config.ts'
    const { db, sqlite } = openDatabase(loadConfig().paths.database)
    const project = db.select().from(projects).where(eq(projects.name, 'Nimbus')).get()
    const source = db.select().from(conversations).where(eq(conversations.projectId, project.id)).get()
    const card = (number) => db.select().from(cards).where(and(eq(cards.projectId, project.id), eq(cards.number, number))).get().id
    const tree = (name, path, createdAt) => {
      const id = randomUUID()
      db.insert(worktrees).values({ id, projectId: project.id, name, path, baseRef: 'main', createdBy: project.ownerId, createdAt }).run()
      return id
    }
    const session = (title, number, worktreeId) => db.insert(conversations).values({
      ...source, id: randomUUID(), worktreeId, title, status: 'idle', cardId: card(number), scheduleId: null, archivedAt: null,
    }).run()
    const hourAgo = Date.now() - 3_600_000
    session('Severe weather alerts', 1, tree('feat/1-severe-weather-alerts', ${JSON.stringify(fresh)}, Date.now()))
    session('Build the onboarding flow', 5, tree('feat/5-onboarding-flow', ${JSON.stringify(delivered)}, hourAgo))
    session('Dark radar tiles', 6, tree('feat/6-dark-map', ${JSON.stringify(attempt)}, hourAgo))
    session('Dark radar tiles, second try', 6, tree('feat/6-dark-map-retry', ${JSON.stringify(retry)}, Date.now()))
    session('Bump Vite in place', 8, null)
    sqlite.close()
  `], serverDir, env)
  const [fixtureCode] = await once(fixture, 'exit')
  assert.equal(fixtureCode, 0, fixture.diagnostics)

  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  const open = async (viewport, mobile, locale = 'fr') => {
    const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale, serviceWorkers: 'block' })
    await context.addInitScript((value) => localStorage.setItem('sillage.locale', value), locale)
    const login = await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
    assert.ok(login.ok())
    const projects = await (await context.request.get(`${base}/api/projects`)).json()
    const project = projects.find((entry) => entry.name === 'Nimbus')
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    return { context, page, errors, project }
  }

  // API: the just-created trees read as untouched, delivered work as merged.
  const desk = await open({ width: 1440, height: 900 }, false)
  const status = await (await desk.context.request.get(`${base}/api/projects/${desk.project.id}/worktrees/status`)).json()
  const byName = new Map(status.worktrees.map((tree) => [tree.name, tree]))
  assert.deepEqual(
    ['feat/1-severe-weather-alerts', 'feat/5-onboarding-flow', 'feat/6-dark-map', 'feat/6-dark-map-retry'].map((name) => [name, byName.get(name)?.state, byName.get(name)?.untouched]),
    [
      ['feat/1-severe-weather-alerts', 'merged', true],
      ['feat/5-onboarding-flow', 'merged', false],
      ['feat/6-dark-map', 'unmerged', false],
      ['feat/6-dark-map-retry', 'merged', true],
    ],
  )

  const { page } = desk
  await page.goto(`${base}/p/${desk.project.id}/board`)
  const tile = (number) => page.locator(`[data-card-tile="${number}"]`)
  const tree = (number) => tile(number).locator('[data-card-worktree]')
  await tree(1).waitFor()
  const states = {}
  for (const number of [1, 2, 4, 5, 6]) states[number] = [await tree(number).getAttribute('data-card-worktree'), await tree(number).innerText()]
  assert.deepEqual(states, {
    1: ['untouched', 'feat/1-severe-weather-alerts'],
    2: ['dirty', 'feat/offline-cache'],
    4: ['unmerged', 'feat/radar-prefetch'],
    5: ['merged', 'feat/5-onboarding-flow'],
    // Two trees: the one left to merge leads, the other is counted.
    6: ['unmerged', 'feat/6-dark-map\n+1'],
  })
  // Main-tree work has no tree to describe: no icon rather than a made-up state.
  await tile(8).getByText('1', { exact: true }).waitFor()
  assert.equal(await tree(8).count(), 0)

  // Same picto, same color as the session's row in the session list.
  const rowIcon = (title) => page.locator('[data-sidebar-session]').filter({ has: page.getByText(title, { exact: true }) }).locator('[data-session-details] svg')
  for (const [number, title] of [[1, 'Severe weather alerts'], [5, 'Build the onboarding flow'], [6, 'Dark radar tiles'], [2, 'Add offline caching for forecasts']]) {
    assert.equal(await tree(number).locator('svg').getAttribute('class'), await rowIcon(title).getAttribute('class'), `card #${number}`)
  }
  assert.equal(await tree(1).getByRole('img').getAttribute('aria-label'), 'Vierge')

  // Hover: what the session preview says, then the card's other trees.
  await tree(6).hover()
  const tooltip = page.getByRole('tooltip')
  await tooltip.waitFor()
  assert.match(await tooltip.innerText(), /À fusionner\s*feat\/6-dark-map\s*Des commits ne sont pas encore intégrés[^]*Vierge\s*feat\/6-dark-map-retry/)
  await page.screenshot({ animations: 'disabled', path: join(shots, 'board-tooltip-desktop.png') })
  // Glide to an empty spot of the board, as a real pointer does: Radix closes on a move past its
  // grace area, which one jump never reports. The rail has tooltips of its own.
  await page.mouse.move(1000, 850, { steps: 12 })
  await tooltip.waitFor({ state: 'hidden' })
  await page.screenshot({ animations: 'disabled', path: join(shots, 'board-desktop.png') })

  // The card panel gives each session its own tree.
  await tile(6).locator('[data-card-open]').click()
  const panel = page.locator('[data-panel]')
  await panel.getByRole('heading', { name: 'Carte #6', exact: true }).waitFor()
  await panel.getByRole('tab', { name: /^Sessions/ }).click()
  const sessionTree = (title) => panel.locator('.board-session').filter({ has: page.getByText(title, { exact: true }) }).locator('.board-session-tree')
  await sessionTree('Dark radar tiles, second try').getByRole('img', { name: 'Vierge', exact: true }).waitFor()
  assert.equal(await sessionTree('Dark radar tiles, second try').innerText(), 'feat/6-dark-map-retry')
  await sessionTree('Dark radar tiles').getByRole('img', { name: 'À fusionner', exact: true }).waitFor()
  assert.equal(await sessionTree('Dark radar tiles').innerText(), 'feat/6-dark-map')
  await page.screenshot({ animations: 'disabled', path: join(shots, 'card-panel-desktop.png') })

  // The session list says the same as the card, including for the fresh tree, and the project's
  // cleanup counter leaves just-launched trees out.
  const row = (title) => page.locator('[data-sidebar-session]').filter({ has: page.getByText(title, { exact: true }) }).locator('[data-session-details]')
  assert.equal(await row('Severe weather alerts').getAttribute('data-worktree-state'), 'untouched')
  assert.equal(await row('Build the onboarding flow').getAttribute('data-worktree-state'), 'merged')
  assert.match(await row('Severe weather alerts').getAttribute('aria-label'), /Vierge$/)
  // The view bar shows the one figure (finished trees, in the merged green); the full counts are
  // its accessible description and tooltip.
  const treesView = page.getByRole('link', { name: 'Worktrees', exact: true })
  assert.equal(await treesView.innerText(), '1')
  assert.equal(await treesView.locator('.nav-view-figure').getAttribute('data-tone'), 'positive')
  const treesDetail = await treesView.evaluate((link) => document.getElementById(link.getAttribute('aria-describedby'))?.textContent)
  assert.match(treesDetail, /(^| · )1 terminé$/, treesDetail)
  assert.deepEqual(desk.errors, [])

  // Phone: the in-progress tab with its uncommitted tree, then the panel.
  const phone = await open({ width: 390, height: 844 }, true)
  await phone.page.goto(`${base}/p/${phone.project.id}/board`)
  await phone.page.getByRole('tab', { name: /^À faire/ }).click()
  const phoneTree = phone.page.locator('[data-card-tile="6"] [data-card-worktree]')
  await phoneTree.waitFor()
  assert.equal(await phoneTree.getAttribute('data-card-worktree'), 'unmerged')
  const box = await phoneTree.boundingBox()
  assert.ok(box && box.x + box.width <= 390, 'The tree label stays within the phone screen')
  await phone.page.screenshot({ animations: 'disabled', path: join(shots, 'board-phone.png') })
  assert.deepEqual(phone.errors, [])

  // English labels.
  const english = await open({ width: 1280, height: 860 }, false, 'en')
  await english.page.goto(`${base}/p/${english.project.id}/board`)
  const englishTree = english.page.locator('[data-card-tile="1"] [data-card-worktree]')
  await englishTree.waitFor()
  assert.equal(await englishTree.getByRole('img').getAttribute('aria-label'), 'Untouched')
  assert.deepEqual(english.errors, [])

  console.log(`OK: worktree state on board cards. Screenshots in ${shots}`)
} finally {
  await browser?.close()
  await Promise.all(processes.map(async (child) => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const stopped = once(child, 'exit')
    child.stdin?.end()
    child.kill('SIGTERM')
    await Promise.race([stopped, delay(2000)])
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await stopped
    }
  }))
  await rm(data, { recursive: true, force: true })
}
