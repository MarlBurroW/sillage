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
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', serviceWorkers: 'block' })
  await context.addInitScript((origin) => {
    // Browser PDF viewer does not expose application storage.
    if (window === window.top && location.origin === origin) localStorage.setItem('sillage.locale', 'fr')
  }, new URL(base).origin)
  const login = await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
  assert.ok(login.ok())
  const projects = await (await context.request.get(`${base}/api/projects`)).json()
  const project = projects.find((entry) => entry.name === 'Nimbus')
  const conversations = await (await context.request.get(`${base}/api/projects/${project.id}/conversations`)).json()
  const hero = conversations.find((entry) => entry.title === 'Add offline caching for forecasts')
  const cards = await (await context.request.get(`${base}/api/projects/${project.id}/cards`)).json()
  const card = cards.find((entry) => entry.number === 2)
  const board = `${base}/p/${project.id}/board`
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  // Captures go to a scratch folder: writing them into docs/audits rewrote tracked images on
  // every run. Point BOARD_SHOTS there to refresh the audit on purpose.
  const shots = process.env.BOARD_SHOTS ?? await mkdtemp(join(tmpdir(), 'sillage-board-shots-'))
  await mkdir(shots, { recursive: true })
  await page.goto(board)
  // The header's button comes first: each column's + bears the same name.
  const newTicket = page.getByRole('button', { name: 'Nouvelle carte', exact: true }).first()
  await newTicket.waitFor()
  // On a phone the button floats over the end of the column, and « ⋯ » ends the bar.
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.locator('.phone-pager').waitFor()
    const places = await newTicket.evaluate((button) => {
      const box = (node) => { const { right, bottom, top, height } = node.getBoundingClientRect(); return { right: innerWidth - right, bottom: innerHeight - bottom, middle: top + height / 2 } }
      return { create: box(button), more: box(document.querySelector('[data-tour="panel"]')), back: box(document.querySelector('[data-back]')) }
    })
    assert.ok(places.more.right >= 0 && places.more.right <= 8 && Math.abs(places.more.middle - places.back.middle) < 1
      && places.create.right > 0 && places.create.right <= 24 && places.create.bottom > 0 && places.create.bottom <= 40,
      `Board controls at ${width}px: ${JSON.stringify(places)}`)
  }
  for (const width of [1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.locator('.phone-pager').waitFor({ state: 'detached' })
    const offsets = await newTicket.evaluate((button) => {
      const bar = button.closest('header')
      const panel = bar.querySelector('[data-tour="panel"]').getBoundingClientRect()
      const ticket = button.getBoundingClientRect()
      return {
        gap: panel.left - ticket.right,
        vertical: (panel.top + panel.bottom - ticket.top - ticket.bottom) / 2,
        right: bar.getBoundingClientRect().right - panel.right,
      }
    })
    assert.ok(offsets.gap >= 0 && Math.abs(offsets.vertical) < 1 && offsets.right >= 0 && offsets.right <= 16,
      `Board header alignment at ${width}px: ${JSON.stringify(offsets)}`)
  }
  const activityPage = await context.newPage()
  let statusSocket
  await activityPage.routeWebSocket('**/api/ws', (socket) => {
    socket.connectToServer()
    statusSocket = socket
  })
  await activityPage.goto(board)
  const linked = cards.find((entry) => entry.conversations.some((session) => session.archivedAt === null))
  const session = linked.conversations.find((item) => item.archivedAt === null)
  const tile = activityPage.locator(`[data-card-tile="${linked.number}"]`)
  await tile.waitFor()
  const pushStatus = (status) => statusSocket.send(JSON.stringify({
    t: 'status', conversationId: session.id, status, warm: true,
    loops: 0, background: 0, lastNotableSeq: 5, metrics: hero.metrics,
  }))
  pushStatus('running')
  // A card at work moves, for as long as it works: a light goes round it, its dot beats. A board stays
  // open all day: the graphics card does both alone, and nothing is painted again.
  const working = activityPage.locator(`[data-card-tile="${linked.number}"][data-run]`)
  await working.getByRole('img', { name: 'Une session travaille sur cette carte', exact: true }).waitFor()
  const moving = () => tile.evaluate((node) => node.getAnimations({ subtree: true }).filter((one) => one.effect.getTiming().iterations === Infinity)
    .map((one) => Object.keys(one.effect.getKeyframes().at(-1)).filter((name) => !['offset', 'computedOffset', 'easing', 'composite'].includes(name)).join()).sort())
  assert.deepEqual(await moving(), ['opacity', 'rotate'], 'A light goes round the card and its dot beats')
  await tile.screenshot({ path: join(shots, 'board-card-running.png') })
  pushStatus('awaiting_input')
  await working.waitFor({ state: 'detached' })
  await tile.getByRole('img', { name: /^Une session t.attend$/ }).waitFor()
  assert.deepEqual(await moving(), [], 'A session that waits is still')
  pushStatus('idle')
  await tile.getByRole('img', { name: /^Une session/ }).waitFor({ state: 'detached' })
  await activityPage.close()
  await page.getByRole('button', { name: 'Nouvelle carte', exact: true }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Nouvelle carte', exact: true })
  await dialog.getByRole('textbox', { name: 'Titre', exact: true }).fill('Améliorer l’accueil du projet')
  await dialog.getByRole('textbox', { name: 'Description', exact: true }).fill('## Objectif\nRetrouver les informations utiles dès l’ouverture du projet.\n\n- Afficher les tickets à vérifier\n- Reprendre la dernière session\n- Donner accès aux documents de référence\n\nVoir aussi card:2 pour le fonctionnement hors ligne.')
  await dialog.getByRole('tab', { name: 'Aperçu', exact: true }).click()
  await dialog.getByRole('heading', { name: 'Objectif', exact: true }).waitFor()
  await dialog.getByRole('tab', { name: 'Écrire', exact: true }).click()
  // Cancel closes and preserves the draft; it must never submit the form.
  await dialog.getByRole('button', { name: 'Annuler', exact: true }).click()
  assert.equal((await (await context.request.get(`${base}/api/projects/${project.id}/cards`)).json()).length, cards.length)
  await page.getByRole('button', { name: 'Nouvelle carte', exact: true }).first().click()
  assert.equal(await dialog.getByRole('textbox', { name: 'Titre', exact: true }).inputValue(), 'Améliorer l’accueil du projet')
  await dialog.getByRole('button', { name: 'Créer la carte', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  // Beside its board, in the panel every page has.
  const ticket = page.locator('[data-panel]')
  await ticket.getByRole('heading', { name: 'Améliorer l’accueil du projet', exact: true }).waitFor()
  await ticket.getByRole('button', { name: 'Modifier la carte', exact: true }).click()
  const editor = ticket.getByRole('textbox', { name: 'Description', exact: true })
  await editor.fill((await editor.inputValue()) + '\n\nTexte validé.')
  assert.equal(await ticket.getByRole('button', { name: 'Lancer une session', exact: true }).count(), 0, 'Saving has the foot while the text is being written')
  await editor.press('Control+Enter')
  await ticket.getByRole('button', { name: 'Modifier la carte', exact: true }).waitFor()
  assert.equal(await ticket.getByRole('button', { name: 'Lancer une session', exact: true }).isEnabled(), true)
  const number = Number(new URL(page.url()).searchParams.get('carte'))
  const created = (await (await context.request.get(`${base}/api/projects/${project.id}/cards`)).json()).find((entry) => entry.number === number)
  assert.ok(created)
  const files = ticket.getByRole('tabpanel', { name: 'Détails', exact: true })
  await files.locator('input[type=file]').setInputFiles([
    { name: 'brief.md', mimeType: 'text/markdown', buffer: Buffer.from('# Brief\nInformations accessibles aux agents.') },
    { name: 'reference.png', mimeType: 'image/png', buffer: await page.screenshot() },
  ])
  await files.getByRole('link', { name: /^brief.md/ }).waitFor()
  await files.getByRole('link', { name: /^reference.png/ }).waitFor()
  const attached = (await (await context.request.get(`${base}/api/cards/${created.id}/attachments`)).json())
  assert.equal(attached.length, 2)
  const download = await context.request.get(`${base}/api/attachments/${attached[0].id}`)
  assert.ok(download.ok())
  assert.equal(await download.text(), '# Brief\nInformations accessibles aux agents.')
  const beforeErrors = await files.getByRole('alert').count()
  await page.route(`**/api/cards/${created.id}/attachments`, (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 500, json: { error: { code: 'test', message: 'Erreur simulée' } } }) : route.continue())
  await files.locator('input[type=file]').setInputFiles({ name: 'retry.txt', mimeType: 'text/plain', buffer: Buffer.from('Retry') })
  await files.getByRole('alert').filter({ hasText: 'Erreur simulée' }).waitFor()
  assert.equal(await files.getByRole('alert').count(), beforeErrors + 1)
  await page.unroute(`**/api/cards/${created.id}/attachments`)
  // Dropped anywhere on the card, with no zone to aim for.
  await files.evaluate((node) => {
    const transfer = new DataTransfer()
    transfer.items.add(new File(['Retry'], 'retry.txt', { type: 'text/plain' }))
    node.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
  })
  await files.getByRole('link', { name: /^retry.txt/ }).waitFor()
  await files.getByRole('button', { name: 'Retirer retry.txt', exact: true }).click()
  await page.getByRole('dialog', { name: /retry\.txt/ }).getByRole('button', { name: 'Retirer', exact: true }).click()
  await files.getByRole('link', { name: /^retry.txt/ }).waitFor({ state: 'hidden' })
  await ticket.getByRole('tab', { name: /^Activité/ }).click()
  await ticket.getByRole('textbox', { name: 'Ajouter une note', exact: true }).fill('Les documents de référence sont joints au ticket.')
  await ticket.getByRole('button', { name: 'Ajouter une note', exact: true }).click()
  await ticket.getByText('Les documents de référence sont joints au ticket.', { exact: true }).waitFor()
  await ticket.getByRole('tab', { name: 'Détails', exact: true }).click()
  await ticket.getByRole('button', { name: 'Fermer le panneau', exact: true }).click()
  await ticket.waitFor({ state: 'detached' })
  const search = page.getByRole('searchbox', { name: 'Rechercher une carte, un numéro…', exact: true })
  await search.fill(`#${number}`)
  await page.locator(`[data-card-open="${created.id}"]`).waitFor()
  assert.equal(await page.locator('[data-card-open]').count(), 1)
  await search.fill('aucun-resultat-123')
  await page.getByText('aucun-resultat-123').waitFor()
  assert.equal(await page.locator('[data-card-open]').count(), 0)
  await search.fill('')
  // Keyboard movement, from the card itself: sorting stays usable without a mouse.
  await page.locator(`[data-card-open="${created.id}"]`).focus()
  await page.keyboard.press('Space')
  await page.waitForTimeout(150)
  await page.keyboard.press('ArrowUp')
  await page.waitForTimeout(150)
  const reordered = page.waitForResponse((response) => response.url().endsWith('/cards/order'))
  await page.keyboard.press('Space')
  assert.ok((await reordered).ok())
  await page.waitForTimeout(300)
  // The dropped cards' lane is folded: it keeps its count, not its cards.
  const kept = (await (await context.request.get(`${base}/api/projects/${project.id}/cards`)).json()).filter((entry) => entry.column !== 'abandoned')
  assert.equal(await page.locator('[data-card-open]').count(), kept.length)
  assert.equal(kept.length + cards.filter((entry) => entry.column === 'abandoned').length, cards.length + 1)
  await page.screenshot({ animations: 'disabled', path: join(shots, 'board-desktop.png') })
  await page.locator(`[data-card-open="${created.id}"]`).click()
  await ticket.getByRole('button', { name: 'Modifier la carte', exact: true }).click()
  await page.screenshot({ animations: 'disabled', path: join(shots, 'ticket-editor-desktop.png') })
  await ticket.getByRole('button', { name: 'Annuler', exact: true }).click()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    const mobileTicket = page.getByRole('dialog', { name: `Carte #${number}`, exact: true })
    await mobileTicket.waitFor()
    await page.waitForTimeout(300)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    assert.equal(await mobileTicket.evaluate((node) => node.scrollWidth <= node.clientWidth), true)
    if (width === 390) await page.screenshot({ animations: 'disabled', path: join(shots, 'ticket-mobile.png') })
  }
  // On a phone the card is a page: it has the way back of a page.
  await page.getByRole('dialog', { name: `Carte #${number}`, exact: true }).locator('[data-back]').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(300)
  await page.screenshot({ animations: 'disabled', path: join(shots, 'board-mobile.png') })
  // Search opens in the bar, in place of the title.
  await page.getByRole('button', { name: 'Chercher une carte', exact: true }).click()
  const phoneSearch = page.locator('.bar-search input')
  await phoneSearch.fill('#2')
  await page.locator(`.phone-pager > :not([inert]) [data-card-open="${card.id}"]`).waitFor()
  assert.equal(await page.getByRole('tab', { name: /^En cours/ }).getAttribute('aria-selected'), 'true', 'Mobile search switches to the matching column')
  await phoneSearch.fill('')
  await page.getByRole('button', { name: 'Nouvelle carte', exact: true }).first().click()
  await dialog.getByRole('textbox', { name: 'Titre', exact: true }).fill('Vérification mobile')
  // It slides up from the bottom of the screen: measured once there.
  await page.waitForTimeout(400)
  const createBox = await dialog.getByRole('button', { name: 'Créer la carte', exact: true }).boundingBox()
  assert.ok(createBox.y + createBox.height <= 844, 'The mobile creation action remains visible')
  await page.screenshot({ animations: 'disabled', path: join(shots, 'create-mobile.png') })
  await dialog.getByRole('button', { name: 'Annuler', exact: true }).click()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await page.screenshot({ animations: 'disabled', path: join(shots, 'board-dark.png') })
  assert.deepEqual(errors, [])
  console.log('OK : création et brouillon, aperçu Markdown, pièces multiples, téléchargement, erreur/réessai, retrait, notes, recherche, clavier et mobile ; captures dans ' + shots)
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
