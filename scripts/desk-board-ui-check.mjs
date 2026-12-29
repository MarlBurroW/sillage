import assert from 'node:assert/strict'
import { t } from './checks/harness.mjs'
import { openDesk } from './checks/desk-site.mjs'

/**
 * The board and the worktrees of a project on a desk: lanes that fold and take a card all the same, a
 * card moved with the mouse and with the keyboard alone, the card opened beside the board in a panel
 * that every other page finds as it was left, its text, files, tags, relations and notes, cards
 * launched together, then the table of worktrees and the ways to clean it.
 * `pnpm test:desk-board-ui`; `--base <url>` on an instance that runs already.
 */
const desk = await openDesk('board')
const { page, api, project, at, shot } = desk
const board = `${at}/board`
const cardsPath = `/api/projects/${project.id}/cards`
const made = new Set()

const lane = (column) => page.locator(`.board-lane[data-lane="${column}"]`)
const tile = (number) => page.locator(`[data-card-tile="${number}"]`)
const open = (number) => tile(number).locator('[data-card-open]')
const panel = page.locator('[data-panel]')
const inPanel = (role, name, options = {}) => panel.getByRole(role, { name, exact: true, ...options })
const heading = (number) => panel.getByRole('heading', { name: t('board.card.panelLabel', { number }), exact: true })
const focused = () => page.evaluate(() => { const on = document.activeElement; return on?.closest('[data-card-tile]')?.dataset.cardTile ?? on?.getAttribute('aria-label') ?? on?.textContent ?? '' })
const cards = () => api('GET', cardsPath)
const card = async (number) => (await cards()).find((one) => one.number === number)
const create = async (title, more = {}) => { const one = await api('POST', cardsPath, { title, ...more }); made.add(one.id); return one }
const ordered = () => page.waitForResponse((answer) => answer.url().endsWith('/cards/order') && answer.ok())
/** Told by the store rather than by the page: what is drawn at once is only a promise. */
const until = async (what, holds) => {
  for (const end = Date.now() + 10_000; Date.now() < end; await page.waitForTimeout(100)) if (await holds()) return
  assert.fail(what)
}

