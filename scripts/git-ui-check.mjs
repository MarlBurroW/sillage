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
  const stagedGroup = panel.getByText('Dans l’index', { exact: true })
  const unstagedGroup = panel.getByText('Hors de l’index', { exact: true })
  await panel.getByRole('button', { name: /^Espace de travail/ }).click()
  await unstagedGroup.waitFor()
  assert.equal(await stagedGroup.count(), 0, 'Rien dans l’index au départ')

  // Stage a file from its row.
  const firstRow = panel.locator('.group\\/change').first()
  const firstPath = await firstRow.getAttribute('data-path')
  await firstRow.hover()
  await firstRow.getByRole('button', { name: 'Ajouter à l’index', exact: true }).click()
  await stagedGroup.waitFor()
  await panel.getByText('1 fichier dans l’index', { exact: true }).waitFor()
  console.log(`OK : ${firstPath} ajouté à l’index.`)

  // File diff expands on demand.
  const stagedRow = panel.locator(`.group\\/change[data-path="${firstPath}"]`).first()
  await stagedRow.getByRole('button').first().click()
  await panel.locator('table').first().waitFor()

  // Commit staged content through keyboard.
  const message = panel.getByRole('textbox', { name: 'Message du commit', exact: true })
  await message.fill('Vérifier le commit depuis Sillage\n\nDeuxième paragraphe conservé tel quel.')
  await message.press('Control+Enter')
  await panel.getByText(/^Commit [0-9a-f]{7,} créé\.$/).waitFor()
  await panel.getByRole('button', { name: 'Graphe', exact: true }).click()
  await panel.getByText('Vérifier le commit depuis Sillage', { exact: true }).first().waitFor()
  await panel.getByRole('button', { name: /^Espace de travail/ }).click()
  assert.equal(await message.inputValue(), '', 'Le message est vidé après le commit')
  assert.equal(await stagedGroup.count(), 0, 'L’index est vide après le commit')
  console.log('OK : commit créé et listé.')

  // Branches: current, project branch occupied by another worktree, and a new one.
  await panel.getByRole('button', { name: /^Branches/ }).click()
  const currentRow = panel.locator('.group\\/branch').filter({ hasText: 'feat/offline-cache' }).first()
  await currentRow.getByText('courante', { exact: true }).waitFor()
  // By its exact name: the commit just made can read « maintenant », which also holds « main ».
  const mainRow = panel.locator('.group\\/branch').filter({ has: page.getByText('main', { exact: true }) }).first()
  await mainRow.getByText('dans un worktree', { exact: true }).waitFor()
  await mainRow.hover()
  assert.equal(await mainRow.getByRole('button', { name: 'Passer sur main', exact: true }).isDisabled(), true, 'Une branche d’un autre worktree ne se change pas ici')

  await panel.getByRole('button', { name: 'Nouvelle branche', exact: true }).click()
  await panel.getByRole('textbox', { name: 'Nom de la branche', exact: true }).fill('ui/check')
  await panel.getByRole('button', { name: 'Créer', exact: true }).click()
  await panel.locator('.group\\/branch').filter({ hasText: 'ui/check' }).getByText('courante', { exact: true }).waitFor()
  console.log('OK : branche créée et extraite.')

  // Return, then delete the new branch.
  await currentRow.hover()
  await currentRow.getByRole('button', { name: 'Passer sur feat/offline-cache', exact: true }).click()
  await currentRow.getByText('courante', { exact: true }).waitFor()
  const checkRow = panel.locator('.group\\/branch').filter({ hasText: 'ui/check' }).first()
  await checkRow.hover()
  await checkRow.getByRole('button', { name: 'Actions pour ui/check', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Supprimer la branche', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Supprimer la branche', exact: true }).click()
  await checkRow.waitFor({ state: 'hidden' })
  console.log('OK : branche supprimée après confirmation.')

  // Stash remaining changes, then pop.
  await panel.getByRole('button', { name: 'Stasher les changements', exact: true }).click()
  await panel.getByRole('textbox', { name: 'Message (facultatif)', exact: true }).fill('Mis de côté par la vérification')
  await panel.getByRole('button', { name: 'Stasher', exact: true }).click()
  const stashRow = panel.locator('.group\\/stash').first()
  await stashRow.getByText('Mis de côté par la vérification', { exact: true }).waitFor()
  await panel.getByText('Rien à commiter, le répertoire de travail est propre.', { exact: true }).waitFor()
  await stashRow.hover()
  await stashRow.getByRole('button', { name: 'Pop : appliquer et retirer', exact: true }).click()
  await panel.getByText('Aucun stash.', { exact: true }).waitFor()
  await unstagedGroup.waitFor()
  console.log('OK : stash puis pop, les changements sont revenus.')

  // Commit references: current branch sits on the head commit.
  await panel.getByRole('button', { name: 'Graphe', exact: true }).click()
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
  await rows.first().locator('[data-git-select]').press('ArrowDown')
  assert.equal(await rows.nth(1).locator('[data-git-select]').getAttribute('aria-pressed'), 'true')
  await panel.getByRole('searchbox').fill('Vérifier le commit')
  assert.ok(await panel.locator('[data-git-commit].opacity-30').count() > 0)
  await panel.getByRole('searchbox').fill('')
  await panel.getByRole('button', { name: 'Fermer les détails' }).click()

  // Branch from a commit (card:337): without a name, Create is only disabled, so Escape, Cancel
  // and an outside click still leave; each opening starts empty; the request runs once.
  const branchDialog = page.getByRole('dialog')
  const branchName = branchDialog.getByRole('textbox', { name: 'Nom de la branche', exact: true })
  const branchCreate = branchDialog.getByRole('button', { name: 'Créer', exact: true })
  const openBranchDialog = async () => {
    await rows.first().hover()
    await rows.first().getByRole('button', { name: /^Actions pour le commit / }).click()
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

  await panel.getByRole('combobox', { name: 'Portée de l’historique' }).selectOption('current')
  await panel.locator('[data-git-rail]').first().waitFor()
  await panel.getByRole('combobox', { name: 'Portée de l’historique' }).selectOption('all')
  await panel.getByRole('button', { name: 'Afficher l’IDE en plein écran' }).click()
  await panel.getByRole('textbox', { name: 'Message du commit', exact: true }).waitFor()
  await panel.locator('[data-git-rail]').first().waitFor()
  await page.screenshot({ path: '/tmp/sillage-git-desktop.png' })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await page.screenshot({ path: '/tmp/sillage-git-desktop-dark.png' })
  assert.deepEqual(errors, [])

  // Repository really changed on disk: commit exists in the commits API.
  const commits = await (await page.context().request.get(`${base}/api/conversations/${hero.id}/commits?limit=5`)).json()
  assert.equal(commits.commits[0].subject, 'Vérifier le commit depuis Sillage')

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
    const group = testPanel.locator('[data-git-change-group]').filter({ hasText: small ? 'Hors du commit' : 'Hors de l’index' })
    const search = group.getByRole('searchbox', { name: 'Rechercher un fichier modifié…' })
    await search.waitFor()
    assert.equal(await group.locator('[data-path]').count(), 100)
    assert.equal(diffRequests, 0, 'Pas de diff chargé pour les lignes fermées')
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
    await (small ? testPage.getByRole('dialog') : group).getByText('Contenu 6349', { exact: true }).waitFor()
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
  const largeGroup = panel.locator('[data-git-change-group]').filter({ hasText: 'Hors de l’index' })
  await largeGroup.getByRole('searchbox').fill('sample-6349')
  const target = largeGroup.locator('[data-path="proposition-classifier/sample-6349.txt"]')
  await target.hover()
  await target.getByRole('button', { name: 'Ajouter à l’index', exact: true }).click()
  await panel.locator('[data-git-change-group]').filter({ hasText: 'Dans l’index' }).getByText('sample-6349.txt', { exact: true }).waitFor()
  const finalStatus = await (await page.context().request.get(statusUrl)).json()
  assert.deepEqual(finalStatus.repo.staged.map((change) => change.path), ['proposition-classifier/sample-6349.txt'])
  // Even during search, “stage all” retains the entire group scope.
  await largeGroup.getByRole('button', { name: 'Tout ajouter à l’index', exact: true }).click()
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
