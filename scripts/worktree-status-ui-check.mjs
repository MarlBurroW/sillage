import { t } from './checks/harness.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { fingerOn } from './checks/touch.mjs'

// Demo worktree progress: real server/git, temporary database. Demo has two
// Sillage-created trees (“offline cache”, uncommitted; “radar prefetch”, committed
// unmerged); shell adds an external merged tree and a missing tree, as agents
// sometimes leave behind.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-worktree-check-'))
const shots = join(tmpdir(), 'sillage-contextual-worktrees-ui')
const processes = []

// The view bar shows one figure per view and keeps the full counts in the accessible description.
const viewCounts = (link) => link.evaluate((element) => document.getElementById(element.getAttribute('aria-describedby') ?? '')?.textContent ?? '')
/** The column shows the counts it kept, then the ones the server answers. */
const countsReach = async (link, wanted) => {
  for (let tries = 0; tries < 50 && !wanted.test(await viewCounts(link)); tries++) await delay(100)
  assert.match(await viewCounts(link), wanted)
}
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

  // Two more shell-created trees as agents create them: one squash-merged
  // (to clean), another with its directory gone (missing).
  const repoRoot = join(data, 'data', 'demo', 'nimbus')
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, stdio: 'pipe' }).toString().trim()
  const squashed = join(data, 'external', 'nimbus-squashed')
  git(repoRoot, 'worktree', 'add', '-b', 'fix/squashed-typo', squashed, 'main')
  await writeFile(join(squashed, 'TYPO.md'), 'fixed\n')
  git(squashed, 'add', '-A')
  git(squashed, 'commit', '-m', 'Fix a typo')
  git(repoRoot, 'merge', '--squash', 'fix/squashed-typo')
  git(repoRoot, 'commit', '-m', 'Fix a typo (squashed)')
  // Pushed up to here: what merges next waits in the local main.
  git(repoRoot, 'update-ref', 'refs/remotes/origin/main', 'main')
  // A second merged tree to clean from its conversation.
  const docs = join(data, 'external', 'nimbus-docs')
  git(repoRoot, 'worktree', 'add', '-b', 'docs/readme', docs, 'main')
  await writeFile(join(docs, 'NOTES.md'), 'notes\n')
  git(docs, 'add', '-A')
  git(docs, 'commit', '-m', 'Add notes')
  git(repoRoot, 'merge', '--no-ff', 'docs/readme', '-m', 'Merge docs/readme')
  // Merged, then a demo script and a capture left behind, as agents do after showing their work.
  const leftovers = join(data, 'external', 'nimbus-leftovers')
  git(repoRoot, 'worktree', 'add', '-b', 'feat/banner', leftovers, 'main')
  await writeFile(join(leftovers, 'BANNER.md'), 'banner\n')
  git(leftovers, 'add', '-A')
  git(leftovers, 'commit', '-m', 'Add the banner')
  git(repoRoot, 'merge', '--no-ff', 'feat/banner', '-m', 'Merge feat/banner')
  await mkdir(join(leftovers, 'demo'))
  await writeFile(join(leftovers, 'demo', 'serve.sh'), 'npx serve .\n')
  await writeFile(join(leftovers, 'banner-capture.png'), 'png\n')
  const gone = join(data, 'external', 'nimbus-gone')
  git(repoRoot, 'worktree', 'add', '-b', 'feat/gone', gone, 'main')
  await rm(gone, { recursive: true, force: true })

  const docsSessionId = '00000000-0000-4000-8000-000000000046'
  const bannerSessionId = '00000000-0000-4000-8000-000000000047'
  const supervisorId = '00000000-0000-4000-8000-000000000048'
  const fixture = run(['--import', 'tsx', '--input-type=module', '-e', `
    import { randomUUID } from 'node:crypto'
    import { eq } from 'drizzle-orm'
    import { openDatabase, projects, worktrees, conversations, conversationPaths } from '@sillage/db'
    import { loadConfig } from './src/config.ts'
    const { db, sqlite } = openDatabase(loadConfig().paths.database)
    const project = db.select().from(projects).where(eq(projects.name, 'Nimbus')).get()
    const source = db.select().from(conversations).where(eq(conversations.projectId, project.id)).get()
    const worktreeId = randomUUID()
    db.insert(worktrees).values({ id: worktreeId, projectId: project.id, name: 'docs/readme', path: ${JSON.stringify(docs)}, baseRef: 'main', createdBy: project.ownerId, createdAt: Date.now() }).run()
    db.insert(conversations).values({ ...source, id: ${JSON.stringify(docsSessionId)}, worktreeId, title: 'Document the forecast cache', status: 'idle', cardId: null, scheduleId: null, archivedAt: null }).run()
    const bannerTree = randomUUID()
    db.insert(worktrees).values({ id: bannerTree, projectId: project.id, name: 'feat/banner', path: ${JSON.stringify(leftovers)}, baseRef: 'main', createdBy: project.ownerId, createdAt: Date.now() }).run()
    db.insert(conversations).values({ ...source, id: ${JSON.stringify(bannerSessionId)}, worktreeId: bannerTree, title: 'Ship the forecast banner', status: 'idle', cardId: null, scheduleId: null, archivedAt: null }).run()
    // A long-lived root session that prepared the missing tree hours ago and wrote in the
    // unmerged one just now: the sidebar must follow its latest work, not its oldest ghost.
    const radar = db.select().from(worktrees).where(eq(worktrees.name, 'feat/radar-prefetch')).get()
    db.insert(conversations).values({ ...source, id: ${JSON.stringify(supervisorId)}, worktreeId: null, title: 'Supervise the forecast work', status: 'idle', cardId: null, scheduleId: null, archivedAt: null }).run()
    db.insert(conversationPaths).values([
      { conversationId: ${JSON.stringify(supervisorId)}, path: ${JSON.stringify(gone)}, lastTs: Date.now() - 7_200_000 },
      { conversationId: ${JSON.stringify(supervisorId)}, path: radar.path, lastTs: Date.now() },
    ]).run()
    sqlite.close()
  `], serverDir, env)
  const [fixtureCode] = await once(fixture, 'exit')
  assert.equal(fixtureCode, 0, fixture.diagnostics)

  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })

  const pullUrl = 'https://github.com/example/nimbus/pull/62'
  const withPullRequest = async (context) => context.route('**/api/projects/*/worktrees/status', async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    for (const tree of json.worktrees ?? []) {
      if (tree.name === 'feat/offline-cache') tree.pullRequest = { number: 62, url: pullUrl, state: 'merged', checks: 'success' }
    }
    await route.fulfill({ response, json })
  })
  // The worktrees table shows the PR as a compact link named with its state and checks.
  const checkBoardPullRequest = async (scope) => {
    const link = scope.getByRole('link', { name: /^PR nº 62/ })
    await link.waitFor()
    assert.equal(await link.getAttribute('href'), pullUrl)
    assert.match(await link.getAttribute('aria-label'), /Fusionnée.*Contrôles réussis/)
  }
  const checkPullRequest = async (scope) => {
    const link = scope.getByRole('link', { name: 'PR nº 62', exact: true })
    await link.waitFor()
    assert.equal(await link.getAttribute('href'), pullUrl)
    assert.match(await link.locator('..').innerText(), /Fusionnée.*Contrôles réussis/)
  }

  const session = async (viewport, mobile, username = 'alex', password = 'sillage-demo') => {
    const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale: 'fr-FR', serviceWorkers: 'block' })
    await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
    const login = await context.request.post(`${base}/api/auth/login`, { data: { username, password } })
    assert.ok(login.ok())
    const projects = await (await context.request.get(`${base}/api/projects`)).json()
    const project = projects.find((entry) => entry.name === 'Nimbus')
    const status = await (await context.request.get(`${base}/api/projects/${project.id}/worktrees/status`)).json()
    await withPullRequest(context)
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    return { context, page, errors, project, status }
  }

  // API: four trees, main tree excluded, each state represented.
  const desktop = await session({ width: 1440, height: 900 }, false)
  const states = Object.fromEntries(desktop.status.worktrees.map((tree) => [tree.name, tree.state]))
  assert.deepEqual(states, {
    'docs/readme': 'merged',
    'feat/banner': 'leftovers',
    'feat/gone': 'missing',
    'feat/offline-cache': 'dirty',
    'feat/radar-prefetch': 'unmerged',
    'fix/squashed-typo': 'merged',
  })
  assert.deepEqual(desktop.status.worktrees.filter((tree) => tree.unpushed).map((tree) => tree.name).sort(), ['docs/readme', 'feat/banner'])
  assert.equal(desktop.status.base, 'main')
  assert.ok(desktop.status.worktrees.find((tree) => tree.name === 'fix/squashed-typo').external)
  assert.ok(desktop.status.worktrees.find((tree) => tree.name === 'feat/offline-cache').conversations.length > 0)
  console.log('OK : états calculés sur la démo.')

  // Merging adds neither a decision nor sidebar clutter.
  const { page, errors, project } = desktop
  const decisions = await (await desktop.context.request.get(`${base}/api/decisions?status=pending&sources=worktree`)).json()
  assert.deepEqual(decisions.decisions, [])
  await page.goto(`${base}/p/${project.id}/c/${docsSessionId}`)
  // The bar of the conversation says where it works, in words behind the icon of the state, and holds what that state asks for.
  const place = (target, words) => target.locator(`[data-conversation-toolbar] [data-session-place][aria-label*="${words}"]`)
  const key = (target, name) => target.locator('[data-conversation-toolbar]').getByRole('button', { name })
  await place(page, 'Fusionné dans main, pas encore poussé').waitFor()
  assert.equal(await page.getByRole('region', { name: 'À décider' }).count(), 0)
  assert.ok((await page.locator('[data-conversation-toolbar]').boundingBox()).height <= 54, 'Une seule barre')
  await page.screenshot({ path: join(shots, 'conversation-merged-desktop.png') })
  const mergedPhone = await session({ width: 390, height: 844 }, true)
  await mergedPhone.page.goto(`${base}/p/${project.id}/c/${docsSessionId}`)
  // A phone names the tree on the session's line, whose sheet holds what the bar offers elsewhere.
  const line = mergedPhone.page.locator('[data-session-line]')
  await line.getByText('docs/readme', { exact: true }).waitFor()
  await mergedPhone.page.screenshot({ path: join(shots, 'conversation-merged-phone.png') })
  await mergedPhone.page.setViewportSize({ width: 320, height: 740 })
  assert.ok(await mergedPhone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await mergedPhone.page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await mergedPhone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  // Phone action opens the same detailed confirmation as Worktrees view.
  await line.locator('.session-line-state').click()
  const sessionSheet = mergedPhone.page.locator('[data-session-sheet]')
  await sessionSheet.getByText('Fusionné dans main, pas encore poussé', { exact: true }).waitFor()
  await sessionSheet.getByRole('button', { name: 'Nettoyer', exact: true }).click()
  const phoneDialog = mergedPhone.page.getByRole('dialog', { name: 'Nettoyer docs/readme' })
  await phoneDialog.getByRole('switch', { name: 'Archiver 1 session' }).waitFor()
  await phoneDialog.getByRole('button', { name: 'Annuler', exact: true }).click()
  assert.ok(existsSync(docs), 'Annuler garde le worktree')
  await page.locator('[data-session-clean]').click()
  const cleanup = page.getByRole('dialog', { name: 'Nettoyer docs/readme' })
  await cleanup.getByText("Rien ici que la base n'ait déjà.", { exact: true }).waitFor()
  await cleanup.getByRole('button', { name: 'Nettoyer', exact: true }).click()
  await cleanup.waitFor({ state: 'hidden' })
  assert.ok(!existsSync(docs), 'Le dossier est retiré après confirmation')
  assert.equal(git(repoRoot, 'branch', '--list', 'docs/readme'), '')
  console.log('OK : worktree dans le fil, nettoyage confirmé, aucune décision automatique.')

  // Merged with leftovers: told apart from uncommitted work, files named, kept in one gesture.
  await page.goto(`${base}/p/${project.id}/board`)
  const leftNav = page.locator('[data-nav-column]')
  const bannerRow = leftNav.locator('[data-sidebar-session]').filter({ has: page.getByText('Ship the forecast banner', { exact: true }) })
  await bannerRow.getByRole('button', { name: /Détails de .*Fusionné, fichiers restants/ }).waitFor()
  await countsReach(leftNav.getByRole('link', { name: /^Worktrees/ }), /3 terminés/)
  assert.equal(await leftNav.getByRole('link', { name: /^Worktrees/ }).innerText(), '3', 'La barre montre les arbres terminés')
  await bannerRow.hover()
  await bannerRow.locator('[data-session-details]').click()
  const preview = page.locator('.session-preview-popover')
  await preview.getByText('demo/serve.sh', { exact: true }).waitFor()
  await page.screenshot({ path: join(shots, 'leftovers-preview.png') })
  await page.keyboard.press('Escape')
  await page.goto(`${base}/p/${project.id}/c/${bannerSessionId}`)
  await place(page, 'Fusionné, fichiers restants').waitFor()
  assert.equal(await page.locator('[data-session-clean]').count(), 0)
  await page.locator('[data-session-leftovers]').click()
  const keepDialog = page.getByRole('dialog', { name: 'Fichiers restants dans feat/banner' })
  await keepDialog.getByText('banner-capture.png', { exact: true }).waitFor()
  await keepDialog.getByText('demo/serve.sh', { exact: true }).waitFor()
  await page.screenshot({ path: join(shots, 'leftovers-dialog.png') })
  // A write after the list was shown: keeping is refused instead of hiding it.
  const shown = (await (await desktop.context.request.get(`${base}/api/projects/${project.id}/worktrees/status`)).json())
    .worktrees.find((tree) => tree.name === 'feat/banner')
  await writeFile(join(leftovers, 'demo', 'serve.sh'), 'npx serve . --port 4000\n')
  const stale = await desktop.context.request.post(`${base}/api/projects/${project.id}/worktrees/keep`, { data: { path: shown.path, fingerprint: shown.fingerprint } })
  assert.equal(stale.status(), 409)
  await keepDialog.getByRole('button', { name: 'Annuler', exact: true }).click()
  await page.reload()
  await page.locator('[data-session-leftovers]').click()
  await keepDialog.getByRole('button', { name: 'Garder ces fichiers', exact: true }).click()
  await keepDialog.waitFor({ state: 'hidden' })
  await place(page, 'Fusionné dans main, pas encore poussé · 2 fichiers gardés').waitFor()
  await page.locator('[data-session-clean]').waitFor()
  await page.screenshot({ path: join(shots, 'leftovers-kept.png') })
  assert.ok(existsSync(join(leftovers, 'demo', 'serve.sh')), 'Garder ne touche pas aux fichiers')
  assert.deepEqual(errors, [])
  console.log('OK : fusionné avec des restes, gardés par empreinte.')

  // Sidebar: worktree status stays visible; full branch details open without navigation.
  await page.goto(`${base}/p/${project.id}/board`)
  const nav = page.locator('[data-nav-column]')
  const row = (scope, title) => scope.locator('[data-sidebar-session]').filter({ has: scope.page().getByText(title, { exact: true }) })
  const offline = row(nav, 'Add offline caching for forecasts')
  await offline.waitFor()
  await offline.getByRole('button', { name: /Détails de .*Non commité/ }).waitFor()
  await row(nav, 'Radar tile prefetching').getByRole('button', { name: /Détails de .*À fusionner/ }).waitFor()
  // Root session that wrote in two trees: labelled with the one it touched last, not the missing one.
  await row(nav, 'Supervise the forecast work').getByRole('button', { name: /Détails de .*À fusionner/ }).waitFor()
  assert.equal(await row(nav, 'Supervise the forecast work').getByRole('button', { name: /Introuvable/ }).count(), 0)
  // Main-tree details have no Git state icon.
  assert.equal(await nav.locator('[data-worktree-state]').count(), 4)
  const chantiers = nav.getByRole('link', { name: /^Worktrees/ })
  await chantiers.waitFor()
  await countsReach(chantiers, /2 en cours · 3 terminés$/)
  await page.screenshot({ path: join(shots, 'sidebar-desktop.png') })
  console.log('OK : barre latérale sur grand écran.')

  // Inspecting Git does not navigate or open the project panel.
  const beforePreview = page.url()
  await offline.hover()
  await offline.locator('[data-session-details]').click()
  await page.locator('.session-preview-popover').getByText('feat/offline-cache', { exact: true }).waitFor()
  await checkPullRequest(page.locator('.session-preview-popover'))
  assert.equal(page.url(), beforePreview)
  await page.keyboard.press('Escape')
  await offline.locator('.desk-open').click()
  await page.waitForURL(/\/c\//)
  const panel = page.locator('[data-panel="workspace"]')
  await key(page, /^Changements/).click()
  await panel.getByText('feat/offline-cache', { exact: true }).first().waitFor()
  await place(page, 'Non commité').waitFor()
  assert.equal(await page.locator('[data-session-clean]').count(), 0)
  await key(page, /^Changements/).waitFor()
  // At the root of the project the bar names the branch, and offers nothing about a worktree.
  const conversations = await (await desktop.context.request.get(`${base}/api/projects/${project.id}/conversations`)).json()
  const rootSession = conversations.find((entry) => !entry.worktreeId)
  await page.goto(`${base}/p/${project.id}/c/${rootSession.id}`)
  await place(page, 'Branche main').waitFor()
  assert.equal(await key(page, /^(Nettoyer|Revoir les fichiers|Changements)/).count(), 0)


  // The page of the worktrees, reached from the column. The former address leads there too.
  await page.goto(`${base}/p/${project.id}#worktrees`)
  await page.waitForURL(/\/worktrees$/)
  await page.goto(`${base}/p/${project.id}/board`)
  await chantiers.click()
  await page.waitForURL(/\/worktrees$/)
  await chantiers.and(page.locator('[aria-current=page]')).waitFor()
  const board = page.getByRole('main')
  await board.getByRole('heading', { name: 'Worktrees' }).waitFor()
  const treeNames = () => board.locator('[data-worktree-name]').allInnerTexts()
  const showTab = (target, name) => target.getByRole('tab', { name: new RegExp(`^${name}`) }).click()
  // On a phone they are a part of the project's page.
  const showPhoneTab = (target, name) => target.getByRole('radio', { name: new RegExp(`^${name}`) }).click()
  // Opens on the trees still at work; the others wait in the second tab.
  await checkBoardPullRequest(board)
  assert.deepEqual(await treeNames(), ['feat/offline-cache', 'feat/radar-prefetch'])
  await board.getByRole('link', { name: 'Add offline caching for forecasts' }).waitFor()
  // The rest (full counts, card, folder) sits behind the branch name.
  await board.locator('[data-worktree-name="feat/offline-cache"]').click()
  await page.locator('[data-tree-card="feat/offline-cache"]').getByText(/2 fichiers modifiés, 1 commit en avance/).waitFor()
  await page.getByRole('menuitem', { name: /^#\d+ / }).first().waitFor()
  await page.keyboard.press('Escape')
  await board.getByRole('button', { name: 'Nettoyer feat/offline-cache', exact: true }).waitFor()
  assert.equal(await board.getByText('Nettoyer', { exact: true }).count(), 0, 'Pas de Nettoyer en toutes lettres sur du travail en cours')
  await board.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(shots, 'board-desktop.png') })
  await showTab(board, 'Terminés')
  await board.locator('[data-worktree-name="feat/gone"]').waitFor()
  const done = await treeNames()
  assert.deepEqual(done.filter((name) => name !== 'feat/banner'), ['feat/gone', 'fix/squashed-typo'], `ordre : ${done}`)
  assert.ok(done.includes('feat/banner'))
  await board.locator('[data-worktree-name="fix/squashed-typo"]').click()
  await page.locator('[data-tree-card]').getByText('Créé hors de Sillage', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await board.locator('[data-worktree-row="feat/gone"]').getByRole('img', { name: 'Introuvable', exact: true }).waitFor()
  await page.screenshot({ path: join(shots, 'board-desktop-done.png') })
  assert.deepEqual(errors, [])
  console.log('OK : vue Worktrees sur grand écran.')

  // Clean merged tree: confirmation says nothing will be lost, offers branch
  // removal, then tree and branch disappear.
  const squashedRow = board.locator('[data-worktree-row="fix/squashed-typo"]')
  await squashedRow.getByRole('button', { name: 'Nettoyer fix/squashed-typo', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Nettoyer fix/squashed-typo' })
  await dialog.getByText("Rien ici que la base n'ait déjà.", { exact: true }).waitFor()
  await dialog.getByRole('checkbox', { name: 'Supprimer la branche fix/squashed-typo' }).waitFor()
  await page.screenshot({ path: join(shots, 'cleanup-dialog.png') })
  await dialog.getByRole('button', { name: 'Nettoyer', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.locator('[data-worktree-name="fix/squashed-typo"]').waitFor({ state: 'detached' })
  assert.ok(!existsSync(squashed), 'Le dossier est retiré')
  assert.equal(git(repoRoot, 'branch', '--list', 'fix/squashed-typo'), '', 'La branche est supprimée')
  await countsReach(chantiers, /2 en cours · 2 terminés$/)
  console.log('OK : nettoyage en un geste.')

  // A member reads the table without the owner's tools: the server refuses them cleaning and
  // keeping files, and a dialog it would refuse must not open at all.
  const ownerTools = /^(Nettoyer|Ne plus garder|Revoir les fichiers|Tout nettoyer)/
  assert.ok((await desktop.context.request.post(`${base}/api/users`, { data: { username: 'sam', displayName: 'Sam', password: 'sillage-member', isAdmin: false } })).ok())
  assert.ok((await desktop.context.request.patch(`${base}/api/projects/${project.id}`, { data: { visibility: 'shared' } })).ok())
  const member = await session({ width: 1440, height: 900 }, false, 'sam', 'sillage-member')
  assert.ok((await member.context.request.patch(`${base}/api/me/settings`, { data: { onboarding: { pending: false }, whatsNew: { lastSeenVersion: null, showAfterUpdate: false } } })).ok())
  await member.page.goto(`${base}/p/${project.id}/worktrees`)
  const memberBoard = member.page.getByRole('main')
  for (const tab of ['En cours', 'Terminés']) {
    await showTab(memberBoard, tab)
    await memberBoard.locator('[data-worktree-row]').first().waitFor()
    // The owner has some on both tabs (checked above), so their absence here is the filter's.
    assert.equal(await memberBoard.getByRole('button', { name: ownerTools }).count(), 0, `${tab} : aucun outil de nettoyage pour un membre`)
  }
  await member.page.screenshot({ path: join(shots, 'board-member.png') })
  assert.deepEqual(member.errors, [])
  await member.context.close()
  console.log('OK : un membre lit les worktrees sans les outils du propriétaire.')

  // Kept files can be handed back: the tree is listed again with its files to sort.
  const bannerBoardRow = board.locator('[data-worktree-row="feat/banner"]')
  await bannerBoardRow.getByRole('button', { name: 'Ne plus garder', exact: true }).click()
  await bannerBoardRow.getByRole('img', { name: 'Fusionné, fichiers restants', exact: true }).waitFor()
  await bannerBoardRow.getByRole('button', { name: 'Revoir les fichiers', exact: true }).waitFor()
  await countsReach(chantiers, /2 en cours · 2 terminés$/)
  await page.screenshot({ path: join(shots, 'leftovers-board.png') })
  console.log('OK : ne plus garder les fichiers.')

  // Uncommitted tree: confirmation lists what would be lost and the session to archive.
  await showTab(board, 'En cours')
  const offlineRow = board.locator('[data-worktree-row="feat/offline-cache"]')
  await offlineRow.getByRole('button', { name: 'Nettoyer feat/offline-cache', exact: true }).click()
  const dirtyDialog = page.getByRole('dialog', { name: 'Nettoyer feat/offline-cache' })
  await dirtyDialog.getByText(/fichiers modifiés/).waitFor()
  await dirtyDialog.getByRole('checkbox', { name: /^Archiver 1 session/ }).waitFor()
  await dirtyDialog.getByRole('checkbox', { name: /Passer la carte #\d+ en Terminé/ }).waitFor()
  await page.screenshot({ path: join(shots, 'cleanup-dialog-dirty.png') })
  await dirtyDialog.getByRole('button', { name: 'Annuler', exact: true }).click()
  await dirtyDialog.waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [])
  console.log('OK : confirmation sur un arbre non commité.')

  // A preview that fails (refused, server down) leaves every way out working; only the
  // confirmation waits for a plan. A 500 without a body stands for a proxy or a lost server.
  const cleanupPreview = (url) => url.pathname.endsWith('/worktrees/cleanup')
  for (const [status, leave] of [[403, 'Annuler'], [500, 'Échap'], [500, 'clic extérieur']]) {
    const body = status === 403 ? JSON.stringify({ error: { code: 'worktree_delete_forbidden', message: 'Only the project owner can clean a worktree.' } }) : ''
    const preview = (route) => route.request().method() === 'GET' ? route.fulfill({ status, contentType: 'application/json', body }) : route.continue()
    await page.route(cleanupPreview, preview)
    await offlineRow.getByRole('button', { name: 'Nettoyer feat/offline-cache', exact: true }).click()
    const failed = page.getByRole('dialog', { name: 'Nettoyer feat/offline-cache' })
    await failed.getByText(/^Le nettoyage a échoué : /).waitFor()
    const confirm = failed.getByRole('button', { name: 'Nettoyer', exact: true })
    assert.ok(await confirm.isDisabled(), `${status} : Nettoyer reste désactivé`)
    assert.notEqual(await confirm.getAttribute('aria-busy'), 'true', `${status} : rien n'est en cours`)
    if (status === 403) await page.screenshot({ path: join(shots, 'cleanup-preview-failed.png') })
    if (leave === 'Annuler') await failed.getByRole('button', { name: 'Annuler', exact: true }).click()
    else if (leave === 'Échap') await page.keyboard.press('Escape')
    else await page.mouse.click(8, 8)
    await failed.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => assert.fail(`${status} : ${leave} ferme le dialogue`))
    await page.unroute(cleanupPreview, preview)
  }
  assert.ok(existsSync(desktop.status.worktrees.find((tree) => tree.name === 'feat/offline-cache').path), 'Rien n’a été nettoyé')
  assert.deepEqual(errors, [])
  console.log('OK : un aperçu en échec laisse sortir du dialogue.')

  // Bulk cleanup: two merged trees from the shell join the missing one. Fresh trees would not
  // count: they stay in progress, a session being about to work there. The status cache keeps
  // its list for up to thirty seconds, so reload until the button counts all three.
  const bulkA = join(data, 'external', 'nimbus-bulk-a')
  const bulkB = join(data, 'external', 'nimbus-bulk-b')
  for (const [branch, folder] of [['bulk/a', bulkA], ['bulk/b', bulkB]]) {
    git(repoRoot, 'worktree', 'add', '-b', branch, folder, 'main')
    await writeFile(join(folder, `${branch.replace('/', '-')}.md`), 'bulk\n')
    git(folder, 'add', '-A')
    git(folder, 'commit', '-m', `Add ${branch}`)
    git(repoRoot, 'merge', '--no-ff', branch, '-m', `Merge ${branch}`)
  }
  const fresh = join(data, 'external', 'nimbus-fresh')
  git(repoRoot, 'worktree', 'add', '-b', 'bulk/fresh', fresh, 'main')
  const bulkButton = (target) => target.getByRole('button', { name: 'Tout nettoyer (3)', exact: true })
  for (let attempt = 0; ; attempt++) {
    await page.goto(`${base}/p/${project.id}/worktrees`)
    await page.getByRole('heading', { name: 'Worktrees' }).waitFor()
    await showTab(page, 'Terminés')
    if (await bulkButton(page).waitFor({ timeout: 3000 }).then(() => true, () => false)) break
    assert.ok(attempt < 15, 'Le bouton Tout nettoyer compte les trois arbres')
  }
  const bulkDialog = (target) => target.getByRole('dialog', { name: 'Nettoyer les arbres terminés' })
  const bulkPhone = await session({ width: 390, height: 844 }, true)
  await bulkPhone.page.goto(`${base}/p/${project.id}#worktrees`)
  await showPhoneTab(bulkPhone.page, 'Terminés')
  await bulkButton(bulkPhone.page).click()
  await bulkDialog(bulkPhone.page).getByRole('checkbox', { name: /bulk\/b/ }).waitFor()
  const phoneBox = await bulkDialog(bulkPhone.page).boundingBox()
  assert.ok(phoneBox && phoneBox.width >= 389 && phoneBox.x <= 1, 'La fenêtre groupée occupe tout l’écran au téléphone')
  assert.ok(await bulkPhone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await bulkDialog(bulkPhone.page).getByRole('button', { name: 'Nettoyer 3 arbres', exact: true }).waitFor()
  await bulkPhone.page.screenshot({ path: join(shots, 'bulk-cleanup-phone.png') })
  await bulkDialog(bulkPhone.page).getByRole('button', { name: 'Annuler', exact: true }).click()
  assert.ok(existsSync(bulkA) && existsSync(bulkB), 'Annuler ne nettoie rien')
  assert.deepEqual(bulkPhone.errors, [])

  await bulkButton(page).click()
  const desktopBulk = bulkDialog(page)
  assert.equal(await desktopBulk.getByRole('list', { name: t('worktrees.bulk.list') }).getByRole('checkbox').count(), 3)
  await desktopBulk.getByText('Supprimer 3 branches', { exact: true }).waitFor()
  await desktopBulk.getByRole('checkbox', { name: /bulk\/b/ }).uncheck()
  await desktopBulk.getByText('2 arbres sélectionnés', { exact: true }).waitFor()
  await page.screenshot({ path: join(shots, 'bulk-cleanup-desktop.png') })
  await desktopBulk.getByRole('button', { name: 'Nettoyer 2 arbres', exact: true }).click()
  // Nothing left behind: the window closes by itself, and a word says what was done.
  await page.getByText('2 arbres nettoyés.', { exact: true }).waitFor()
  await page.screenshot({ path: join(shots, 'bulk-cleanup-done.png') })
  await desktopBulk.waitFor({ state: 'hidden' })
  assert.ok(!existsSync(bulkA) && existsSync(bulkB), 'Seul l’arbre coché est retiré')
  assert.ok(existsSync(fresh), 'Un arbre vierge reste hors du nettoyage groupé')
  assert.equal(git(repoRoot, 'branch', '--list', 'bulk/a'), '')
  assert.ok(!git(repoRoot, 'worktree', 'list').includes('nimbus-gone'), 'L’introuvable a quitté git')
  await page.locator('[data-worktree-name="feat/gone"]').waitFor({ state: 'detached' })
  assert.equal(await bulkButton(page).count(), 0)
  assert.deepEqual(errors, [])
  console.log('OK : nettoyage groupé, sélection respectée, plein écran au téléphone.')

  // Phone: row stays readable, view does not overflow. The state of the tree leads its second line,
  // and the held row gives the rest.
  const phone = await session({ width: 390, height: 844 }, true)
  await phone.page.goto(`${base}/p/${project.id}/sessions`)
  const phoneNav = phone.page.locator('[data-project-sessions]')
  const phoneRow = phoneNav.locator('[data-phone-session]').filter({ hasText: 'Add offline caching for forecasts' })
  const phoneTag = phoneRow.locator('.list-line-detail [role=img]').first()
  await phoneTag.waitFor()
  assert.ok(await phoneTag.getAttribute('aria-label'), 'L’état de l’arbre a un nom')
  await (await fingerOn(phone.page)).hold(phoneRow)
  await phone.page.getByRole('menuitem', { name: 'Détails', exact: true }).tap()
  await checkPullRequest(phone.page.locator('[data-session-details-sheet]'))
  await phone.page.keyboard.press('Escape')
  await phone.page.locator('[data-session-details-sheet]').waitFor({ state: 'detached' })
  const tagBox = await phoneTag.boundingBox()
  assert.ok(tagBox && tagBox.width > 0, 'La pastille est visible au téléphone')
  assert.ok(await phone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await phone.page.screenshot({ path: join(shots, 'sidebar-phone.png') })
  await phoneNav.locator('[data-project-view=worktrees]').click()
  await phone.page.waitForURL(/section=worktrees$/)
  await phone.page.getByRole('heading', { name: 'Worktrees' }).waitFor()
  await checkBoardPullRequest(phone.page.locator('#worktrees').locator('..'))
  // Touch: the branch name opens its details in a panel, since tooltips never show there.
  await phone.page.locator('[data-worktree-name="feat/offline-cache"]').tap()
  await phone.page.getByRole('dialog', { name: 'Détails de feat/offline-cache' }).getByText(/2 fichiers modifiés/).waitFor()
  await phone.page.screenshot({ path: join(shots, 'board-phone-details.png') })
  await phone.page.keyboard.press('Escape')
  await phone.page.locator('#worktrees').scrollIntoViewIfNeeded()
  await delay(600)
  assert.ok(await phone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Pas de défilement horizontal au téléphone')
  await phone.page.screenshot({ path: join(shots, 'board-phone.png') })
  assert.deepEqual(phone.errors, [])
  console.log('OK : barre latérale et vue Worktrees au téléphone.')
  const offlineConversation = conversations.find((entry) => entry.title === 'Add offline caching for forecasts')
  await phone.page.goto(`${base}/p/${project.id}/c/${offlineConversation.id}`)
  // The tree is a line of the session's sheet there.
  await phone.page.locator('[data-session-line] [data-toolbar-more]').tap()
  await phone.page.locator('[data-session-sheet] [data-session-place]').getByText(/Non commité/).waitFor()
  await delay(500)
  await phone.page.screenshot({ path: join(shots, 'conversation-dirty-phone.png') })
  assert.ok(await phone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

  // Stop polling before switching servers. A pending status request from either old
  // window can otherwise return an empty body to the pull request fixture.
  for (const context of browser.contexts()) {
    await context.unrouteAll({ behavior: 'wait' })
    await context.close()
  }

  // Desktop web/API share origin: WebSocket would reject Vite.
  const desktopWeb = join(data, 'desktop-web')
  const build = run([join(webDir, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', desktopWeb], webDir, { ...env, NODE_ENV: 'production' })
  const [buildCode] = await once(build, 'exit')
  assert.equal(buildCode, 0, build.diagnostics)
  // Same code in Desktop with launcher's session and no sign-in page.
  server.kill('SIGTERM')
  await once(server, 'exit')
  const deskServer = run(['--import', 'tsx', 'src/main.ts'], serverDir, {
    ...env, SILLAGE_PROFILE: 'desktop', SILLAGE_HANDSHAKE_FD: '3', SILLAGE_WEB_ROOT: desktopWeb,
  }, ['pipe', 'pipe', 'pipe', 'pipe'])
  const handshake = await new Promise((resolve, reject) => {
    let buffer = ''
    deskServer.stdio[3].on('data', (chunk) => {
      buffer += chunk
      if (buffer.includes('\n')) resolve(JSON.parse(buffer.slice(0, buffer.indexOf('\n'))))
    })
    deskServer.once('exit', () => reject(new Error(deskServer.diagnostics)))
  })
  const deskBase = `http://127.0.0.1:${handshake.port}`
  const deskContext = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'fr-FR', serviceWorkers: 'block' })
  await deskContext.addInitScript(() => {
    localStorage.setItem('sillage.locale', 'fr')
    window.sillageDesktop = {
      files: { perform: async request => { window.locationRequest = request; return true } },
      updates: { state: async () => ({ status: 'idle' }), subscribe: () => () => {} },
    }
  })
  await deskContext.addCookies([{ name: 'sillage_session', value: handshake.session, url: deskBase }])
  await withPullRequest(deskContext)
  const deskPage = await deskContext.newPage()
  await deskPage.goto(`${deskBase}/p/${project.id}/c/${offlineConversation.id}`)
  await place(deskPage, 'Non commité').waitFor()
  await deskPage.locator('[data-nav-column]').getByRole('link', { name: /^Worktrees/ }).click()
  await deskPage.waitForURL(/\/worktrees$/)
  await checkBoardPullRequest(deskPage.getByRole('main'))
  await deskPage.locator('[data-worktree-name="feat/offline-cache"]').click()
  await deskPage.getByRole('menuitem', { name: t('native.folder'), exact: true }).click()
  assert.deepEqual(await deskPage.evaluate(() => window.locationRequest), {
    action: 'folder', path: desktop.status.worktrees.find(tree => tree.name === 'feat/offline-cache').path,
  })
  const deskOffline = deskPage.locator('[data-sidebar-session]').filter({ has: deskPage.getByText('Add offline caching for forecasts', { exact: true }) })
  await deskOffline.hover()
  await deskOffline.locator('[data-session-details]').click()
  await checkPullRequest(deskPage.locator('.session-preview-popover'))
  await deskPage.keyboard.press('Escape')
  await deskPage.goto(`${deskBase}/p/${project.id}/c/${offlineConversation.id}`)
  await place(deskPage, 'Non commité').waitFor()
  const instance = await (await deskContext.request.get(`${deskBase}/api/system/instance`)).json()
  assert.equal(instance.profile, 'desktop')
  await deskPage.screenshot({ path: join(shots, 'conversation-desktop-edition.png') })
  const english = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US', serviceWorkers: 'block' })
  await english.addCookies([{ name: 'sillage_session', value: handshake.session, url: deskBase }])
  await english.addInitScript(() => { localStorage.setItem('sillage.locale', 'en'); localStorage.setItem('sillage.theme', 'dark') })
  // The live socket is why Desktop serves the web from its own origin. Since 27 Nov a working
  // connection shows nothing (only "Connection lost" when it drops), so prove it from both sides:
  // frames arrive and the signal stays away here, while a refused socket raises it on the same screen.
  const englishPage = await english.newPage()
  const socketFrame = englishPage
    .waitForEvent('websocket', (socket) => socket.url() === `${deskBase.replace(/^http/, 'ws')}/api/ws`)
    .then((socket) => socket.waitForEvent('framereceived'))
  await englishPage.goto(`${deskBase}/p/${project.id}/c/${offlineConversation.id}`)
  await place(englishPage, 'Uncommitted').waitFor()
  await socketFrame
  // Shown twice when it drops: in the header and above the composer.
  await englishPage.getByText('Connection lost', { exact: true }).first().waitFor({ state: 'hidden' })
  const refused = await english.newPage()
  await refused.routeWebSocket('**/api/ws', (socket) => socket.close())
  await refused.goto(`${deskBase}/p/${project.id}/c/${offlineConversation.id}`)
  await place(refused, 'Uncommitted').waitFor()
  await refused.getByText('Connection lost', { exact: true }).first().waitFor()
  await refused.close()
  await englishPage.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await englishPage.screenshot({ path: join(shots, 'conversation-dark-english.png') })
  console.log('OK : barre contextuelle dans l’édition Desktop.')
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
