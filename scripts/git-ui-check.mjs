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

// Demo Git tab: real server and git, temporary database. The “offline cache”
// worktree has uncommitted changes and serves as the test ground.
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
    // The demo repository has no identity: git uses the environment's identity.
    GIT_AUTHOR_NAME: 'Alex Demo',
    GIT_AUTHOR_EMAIL: 'alex@example.test',
    GIT_COMMITTER_NAME: 'Alex Demo',
    GIT_COMMITTER_EMAIL: 'alex@example.test',
    // The machine's own habits (`pull.rebase`…) would answer in place of the page.
    GIT_CONFIG_GLOBAL: '/dev/null',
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

  // Branching history long enough to span multiple graph pages.
  const repoRoot = join(data, 'data', 'demo', 'nimbus')
  const git = (...args) => execFileSync('git', args, { cwd: repoRoot, env, stdio: 'pipe' })
  git('checkout', '-b', 'feat/weather-alerts')
  git('commit', '--allow-empty', '-m', 'Add severe weather alerts')
  git('checkout', 'main')
  git('commit', '--allow-empty', '-m', 'Improve forecast reliability')
  git('merge', '--no-ff', 'feat/weather-alerts', '-m', 'Merge weather alerts')
  for (let i = 0; i < 32; i++) git('commit', '--allow-empty', '-m', `Weather data refresh ${i + 1}`)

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

  // Desktop: complete workflow.
  const { page, errors, hero } = await session({ width: 1440, height: 900 }, false)
  await page.getByRole('button', { name: 'Ouvrir le panneau', exact: true }).click()
  const panel = page.locator('[data-panel="workspace"]')
  await panel.getByRole('button', { name: 'Git', exact: true }).click()

  // Header shows the worktree branch, not the project's branch.
  await panel.getByText('feat/offline-cache', { exact: true }).first().waitFor()
  const tab = (name) => panel.getByRole('tab', { name, exact: true }).click()
  const group = (name) => panel.locator('[data-git-change-group]').filter({ has: page.getByText(name, { exact: true }) })
  const stagedGroup = group('Dans le commit')
  // Alone, there is no side to name: these are the files modified.
  const unstagedGroup = group('Modifiés')
  await unstagedGroup.waitFor()
  assert.equal(await stagedGroup.count(), 0, 'Rien dans le commit au départ')

  // Take a file from its line: both sides then have their name.
  const files = panel.locator('.tool-file[data-path]')
  const firstPath = await files.first().getAttribute('data-path')
  await files.first().hover()
  await files.first().getByRole('button', { name: 'Mettre dans le commit', exact: true }).click()
  await stagedGroup.waitFor()
  await group('Hors du commit').waitFor()
  assert.equal(await stagedGroup.locator('[data-path]').count(), 1)
  await panel.getByRole('button', { name: 'Commiter 1 fichier', exact: true }).waitFor()
  console.log(`OK : ${firstPath} mis dans le commit.`)

  // The same by right click or ⇧F10, and Escape closes the menu alone. Beside a file, the browser keeps its own.
  const entries = () => page.getByRole('menu').getByRole('menuitem').allInnerTexts()
  const reached = () => page.evaluate(() => document.activeElement?.closest('[data-path]')?.dataset.path)
  await stagedGroup.locator('.tool-file-open').click({ button: 'right' })
  assert.deepEqual(await entries(), ['Retirer du commit', 'Ouvrir dans l’éditeur'])
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'detached' })
  assert.equal(await reached(), firstPath, 'Le focus revient au fichier')
  await group('Hors du commit').locator('.tool-file-open').first().focus()
  await page.keyboard.press('Shift+F10')
  assert.deepEqual(await entries(), ['Mettre dans le commit', 'Ouvrir dans l’éditeur', 'Abandonner les changements'])
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'detached' })
  assert.ok(await panel.isVisible(), 'Échap ne ferme que le menu')
  await stagedGroup.locator('.tool-head').click({ button: 'right' })
  assert.equal(await page.getByRole('menu').count(), 0)

  // Its lines are in the scroll of all of them; pressing the file brings them up.
  const lines = panel.getByRole('group', { name: 'Lignes changées', exact: true })
  const last = files.last()
  const lastPath = await last.getAttribute('data-path')
  await last.getByRole('button').first().click()
  await lines.locator(`[data-diff-file$=":${lastPath}"] table`).waitFor()
  assert.equal(await last.getAttribute('data-current'), '')

  // Commit what was taken, with the keyboard.
  const message = panel.getByRole('textbox', { name: 'Message du commit', exact: true })
  await message.fill('Vérifier le commit depuis Sillage\n\nDeuxième paragraphe conservé tel quel.')
  await message.press('Control+Enter')
  await panel.getByText(/^Commit [0-9a-f]{7,} créé\.$/).waitFor()
  await tab('Graphe')
  await panel.getByText('Vérifier le commit depuis Sillage', { exact: true }).first().waitFor()
  await panel.getByRole('tab', { name: /^Changements/ }).click()
  assert.equal(await message.inputValue(), '', 'Le message est vidé après le commit')
  assert.equal(await stagedGroup.count(), 0, 'Rien n’est plus dans le commit')
  // A message begun waits while one looks elsewhere.
  await message.fill('Message commencé')
  await tab('Branches')
  await panel.getByRole('tab', { name: /^Changements/ }).click()
  assert.equal(await message.inputValue(), 'Message commencé', 'Un message commencé reste d’une vue à l’autre')
  await message.fill('')
  console.log('OK : commit créé et listé.')

  // Branches: current, project branch occupied by another worktree, and a new one.
  await tab('Branches')
  const branch = (name) => panel.locator(`[data-branch="${name}"]`)
  await branch('feat/offline-cache').getByText('courante', { exact: true }).waitFor()
  await branch('main').getByText('dans un worktree', { exact: true }).waitFor()
  await branch('main').hover()
  assert.equal(await branch('main').getByRole('button', { name: 'Passer sur main', exact: true }).count(), 0, 'Une branche d’un autre worktree ne se change pas ici')
  await branch('main').getByRole('button', { name: 'Actions pour main', exact: true }).click()
  assert.equal(await page.getByRole('menuitem', { name: 'Supprimer la branche', exact: true }).getAttribute('aria-disabled'), 'true')
  await page.keyboard.press('Escape')

  await panel.getByRole('button', { name: 'Nouvelle branche', exact: true }).click()
  await page.getByRole('dialog').getByRole('textbox', { name: 'Nom de la branche', exact: true }).fill('ui/check')
  await page.getByRole('dialog').getByRole('button', { name: 'Créer', exact: true }).click()
  await branch('ui/check').getByText('courante', { exact: true }).waitFor()
  console.log('OK : branche créée et extraite.')

  // Return, then delete the new branch.
  await branch('feat/offline-cache').hover()
  await branch('feat/offline-cache').getByRole('button', { name: 'Passer sur feat/offline-cache', exact: true }).click()
  await branch('feat/offline-cache').getByText('courante', { exact: true }).waitFor()
  await branch('ui/check').hover()
  await branch('ui/check').getByRole('button', { name: 'Actions pour ui/check', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Supprimer la branche', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Supprimer la branche', exact: true }).click()
  await branch('ui/check').waitFor({ state: 'hidden' })
  console.log('OK : branche supprimée après confirmation.')

  // Stash remaining changes, then pop.
  await tab('Stashs')
  await panel.getByRole('textbox', { name: 'Message du stash', exact: true }).fill('Mis de côté par la vérification')
  await panel.getByRole('button', { name: 'Stasher', exact: true }).click()
  const stashRow = panel.locator('[data-stash]').first()
  await stashRow.getByText('Mis de côté par la vérification', { exact: true }).click({ button: 'right' })
  assert.deepEqual(await entries(), ['Appliquer, en gardant le stash', 'Pop : appliquer et retirer', 'Jeter'])
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'detached' })
  await panel.getByRole('tab', { name: 'Changements', exact: true }).click()
  await panel.getByText('Rien à commiter', { exact: true }).waitFor()
  await panel.getByRole('tab', { name: /^Stashs/ }).click()
  await stashRow.getByRole('button', { name: 'Pop : appliquer et retirer', exact: true }).click()
  await panel.getByText('Aucun stash', { exact: true }).waitFor()
  // What it came to is said in the app's words, not in git's.
  await panel.locator('[data-git-notice="positive"]').filter({ hasText: 'Stash appliqué, puis retiré.' }).waitFor()
  await panel.getByRole('tab', { name: /^Changements/ }).click()
  await unstagedGroup.waitFor()
  console.log('OK : stash puis pop, les changements sont revenus.')

  // Commit references: current branch sits on the head commit.
  await tab('Graphe')
  await panel.locator('[data-git-rail]').first().waitFor()
  await panel.getByRole('button', { name: 'Charger des commits plus anciens', exact: true }).scrollIntoViewIfNeeded()
  const scrollBefore = await panel.locator('[data-git-scroll]').evaluate((node) => node.scrollTop)
  await panel.getByRole('button', { name: 'Charger des commits plus anciens', exact: true }).click()
  await panel.getByText('Merge weather alerts', { exact: true }).waitFor()
  assert.ok(await panel.locator('[data-git-commit]').count() > 30)
  assert.ok(await panel.locator('[data-git-scroll]').evaluate((node) => node.scrollTop) >= scrollBefore - 2)
  const rows = panel.locator('[data-git-commit]')
  assert.ok(await rows.count() > 1)
  await rows.first().getByRole('button').first().click()
  await panel.locator('[data-git-inspector]').waitFor()
  // The arrows walk the commits, Enter opens the one reached under the list.
  await rows.first().locator('[data-git-select]').press('ArrowDown')
  await page.keyboard.press('Shift+F10')
  assert.equal(await page.getByRole('menuitem', { name: 'Copier le hash', exact: true }).count(), 1, 'Un commit a son menu')
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'detached' })
  await rows.nth(1).locator('[data-git-select]').press('Enter')
  assert.equal(await rows.nth(1).locator('[data-git-select]').getAttribute('aria-current'), 'true')
  await panel.getByRole('searchbox').fill('Vérifier le commit')
  await panel.locator('[data-git-commit][data-dim]').first().waitFor()
  await panel.getByRole('searchbox').fill('')
  await panel.locator('[data-git-commit][data-dim]').first().waitFor({ state: 'detached' })
  await panel.getByRole('button', { name: 'Fermer les détails' }).click()
  // Closed, the keyboard is back on the line it came from.
  assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-git-commit]')?.dataset.gitCommit), await rows.nth(1).getAttribute('data-git-commit'))

  // Branch from a commit (card:337): without a name, Create is only disabled, so Escape, Cancel
  // and an outside click still leave; each opening starts empty; the request runs once.
  const branchDialog = page.getByRole('dialog')
  const branchName = branchDialog.getByRole('textbox', { name: 'Nom de la branche', exact: true })
  const branchCreate = branchDialog.getByRole('button', { name: 'Créer', exact: true })
  const openBranchDialog = async () => {
    if (!await panel.locator('[data-git-inspector]').count()) await rows.first().getByRole('button').first().click()
    await panel.locator('[data-git-inspector]').getByRole('button', { name: /^Actions pour le commit / }).click()
    await page.getByRole('menuitem', { name: 'Nouvelle branche depuis ici', exact: true }).click()
    await branchName.waitFor()
    assert.equal(await branchName.inputValue(), '', 'Chaque ouverture repart d’un nom vide')
    assert.equal(await branchCreate.isDisabled(), true, 'Créer reste désactivé sans nom')
    assert.notEqual(await branchCreate.getAttribute('aria-busy'), 'true', 'Un nom vide n’est pas une opération en cours')
    assert.equal(await branchDialog.getByRole('button', { name: 'Annuler', exact: true }).isDisabled(), false)
  }
  await openBranchDialog()
  await page.keyboard.press('Escape')
  await branchDialog.waitFor({ state: 'hidden' })
  await openBranchDialog()
  await branchName.fill('ui/abandoned')
  assert.equal(await branchCreate.isDisabled(), false)
  await branchName.fill('')
  assert.equal(await branchCreate.isDisabled(), true)
  await branchDialog.getByRole('button', { name: 'Annuler', exact: true }).click()
  await branchDialog.waitFor({ state: 'hidden' })
  // A typed name is not lost to Escape without a word, and once given up it must not come back at the next opening.
  await openBranchDialog()
  await branchName.fill('ui/abandoned')
  await page.keyboard.press('Escape')
  await page.getByRole('alertdialog', { name: 'Abandonner ta saisie ?', exact: true }).getByRole('button', { name: 'Continuer à écrire', exact: true }).click()
  assert.equal(await branchName.inputValue(), 'ui/abandoned')
  await page.keyboard.press('Escape')
  await page.getByRole('alertdialog', { name: 'Abandonner ta saisie ?', exact: true }).getByRole('button', { name: 'Abandonner', exact: true }).click()
  await branchDialog.waitFor({ state: 'hidden' })
  await openBranchDialog()
  await page.mouse.click(5, 5)
  await branchDialog.waitFor({ state: 'hidden' })
  // Hold the request: a second Enter must not create twice, and the dialog holds while it runs.
  let branchPosts = 0
  let releaseBranch
  const branchHeld = new Promise((resolve) => { releaseBranch = resolve })
  await page.route('**/git/branches', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    branchPosts++
    await branchHeld
    await route.continue()
  })
  await openBranchDialog()
  await branchDialog.getByRole('checkbox').uncheck()
  await branchName.fill('ui/from-commit')
  await branchName.press('Enter')
  await branchDialog.locator('button[aria-busy="true"]').waitFor()
  await branchName.press('Enter')
  await page.keyboard.press('Escape')
  await delay(300)
  assert.equal(await branchDialog.isVisible(), true, 'La création en cours garde le dialogue')
  releaseBranch()
  await branchDialog.waitFor({ state: 'hidden' })
  await page.unroute('**/git/branches')
  assert.equal(branchPosts, 1, 'Une seule création pour deux Entrée')
  assert.match(git('branch', '--list', 'ui/from-commit').toString(), /ui\/from-commit/)
  assert.equal(git('branch', '--list', 'ui/abandoned').toString().trim(), '')
  git('branch', '-D', 'ui/from-commit')
  console.log('OK : nouvelle branche depuis un commit, abandon possible sans nom, une seule création.')

  const before = await rows.count()
  for (const [from, to] of [['Toutes les branches', 'Branche courante'], ['Branche courante', 'Toutes les branches']]) {
    await panel.getByRole('button', { name: `Portée de l’historique : ${from}`, exact: true }).click()
    await page.getByRole('menuitemradio', { name: to, exact: true }).click()
    await panel.getByRole('button', { name: `Portée de l’historique : ${to}`, exact: true }).waitFor()
    await panel.locator('[data-git-rail]').first().waitFor()
  }
  assert.ok(before > 0)
  // Full screen, a commit opens beside the graph rather than under it, and the same key comes back.
  await panel.getByRole('button', { name: 'Autres actions git', exact: true }).click()
  await page.getByRole('menuitem', { name: /plein écran/i }).click()
  await panel.getByRole('button', { name: /^Quitter le plein écran/ }).waitFor()
  await panel.locator('[data-git-rail]').first().waitFor()
  if (!await panel.locator('[data-git-inspector]').count()) await rows.first().getByRole('button').first().click()
  await page.waitForTimeout(300)
  const [graphBox, detailBox] = await Promise.all(['[data-git-scroll]', '[data-git-inspector]'].map((selector) => panel.locator(selector).first().boundingBox()))
  assert.ok(detailBox.x >= graphBox.x + graphBox.width - 1, 'En plein écran, le commit est à côté du graphe')
  await page.screenshot({ path: '/tmp/sillage-git-desktop.png' })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await page.screenshot({ path: '/tmp/sillage-git-desktop-dark.png' })
  assert.deepEqual(errors, [])
  await panel.getByRole('button', { name: /^Quitter le plein écran/ }).click()
  await panel.getByRole('button', { name: /^Quitter le plein écran/ }).waitFor({ state: 'detached' })
  await panel.getByRole('tab', { name: /^Changements/ }).click()

  // Repository really changed on disk: commit exists in the commits API.
  const commits = await (await page.context().request.get(`${base}/api/conversations/${hero.id}/commits?limit=5`)).json()
  assert.equal(commits.commits[0].subject, 'Vérifier le commit depuis Sillage')

  // What the remote refuses is told under the strip with its ways out, the one that loses nothing first.
  const { cwd: tree } = await (await page.context().request.get(`${base}/api/conversations/${hero.id}/git/status`)).json()
  const inTree = (...args) => git('-C', tree, ...args).toString().trim()
  const tip = inTree('rev-parse', 'HEAD')
  const remote = join(data, 'origin.git')
  git('init', '-q', '--bare', remote)
  inTree('remote', 'add', 'origin', remote)
  inTree('push', '-q', '-u', 'origin', 'feat/offline-cache')
  // Given by its path, the remote moves on without this folder knowing.
  inTree('push', '-q', remote, `${inTree('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'Commit fait ailleurs')}:refs/heads/feat/offline-cache`)
  inTree('commit', '-q', '--allow-empty', '-m', 'Commit fait ici')
  const refresh = panel.getByRole('button', { name: 'Relire l’état du dépôt', exact: true })
  await refresh.click()
  await panel.getByRole('button', { name: 'Push', exact: true }).click()
  const answer = panel.locator('[data-git-notice="critical"]')
  await answer.getByRole('button', { name: 'Forcer le push (avec bail)', exact: true }).waitFor()
  await answer.getByRole('button', { name: 'Pull', exact: true }).click()
  await answer.getByRole('button', { name: 'Pull avec rebase', exact: true }).waitFor()
  await answer.getByRole('button', { name: 'Pull avec merge', exact: true }).click()
  await panel.locator('[data-git-notice="positive"]').filter({ hasText: 'Pull terminé.' }).waitFor()
  assert.equal(inTree('log', '-1', '--format=%P').split(' ').length, 2, 'Le pull avec merge réunit les deux')
  inTree('remote', 'remove', 'origin')
  inTree('reset', '-q', '--soft', tip)
  await refresh.click()
  await panel.getByText('Aucun remote configuré', { exact: true }).waitFor()

  // Phone: everything fits 390 px, actions remain accessible without hover.
  const phone = await session({ width: 390, height: 844 }, true)
  await phone.page.getByRole('button', { name: 'Ouvrir le panneau', exact: true }).click()
  const mobilePanel = phone.page.locator('[data-panel="workspace"]')
  await mobilePanel.getByRole('button', { name: 'Git', exact: true }).click()
  await mobilePanel.getByText('feat/offline-cache', { exact: true }).first().waitFor()
  await mobilePanel.getByRole('tab', { name: 'Historique', exact: true }).click()
  await mobilePanel.locator('[data-git-rail]').first().waitFor()
  await mobilePanel.locator('[data-git-commit]').first().getByRole('button').first().click()
  await mobilePanel.locator('[data-git-inspector]').waitFor()
  await delay(400)
  await phone.page.screenshot({ path: '/tmp/sillage-git-graph-phone.png' })
  // A commit is a screen of its own there, over the whole pane, and the system's Back returns to the list.
  const [cover, pane] = await Promise.all(['[data-git-inspector]', '.git-workspace'].map((selector) => mobilePanel.locator(selector).boundingBox()))
  assert.deepEqual(cover, pane, 'Le commit couvre le volet')
  const address = phone.page.url()
  await phone.page.goBack()
  await mobilePanel.locator('[data-git-inspector]').waitFor({ state: 'detached' })
  assert.equal(phone.page.url(), address)
  await mobilePanel.locator('[data-git-commit]').first().waitFor()
  await mobilePanel.getByRole('tab', { name: /^Changements/ }).click()
  await mobilePanel.getByRole('button', { name: 'Tout commiter', exact: true }).waitFor()
  const stage = mobilePanel.getByRole('checkbox', { name: /^Mettre dans le commit/ }).first()
  const box = await stage.boundingBox()
  assert.ok(box && box.height >= 44, `Cible tactile de ${box?.height} px`)
  const width = await mobilePanel.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)
  assert.ok(width, 'Pas de défilement horizontal au téléphone')
  await phone.page.screenshot({ path: '/tmp/sillage-git-phone.png' })
  assert.deepEqual(phone.errors, [])


  // Reproduce thousands of untracked files: all remain accessible, but only one page
  // creates rows, even after a search or action.
  const statusUrl = `${base}/api/conversations/${hero.id}/git/status`
  const { cwd } = await (await page.context().request.get(statusUrl)).json()
  const bulkDir = join(cwd, 'proposition-classifier')
  await mkdir(bulkDir, { recursive: true })
  for (let i = 0; i < 6350; i++) {
    await writeFile(join(bulkDir, `sample-${String(i).padStart(4, '0')}.txt`), `Contenu ${i}\n`)
  }
  for (const [testPage, testPanel, label] of [[page, panel, 'desktop'], [phone.page, mobilePanel, 'phone']]) {
    const small = label === 'phone'
    let diffRequests = 0
    testPage.on('request', (request) => { if (request.url().includes('/git/file-diff?')) diffRequests++ })
    // On a phone, the actions on the whole repository are behind « ⋯ », and a diff takes a sheet.
    if (small) await testPanel.getByRole('button', { name: 'Autres actions git', exact: true }).click()
    await (small ? testPage.getByRole('dialog').getByRole('button', { name: 'Recharger', exact: true }) : testPanel.getByRole('button', { name: 'Relire l’état du dépôt', exact: true })).click()
    const group = testPanel.locator('[data-git-change-group]').filter({ hasText: small ? 'Hors du commit' : 'Modifiés' })
    const search = group.getByRole('searchbox', { name: 'Rechercher un fichier modifié…' })
    await search.waitFor()
    assert.equal(await group.locator('[data-path]').count(), 100)
    if (small) assert.equal(diffRequests, 0, 'Pas de diff chargé pour les lignes fermées')
    // On a large screen the lines are under the list, in one scroll: only those near it are read.
    else assert.ok(diffRequests < 40, `${diffRequests} diffs lus pour 100 fichiers montrés`)
    const first = await group.locator('[data-path]').first().getAttribute('data-path')
    await group.getByRole('button', { name: 'Suivant', exact: true }).click()
    assert.notEqual(await group.locator('[data-path]').first().getAttribute('data-path'), first)
    assert.equal(await group.locator('[data-path]').count(), 100)
    await group.getByRole('button', { name: 'Précédent', exact: true }).click()
    assert.equal(await group.locator('[data-path]').first().getAttribute('data-path'), first)
    await search.fill('sample-6349')
    const target = group.locator('[data-path="proposition-classifier/sample-6349.txt"]')
    await target.waitFor()
    assert.equal(await group.locator('[data-path]').count(), 1)
    await (small ? target.locator('.git-file-open') : target.getByRole('button').first()).click()
    await (small ? testPage.getByRole('dialog') : testPanel.getByRole('group', { name: 'Lignes changées', exact: true })).getByText('Contenu 6349', { exact: true }).waitFor()
    await testPage.screenshot({ path: `/var/tmp/sillage-git-large-${label}.png` })
    if (small) {
      await testPage.goBack()
      // The panel itself is a dialog there: the sheet over it is what leaves.
      await testPage.locator('.sg-sheet').waitFor({ state: 'detached' })
    }
    assert.ok(await testPanel.evaluate((node) => node.scrollWidth <= node.clientWidth + 1))
    await search.fill('no-such-file')
    await group.getByText('Aucun fichier correspondant.', { exact: true }).waitFor()
    await search.fill('')
    assert.equal(await group.locator('[data-path]').count(), 100)
  }
  // Actions from search target the specified file, not its page.
  const largeGroup = panel.locator('[data-git-change-group]').filter({ hasText: /Modifiés|Hors du commit/ })
  await largeGroup.getByRole('searchbox').fill('sample-6349')
  const target = largeGroup.locator('[data-path="proposition-classifier/sample-6349.txt"]')
  await target.hover()
  await target.getByRole('button', { name: 'Mettre dans le commit', exact: true }).click()
  await panel.locator('[data-git-change-group]').filter({ hasText: 'Dans le commit' }).getByText('sample-6349.txt', { exact: true }).waitFor()
  const finalStatus = await (await page.context().request.get(statusUrl)).json()
  assert.deepEqual(finalStatus.repo.staged.map((change) => change.path), ['proposition-classifier/sample-6349.txt'])
  // Even during search, “put all in the commit” retains the entire group scope.
  await largeGroup.getByRole('button', { name: 'Tout mettre dans le commit', exact: true }).click()
  await largeGroup.waitFor({ state: 'hidden', timeout: 60000 })
  const allStaged = await (await page.context().request.get(statusUrl)).json()
  assert.equal(allStaged.repo.unstaged.length, 0)
  assert.ok(allStaged.repo.staged.length >= 6350)
  assert.equal(await panel.locator('[data-path]').count(), 100)
  assert.deepEqual(errors, [])
  assert.deepEqual(phone.errors, [])
  console.log('OK : 6 350 fichiers, pagination, recherche, diff et index sur grand écran et téléphone.')

  console.log('OK : onglet Git vérifié sur grand écran et au téléphone.')
} finally {
  await browser?.close()
  for (const child of processes) child.kill('SIGTERM')
  await delay(200)
  await rm(data, { recursive: true, force: true })
}
