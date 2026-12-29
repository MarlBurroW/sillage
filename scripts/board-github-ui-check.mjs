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
import { startFakeGitHub } from './fake-github.mjs'

// GitHub-linked board end to end against local fake GitHub: linking, import, filter,
// issue thread, note publication, column sent back to GitHub, card created as issue,
// local card published, unlinking. Screenshots go to BOARD_GITHUB_SHOTS or a
// temporary directory.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-board-github-check-'))
const shots = process.env.BOARD_GITHUB_SHOTS ?? (await mkdtemp(join(tmpdir(), 'sillage-board-github-shots-')))
const processes = []
let browser
let github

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
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null) throw new Error(child.diagnostics)
    if (await fetch(url).then((response) => response.ok).catch(() => false)) return
    await delay(100)
  }
  throw new Error(`Server did not start: ${child.diagnostics}`)
}

async function until(check, message, timeout = 15000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await check()) return
    await delay(200)
  }
  throw new Error(message)
}

try {
  github = await startFakeGitHub()
  const apiPort = await freePort()
  const webPort = await freePort()
  const config = join(data, 'config.toml')
  await writeFile(config, '[agents.codex]\nenabled = false\n[agents.opencode]\nenabled = false\n')
  const env = {
    ...process.env,
    SILLAGE_PORT: String(apiPort),
    SILLAGE_HOST: '127.0.0.1',
    SILLAGE_CONFIG: config,
    SILLAGE_DATA_DIR: join(data, 'data'),
    SILLAGE_WEB_ROOT: join(data, 'web'),
    SILLAGE_GITHUB_API_URL: github.url,
  }
  const server = run(['--import', 'tsx', 'src/main.ts'], serverDir, env)
  const vite = run([join(webDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir, env)
  const base = `http://127.0.0.1:${webPort}`
  const api = `http://127.0.0.1:${apiPort}`
  await Promise.all([ready(`${api}/api/health`, server), ready(base, vite)])
  const seed = run(['--import', 'tsx', 'src/cli/demo-seed.ts'], serverDir, env)
  const [seedCode] = await once(seed, 'exit')
  assert.equal(seedCode, 0, seed.diagnostics)

  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'fr-FR', serviceWorkers: 'block' })
  await context.addInitScript((origin) => {
    if (window === window.top && location.origin === origin) localStorage.setItem('sillage.locale', 'fr')
  }, new URL(base).origin)
  const login = await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
  assert.ok(login.ok())
  const project = (await (await context.request.get(`${base}/api/projects`)).json()).find((entry) => entry.name === 'Nimbus')
  const cardsOf = async () => (await context.request.get(`${base}/api/projects/${project.id}/cards`)).json()

  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))

  // Without GitHub token, dialog says so and links to settings.
  await page.goto(`${base}/p/${project.id}/board`)
  await page.getByRole('button', { name: 'Relier à GitHub' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Aucun jeton GitHub sur ton compte').waitFor()
  assert.ok(await dialog.getByRole('button', { name: 'Relier', exact: true }).isDisabled())
  await page.keyboard.press('Escape')

  const credential = await context.request.put(`${base}/api/git-credentials`, { data: { host: 'github.com', token: 'fake-token' } })
  assert.ok(credential.ok(), await credential.text())
  await page.reload()
  await page.getByRole('button', { name: 'Relier à GitHub' }).click()
  await dialog.getByRole('textbox', { name: 'Dépôt' }).fill('acme/nimbus')
  await dialog.getByRole('radio', { name: 'Locales', exact: true }).waitFor()
  await page.waitForTimeout(200)
  await page.screenshot({ path: join(shots, 'board-github-link.png') })
  await dialog.getByRole('button', { name: 'Relier', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })

  // Open issues and recently closed issue arrive; neither PR nor old closed issue.
  await page.getByText('Crash when the cache folder is missing').waitFor({ timeout: 20000 })
  await until(async () => (await cardsOf()).filter((card) => card.external).length === 5, 'Five issues imported')
  const imported = (await cardsOf()).filter((card) => card.external).map((card) => card.external.number).sort((a, b) => a - b)
  assert.deepEqual(imported, [9, 12, 15, 18, 21])
  assert.equal((await cardsOf()).find((card) => card.external?.number === 18).column, 'in_progress')
  // The repository has its place in the bar, with when it was last read.
  const repository = page.locator('[data-board-repo]')
  await repository.filter({ hasText: 'acme/nimbus' }).waitFor()
  await page.screenshot({ path: join(shots, 'board-github-board.png') })

  // Filter: GitHub only, then local only.
  const localCount = (await cardsOf()).filter((card) => !card.external).length
  const origin = async (name) => {
    await page.getByRole('button', { name: /^Origine des cartes/ }).click()
    await page.getByRole('menuitem', { name }).click()
  }
  await origin(/^GitHub/)
  await until(async () => (await page.locator('[data-card-open]').count()) === 5, 'GitHub filter shows the issues')
  await page.screenshot({ path: join(shots, 'board-github-filter.png') })
  await origin(/^Locales/)
  await until(async () => (await page.locator('[data-card-open]').count()) === localCount, 'Local filter hides the issues')
  await origin(/^Toutes/)

  // Issue thread: community comments and a published response.
  await page.getByText('Crash when the cache folder is missing').click()
  const panel = page.locator('[data-panel]')
  await panel.getByText('Issue #12, ouverte par @lena-k').waitFor()
  await panel.getByRole('tab', { name: /^Activité/ }).click()
  // Both community comments arrive, the newest first.
  await panel.getByRole('listitem').filter({ hasText: 'I can reproduce it, the folder is never recreated.' }).getByText('@lena-k').waitFor()
  await panel.getByRole('listitem').filter({ hasText: 'Same here on Linux, Nimbus 2.3.0.' }).getByText('@marco-p').waitFor()
  await panel.getByRole('textbox', { name: 'Ajouter une note' }).fill('Thanks for the report, a fix is on the way.')
  await panel.getByRole('checkbox', { name: "Publier aussi en commentaire sur l'issue #12" }).check()
  await panel.getByRole('button', { name: 'Ajouter et publier' }).click()
  await until(() => github.comments.some((comment) => comment.body === 'Thanks for the report, a fix is on the way.'), 'Note posted to GitHub')
  await panel.getByText('sur GitHub', { exact: true }).waitFor({ timeout: 10000 })
  await page.screenshot({ path: join(shots, 'board-github-thread.png') })

  // Moving card sends back to GitHub: “Done” closes issue.
  await panel.getByRole('button', { name: /^Colonne/ }).click()
  await page.getByRole('menuitem', { name: 'Terminé' }).click()
  await until(() => github.issues.get(12).state === 'closed', 'Done closes the issue')
  await page.keyboard.press('Escape')

  // Card created as issue through dialog.
  await page.goto(`${base}/p/${project.id}/board`)
  await page.getByRole('button', { name: 'Nouvelle carte' }).first().click()
  const create = page.getByRole('dialog')
  await create.getByRole('textbox', { name: 'Titre' }).fill('Document the cache folder')
  await create.getByRole('radio', { name: /Issue sur acme\/nimbus/ }).click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(shots, 'board-github-create.png') })
  await create.getByRole('button', { name: 'Créer la carte' }).click()
  await create.waitFor({ state: 'detached' })
  assert.ok([...github.issues.values()].some((issue) => issue.title === 'Document the cache folder'))

  // Local card published through panel's GitHub menu.
  const local = (await cardsOf()).find((card) => !card.external)
  await page.goto(`${base}/p/${project.id}/board?carte=${local.number}`)
  await page.locator('[data-panel]').getByRole('button', { name: 'GitHub', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Publier sur GitHub' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Publier sur GitHub' }).click()
  await until(() => [...github.issues.values()].some((issue) => issue.title === local.title), 'Local card published')

  // On a phone.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'fr-FR', serviceWorkers: 'block', storageState: await context.storageState() })
  await phone.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  const mobile = await phone.newPage()
  mobile.on('pageerror', (error) => errors.push(error.message))
  await mobile.goto(`${base}/p/${project.id}/board`)
  // Where a card comes from is one of the filters of « ⋯ », and shows as a chip once chosen.
  const options = () => mobile.getByRole('button', { name: /^Options du board/ }).click()
  await options()
  await mobile.getByRole('dialog').getByRole('button', { name: /^Origine/ }).click()
  await mobile.getByRole('dialog').getByRole('button', { name: /^GitHub/ }).click()
  await mobile.getByRole('dialog').getByRole('button', { name: 'Fermer', exact: true }).first().click()
  await mobile.locator('[data-board-filters]').getByRole('button', { name: /GitHub/ }).waitFor()
  await mobile.waitForTimeout(300)
  await mobile.screenshot({ path: join(shots, 'board-github-phone.png') })
  await options()
  await mobile.getByRole('dialog').getByRole('button', { name: /^Issues GitHub/ }).click()
  await mobile.getByRole('dialog').getByText('acme/nimbus').first().waitFor()
  await mobile.waitForTimeout(300)
  await mobile.screenshot({ path: join(shots, 'board-github-phone-settings.png') })
  await mobile.getByRole('dialog').getByRole('tab', { name: 'Maintenance' }).click()
  await mobile.getByRole('dialog').getByRole('switch', { name: 'Nouvelle issue' }).waitFor()
  await mobile.waitForTimeout(300)
  await mobile.screenshot({ path: join(shots, 'board-github-phone-maintenance.png') })
  await phone.close()

  // Maintenance: both triggers, instructions, identity, session.
  await page.goto(`${base}/p/${project.id}/board`)
  await repository.click()
  const settings = page.getByRole('dialog')
  await settings.getByText('Synchronisé il y a', { exact: false }).waitFor()
  await page.screenshot({ path: join(shots, 'board-github-settings.png') })
  await settings.getByRole('tab', { name: 'Maintenance' }).click()
  await settings.getByRole('switch', { name: 'Nouvelle issue' }).click()
  await settings.getByRole('textbox', { name: 'Que faire d’une nouvelle issue' }).fill('Reproduis le bug puis réponds avec ton analyse.')
  await settings.getByRole('switch', { name: 'Nouveau commentaire' }).click()
  await settings.getByRole('textbox', { name: 'Que faire d’un nouveau commentaire' }).fill('Réponds aux questions posées.')
  await settings.getByRole('textbox', { name: 'Manière de répondre' }).fill('En anglais, bref.')
  await settings.getByRole('radio', { name: 'Comme le développeur', exact: true }).click()
  assert.equal(await settings.getByRole('textbox', { name: 'Signature' }).count(), 0, 'No signature field when the agent speaks as the developer')
  await settings.getByRole('radio', { name: 'Arbre principal', exact: true }).click()
  await settings.getByRole('spinbutton', { name: 'Sessions et commentaires par heure, au plus' }).fill('5')
  await page.waitForTimeout(300)
  // Dialog scrolls internally: one screenshot per height, top to bottom.
  const scroller = settings.getByRole('tabpanel')
  for (const [index, ratio] of [0, 0.5, 1].entries()) {
    await scroller.evaluate((node, at) => { node.scrollTop = (node.scrollHeight - node.clientHeight) * at }, ratio)
    await page.waitForTimeout(150)
    await page.screenshot({ path: join(shots, `board-github-maintenance-${index + 1}.png`) })
  }
  await settings.getByRole('button', { name: 'Enregistrer' }).click()
  await until(async () => {
    const state = await (await context.request.get(`${base}/api/projects/${project.id}/board-link`)).json()
    return state.link.onIssue && state.link.onComment && state.link.identity === 'developer' && state.link.workspace === 'root' && state.link.maxSessionsPerHour === 5
  }, 'Maintenance settings saved')
  const saved = (await (await context.request.get(`${base}/api/projects/${project.id}/board-link`)).json()).link
  assert.equal(saved.issueInstructions, 'Reproduis le bug puis réponds avec ton analyse.')
  assert.equal(saved.replyStyle, 'En anglais, bref.')
  // Disable before continuing: no real session must start during check.
  await context.request.put(`${base}/api/projects/${project.id}/board-link`, { data: { ...saved, onIssue: false, onComment: false } })
  await page.keyboard.press('Escape')

  // Unlink: GitHub cards without local work are removed.
  await page.reload()
  await repository.click()
  await settings.getByText('Synchronisé il y a', { exact: false }).waitFor()
  // Asked in the foot of the window, on the answer that changes nothing.
  await settings.getByRole('button', { name: 'Délier', exact: true }).click()
  const question = settings.getByRole('group', { name: /Délier acme\/nimbus/ })
  await question.waitFor()
  await page.waitForFunction(() => document.activeElement?.closest('[data-asking]') && document.activeElement.textContent === 'Annuler')
  await question.getByRole('button', { name: 'Délier', exact: true }).click()
  await until(async () => (await cardsOf()).every((card) => !card.external || card.external.detached), 'Unlinked')
  assert.ok((await cardsOf()).some((card) => card.external?.number === 12), 'The card with a local note stays')
  await page.getByRole('button', { name: 'Relier à GitHub' }).waitFor()

  assert.deepEqual(errors, [])
  console.log(`Board GitHub : parcours complet vérifié. Captures dans ${shots}`)
} finally {
  await browser?.close()
  for (const child of processes) child.kill('SIGTERM')
  await github?.close()
  await rm(data, { recursive: true, force: true })
}
