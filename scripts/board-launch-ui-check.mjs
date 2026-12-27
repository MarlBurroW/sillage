import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { fingerOn } from './checks/touch.mjs'

// Quick launch from the board: real components and API on a temporary database. Claude points at
// a stub that only answers `--version`, so it counts as installed; session creation is intercepted
// to read what the panel sends, since no real CLI could take the turn.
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

/** Same rule as `cardBranchName` in the protocol package. */
function branchName(number, title) {
  const slug = title.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '')
  return slug ? `feat/${number}-${slug}` : `feat/${number}`
}

try {
  const apiPort = await freePort()
  const webPort = await freePort()
  const stub = join(data, 'claude')
  await writeFile(stub, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "2.1.332 (Claude Code)"; exit 0; fi\nexit 1\n')
  await chmod(stub, 0o755)
  const config = join(data, 'config.toml')
  await writeFile(config, `[agents.claude]\nbinary = ${JSON.stringify(stub)}\n[agents.codex]\nenabled = false\n`)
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
    if (window === window.top && location.origin === origin) localStorage.setItem('sillage.locale', 'fr')
  }, new URL(base).origin)
  const login = await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
  assert.ok(login.ok())
  const projects = await (await context.request.get(`${base}/api/projects`)).json()
  const project = projects.find((entry) => entry.name === 'Nimbus')
  const cards = await (await context.request.get(`${base}/api/projects/${project.id}/cards`)).json()
  const todo = cards.filter((card) => card.column === 'todo' && card.conversations.length === 0)
  assert.ok(todo.length >= 3, 'The demo board needs three fresh cards to start')
  const [first, second, third] = todo

  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const shots = process.env.BOARD_SHOTS ?? await mkdtemp(join(tmpdir(), 'sillage-board-launch-shots-'))
  await mkdir(shots, { recursive: true })

  // Every session creation is caught here; `fail` makes chosen cards refuse.
  const sent = []
  const fail = new Set()
  await page.route(`**/api/projects/${project.id}/conversations`, async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    const body = route.request().postDataJSON()
    sent.push(body)
    if (fail.has(body.cardId)) return route.fulfill({ status: 500, json: { error: { code: 'ui_test', message: 'Refus simulé' } } })
    return route.fulfill({ status: 201, json: { id: `fake-${sent.length}`, projectId: project.id, title: body.title, agent: body.agent } })
  })

  const board = `${base}/p/${project.id}/board`
  await page.goto(board)
  const tile = (card) => page.locator(`[data-card-tile="${card.number}"]`)

  // One card: Play opens the panel focused on the instruction, Enter starts, the board stays.
  await tile(first).hover()
  await tile(first).getByRole('button', { name: `Lancer la carte #${first.number}`, exact: true }).click()
  const panel = page.getByRole('dialog', { name: `Lancer la carte #${first.number}`, exact: true })
  await panel.waitFor()
  const instruction = panel.getByRole('textbox', { name: 'Consigne en plus', exact: true })
  await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA')
  await panel.getByText(branchName(first.number, first.title), { exact: true }).waitFor()
  await page.screenshot({ animations: 'disabled', path: join(shots, 'launch-one-desktop.png') })
  await instruction.fill('Fusionne et pousse quand tu as fini.')
  await instruction.press('Enter')
  await panel.waitFor({ state: 'hidden' })
  assert.equal(sent.length, 1)
  const [one] = sent
  assert.equal(one.cardId, first.id)
  assert.equal(one.agent, 'claude')
  assert.equal(one.config.agent, 'claude')
  assert.equal(one.title, first.title)
  assert.match(one.firstMessage.text, new RegExp(`card:${first.number}\\b`))
  assert.match(one.firstMessage.text, /Fusionne et pousse quand tu as fini\.$/)
  const worktrees = await (await context.request.get(`${base}/api/projects/${project.id}/worktrees`)).json()
  const tree = worktrees.find((entry) => entry.name === branchName(first.number, first.title))
  assert.ok(tree, 'A new worktree is created for the card')
  assert.equal(one.worktreeId, tree.id)
  assert.equal(new URL(page.url()).pathname, `/p/${project.id}/board`, 'The launch stays on the board')
  const toast = page.getByRole('status').filter({ hasText: 'Session lancée' })
  await toast.getByRole('button', { name: new RegExp(`#${first.number}`) }).waitFor()

  // The next opening recalls the instruction; the project directory choice skips worktrees.
  await tile(second).hover()
  await tile(second).getByRole('button', { name: `Lancer la carte #${second.number}`, exact: true }).click()
  const secondPanel = page.getByRole('dialog', { name: `Lancer la carte #${second.number}`, exact: true })
  const recent = secondPanel.getByRole('group', { name: 'Consignes récentes', exact: true })
  await recent.getByRole('button', { name: 'Fusionne et pousse quand tu as fini.', exact: true }).click()
  assert.equal(await secondPanel.getByRole('textbox', { name: 'Consigne en plus', exact: true }).inputValue(), 'Fusionne et pousse quand tu as fini.')
  await secondPanel.getByRole('radio', { name: 'Dossier du projet', exact: true }).click()
  await page.screenshot({ animations: 'disabled', path: join(shots, 'launch-recent-desktop.png') })
  await secondPanel.getByRole('button', { name: 'Fermer', exact: true }).click()
  await secondPanel.waitFor({ state: 'hidden' })
  assert.equal(sent.length, 1, 'Closing the panel starts nothing')

  // Several cards: selection mode, then shift-click, then one launch for all of them.
  await page.getByRole('button', { name: 'Sélectionner', exact: true }).click()
  const bar = page.getByRole('toolbar', { name: 'Cartes sélectionnées', exact: true })
  await bar.getByText('Choisis les cartes à lancer', { exact: true }).waitFor()
  await page.locator(`[data-card-open="${second.id}"]`).click()
  await page.locator(`[data-card-open="${third.id}"]`).click()
  await bar.getByText('2 sélectionnée(s)', { exact: true }).waitFor()
  assert.equal(await page.getByRole('complementary', { name: /^Carte #/ }).count(), 0, 'Picking does not open the drawer')
  await page.locator(`[data-card-open="${third.id}"]`).click()
  await bar.getByText('1 sélectionnée(s)', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await bar.waitFor({ state: 'hidden' })
  await page.locator(`[data-card-open="${second.id}"]`).click({ modifiers: ['Shift'] })
  await page.locator(`[data-card-open="${third.id}"]`).click({ modifiers: ['Shift'] })
  await bar.getByText('2 sélectionnée(s)', { exact: true }).waitFor()
  await page.screenshot({ animations: 'disabled', path: join(shots, 'selection-desktop.png') })
  await bar.getByRole('button', { name: 'Lancer', exact: true }).click()
  const many = page.getByRole('dialog', { name: 'Lancer 2 cartes', exact: true })
  // The second panel closed without launching: the place of the last actual launch is kept.
  await many.getByText('Un worktree par carte ; celles qui en ont déjà un le reprennent.', { exact: true }).waitFor()
  assert.equal(await many.getByRole('radio', { name: 'Dossier du projet', exact: true }).getAttribute('aria-checked'), 'false',
    'Closing without launching does not remember the place')
  await many.getByRole('radio', { name: 'Dossier du projet', exact: true }).click()
  fail.add(third.id)
  await many.getByRole('button', { name: /^Lancer 2 sessions/ }).click()
  await many.getByText(`#${third.number} n'a pas démarré : Refus simulé`, { exact: true }).waitFor()
  assert.equal(sent.length, 3)
  assert.deepEqual(sent.slice(1).map((body) => [body.cardId, body.worktreeId]), [[second.id, null], [third.id, null]])
  await page.getByRole('status').filter({ hasText: 'Session lancée' }).getByRole('button', { name: new RegExp(`#${second.number}`) }).waitFor()
  await page.screenshot({ animations: 'disabled', path: join(shots, 'launch-partial-failure.png') })
  fail.clear()
  await many.getByRole('button', { name: 'Fermer', exact: true }).click()
  await bar.getByRole('button', { name: 'Lancer', exact: true }).click()
  await page.getByRole('dialog', { name: 'Lancer 2 cartes', exact: true }).getByRole('button', { name: /^Lancer 2 sessions/ }).click()
  await page.getByRole('status').filter({ hasText: '2 sessions lancées' }).waitFor()
  await bar.waitFor({ state: 'hidden' })

  // The drawer's new-session button opens the same panel; its full draft is one click further.
  await page.locator(`[data-card-open="${first.id}"]`).click()
  const drawer = page.getByRole('complementary', { name: `Carte #${first.number}`, exact: true })
  await drawer.getByRole('button', { name: 'Lancer une session', exact: true }).click()
  await page.getByRole('dialog', { name: `Lancer la carte #${first.number}`, exact: true }).getByRole('button', { name: "Plus d'options", exact: true }).click()
  await page.waitForURL(`**/c/new?card=${first.id}`)

  // Phone: a held card offers to launch it, and the panel becomes a sheet that fits.
  // A touch context, not a resized window: hover and pointer media queries follow the device.
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'fr-FR', serviceWorkers: 'block' })
  await phoneContext.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  assert.ok((await phoneContext.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })).ok())
  const phone = await phoneContext.newPage()
  phone.on('pageerror', (error) => errors.push(error.message))
  await phone.goto(board)
  const held = phone.locator(`.phone-pager > :not([inert]) [data-card-tile="${first.number}"]`)
  // Searched by its number, wherever it is: the board shows its column.
  await phone.getByRole('button', { name: 'Chercher une carte', exact: true }).tap()
  await phone.locator('.bar-search input').fill(`#${first.number}`)
  await held.waitFor()
  await (await fingerOn(phone)).hold(held)
  await phone.getByRole('menuitem', { name: 'Lancer une session', exact: true }).tap()
  const sheet = phone.getByRole('dialog', { name: `Lancer la carte #${first.number}`, exact: true })
  await sheet.waitFor()
  await sheet.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)))
  assert.notEqual(await phone.evaluate(() => document.activeElement?.tagName), 'TEXTAREA', 'The phone keyboard stays down')
  const box = await sheet.boundingBox()
  assert.ok(box && box.y >= 0 && box.y + box.height <= 844 + 1, 'The sheet fits the screen')
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await phone.screenshot({ animations: 'disabled', path: join(shots, 'launch-mobile.png') })

  assert.deepEqual(errors, [])
  console.log('OK : lancement d’une carte, worktree créé, consigne rappelée, sélection et lancement groupé, échec partiel, tiroir et téléphone ; captures dans ' + shots)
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
