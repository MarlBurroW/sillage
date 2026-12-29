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
import { exactLanding, graphicsCardTurn, lateRowsTurn, lateScreenTurn, quietWall, unbrokenReturn, unmovedWall, unnoticedTurn } from './wall-turn.mjs'

// Session wall on real components, API and seeded threads; statuses come from a scripted socket.
// Set WALL_SHOTS to keep the screenshots.
const root = fileURLToPath(new URL('../', import.meta.url))
const serverDir = join(root, 'apps/server')
const webDir = join(root, 'apps/web')
const data = await mkdtemp(join(tmpdir(), 'sillage-wall-check-'))
const shots = process.env.WALL_SHOTS ?? join(data, 'screenshots')
const processes = []
let browser
let current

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
  for (let i = 0; i < 200; i++) {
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

  // With scrollbars that take room, as on Windows: what appears or goes with them moves everything else.
  browser = await chromium.launch({ channel: 'chromium', chromiumSandbox: true, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const context = await browser.newContext({ viewport: { width: 1480, height: 920 }, locale: 'fr-FR', colorScheme: 'dark', serviceWorkers: 'block' })
  await context.addInitScript((origin) => {
    if (window === window.top && location.origin === origin) localStorage.setItem('sillage.locale', 'fr')
  }, new URL(base).origin)
  const login = await context.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
  assert.ok(login.ok())

  // Real seeded conversations, so tiles load real threads; only their state is scripted.
  // Scheduled runs are not followed sessions: Activity leaves them out, so the scripted states go
  // to the others first.
  const followed = (entry) => !entry.scheduleId && !entry.benchmarkId
  const list = async () => (await context.request.get(`${base}/api/conversations`)).json()
  // One has a title longer than any header, which its tile and its conversation each cut where they can.
  const renamed = await context.request.patch(`${base}/api/conversations/${(await list()).find(followed).id}`, {
    data: { title: 'Comparer les versions de tous les outils du dépôt avant de préparer la prochaine mise à jour' },
  })
  assert.ok(renamed.ok())
  const listed = await list()
  const seeded = [...listed.filter(followed), ...listed.filter((entry) => !followed(entry))]
  assert.ok(listed.filter(followed).length >= 7, 'the demo seeds enough followed conversations')
  const now = Date.now()
  const states = [
    { status: 'running', unread: true, ago: 0 },
    { status: 'awaiting_input', unread: true, ago: 2 },
    { status: 'error', unread: true, ago: 12 },
    { status: 'running', unread: false, ago: 0 },
    { status: 'idle', unread: true, ago: 20 },
    { status: 'idle', unread: false, ago: 55 },
    { status: 'idle', unread: false, ago: 240 },
  ]
  const fixtures = seeded.map((conversation, index) => {
    const state = states[index] ?? { status: 'idle', unread: false, ago: 600 + index }
    return {
      ...conversation, archivedAt: null, status: state.status,
      lastNotableSeq: Math.max(conversation.lastSeq, 1), lastReadSeq: state.unread ? 0 : Math.max(conversation.lastSeq, 1),
      updatedAt: now - state.ago * 60_000,
    }
  })
  const byStatus = (status) => fixtures.filter((entry) => entry.status === status)

  const page = await context.newPage()
  current = page
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  /** Set to hold the list of sessions back until it resolves. */
  let held = null
  await page.route('**/api/conversations', async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    await held
    return route.fulfill({ json: fixtures })
  })
  let socket
  await page.routeWebSocket('**/api/ws', (ws) => {
    socket = ws
    ws.onMessage((raw) => { if (JSON.parse(String(raw)).t === 'ping') ws.send(JSON.stringify({ t: 'pong' })) })
  })
  const pushStatus = (conversation, status) => socket.send(JSON.stringify({
    t: 'status', conversationId: conversation.id, status, background: 0, warm: true, loops: 0,
    lastNotableSeq: conversation.lastNotableSeq, metrics: conversation.metrics,
  }))
  // The selection lives in the URL, updated after the click: wait for it rather than read at once.
  const expectTiles = (count) => page.waitForFunction((expected) => document.querySelectorAll('article.wall-tile').length === expected, count)
  const expectQuery = (value) => page.waitForFunction((expected) => document.querySelector('.wall-query-input')?.value === expected, value)
  const expectSearch = (search) => page.waitForFunction((expected) => location.pathname === '/wall' && location.search === expected, search)
  const queryField = page.getByRole('combobox', { name: 'Requête de sessions' }).or(page.getByLabel('Requête de sessions'))
  const column = page.locator('[data-nav-column="activity"]')
  const heading = (section) => column.locator(`[data-activity-section="${section}"] .nav-heading-link`)
  const row = (section, id) => column.locator(`[data-activity-section="${section}"] [data-sidebar-session="${id}"]`)
  // The session in front of the wall: a conversation of its own, named by its title.
  const front = (conversation) => page.getByRole('dialog', { name: conversation.title, exact: true })
  const noFront = () => page.locator('.wall-session-frame').waitFor({ state: 'detached' })
  const awaiting = byStatus('awaiting_input')
  const running = byStatus('running')
  const unread = fixtures.filter((entry) => entry.lastReadSeq === 0)

  // The wall is Activity's page: its rail entry is current, its list stands beside the tiles, and
  // the live wall shows what waits and what works without any query.
  await page.goto(`${base}/wall`)
  await page.locator('[data-nav-space="activity"][aria-current="page"]').waitFor()
  assert.equal(await page.locator('[data-nav-space="wall"]').count(), 0, 'the wall is no longer a rail entry of its own')
  await column.waitFor()
  const tabs = page.getByRole('tablist', { name: 'Vues enregistrées' })
  await tabs.getByRole('tab', { name: /En direct/, selected: true }).waitFor()
  for (const name of ['À débloquer', 'En cours', 'Non lues', 'Favoris', 'Récentes']) await tabs.getByRole('tab', { name: new RegExp(name) }).waitFor()
  assert.equal(await tabs.getByRole('tab', { name: /À débloquer/ }).count(), 1, 'the built-in view a section answers is not offered twice')
  await expectTiles(awaiting.length + running.length)
  assert.equal(await page.locator('.wall-query-input').count(), 0, 'a section needs no query')
  // Tiles come in the list's order: what waits first.
  assert.equal(await page.locator('article.wall-tile').first().getAttribute('data-conversation-id'), awaiting[0].id)
  await page.locator('.wall-tile .wall-tile-thread').first().locator('[data-seq], .sg-tool').first().waitFor({ timeout: 15_000 })
  // Each tile wears its project's mark, and keeps its agent's logo in sight.
  for (const tile of await page.locator('article.wall-tile').all()) {
    await tile.locator('.wall-tile-mark').waitFor()
    await tile.locator('.wall-tile-cli[role="img"]').waitFor()
  }
  await page.screenshot({ path: join(shots, 'wall-live.png') })

  // What tiles say of their session is the account's choice, applied to all of them at once.
  const info = page.locator(`article.wall-tile[data-conversation-id="${running[0].id}"] [data-wall-tile-info]`)
  const turns = `${running[0].metrics.turnCount} tour`
  await page.locator('article.wall-tile [data-wall-tile-info]').first().waitFor()
  assert.ok(!(await info.allInnerTexts()).join().includes(turns), 'turns are not shown at first')
  // One menu holds all that changes how the wall looks; the band has no button of its own.
  assert.equal(await page.locator('[data-wall-indicators]').getByRole('button', { name: /Personnaliser/ }).count(), 0)
  const display = page.getByRole('button', { name: 'Affichage', exact: true })
  await display.click()
  await page.getByRole('menuitem', { name: '3 colonnes' }).waitFor()
  await page.screenshot({ path: join(shots, 'wall-display-menu.png') })
  await page.getByRole('menuitem', { name: 'Indicateurs' }).click()
  const bandSettings = page.getByRole('dialog', { name: 'Indicateurs', exact: true })
  const onSwitches = bandSettings.getByRole('switch', { checked: true })
  // One by one, each seen off before the next: a switch answers a moment after its press, and asked
  // too soon the one just clicked still counts as on.
  for (let left = await onSwitches.count(); left > 0; left -= 1) {
    await onSwitches.first().click()
    await page.waitForFunction((count) => document.querySelectorAll('[role="dialog"] [role="switch"][aria-checked="true"]').length < count, left)
  }
  await page.locator('[data-wall-indicators]').waitFor({ state: 'detached' })
  await bandSettings.getByRole('button', { name: 'Rétablir les défauts' }).click()
  await page.locator('[data-wall-indicators]').waitFor({ state: 'attached' })
  // What it sets is behind it: it stands aside, over a wall that is not blurred.
  assert.ok(await bandSettings.evaluate((node) => node.getBoundingClientRect().left > innerWidth / 2), 'the settings of the band leave the wall in sight')
  assert.equal(await page.locator('.sg-scrim').evaluate((node) => getComputedStyle(node).backdropFilter), 'none', 'nothing blurs what is being set')
  await bandSettings.getByRole('button', { name: 'Terminé' }).click()
  await bandSettings.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Affichage')
  await display.click()
  await page.getByRole('menuitem', { name: 'Infos des cartes' }).click()
  const cardSettings = page.getByRole('dialog', { name: 'Infos des cartes' })
  const infoSaved = page.waitForResponse((response) => response.url().endsWith('/api/me/settings') && response.request().postDataJSON()?.wallCards !== undefined)
  await cardSettings.locator('[data-wall-line-row="turns"]').getByRole('switch').click()
  await cardSettings.locator('[data-wall-cards-preview]').getByText(/\d+ tours?/).waitFor()
  assert.ok((await infoSaved).ok())
  await page.screenshot({ path: join(shots, 'wall-card-settings.png') })
  await cardSettings.getByRole('button', { name: 'Terminé' }).click()
  await cardSettings.waitFor({ state: 'detached' })
  await info.getByText(turns).waitFor()

  // A heading of the list fills the wall with its section; pressing it again returns to the live wall.
  await heading('unread').click()
  await expectSearch('?show=unread')
  await expectTiles(unread.length)
  assert.equal(await heading('unread').getAttribute('aria-current'), 'page')
  await tabs.getByRole('tab', { name: /Non lues/, selected: true }).waitFor()
  await page.screenshot({ path: join(shots, 'wall-section.png') })
  await heading('unread').click()
  await expectSearch('')
  await expectTiles(awaiting.length + running.length)

  // A row opens its session over the wall, composer included; the wall stays as it is behind.
  await row('awaiting', awaiting[0].id).locator('.desk-open').click()
  await expectSearch(`?tile=${awaiting[0].id}`)
  await front(awaiting[0]).locator('[data-composer-input]').waitFor()
  await page.waitForFunction((id) => document.querySelector(`[data-activity-section="awaiting"] [data-sidebar-session="${id}"]`)?.hasAttribute('data-current'), awaiting[0].id)
  await expectTiles(awaiting.length + running.length)
  assert.equal(await page.locator('.wall-desk').evaluate((node) => node.inert), true, 'the wall behind only shows')
  // In place, the window keeps nothing of its journey: a transform or a layer left on would shut the
  // side panel's full screen inside it.
  await page.waitForFunction(() => ['.wall-session', '.wall-session-frame', '.wall-session-content'].every((name) => {
    const { transform, willChange, contain } = getComputedStyle(document.querySelector(name))
    return transform === 'none' && willChange === 'auto' && contain === 'none'
  }))
  await page.screenshot({ path: join(shots, 'wall-session.png') })
  // The column beside it is alive: Escape closes the window from there too, and leaves the focus on its line.
  await row('awaiting', awaiting[0].id).locator('.desk-open').focus()
  await page.keyboard.press('Escape')
  await noFront()
  await expectSearch('')
  assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-nav-column], .wall-tile') !== null), true, 'the focus stays with the session that was in front')
  await row('awaiting', awaiting[0].id).locator('.desk-open').click()
  await front(awaiting[0]).locator('[data-composer-input]').waitFor()
  // Another row changes the session in front, even one that has no tile on this wall.
  const quietUnread = unread.find((entry) => entry.status === 'idle')
  await row('unread', quietUnread.id).locator('.desk-open').click()
  await expectSearch(`?tile=${quietUnread.id}`)
  await front(quietUnread).waitFor()
  await expectTiles(awaiting.length + running.length)
  // However many were looked at, one step back returns to the wall.
  await page.goBack()
  await noFront()
  await expectSearch('')
  // A tile opens its session too, and the reader returns to it.
  const firstTile = page.locator(`article.wall-tile[data-conversation-id="${awaiting[0].id}"]`)
  await firstTile.locator('a.wall-tile-title').click()
  await front(awaiting[0]).locator('[data-composer-input]:focus').waitFor()
  await page.keyboard.type('Une réponse commencée')
  await page.keyboard.press('Escape')
  await noFront()
  await expectSearch('')
  assert.equal(await firstTile.locator('a.wall-tile-title').evaluate((node) => node === document.activeElement), true, 'the focus returns to the tile')
  // Nothing typed is lost, and a click beside the session closes it as well.
  await page.keyboard.press('Enter')
  await front(awaiting[0]).waitFor()
  assert.equal(await front(awaiting[0]).locator('[data-composer-input]').inputValue(), 'Une réponse commencée')
  await front(awaiting[0]).locator('[data-composer-input]').fill('')
  await page.locator('.wall-veil').click({ position: { x: 4, y: 300 } })
  await noFront()
  // The tile turns into the conversation, and back: nothing in it is seen to jump or to be swapped.
  await unnoticedTurn(page, () => firstTile.locator('a.wall-tile-title').click())
  await page.locator('.wall-session-picture:empty').waitFor({ state: 'attached' })
  await unnoticedTurn(page, () => page.keyboard.press('Escape'))
  await noFront()
  // Whatever its thread holds and its composer keeps: rows no journal entry names, two of which say the
  // same, more calls in a row than a tile lists, and a message begun, which leaves less room above it.
  const busy = running[0]
  const busyTile = page.locator(`article.wall-tile[data-conversation-id="${busy.id}"]`)
  const thereAndBack = async () => {
    await unnoticedTurn(page, () => busyTile.locator('a.wall-tile-title').click())
    await page.locator('.wall-session-picture:empty').waitFor({ state: 'attached' })
    const line = '[data-turn-activity]:not([aria-hidden])'
    assert.deepEqual(await front(busy).locator(line).allTextContents(), await busyTile.locator(line).allTextContents(),
      'the thread keeps the tile’s live step, including an interruption newer than the cached conversation')
    await unnoticedTurn(page, () => page.keyboard.press('Escape'))
    await noFront()
  }
  const begin = async (message) => {
    await busyTile.locator('a.wall-tile-title').click()
    await front(busy).locator('[data-composer-input]').fill(message)
    await page.keyboard.press('Escape')
    await noFront()
  }
  let seq = busy.lastSeq
  const write = (...events) => {
    for (const event of events) socket.send(JSON.stringify({ t: 'event', conversationId: busy.id, seq: seq += 1, ts: Date.now(), event }))
  }
  const says = (messageId, role, message) => ({ type: 'message.completed', messageId, role, blocks: [{ type: 'text', text: message }], parentToolCallId: null })
  const notice = { type: 'agent.notice', code: 'demo', message: 'Le service a mis du temps à répondre.', level: 'info' }
  const turnCompleted = { type: 'turn.completed', stopReason: 'end_turn', costUsd: 0, inputTokens: 1, outputTokens: 1 }
  await begin('Une réponse\nqui prend\nplusieurs\nlignes')
  write({ type: 'turn.started' }, notice,
    ...Array.from({ length: 40 }, (_, index) => `read-${index}`).flatMap((toolCallId) => [
      { type: 'tool.started', toolCallId, name: 'Read', input: { file_path: `docs/${toolCallId}.md` }, parentToolCallId: null },
      { type: 'tool.completed', toolCallId, output: '', isError: false, durationMs: 12 },
    ]),
    notice, { type: 'error', code: 'demo', message: 'Le service a répondu trop tard.', recoverable: true })
  await busyTile.getByText('Le service a répondu trop tard.').waitFor()
  assert.equal(await busyTile.locator('[data-tool-id^="read-"]').count(), 30, 'a tile lists the last calls of a long sequence')
  await thereAndBack()
  // The window is not quite what its tile announced, with such a draft: what has to go elsewhere does on its way.
  const inPlace = () => page.locator('.wall-session-picture:empty').waitFor({ state: 'attached' })
  await graphicsCardTurn(page, () => busyTile.locator('a.wall-tile-title').click(), inPlace)
  await quietWall(page)
  await graphicsCardTurn(page, () => page.keyboard.press('Escape'), noFront)
  await lateRowsTurn(page, busyTile.locator('a.wall-tile-title'))
  await inPlace()
  await page.keyboard.press('Escape')
  await noFront()
  await quietWall(page)
  // On a busy display, the composer's fade can start after the rest of the window has arrived.
  const delayed = await page.addStyleTag({ content: '.wall-session-picture .wall-own { transition-delay: 1s; }' })
  try {
    await lateScreenTurn(page, busyTile.locator('a.wall-tile-title'))
  } finally {
    await delayed.evaluate((node) => node.remove())
  }
  await inPlace()
  await unmovedWall(page, () => page.keyboard.press('Escape'))
  await quietWall(page)
  // Closed before it is there, while the room a long draft takes is still being made.
  await unbrokenReturn(page, () => busyTile.locator('a.wall-tile-title').click(), () => page.keyboard.press('Escape'))
  await noFront()
  // Done, they fold into one line, which counts them all.
  write(turnCompleted)
  await busyTile.getByText('40 outils', { exact: true }).waitFor()
  await thereAndBack()
  // Of what is asked, a tile keeps two lines whatever comes after them: the answer is what it is for.
  write({ type: 'turn.started' }, says('compare', 'user', `Compare ces versions :\n\n| Outil | Version |\n| --- | --- |\n${'| Nimbus | 0.9 |\n'.repeat(12)}`),
    { type: 'checkpoint.started', key: 'compare' },
    says('compared', 'assistant', 'Elles sont toutes à la même version.'),
    turnCompleted,
    { type: 'checkpoint.completed', key: 'compare', status: 'ready', files: [{ path: 'docs/versions.md', kind: 'modified', added: 12, removed: 3 }] })
  const answer = busyTile.getByText('Elles sont toutes à la même version.')
  await answer.waitFor()
  assert.ok(await busyTile.locator('.wall-tile-ask .sg-reading').evaluate((node) => node.offsetHeight) < 50, 'a table in a request stays in the conversation')
  assert.equal(await answer.evaluate((node) => {
    const { top, bottom } = node.getBoundingClientRect()
    const body = node.closest('.wall-tile-thread').getBoundingClientRect()
    return top >= body.top && bottom <= body.bottom
  }), true, 'the answer is in sight')
  await thereAndBack()
  // Interrupted, it says so beside its title, which makes room for it.
  pushStatus(busy, 'interrupted')
  await busyTile.locator('.wall-tile-away-tag').waitFor()
  await thereAndBack()
  pushStatus(busy, 'running')
  await busyTile.locator('.wall-tile-away-tag').waitFor({ state: 'detached' })
  await begin('')
  // Back over a tile at rest, the window is that tile to the pixel.
  await tabs.getByRole('tab', { name: /Récentes/ }).click()
  const quietTile = page.locator(`article.wall-tile[data-conversation-id="${quietUnread.id}"]`)
  await quietTile.locator('a.wall-tile-title').click()
  await inPlace()
  await exactLanding(page, () => page.locator('.wall-veil').click({ position: { x: 4, y: 300 } }), quietTile)
  await tabs.getByRole('tab', { name: /En direct/ }).click()
  await expectTiles(awaiting.length + running.length)
  await firstTile.locator('a.wall-tile-title').click()
  await page.locator('.wall-session-picture:empty').waitFor({ state: 'attached' })
  await front(awaiting[0]).locator('[data-composer-input]').waitFor()
  // While its window is on the way back, a tile already answers.
  const title = await firstTile.locator('a.wall-tile-title').boundingBox()
  await page.keyboard.press('Escape')
  await page.locator('.wall-foreground[data-leaving]').waitFor()
  await page.locator('.wall-desk:not([inert])').waitFor()
  await page.mouse.click(title.x + 10, title.y + title.height / 2)
  await page.locator('.wall-foreground:not([data-leaving])').waitFor()
  await front(awaiting[0]).locator('[data-composer-input]').waitFor()
  // Another one does too: each session comes out of its own tile, and the first goes on to its own.
  const windows = page.evaluate((id) => new Promise((resolve) => {
    new MutationObserver((_, observer) => {
      observer.disconnect()
      document.querySelector(`.wall-grid [data-conversation-id="${id}"] .wall-tile-title`).click()
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(document.querySelectorAll('.wall-foreground').length)))
    }).observe(document.querySelector('.wall-page'), { subtree: true, attributes: true, attributeFilter: ['data-leaving'] })
  }), busy.id)
  await page.keyboard.press('Escape')
  assert.equal(await windows, 2, 'the first window goes on to its tile')
  await front(busy).locator('[data-composer-input]').waitFor()
  await page.waitForFunction(() => document.querySelectorAll('.wall-foreground').length === 1)
  await expectSearch(`?tile=${busy.id}`)
  // A tooltip does not use up the key that closes the window.
  await front(busy).getByRole('button', { name: 'Rechercher dans la conversation' }).hover()
  await page.getByRole('tooltip').waitFor({ state: 'attached' })
  await page.keyboard.press('Escape')
  await noFront()
  // Nor does a window closed right after the click come back with the address that names it, and the
  // focus may still be on another tile by then.
  await page.mouse.move(5, 400)
  await firstTile.locator('a.wall-tile-title').focus()
  await busyTile.locator('a.wall-tile-title').evaluate((node) => {
    node.click()
    return new Promise((resolve) => setTimeout(() => {
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      resolve()
    }, 5))
  })
  await noFront()
  await expectSearch('')
  await delay(400)
  assert.equal(await page.locator('.wall-foreground').count(), 0, 'it stays closed')
  // Scrolled, the wall stays where it was left while its sessions write: a browser would rather hold
  // on to the line of text at its top edge, which moves up with every line added under it.
  await page.setViewportSize({ width: 820, height: 520 })
  const moved = await page.locator('.wall-grid-area').evaluate(async (area) => {
    const frames = async (count) => { for (let i = 0; i < count; i += 1) await new Promise((resolve) => requestAnimationFrame(resolve)) }
    const thread = area.querySelector('.wall-tile-thread')
    const written = []
    const write = (lines) => {
      for (let i = 0; i < lines; i += 1) {
        const line = document.createElement('p')
        line.textContent = 'Une ligne de plus.'
        written.push(line)
        thread.firstElementChild.append(line)
      }
    }
    write(20)
    await frames(2)
    const { top, height } = thread.getBoundingClientRect()
    area.scrollTop = Math.round(top + height / 2 - area.getBoundingClientRect().top)
    await frames(3)
    const from = area.scrollTop
    write(3)
    await frames(3)
    const to = area.scrollTop
    for (const line of written) line.remove()
    return { from, to }
  })
  assert.ok(moved.from > 0, 'the wall is taller than its window')
  assert.equal(moved.to, moved.from, 'the wall does not follow the text of its tiles')
  // Nor does it scroll to a tile that only shows in part: its window leaves from there, and returns there.
  const edge = await page.locator('.wall-grid-area').boundingBox()
  await unmovedWall(page, () => page.mouse.click(edge.x + 60, edge.y + 20), { opening: true })
  await inPlace()
  await unmovedWall(page, () => page.keyboard.press('Escape'))
  await noFront()
  await page.setViewportSize({ width: 1480, height: 920 })
  // Loaded on a session, the page has its wall behind the window, however late the list comes: the
  // window may open first, from what the device kept, and the live wall says nothing until it knows.
  const { promise, resolve: listSessions } = Promise.withResolvers()
  held = promise
  await page.goto(`${base}/wall?tile=${awaiting[0].id}`)
  await page.locator('.wall-page').waitFor()
  await delay(300)
  assert.equal(await page.locator('.wall-page').getByText('Tout est calme').count(), 0, 'nothing is said to be quiet before the server answers')
  listSessions()
  await front(awaiting[0]).waitFor()
  await expectTiles(awaiting.length + running.length)
  // A link to a session that is gone leaves the wall alone.
  await page.goto(`${base}/wall?show=unread&tile=00000000-0000-4000-8000-000000000000`)
  await expectSearch('?show=unread')
  await expectTiles(unread.length)

  // Queries are the advanced way in: a saved view shows its own, and buttons only rewrite the text.
  await column.locator('[data-activity-views]').getByRole('link', { name: 'Récentes' }).click()
  await expectSearch('?view=preset-recent')
  await tabs.getByRole('tab', { name: /Récentes/, selected: true }).waitFor()
  await expectQuery('active:30m limit:6')
  await queryField.fill('is:attention')
  // Suggestions cover the filters while the field holds focus.
  await queryField.press('Escape')
  await page.getByRole('toolbar', { name: 'Filtres' }).getByRole('button', { name: 'En cours', exact: true }).click()
  await expectQuery('is:attention,running')
  await page.getByRole('button', { name: 'Rétablir' }).waitFor()
  await queryField.fill('is:bogus limit:2')
  await page.locator('.wall-query-invalid').waitFor()
  await page.getByText('Ignoré, valeur invalide : is:bogus').waitFor()
  await expectTiles(2)
  // Autocomplete follows typing.
  await queryField.fill('')
  await queryField.pressSequentially('wor')
  await page.getByRole('option', { name: /worktree:/ }).waitFor()
  await queryField.press('Enter')
  await expectQuery('worktree:')
  await queryField.press('Escape')

  // A view saved from the query comes back from the account settings, and joins the list's views.
  await queryField.fill('active:30m sort:activity')
  await page.getByRole('button', { name: 'Nouvelle vue depuis cette requête' }).click()
  const dialog = page.getByRole('dialog', { name: 'Nouvelle vue' })
  await dialog.getByLabel('Nom').fill('Revue du matin')
  // The tab appears optimistically: wait for the account settings to confirm before rereading them.
  // The appearance is stored too, a moment after the page loads.
  const stored = page.waitForResponse((response) => response.url().endsWith('/api/me/settings') && response.request().postDataJSON()?.sessionViews !== undefined)
  await dialog.getByRole('button', { name: 'Créer la vue' }).click()
  await tabs.getByRole('tab', { name: /Revue du matin/, selected: true }).waitFor()
  assert.ok((await stored).ok())
  const settings = await (await context.request.get(`${base}/api/me/settings`)).json()
  assert.ok(settings.sessionViews.some((view) => view.name === 'Revue du matin' && view.query === 'active:30m sort:activity'))
  await column.locator('[data-activity-views]').getByRole('link', { name: 'Revue du matin' }).waitFor()
  await page.screenshot({ path: join(shots, 'wall-saved-view.png') })

  // A view started from a section begins with the query the section stands for.
  await tabs.getByRole('tab', { name: /En direct/ }).click()
  await expectSearch('')
  await page.getByRole('button', { name: 'Nouvelle vue', exact: true }).click()
  const newView = page.getByRole('dialog', { name: 'Nouvelle vue' })
  await newView.getByText('is:attention,running').waitFor()
  // Nothing has to be typed: the filters write the query, and the dialog reads back what it shows.
  const filters = newView.getByRole('toolbar', { name: 'Filtres' })
  assert.equal(await filters.getByRole('button', { name: 'En cours', exact: true }).getAttribute('aria-pressed'), 'true')
  const preview = newView.locator('[data-wall-compose-preview]')
  // Same split as the Activity list: a session stopped on an error is not one that waits.
  assert.ok(byStatus('error').length > 0)
  await preview.getByText(`${awaiting.length + running.length} sessions`).waitFor()
  // Errors have a button of their own, in the same « either » group as the other states.
  const errored = filters.getByRole('button', { name: 'En erreur', exact: true })
  await errored.click()
  await newView.getByText('is:attention,running,error', { exact: true }).waitFor()
  await preview.getByText(`${awaiting.length + running.length + byStatus('error').length} sessions`).waitFor()
  await errored.click()
  await newView.getByText('is:attention,running', { exact: true }).waitFor()
  await filters.getByRole('button', { name: 'À débloquer', exact: true }).click()
  await newView.getByText('is:running', { exact: true }).waitFor()
  await preview.getByText(`${running.length} sessions`).waitFor()
  await preview.getByText(running[0].title, { exact: true }).waitFor()
  await filters.getByRole('button', { name: /^Projet/ }).click()
  const projectName = (await (await context.request.get(`${base}/api/projects`)).json()).find((entry) => entry.id === running[0].projectId).name
  await page.getByRole('menuitemcheckbox', { name: projectName, exact: true }).click()
  await page.keyboard.press('Escape')
  await preview.getByText(new RegExp(`projet ${projectName}`, 'i')).waitFor()
  await page.screenshot({ path: join(shots, 'wall-new-view.png') })
  await newView.getByLabel('Nom').fill('En cours ici')
  await newView.getByRole('button', { name: 'Créer la vue' }).click()
  await tabs.getByRole('tab', { name: /En cours ici/, selected: true }).waitFor()
  await page.waitForFunction(() => /^is:running project:\S+$/.test(document.querySelector('.wall-query-input')?.value ?? ''))
  await tabs.getByRole('tab', { name: /En direct/ }).click()
  await expectSearch('')

  // Saved views are reachable from the command palette and open their own tab.
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Rechercher', exact: true })
  await palette.getByRole('combobox').fill('mur récentes')
  await palette.getByRole('option', { name: /Mur : Récentes/ }).first().click()
  await tabs.getByRole('tab', { name: /Récentes/, selected: true }).waitFor()
  // Outside « needs input », an errored session still says what happened to it.
  await page.locator(`article[data-state="error"][data-conversation-id="${byStatus('error')[0].id}"] .wall-tile-foot`).getByText('Erreur', { exact: true }).waitFor()

  // A running session that finishes while unread keeps its slot, marked out of view, while its row
  // moves to the unread list.
  // By its section: the view created above is also named « En cours … ».
  await tabs.locator('[data-wall-section="running"]').click()
  await expectSearch('?show=running')
  const finishing = running.find((entry) => entry.lastReadSeq === 0)
  // The new section replaces the previous tiles before anything else happens.
  await expectTiles(running.length)
  const awayTile = page.locator(`article[data-conversation-id="${finishing.id}"]`)
  const slot = await awayTile.boundingBox()
  pushStatus(finishing, 'idle')
  await awayTile.locator('.wall-tile-away-tag').waitFor()
  await page.getByText(/1 hors vue/).waitFor()
  assert.deepEqual(await awayTile.boundingBox(), slot, 'what says so pushes no tile')
  await row('unread', finishing.id).waitFor()
  assert.equal(await row('running', finishing.id).count(), 0)
  await page.screenshot({ path: join(shots, 'wall-away.png') })

  // Keyboard: 1 opens the first tile's session, ready to write; Escape closes it.
  await page.locator('.wall-grid-area').click({ position: { x: 5, y: 5 } })
  const first = await page.locator('article.wall-tile').first().getAttribute('data-conversation-id')
  assert.equal(first, finishing.id, 'a tile out of view keeps its place')
  await page.keyboard.press('1')
  const composer = front(finishing).locator('[data-composer-input]')
  await composer.waitFor()
  assert.equal(await composer.inputValue(), '', 'the shortcut digit does not land in the composer')
  await page.keyboard.press('Escape')
  await noFront()
  // Read by now, it stays under the eyes that just left it, and goes once another one is in front of it.
  await awayTile.waitFor()
  const opened = running.find((entry) => entry.id !== finishing.id)
  await unmovedWall(page, () => page.locator(`article[data-conversation-id="${opened.id}"] a.wall-tile-title`).click(), { opening: true })
  await front(opened).waitFor()
  await page.waitForFunction((id) => !document.querySelector(`article[data-conversation-id="${id}"]`), finishing.id, { timeout: 10_000 })

  // The session opens as a page of its own where it lives, and the rail follows to its project.
  await front(opened).getByRole('link', { name: 'Ouvrir en pleine page' }).click()
  await page.waitForFunction((id) => location.pathname.endsWith(`/c/${id}`) || location.pathname.endsWith(`/discussions/${id}`), opened.id)
  await page.locator(opened.projectId ? `[data-nav-space="project:${opened.projectId}"][aria-current="page"]` : '[data-nav-space="discussions"][aria-current="page"]').waitFor()
  // Back through the rail: Activity opens its wall again.
  await page.locator('[data-nav-space="activity"]').click()
  await expectSearch('')
  await column.waitFor()
  // Pressing it again folds the list and leaves the wall its full width.
  await page.locator('[data-nav-space="activity"]').click()
  await column.waitFor({ state: 'detached' })
  await page.locator('article.wall-tile').first().waitFor()
  await page.screenshot({ path: join(shots, 'wall-folded.png') })
  await page.locator('[data-nav-space="activity"]').click()
  await column.waitFor()

  // Light theme and phone width.
  // The account's appearance wins over the browser copy.
  const light = await context.request.patch(`${base}/api/me/settings`, { data: { appearance: { theme: 'light', syntax: null, values: {} } } })
  assert.ok(light.ok())
  await page.evaluate(() => localStorage.setItem('sillage.theme', 'light'))
  await page.goto(`${base}/wall?show=unread`)
  await page.locator('article.wall-tile').first().waitFor()
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light' || document.documentElement.classList.contains('light') || getComputedStyle(document.documentElement).colorScheme.includes('light'), null, { timeout: 5000 }).catch(() => {})
  await page.screenshot({ path: join(shots, 'wall-light.png') })
  await context.request.patch(`${base}/api/me/settings`, { data: { appearance: { theme: 'dark', syntax: null, values: {} } } })
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'fr-FR', colorScheme: 'dark', serviceWorkers: 'block' })
  await phone.addInitScript((origin) => { if (location.origin === origin) localStorage.setItem('sillage.locale', 'fr') }, new URL(base).origin)
  await phone.request.post(`${base}/api/auth/login`, { data: { username: 'alex', password: 'sillage-demo' } })
  const mobile = await phone.newPage()
  mobile.on('pageerror', (error) => errors.push(`phone: ${error.message}`))
  await mobile.route('**/api/conversations', async (route) => route.request().method() === 'GET' ? route.fulfill({ json: fixtures }) : route.continue())
  await mobile.goto(`${base}/wall`)
  // A phone starts with the list; the wall is behind its grid button.
  await mobile.locator('[data-activity-wall]').tap()
  await mobile.locator('article.wall-tile').first().waitFor()
  const columns = await mobile.locator('.wall-grid').evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length)
  assert.equal(columns, 1)
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scrolling on phones')
  await mobile.screenshot({ path: join(shots, 'wall-phone.png') })
  // A session fills a phone's screen: its tile opens it as a page of its own, with the way back to the wall as it was left.
  for (const { id } of [busy, awaiting[0]]) {
    const tile = mobile.locator(`article.wall-tile[data-conversation-id="${id}"]`)
    await tile.locator('a.wall-tile-title').tap()
    await mobile.waitForURL((url) => url.pathname.endsWith(`/${id}`))
    await mobile.locator('[data-composer-input]').waitFor()
    assert.equal(await mobile.locator('.wall-session-frame').count(), 0)
    await mobile.screenshot({ path: join(shots, 'wall-phone-session.png') })
    await mobile.locator('[data-back]').tap()
    await mobile.waitForURL('**/wall')
    await tile.locator('a.wall-tile-title').waitFor()
    assert.ok(await tile.evaluate((node) => { const box = node.getBoundingClientRect(); return box.bottom > 0 && box.top < innerHeight }), 'back on the tile it left')
  }
  // The bar under the wall says where one is, and what waits.
  assert.equal(await mobile.locator('[data-tab=activity]').getAttribute('aria-current'), 'page')
  assert.equal(Number(await mobile.locator('[data-tab=activity] .phone-tab-count').textContent()), awaiting.length)

  assert.deepEqual(errors, [])
  console.log(`Wall check passed. Screenshots in ${shots}`)
} catch (error) {
  await current?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await browser?.close()
  for (const child of processes) child.kill()
  await rm(data, { recursive: true, force: true })
}