try {
  const [first, second, other] = [await create('Contrôle : premier'), await create('Contrôle : second', { description: '## Objectif\n\nVoir card:2.' }), await create('Contrôle : déplacée ailleurs')]
  await page.goto(board)
  await open(first.number).waitFor()

  // 1. Folding a lane, kept for this person and this project; the focus goes to what undoes it.
  await api('PATCH', '/api/me/settings', { boardFolds: { projectId: project.id, folded: ['abandoned'] } })
  await page.reload()
  const fold = lane('done').getByRole('button', { name: t('board.lane.fold'), exact: true })
  await fold.click()
  const strip = page.locator('.board-lane-folded[data-lane="done"]')
  await strip.waitFor()
  assert.ok(Math.abs((await strip.boundingBox()).width - 44) < 1, 'A folded lane is a strip of 44')
  assert.match(await focused(), new RegExp(t('board.column.done')))
  await until('The fold is kept', async () => (await api('GET', '/api/me/settings')).boardFolds[project.id]?.includes('done'))
  await page.reload()
  await strip.waitFor()
  await shot('folded')

  // 2. A search opens the folded lanes that hold an answer, for as long as it lasts, and says when nothing does.
  const [closed] = (await cards()).filter((one) => one.column === 'done')
  const search = page.getByRole('searchbox', { name: t('board.search'), exact: true })
  await search.fill(`#${closed.number}`)
  await lane('done').locator(`[data-card-tile="${closed.number}"]`).waitFor()
  await search.fill('aucun-resultat-123')
  await page.getByText('aucun-resultat-123').waitFor()
  assert.equal(await page.locator('[data-card-open]').count(), 0)
  await page.getByRole('button', { name: t('desk.search.clear'), exact: true }).last().click()
  await strip.waitFor()

  // 3. The strip takes a dropped card, and stays folded.
  const drop = async (from, to) => {
    const [a, b] = [await from.boundingBox(), await to.boundingBox()]
    await page.mouse.move(a.x + 60, a.y + 12)
    await page.mouse.down()
    await page.mouse.move(a.x + 80, a.y + 24, { steps: 3 })
    await page.mouse.move(b.x + b.width / 2, b.y + 90, { steps: 12 })
    await page.waitForTimeout(150)
  }
  // Down the lane, a new card may be under the fold of the screen.
  await open(second.number).scrollIntoViewIfNeeded()
  let sent = ordered()
  await drop(tile(second.number), strip)
  await page.mouse.up()
  await sent
  assert.equal((await card(second.number)).column, 'done')
  assert.ok(!page.url().includes('carte'), 'Dropping a card does not open it')
  await strip.waitFor()
  assert.match(await focused(), new RegExp(t('board.column.done')), 'Its tile is gone into the strip, which has the focus in its place')
  await strip.click()
  await lane('done').locator('header').waitFor()
  // Between two open lanes too, which the card covers more of; then out of it, the focus on the card itself.
  await lane('review').getByRole('button', { name: t('board.lane.fold'), exact: true }).click()
  await drop(tile(second.number), page.locator('.board-lane-folded[data-lane="review"]'))
  sent = ordered()
  await page.mouse.up()
  await sent
  assert.equal((await card(second.number)).column, 'review', 'The lane under the pointer takes the card')
  await page.locator('.board-lane-folded[data-lane="review"]').click()
  await drop(tile(second.number), lane('done'))
  sent = ordered()
  await page.mouse.up()
  await sent
  assert.equal(await focused(), String(second.number), 'The focus stays on the card let go')

  // 4. The keyboard alone: Space takes the card, the arrows carry it, Escape brings it back, Space puts it down.
  await open(first.number).focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('ArrowRight')
  await lane('in_progress').locator(`[data-card-tile="${first.number}"]`).waitFor()
  await page.keyboard.press('Escape')
  await lane('todo').locator(`[data-card-tile="${first.number}"]`).waitFor()
  assert.equal((await card(first.number)).column, 'todo', 'Escape changes nothing')
  assert.equal(await focused(), String(first.number))
  await page.keyboard.press('Space')
  await page.keyboard.press('ArrowRight')
  sent = ordered()
  await page.keyboard.press('Space')
  await sent
  assert.equal((await card(first.number)).column, 'in_progress')
  assert.equal(await focused(), String(first.number), 'The focus follows the card')

  // Moved meanwhile by someone else, another card stays where it was put: only the one carried is written.
  await page.keyboard.press('Space')
  await page.keyboard.press('ArrowRight')
  const now = await cards()
  const inLane = (column) => now.filter((one) => one.column === column).sort((a, b) => a.position - b.position).map(({ id }) => id)
  await api('POST', `${cardsPath}/order`, { columns: [{ column: 'todo', ids: inLane('todo').filter((id) => id !== other.id) }, { column: 'done', ids: [...inLane('done'), other.id] }] })
  sent = ordered()
  await page.keyboard.press('Space')
  await sent
  assert.equal((await card(first.number)).column, 'review')
  assert.equal((await card(other.number)).column, 'done', 'A move made while a card is carried is kept')
  await open(first.number).focus()

  // 5. The card beside the board: Enter opens, the address holds it, an arrow and another card replaces it, Escape gives the board back.
  const kept = () => page.evaluate(() => [localStorage.getItem('sillage.panelOpen'), sessionStorage.getItem('sillage.panel.tab')])
  const before = await kept()
  await page.keyboard.press('Enter')
  await heading(first.number).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('carte'), String(first.number))
  assert.ok(await lane('todo').isVisible(), 'The board stays beside its card')
  assert.deepEqual(await kept(), before, 'The panel is only lent: nothing of it is written down')
  await open(2).click()
  await heading(2).waitFor()
  await page.waitForFunction((number) => {
    const [box, lanes] = [document.querySelector(`[data-card-tile="${number}"]`), document.querySelector('.board-lanes')].map((node) => node.getBoundingClientRect())
    return box.left >= lanes.left && box.right <= lanes.right + 1
  }, 2)
  await page.reload()
  await heading(2).waitFor()
  await shot('beside')
  await page.locator(`.nav-column a[href="${at}/schedules"]`).first().click()
  await page.locator('[data-schedule]').first().waitFor()
  await panel.waitFor({ state: 'detached' })
  await page.goBack()
  await heading(2).waitFor()
  await panel.getByRole('tab', { name: t('board.card.details') }).focus()
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  assert.equal(new URL(page.url()).searchParams.get('carte'), null)
  await until('The focus comes back to the card', async () => await focused() === '2')

  // 6. A card written in place: Enter creates and stays, Escape leaves with the keyboard where it was.
  await lane('todo').getByRole('button', { name: t('board.card.new'), exact: true }).click()
  const quick = lane('todo').getByRole('textbox', { name: t('board.card.title'), exact: true })
  await quick.fill('Contrôle : écrite sur place')
  await quick.press('Enter')
  await until('The card is created', async () => (await cards()).some((one) => one.title === 'Contrôle : écrite sur place'))
  made.add((await cards()).find((one) => one.title === 'Contrôle : écrite sur place').id)
  await page.waitForFunction(() => document.activeElement?.closest('[data-quick-card]') && document.activeElement.value === '')
  await page.keyboard.press('Escape')
  await quick.waitFor({ state: 'detached' })
  assert.equal(await focused(), t('board.card.new'))
  // A title left half written is there when one comes back to it.
  await page.keyboard.press('Enter')
  await quick.fill('Contrôle : à reprendre')
  await page.keyboard.press('Escape')
  await quick.waitFor({ state: 'detached' })
  await page.keyboard.press('Enter')
  await quick.waitFor()
  assert.equal(await quick.inputValue(), 'Contrôle : à reprendre')
  await quick.fill('')
  await page.keyboard.press('Escape')
  await quick.waitFor({ state: 'detached' })

  // 7. Its text: written in the panel, kept while one looks elsewhere, saved with the keyboard; one main action at a time.
  await page.goto(`${board}?carte=${second.number}`)
  await heading(second.number).waitFor()
  const pencil = inPanel('button', t('board.card.edit'))
  const text = inPanel('textbox', t('board.card.description'))
  await pencil.click()
  await text.focus()
  await page.keyboard.press('Escape')
  await text.waitFor({ state: 'detached' })
  assert.ok(await heading(second.number).isVisible(), 'Escape leaves the untouched fields, not the card')
  await pencil.click()
  await text.fill('## Objectif\n\nTexte repris.')
  await panel.getByText(t('desk.save.modified'), { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  assert.ok(await text.isVisible(), 'Escape never gives up what is written')
  await panel.locator('[data-panel-toggle]:visible').click()
  await panel.waitFor({ state: 'detached' })
  await open(second.number).click()
  assert.equal(await text.inputValue(), '## Objectif\n\nTexte repris.', 'What was written waits for whoever comes back')
  await panel.getByRole('tab', { name: t('board.editor.preview'), exact: true }).click()
  await panel.getByRole('heading', { name: 'Objectif', exact: true }).waitFor()
  await panel.getByRole('tab', { name: t('board.editor.write'), exact: true }).click()
  await text.press('Control+Enter')
  await until('The text is saved', async () => (await card(second.number)).description.includes('Texte repris.'))
  await text.waitFor({ state: 'detached' })
  assert.equal(await page.locator('main .sg-primary:visible').count(), 1, 'The card has the main action while it is open')

  // 8. Files: those that come while others are on their way are sent too, whether picked, dropped or pasted.
  let send = null
  const held = new Promise((resolve) => { send = resolve })
  await page.route(`**/api/cards/${second.id}/attachments`, async (route) => { if (route.request().method() === 'POST') await held; await route.continue() })
  const file = (name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(name) })
  const view = panel.locator('[data-card-view]')
  await view.locator('input[type=file]').setInputFiles([file('un.txt')])
  await view.getByText(t('board.files.sending.one', { count: 1 }), { exact: true }).waitFor()
  await view.evaluate((node) => {
    const bring = (name) => { const data = new DataTransfer(); data.items.add(new File([name], name, { type: 'text/plain' })); return data }
    node.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: bring('deux.txt') }))
    node.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: bring('trois.txt') }))
  })
  send()
  await until('The three files arrive', async () => (await api('GET', `/api/cards/${second.id}/attachments`)).length === 3)
  await page.unroute(`**/api/cards/${second.id}/attachments`)
  await view.getByText('trois.txt').first().waitFor()
  await inPanel('button', t('board.files.remove', { name: 'deux.txt' })).click()
  await page.getByRole('dialog').getByRole('button', { name: t('board.files.removeConfirm.action'), exact: true }).click()
  await until('The file is gone', async () => (await api('GET', `/api/cards/${second.id}/attachments`)).length === 2)

  // 9. A tag made on the spot, a relation, a note, and the lane from the panel.
  await inPanel('button', t('board.tags.add')).click()
  const pick = page.getByRole('dialog', { name: t('board.tags.edit'), exact: true })
  await pick.locator('input').first().fill('controle')
  await page.keyboard.press('Enter')
  await until('The tag is there', async () => (await card(second.number)).tags.some((tag) => tag.name === 'controle'))
  await page.keyboard.press('Escape')
  await pick.waitFor({ state: 'detached' })
  assert.ok(await panel.isVisible(), 'Escape closes the list of tags, not the card')
  await inPanel('button', t('board.relations.add')).click()
  const relation = page.getByRole('dialog', { name: t('board.relations.window', { number: second.number }), exact: true })
  await relation.getByRole('textbox', { name: t('board.relations.search') }).fill('premier')
  await relation.getByRole('option', { name: /Contrôle : premier/ }).click()
  await relation.getByRole('button', { name: t('board.relations.save'), exact: true }).click()
  await relation.waitFor({ state: 'detached' })
  await inPanel('button', t('board.relations.remove', { number: first.number })).waitFor()
  await panel.getByRole('tab', { name: t('board.card.activity') }).click()
  const note = inPanel('textbox', t('board.card.notes.add'))
  await note.fill('Vu avec Sam.')
  await note.press('Control+Enter')
  await panel.getByText('Vu avec Sam.', { exact: true }).waitFor()
  await inPanel('button', `${t('board.card.column')}, ${t('board.column.done')}`).click()
  await page.getByRole('menuitem', { name: t('board.column.review') }).or(page.getByRole('menuitemradio', { name: t('board.column.review') })).click()
  await until('The card changes lane', async () => (await card(second.number)).column === 'review')
  await shot('activity')

  // 10. The tags of the board: Escape leaves the line being rewritten, then the window.
  await page.getByRole('button', { name: t('board.tags.filter') }).click()
  await page.getByRole('menuitem', { name: t('board.tags.manage'), exact: true }).click()
  const tags = page.getByRole('dialog', { name: t('board.tags.manage'), exact: true })
  await tags.locator('[data-tag-edit]').first().click()
  await tags.getByRole('textbox', { name: t('board.tags.name'), exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await tags.getByRole('textbox', { name: t('board.tags.name'), exact: true }).waitFor({ state: 'detached' })
  assert.ok(await tags.isVisible())
  await page.keyboard.press('Escape')
  await tags.waitFor({ state: 'detached' })
  // Back on the key it came from, whose name shows as it does under the keyboard: Escape puts that away, then the card.
  await until('The focus is back on the key of the tags', () => page.evaluate((name) => document.activeElement?.getAttribute('aria-label') === name, t('board.tags.filter')))
  await page.getByRole('tooltip').waitFor({ state: 'attached' })
  await page.keyboard.press('Escape')
  await page.getByRole('tooltip').waitFor({ state: 'detached' })
  assert.ok(await panel.isVisible())

  // 11. Several cards launched together: picked with Shift or from « Sélectionner », one window, nothing started here.
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  await open(first.number).click({ modifiers: ['Shift'] })
  await open(2).click()
  await page.getByRole('button', { name: t('board.select.launch.many', { count: 2 }), exact: true }).click()
  const launch = page.getByRole('dialog')
  await launch.getByRole('combobox').first().waitFor()
  await shot('launch')
  await page.keyboard.press('Escape')
  await launch.waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await page.getByRole('toolbar', { name: t('board.select.bar'), exact: true }).waitFor({ state: 'detached' })

  // 12. A refused move comes back, and says so.
  await page.route(`**${cardsPath}/order`, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Refusé' } } }))
  await open(first.number).focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Space')
  await page.getByRole('alert').filter({ hasText: t('board.moveError') }).waitFor()
  await lane('review').locator(`[data-card-tile="${first.number}"]`).waitFor()
  await page.unroute(`**${cardsPath}/order`)

  // 13. Worktrees: what is under way and what is finished, each tree with its session and how far it is, in the address.
  await page.goto(`${at}/worktrees`)
  const row = (name) => page.locator(`[data-worktree-row="${name}"]`)
  await row('feat/offline-cache').waitFor()
  await row('feat/offline-cache').getByRole('link').first().waitFor()
  await page.locator('[data-worktree-name="feat/offline-cache"]').click()
  const facts = page.locator('[data-tree-card]')
  await facts.waitFor()
  await page.keyboard.press('Escape')
  await row('feat/offline-cache').click({ button: 'right' })
  await page.getByRole('menuitem', { name: t('worktrees.copy.branch'), exact: true }).click()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'feat/offline-cache')
  // Its changes, in the panel, on its own folder.
  await row('feat/offline-cache').locator('[data-tree-look]').click()
  await panel.waitFor()
  await row('feat/offline-cache').and(page.locator('[aria-current=true]')).waitFor()
  await page.keyboard.press('Escape')
  await page.goto(`${at}/worktrees?tab=done`)
  const finished = page.locator('[data-worktree-row]')
  await finished.first().waitFor()
  await shot('trees-done')
  // Cleaning says what it takes away, and leaves by « Annuler » with the focus where it was.
  await finished.locator('[data-tree-clean]').first().click()
  const clean = page.locator('[data-clean-tree]')
  await clean.waitFor()
  await shot('clean')
  await page.getByRole('dialog').getByRole('button', { name: t('common.cancel'), exact: true }).click()
  await clean.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.matches('[data-tree-clean]'))

  assert.deepEqual(desk.errors, [])
  console.log('desk-board-ui-check: ok')
} catch (error) {
  await shot('failed')
  throw error
} finally {
  for (const id of made) await api('DELETE', `/api/cards/${id}`).catch(() => {})
  // Kept, the tag would be found by the next run instead of made by it.
  const { tags = [] } = await api('GET', cardsPath.replace(/cards$/, 'card-tags')).catch(() => ({}))
  for (const { id, name } of tags) if (name === 'controle') await api('DELETE', `/api/card-tags/${id}`).catch(() => {})
  await desk.stop()
}
