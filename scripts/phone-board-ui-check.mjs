import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { startStack, t } from './checks/harness.mjs'
import { fingerOn } from './checks/touch.mjs'

/*
 * The board on a phone, and a card's page: one column at a time, gone through with a swipe as with
 * its tabs, a card carried onto a tab, what narrows the board shown outside « ⋯ », and a page that
 * gives the card its whole screen. A swipe, a scroll and a held card start alike under the finger:
 * each is played here, and must not become another.
 */
const stack = await startStack()
const shots = process.env.SILLAGE_UI_SHOTS
const errors = []
const until = async (what, check, timeoutMs = 15_000) => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await delay(100)
  }
}
const settled = () => delay(450)

try {
  const context = await stack.newContext({ viewport: { width: 440, height: 894 }, hasTouch: true, isMobile: true })
  await context.request.patch('/api/me/settings', { data: { whatsNew: { lastSeenVersion: null, showAfterUpdate: false } } })
  const projects = await (await context.request.get('/api/projects')).json()
  const project = projects.find((entry) => entry.name === 'Nimbus') ?? projects[0]
  const cards = async () => (await context.request.get(`/api/projects/${project.id}/cards`)).json()
  // Enough of them for the first column to scroll.
  for (let index = 1; index <= 8; index++) {
    const response = await context.request.post(`/api/projects/${project.id}/cards`, { data: { title: `Carte de plus ${index}`, description: 'Une ligne pour lui donner sa hauteur.', column: 'todo' } })
    assert.ok(response.ok(), await response.text())
  }
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const shot = (name) => shots && page.screenshot({ path: `${shots}/phone-board-${name}.png` })
  const finger = await fingerOn(page)
  const board = `/p/${project.id}/board`
  const back = page.locator('[data-back]')
  const tab = (column) => page.getByRole('tab', { name: new RegExp(`^${t(`board.column.${column}`)}`) })
  const lit = () => page.locator('[role=tab][aria-selected=true]').first().textContent()
  const pages = page.locator('[data-board-pager] > :not([inert])')
  const list = pages.locator('.scroll-y')
  const tiles = pages.locator('[data-card-tile]')
  const button = (key, vars) => page.getByRole('button', { name: t(key, vars), exact: true })

  // From the project, as one gets there: a menu has no entry of its own, Back needs a page behind.
  await page.goto(`/p/${project.id}`)
  await button('project.board.open').tap()
  await tiles.first().waitFor()
  await settled()
  await shot('board')

  // The page starts at once: its bar, its columns, then the cards from edge to edge.
  const layout = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect()
    const card = box('[data-board-pager] > :not([inert]) [data-card-tile]')
    return {
      card: [card.left, Math.round(card.top), innerWidth - card.right],
      wide: document.documentElement.scrollWidth - innerWidth,
      small: [...document.querySelectorAll('.app-main button')].filter((node) => node.getClientRects().length && !node.closest('[inert]')).filter((node) => {
        const { width, height } = node.getBoundingClientRect()
        const after = getComputedStyle(node, '::after')
        return Math.max(height, parseFloat(after.height) || 0) < 43.5 || Math.max(width, parseFloat(after.width) || 0) < 43.5
      }).map((node) => node.getAttribute('aria-label') ?? node.textContent),
    }
  })
  assert.deepEqual([layout.card[0], layout.card[2]], [12, 12], 'the cards have the width of the screen')
  assert.ok(layout.card[1] <= 160, `the first card is right under the bar, not at ${layout.card[1]}`)
  assert.equal(layout.wide, 0, 'nothing wider than the screen')
  assert.deepEqual(layout.small, [], 'every button takes a thumb')

  // The last card can be brought above the round button.
  await list.evaluate((node) => { node.scrollTop = node.scrollHeight })
  await delay(300)
  const [last, plus] = [await tiles.last().boundingBox(), await button('board.create.title').boundingBox()]
  assert.ok(last.y + last.height <= plus.y + 1, `the last card ends at ${last.y + last.height}, over the button at ${plus.y}`)

  // A finger that goes down scrolls the column, even at an angle; one that goes across changes it.
  await list.evaluate((node) => { node.scrollTop = 0 })
  await finger.fling([240, 700], [180, 380], { ms: 200 })
  await delay(900)
  assert.ok((await lit()).startsWith(t('board.column.todo')), 'a scroll stays in its column')
  assert.ok(await list.evaluate((node) => node.scrollTop) > 150)
  const left = await list.evaluate((node) => node.scrollTop)
  await finger.fling([380, 500], [90, 506], { ms: 160 })
  await until('the next column', async () => !(await lit()).startsWith(t('board.column.todo')))
  await finger.fling([90, 500], [380, 506], { ms: 160 })
  await until('the first column again', async () => (await lit()).startsWith(t('board.column.todo')))
  await delay(400)
  assert.ok(Math.abs(await list.evaluate((node) => node.scrollTop) - left) < 2, 'each column keeps its place')

  // Its tab leads to a column however far, and the round button creates in the one on screen.
  await tab('done').tap()
  await until('the last column', async () => (await lit()).startsWith(t('board.column.done')))
  await settled()
  await button('board.create.title').tap()
  const creating = page.getByRole('dialog')
  await creating.waitFor()
  await creating.getByRole('textbox').first().fill('Créée depuis le téléphone')
  await settled()
  await shot('create')
  await creating.getByRole('button', { name: t('board.create.submit'), exact: true }).tap()
  assert.equal((await until('the new card', async () => (await cards()).find((card) => card.title === 'Créée depuis le téléphone'))).column, 'done')
  // It opens, and Back leaves on the column it was made in.
  await page.locator('[data-card-screen]').waitFor()
  await settled()
  await page.goBack()
  await page.locator('[data-card-screen]').waitFor({ state: 'detached' })
  assert.ok((await lit()).startsWith(t('board.column.done')))

  // Held, a card opens its menu; carried onto a tab, it goes to that column.
  await tab('todo').tap()
  await until('the first column', async () => (await lit()).startsWith(t('board.column.todo')))
  await settled()
  await list.evaluate((node) => { node.scrollTop = 0 })
  const carried = (await tiles.nth(1).textContent()).match(/#(\d+)/)[1]
  await finger.hold(tiles.nth(1))
  await page.getByRole('menu').waitFor()
  await page.goBack()
  await page.getByRole('menu').waitFor({ state: 'detached' })
  assert.equal(new URL(page.url()).pathname, board, 'Back closes the menu, not the board')
  await settled()
  const grip = await tiles.nth(1).boundingBox()
  await finger.down([grip.x + grip.width / 2, grip.y + grip.height / 2])
  await delay(700)
  await finger.move([grip.x + grip.width / 2 + 12, grip.y - 40], { ms: 200 })
  const target = await tab('review').boundingBox()
  await finger.move([target.x + target.width / 2, target.y + target.height / 2], { ms: 400 })
  await shot('carried')
  // Resting there opens the column, as a folder does under a file.
  await until('the column under the finger', async () => (await lit()).startsWith(t('board.column.review')))
  await finger.up()
  assert.equal((await until('the move', async () => (await cards()).find((card) => String(card.number) === carried && card.column === 'review'))).column, 'review')
  await tiles.filter({ hasText: `#${carried}` }).first().waitFor()
  await settled()
  await tab('todo').tap()
  await until('the first column again', async () => (await lit()).startsWith(t('board.column.todo')))

  // Search opens in the bar, and Back of the field gives the title back.
  await settled()
  await button('board.search.short').tap()
  await page.locator('.bar-search input').fill('de plus 7')
  await until('one card found', async () => await tiles.count() === 1)
  assert.equal(await page.evaluate(() => document.activeElement?.closest('.bar-search') !== null), true, 'one types at once')
  await page.locator('.bar-search').getByRole('button', { name: t('common.close'), exact: true }).tap()
  await until('every card', async () => await tiles.count() > 1)

  // What narrows the board, or changes what a tap does, shows without opening « ⋯ ».
  await button('board.options').tap()
  const options = page.getByRole('dialog')
  await options.getByRole('button', { name: new RegExp(`^${t('board.card.topic')}`) }).tap()
  await options.locator('button[aria-pressed]').nth(1).tap()
  await page.goBack()
  await options.waitFor({ state: 'detached' })
  await button('board.options.filtered').waitFor()
  const filter = page.locator('[data-board-filters] button')
  assert.equal(await filter.count(), 1)
  await settled()
  await shot('filtered')
  await filter.tap()
  await button('board.options').waitFor()
  await button('board.options').tap()
  await options.getByRole('button', { name: t('board.select.toggle'), exact: true }).tap()
  await options.waitFor({ state: 'detached' })
  await tiles.nth(0).locator('[data-card-open]').tap()
  await tiles.nth(1).locator('[data-card-open]').tap()
  await page.getByText(t('board.select.count', { count: 2 }), { exact: true }).waitFor()
  await settled()
  await shot('chosen')
  await page.goBack()
  await page.getByRole('toolbar', { name: t('board.select.bar'), exact: true }).waitFor({ state: 'detached' })
  assert.equal(new URL(page.url()).pathname, board, 'Back leaves the choice, not the board')

  // A card takes the whole screen; the chevron, Back and a finger all bring the board as it was.
  const card = page.locator('[data-card-screen]')
  const opened = async () => {
    await tiles.first().locator('[data-card-open]').tap()
    await card.waitFor()
    await settled()
  }
  await opened()
  await shot('card')
  const cover = await card.boundingBox()
  assert.deepEqual([cover.x, cover.y, cover.width, cover.height], [0, 0, 440, 894])
  const note = page.locator('.phone-note-field textarea')
  await note.fill('Une note du téléphone')
  await page.locator('.phone-note-send').tap()
  await page.locator('.phone-note', { hasText: 'Une note du téléphone' }).waitFor()
  await page.goBack()
  await card.waitFor({ state: 'detached' })
  await opened()
  await back.last().tap()
  await card.waitFor({ state: 'detached' })
  await opened()
  await finger.fling([60, 640], [390, 646], { ms: 160 })
  await card.waitFor({ state: 'detached' })
  assert.equal(new URL(page.url()).pathname, board)
  assert.ok((await lit()).startsWith(t('board.column.todo')))

  // Narrow, the columns pass under the finger instead of shrinking.
  await page.setViewportSize({ width: 360, height: 640 })
  await settled()
  const strip = await page.getByRole('tablist').first().evaluate((node) => ({ room: node.scrollWidth - node.clientWidth, cut: [...node.querySelectorAll('[role=tab]')].filter((entry) => entry.scrollWidth > entry.clientWidth + 1).length }))
  assert.ok(strip.room > 0 && strip.cut === 0, `the tabs scroll rather than cut their names: ${JSON.stringify(strip)}`)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)

  assert.deepEqual(errors, [])
  console.log('phone board: ok')
} finally {
  await stack.stop()
}
