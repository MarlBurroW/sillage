import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { disabledAgents, startStack, t } from './checks/harness.mjs'
import { fingerOn } from './checks/touch.mjs'

// What a finger does everywhere: rests, trembles, scrolls, taps slowly, carries. A case per way
// the app answered as a web page: words selected under the finger, menus opened by a scroll, rows
// reordered by a pause, taps lost, controls that showed nothing when pressed.
const shots = process.env.SILLAGE_SHOTS ?? '/var/tmp/sillage-touch-ui'
await mkdir(shots, { recursive: true })
const done = (message) => console.log(`OK : ${message}`)

const stack = await startStack({ config: disabledAgents('claude', 'codex', 'opencode', 'grok') })
try {
  const api = async (method, path, data) => {
    const response = await stack.context.request.fetch(path, { method, ...(data ? { data } : {}) })
    assert.ok(response.ok(), `${method} ${path}: ${response.status()}`)
    return response.status() === 204 ? null : response.json()
  }
  const project = (await api('GET', '/api/projects')).find((entry) => entry.name === 'Nimbus')
  const sessions = async () => (await api('GET', `/api/projects/${project.id}/conversations`)).filter((entry) => !entry.archivedAt && !entry.scheduleId)
  const columns = async () => Object.fromEntries((await api('GET', `/api/projects/${project.id}/cards`)).map((card) => [card.number, card.column]))
  const errors = []

  /** A page under a finger. */
  const touchPage = async (viewport) => {
    const context = await stack.newContext({ viewport, isMobile: true, hasTouch: true })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    page.on('pageerror', (error) => errors.push(error.message))
    return { context, page, finger: await fingerOn(page) }
  }
  const menu = (page) => page.getByRole('menu')
  const closeMenu = async (page) => {
    await page.keyboard.press('Escape')
    await menu(page).waitFor({ state: 'detached' })
  }
  /** Rows as large as a fingertip, all on the screen. */
  const assertMenu = async (page, name) => {
    await menu(page).waitFor()
    await delay(300)
    const sizes = await menu(page).evaluate((node) => ({
      // Colours are drawn small, with room between them.
      rows: [...node.querySelectorAll('[role^="menuitem"]')].filter((row) => row.textContent).map((row) => Math.round(row.getBoundingClientRect().height)),
      inside: (({ top, left, right, bottom }) => top >= 0 && left >= 0 && right <= innerWidth && bottom <= innerHeight)(node.getBoundingClientRect()),
      animation: getComputedStyle(node).animationName,
      goesOn: node.scrollHeight > node.clientHeight + 1,
      fades: getComputedStyle(node, '::after').opacity === '1',
    }))
    assert.ok(sizes.rows.length > 0 && Math.min(...sizes.rows) >= 44, `${name}: rows of ${sizes.rows} px`)
    assert.ok(sizes.inside, `${name}: the menu leaves the screen`)
    assert.equal(sizes.animation, 'sg-menu-in', `${name}: the menu grows from what opened it`)
    assert.equal(sizes.fades, sizes.goesOn, `${name}: the foot of a menu fades while more rows follow, and only then`)
  }

  const { page, finger } = await touchPage({ width: 390, height: 844 })

  // --- Board -------------------------------------------------------------------------------------
  await page.goto(`/p/${project.id}/board`)
  const tiles = page.locator('[data-card-tile]')
  await tiles.first().waitFor()
  await delay(500)
  const numbers = () => tiles.evaluateAll((nodes) => nodes.map((node) => node.dataset.cardTile))
  const url = page.url()

  assert.equal(await page.evaluate(() => getComputedStyle(document.body).userSelect), 'none', 'The interface is not text to select')

  // A pause before a scroll is a scroll.
  const order = await numbers()
  await finger.down(tiles.nth(1))
  await delay(250)
  const from = await tiles.nth(1).boundingBox()
  await finger.move([from.x + from.width / 2, from.y - 80])
  await delay(150)
  assert.equal(await page.locator('.sg-card-lifted').count(), 0, 'A finger that paused and scrolls lifts no card')
  await finger.up()
  await delay(400)
  assert.deepEqual(await numbers(), order)
  assert.equal(await menu(page).count(), 0)

  // Held, a card offers what the board can do with it, and lifting the finger opens nothing.
  await finger.hold(tiles.first())
  await assertMenu(page, 'card')
  assert.equal(page.url(), url, 'Lifting a finger that held a card does not open it')
  await menu(page).getByRole('menuitem', { name: t('board.column.review'), exact: true }).waitFor()
  await page.screenshot({ path: join(shots, 'card-menu.png') })
  await closeMenu(page)

  // Carried away once held, and let go above the columns, it goes back.
  const kept = await columns()
  await finger.down(tiles.first())
  await delay(650)
  await finger.move([195, 420], { ms: 120 })
  await page.locator('.sg-card-lifted').waitFor({ timeout: 5000 })
  await finger.move([195, 30])
  await finger.up()
  await page.locator('.sg-card-lifted').waitFor({ state: 'detached' })
  assert.deepEqual(await columns(), kept, 'A card dropped off the board stays where it was')

  // Carried over the tab of another column, it goes there.
  const moved = Number((await numbers())[0])
  assert.equal(kept[moved], 'todo')
  // Found first: the menu of the held card hides the page behind it from the roles.
  const tab = await page.getByRole('tab', { name: new RegExp(t('board.column.inProgress')) }).boundingBox()
  await finger.down(tiles.first())
  await delay(650)
  await finger.move([tab.x + tab.width / 2, tab.y + tab.height / 2], { ms: 400 })
  await delay(150)
  await page.screenshot({ path: join(shots, 'card-over-tab.png') })
  await finger.up()
  const landed = async () => (await columns())[moved] === 'in_progress'
  for (let i = 0; i < 40 && !await landed(); i++) await delay(100)
  assert.ok(await landed(), `Card ${moved} is in ${(await columns())[moved]}`)
  assert.equal(await menu(page).count(), 0, 'The menu a held card opens leaves as it is carried')
  assert.equal(page.url().split('?')[0], url.split('?')[0], 'Dropping a card does not open it')
  done('board: pause then scroll, held menu, drop outside, card carried to another column.')

  // A calm tap is a tap.
  await page.goto(`/p/${project.id}/board`)
  await tiles.first().waitFor()
  await delay(500)
  await finger.hold(tiles.first(), { ms: 330 })
  await page.getByRole('dialog', { name: /^Carte #\d+$/ }).waitFor()
  await page.keyboard.press('Escape')
  done('board: a slow tap opens the card.')

  // --- Session list ------------------------------------------------------------------------------
  const listed = await sessions()
  await page.goto(`/p/${project.id}/c/${listed[0].id}`)
  // Lost by a reload: a link followed by the browser alone would load the app again.
  await page.evaluate(() => { window.__here = true })
  await page.locator('[data-back]').first().tap()
  const column = page.locator('[data-project-sessions]')
  await column.locator('[data-phone-session]').first().waitFor()
  await delay(500)

  // Left while one types in it, the filter lowers with it; no ring is drawn for a finger, one is for the keys.
  const filter = page.getByRole('searchbox', { name: t('shell.sessions.search'), exact: true })
  const actions = page.getByRole('button', { name: t('shell.project.actions', { name: project.name }), exact: true })
  await actions.tap()
  await page.getByRole('menuitem', { name: t('shell.sessions.filter'), exact: true }).tap()
  await filter.pressSequentially('a')
  await column.locator('.bar-search').getByRole('button', { name: t('common.close'), exact: true }).tap()
  await filter.waitFor({ state: 'detached' })
  const more = page.locator('[data-tab=more]')
  const outline = () => more.evaluate((node) => getComputedStyle(node).outlineStyle)
  await more.tap()
  await page.locator('[data-more-sheet]').waitFor()
  await page.goBack()
  await page.locator('[data-more-sheet]').waitFor({ state: 'detached' })
  assert.equal(await outline(), 'none', 'No focus ring after a finger')
  await more.focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Shift+Tab')
  assert.equal(await outline(), 'solid', 'The ring is back for whoever moves with keys')

  const topic = column.locator('section[data-topic=""], section[data-phone-sessions]').last()
  const rows = topic.locator('[data-phone-session]')
  const ids = () => rows.evaluateAll((nodes) => nodes.map((node) => node.dataset.phoneSession))
  const dates = await column.locator('[data-phone-session] .list-line-end').evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().right)))
  assert.ok(dates.length > 3 && dates.every((right) => right === dates[0]), `Every row ends on one edge: ${dates}`)
  const [, second] = await ids()
  const before = page.url()

  await finger.hold(rows.nth(1))
  await assertMenu(page, 'session')
  const labels = await menu(page).evaluate((node) => [...node.querySelectorAll('[role^="menuitem"], [role="separator"]')].map((entry) => entry.getAttribute('role') === 'separator' ? '|' : entry.textContent.trim()))
  const remove = labels.findIndex((label) => label.startsWith(t('shell.delete')))
  assert.equal(labels[remove - 1], '|', `Deleting stays apart: ${labels}`)
  assert.equal(page.url(), before)
  await page.screenshot({ path: join(shots, 'session-menu.png') })
  await closeMenu(page)

  await finger.down(rows.nth(1))
  await delay(650)
  const third = await rows.nth(3).boundingBox()
  await finger.move([third.x + third.width / 2, third.y + third.height / 2 + 6], { ms: 400 })
  await delay(150)
  await finger.up()
  await delay(900)
  assert.equal((await ids()).indexOf(second), 3, 'A held row is carried where the finger goes')
  assert.equal(await menu(page).count(), 0)
  assert.equal(page.url(), before, 'Dropping a row does not open it')

  // « … » answers the tap, not the finger that lands there to scroll; and whoever clicks without a pointer.
  const box = await actions.boundingBox()
  await finger.down(actions)
  await finger.move([box.x, box.y + 90], { ms: 150 })
  await finger.up()
  await delay(900)
  assert.equal(await menu(page).count(), 0, 'A scroll started on « … » opens nothing')
  await actions.tap()
  await assertMenu(page, 'project')
  await closeMenu(page)
  await actions.evaluate((node) => node.click())
  await menu(page).waitFor()
  await closeMenu(page)

  // An icon alone says what it is to the finger that rests on it, and does not act.
  await finger.down(page.locator('[data-tab=activity]'))
  await delay(700)
  const name = page.locator('.sg-held-name[data-open]')
  assert.ok((await name.textContent()).length > 2)
  await page.screenshot({ path: join(shots, 'held-name.png') })
  await finger.up()
  await name.waitFor({ state: 'detached' })
  assert.equal(page.url(), before, 'A held icon is not pressed')

  await finger.hold(rows.filter({ hasNot: page.locator('[data-current]') }).first(), { ms: 330 })
  await page.waitForFunction((url) => location.href !== url, before)
  assert.equal(await page.evaluate(() => window.__here), true, 'The app opened the session itself, without a reload')
  done('session list: dates, held menu, carried row, « … », held names, slow tap.')

  // --- Conversation ------------------------------------------------------------------------------
  // A fresh document: Playwright's own `tap()` leaves a listener on the window.
  await page.reload()
  await page.locator('.sg-reading').first().waitFor()
  const read = await page.evaluate(() => {
    const select = (selector) => { const node = document.querySelector(selector); return node && getComputedStyle(node).userSelect }
    return { prose: select('.sg-reading'), field: select('textarea') }
  })
  assert.equal(read.prose, 'none', 'A held message answers with its menu, not with a word selected under it')
  assert.equal(read.field, 'text', 'What is typed can be selected')

  const cdp = await page.context().newCDPSession(page)
  const blocking = []
  for (const target of ['window', 'document', 'document.body']) {
    const { result } = await cdp.send('Runtime.evaluate', { expression: target })
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId })
    for (const { type, passive } of listeners) if (/^touch(start|move)$/.test(type) && !passive) blocking.push(`${type} on ${target}`)
  }
  assert.deepEqual(blocking, [], 'No listener of the whole page can hold back a scroll')

  // What is read can still be selected: its menu opens it alone, where words are.
  await finger.hold(page.locator('.sg-reading').last())
  await menu(page).getByRole('menuitem', { name: t('message.selectText'), exact: true }).click()
  const words = page.getByRole('dialog', { name: t('message.selectText'), exact: true })
  await words.locator('.sg-reading').waitFor()
  assert.equal(await words.locator('.sg-reading').evaluate((node) => getComputedStyle(node).userSelect), 'text', 'What is read can be selected')
  await page.keyboard.press('Escape')
  // The page itself, not the role: a sheet on its way out has none, and its buttons would be pressed below.
  await page.locator('.sg-sheet').waitFor({ state: 'detached' })

  // Every control shows something while a finger presses it.
  await cdp.send('DOM.enable')
  await cdp.send('CSS.enable')
  await cdp.send('DOM.getDocument', { depth: 0 })
  const controls = page.locator('button:visible, a[href]:visible')
  const silent = []
  const look = (node) => { const style = getComputedStyle(node); return [style.opacity, style.backgroundColor, style.color, style.borderColor, style.scale].join() }
  for (const control of await controls.all()) {
    if (await control.evaluate((node) => node.disabled || node.closest('[aria-hidden="true"], [inert]') !== null || getComputedStyle(node).opacity === '0')) continue
    await control.evaluate((node) => { window.__probe = node })
    const handle = await cdp.send('Runtime.evaluate', { expression: 'window.__probe' })
    const { nodeId } = await cdp.send('DOM.requestNode', { objectId: handle.result.objectId })
    const rest = await control.evaluate(look)
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['active'] })
    await delay(90)
    const pressed = await control.evaluate(look)
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] })
    if (rest === pressed) silent.push(await control.evaluate((node) => node.getAttribute('aria-label') ?? node.textContent.slice(0, 40)))
  }
  assert.deepEqual(silent, [], 'These answer nothing to a press')
  done('conversation: text selection, passive listeners, pressed states.')

  // --- Files and terminals -----------------------------------------------------------------------
  await page.getByRole('button', { name: 'Ouvrir le panneau', exact: true }).tap()
  const panel = page.locator('[data-panel="workspace"]')
  await panel.getByRole('button', { name: t('panel.tab.files') }).first().tap()
  const entry = panel.locator('[data-tree-entry]').first()
  await entry.waitFor()
  await delay(400)
  assert.equal(await entry.getAttribute('draggable'), 'false', 'The system does not tear the file off under a finger')
  assert.ok((await entry.boundingBox()).height >= 44)
  const file = await entry.boundingBox()
  const middle = [file.x + file.width / 2, file.y + file.height / 2]
  await finger.down(middle)
  for (let i = 0; i < 8; i++) await finger.move([middle[0] + (i % 3) * 2, middle[1] + (i % 2) * 3], { ms: 80 })
  await assertMenu(page, 'file held by a trembling finger')
  await finger.up()
  await page.screenshot({ path: join(shots, 'file-menu.png') })
  await closeMenu(page)

  await panel.getByRole('button', { name: t('panel.tab.terminals') }).first().tap()
  await panel.getByRole('button', { name: t('terminal.new'), exact: true }).first().tap()
  // Alone, a terminal is named by the bar, which renames it; from two on, tabs answer to a hold.
  const bar = panel.locator('[data-screen-header]').filter({ visible: true })
  await bar.getByRole('button', { name: t('toolbar.more'), exact: true }).tap()
  await menu(page).getByRole('menuitem', { name: t('shell.rename') }).tap()
  await bar.locator('input').fill('Journal')
  await bar.locator('input').press('Enter')
  await bar.locator('.screen-bar-title', { hasText: 'Journal' }).waitFor()
  await bar.getByRole('button', { name: t('terminal.new'), exact: true }).tap()
  const shell = panel.locator('[data-terminal-tab]').first()
  await shell.waitFor()
  await delay(400)
  await finger.hold(shell)
  await assertMenu(page, 'terminal tab')
  await closeMenu(page)
  done('panel: held file, trembling finger, terminal renamed from its menu.')

  // --- Tablet: a width a finger can change -------------------------------------------------------
  const tablet = await touchPage({ width: 1180, height: 820 })
  await tablet.page.goto(`/p/${project.id}/c/${listed[0].id}`)
  const handle = tablet.page.getByRole('separator', { name: t('shell.nav.resize.aria'), exact: true })
  await handle.waitFor()
  await delay(400)
  const edge = await handle.boundingBox()
  const width = () => tablet.page.locator('.nav-column:visible').evaluate((node) => node.getBoundingClientRect().width)
  const wide = await width()
  // Beside the line, where a fingertip lands.
  await tablet.finger.down([edge.x + edge.width / 2 + 8, edge.y + edge.height / 2])
  await tablet.finger.move([edge.x + edge.width / 2 + 68, edge.y + edge.height / 2])
  await tablet.finger.up()
  assert.ok(await width() > wide + 40, `The column went from ${wide} to ${await width()} px`)
  done('tablet: the column follows the finger that pulls its edge.')

  assert.equal(await tablet.page.locator('.sg-reading').first().evaluate((node) => getComputedStyle(node).userSelect), 'text', 'A tablet selects in the thread itself')

  // The whole card is taken, as on a phone: a pause scrolls, a held finger carries.
  await tablet.page.goto(`/p/${project.id}/board`)
  const card = tablet.page.locator('[data-lane=todo] [data-card-tile]').first()
  await card.waitFor()
  await delay(500)
  const carrying = tablet.page.locator('html.board-carrying')
  const placed = await columns()
  const cardBox = await card.boundingBox()
  const heart = [cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2]
  await tablet.finger.down(card)
  await delay(250)
  await tablet.finger.move([heart[0], heart[1] - 80])
  assert.equal(await carrying.count(), 0, 'A finger that paused and scrolls lifts no card')
  await tablet.finger.up()
  await delay(400)
  assert.equal(await menu(tablet.page).count(), 0)
  await tablet.finger.down(card)
  await delay(650)
  await tablet.finger.move([heart[0], heart[1] + 60], { ms: 120 })
  await carrying.waitFor({ timeout: 5000 })
  assert.equal(await menu(tablet.page).count(), 0, 'The menu of a held card leaves as it is carried')
  await tablet.finger.move([heart[0], 30])
  await tablet.finger.up()
  await carrying.waitFor({ state: 'detached' })
  assert.deepEqual(await columns(), placed, 'A card dropped off the board stays where it was')
  // Its picture glides back over it first.
  await delay(400)
  const carried = Number(await card.getAttribute('data-card-tile'))
  await tablet.finger.down(card)
  await delay(650)
  await tablet.finger.move(tablet.page.locator('[data-lane=in_progress]'), { ms: 400 })
  await delay(150)
  await tablet.finger.up()
  for (let i = 0; i < 40 && (await columns())[carried] !== 'in_progress'; i++) await delay(100)
  assert.equal((await columns())[carried], 'in_progress', 'A held card goes to the lane it is let go on')
  assert.ok(!tablet.page.url().includes('carte'), 'Dropping a card does not open it')
  done('tablet: pause then scroll, held card carried to another lane, dropped off the board it goes back.')

  // Where there is a grip, it lifts its line at once.
  await tablet.page.goto(`/p/${project.id}/c/${listed[0].id}`)
  await tablet.page.locator('[data-toolbar-more]').first().tap()
  await menu(tablet.page).getByRole('menuitem', { name: t('toolbar.customize'), exact: true }).tap()
  const lines = tablet.page.getByRole('dialog').locator('[data-toolbar-item]')
  await lines.first().waitFor()
  await delay(400)
  const tools = () => lines.evaluateAll((nodes) => nodes.map((node) => node.dataset.toolbarItem))
  const [upper, lower, ...others] = await tools()
  const grip = lines.first().locator('[data-drag-grip]')
  const [pulled, over] = [await grip.boundingBox(), await lines.nth(1).boundingBox()]
  await tablet.finger.down(grip)
  await tablet.finger.move([pulled.x + pulled.width / 2, over.y + over.height * 0.75], { ms: 200 })
  await tablet.page.locator(`[data-toolbar-item="${upper}"][data-dragging]`).waitFor({ timeout: 1000 })
  await delay(300)
  // The grip leaves its dragging state before the settings query notifies the toolbar.
  const saved = tablet.page.waitForResponse((response) => response.request().method() === 'PATCH' && response.url().endsWith('/api/me/settings')
    && response.request().postDataJSON()?.conversationToolbar !== undefined)
  await tablet.finger.up()
  await tablet.page.locator('[data-toolbar-item][data-dragging]').waitFor({ state: 'detached' })
  const response = await saved
  assert.ok(response.ok(), `Saving the toolbar returned ${response.status()}`)
  const expected = [lower, upper, ...others]
  assert.deepEqual((await response.json()).conversationToolbar.map((item) => item.key), expected, 'The account keeps the new order')
  await tablet.page.locator(`[data-toolbar-item="${lower}"]:first-child`).waitFor()
  assert.deepEqual(await tools(), expected, 'A line pulled by its grip takes the place it is let go on')
  done('tablet: a line is lifted by its grip, at once.')

  // --- Mouse: none of this ------------------------------------------------------------------------
  const desk = stack.page
  await desk.goto(`/p/${project.id}/c/${listed[0].id}`)
  const row = desk.locator('.nav-column:visible [data-sidebar-session]').nth(1)
  await row.waitFor()
  await delay(400)
  assert.notEqual(await desk.evaluate(() => getComputedStyle(document.body).userSelect), 'none')
  const place = await row.boundingBox()
  await desk.mouse.click(place.x + 60, place.y + 12, { button: 'right' })
  await menu(desk).waitFor()
  const at = await menu(desk).boundingBox()
  assert.ok(Math.abs(at.x - place.x - 60) < 12, 'A right click opens the menu at the pointer')
  assert.equal(await menu(desk).evaluate((node) => getComputedStyle(node).animationName), 'none', 'At once, with a mouse')
  assert.ok(await menu(desk).getByRole('menuitem').first().evaluate((node) => node.getBoundingClientRect().height) < 40, 'Rows keep their height with a mouse')
  await closeMenu(desk)
  await desk.goto(`/p/${project.id}/board`)
  await desk.locator('[data-card-tile]').first().waitFor()
  // A card answers the same way, with what the finger finds by holding it.
  const spot = await desk.locator('[data-card-tile]').first().boundingBox()
  await desk.mouse.click(spot.x + 60, spot.y + 12, { button: 'right' })
  await menu(desk).getByRole('menuitem').first().waitFor()
  const by = await menu(desk).boundingBox()
  assert.ok(Math.abs(by.x - spot.x - 60) < 12, 'A right click on a card opens its menu at the pointer')
  await closeMenu(desk)
  done('mouse: selection, right click and menu rows unchanged.')

  assert.deepEqual([...errors, ...stack.errors], [])
} finally {
  await stack.stop()
}
