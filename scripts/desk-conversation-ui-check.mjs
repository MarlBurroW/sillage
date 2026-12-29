import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { t } from './checks/harness.mjs'
import { openDesk } from './checks/desk-site.mjs'

/**
 * A conversation on a desk, without the mouse: the caret waits in the message, Escape pressed twice
 * stops the turn and says so in between, the request that waits is reached, answered and left with the
 * keys, the thread is read from the field, and the next session that waits is one key away, in its page
 * as in the window over the wall, whose panel opens and closes with its key. What was being written
 * survives an Escape, and concentration gives the focus back to what had it. Background work is said
 * over the field, during a turn and after it.
 * `pnpm test:desk-conversation-ui`; `--base <url>` on an instance that runs already.
 */
const desk = await openDesk('conversation')
const { page, api, project, at, shot } = desk
const { claude } = (await api('GET', '/api/me/settings')).agentDefaults
const made = []

const start = async (title, text) => {
  const answer = await api('POST', `/api/projects/${project.id}/conversations`, { agent: 'claude', config: claude, title, firstMessage: { clientMessageId: randomUUID(), text, attachments: [] } })
  const id = (answer.conversation ?? answer).id
  made.push(id)
  return id
}
const statusOf = async (id) => (await api('GET', `/api/conversations/${id}`)).status
const until = async (what, holds) => {
  for (const end = Date.now() + 15_000; Date.now() < end; await page.waitForTimeout(100)) if (await holds()) return
  assert.fail(what)
}
const field = page.locator('[data-composer-input]')
const said = page.locator('[data-state-word]')
const activity = page.locator('[data-thread-scroller] [data-turn-activity]')
const beat = activity.locator('.sg-typing-indicator')
const request = page.locator('.sg-request[data-awaiting]')
const again = t('shortcuts.stopAgain', { key: t('shortcuts.key.escape') })
const inField = () => page.waitForFunction(() => document.activeElement?.matches('[data-composer-input]'))
const open = async (id) => { await page.goto(`${at}/c/${id}`); await field.waitFor(); await inField() }
const press = (key) => page.keyboard.press(key)
/** A line that is there for two seconds is not what a slow machine should be asked to catch gone. */
const says = (text) => said.filter({ hasText: text }).waitFor()

try {
  // 1. A turn under way. What Escape closes is not a wish to stop, nor is an Escape alone or one followed by a word.
  const running = await start('Contrôle : un tour en cours', 'attends la fin des tests')
  await until('The turn runs', async () => (await statusOf(running)) === 'running')
  await open(running)
  await says('Bash')
  await beat.waitFor()
  assert.equal(await beat.evaluate((node) => node.parentElement.innerText), t('activity.toolRunning', { name: 'Bash' }))
  assert.equal(await beat.evaluate((node) => node.parentElement.hasAttribute('aria-live')), false, 'Only the status line announces the step')
  await said.locator('.sg-typing-indicator').waitFor()
  const reserved = await activity.evaluate((node) => node.offsetHeight)
  assert.ok(reserved > 0)
  await shot('running')
  const phone = await desk.newPage({ width: 390, height: 844, touch: true })
  await phone.goto(`${at}/c/${running}`)
  await phone.locator('[data-thread-scroller] [aria-live="polite"] .sg-typing-indicator').waitFor()
  assert.equal(await phone.locator('.sg-typing-indicator').count(), 1, 'On a phone only the thread reports the step')
  await phone.context().close()
  await page.locator('[data-model-key]').click()
  const list = page.getByRole('dialog')
  await list.waitFor()
  await press('Escape')
  await list.waitFor({ state: 'detached' })
  assert.equal(await said.filter({ hasText: again }).count(), 0, 'Closing the models does not ask to stop')
  await field.focus()
  await press('Escape')
  await says(again)
  await shot('escape')
  await page.keyboard.type('et')
  await says('Bash')
  assert.equal(await field.inputValue(), 'et')
  await press('Escape')
  await says(again)
  assert.equal(await statusOf(running), 'running')
  await press('Escape')
  await until('Two Escapes stop the turn', async () => (await statusOf(running)) !== 'running')
  await beat.waitFor({ state: 'detached' })
  assert.equal(await activity.evaluate((node) => node.offsetHeight), reserved, 'The step ending does not pull the text down')
  assert.equal(await field.inputValue(), 'et', 'What was being written stays')

  // 2. The arrow leads to the question from an empty message, digits choose, Enter goes on, Escape comes back.
  const asked = await start('Contrôle : une question', 'question sur le cache')
  await until('The question waits', async () => (await statusOf(asked)) === 'awaiting_input')
  await open(asked)
  await request.waitFor()
  assert.equal(await beat.count(), 0, 'Waiting for an answer is not working')
  // Half answered, it waits while another session is looked at.
  const own = request.getByRole('textbox').last()
  const goTo = async (id) => {
    await page.locator(`.nav-column [data-sidebar-session="${id}"] .desk-open`).click()
    await page.waitForURL(`**/c/${id}`)
    await inField()
  }
  await request.getByRole('radio').first().click()
  await own.fill('Seulement hors ligne')
  await goTo(running)
  await request.waitFor({ state: 'detached' })
  await goTo(asked)
  await request.getByRole('radio', { checked: true }).waitFor()
  assert.equal(await own.inputValue(), 'Seulement hors ligne', 'An answer half written is still there')
  await own.fill('')
  await field.focus()
  // One region says the state from the first word to the last: a screen reader never hears one that came with its text.
  const heard = await page.locator('.status-said > [role=status]').elementHandle()
  const hears = () => heard.evaluate((node) => (node.isConnected ? node.textContent : null))
  await until('The wait is announced', async () => (await hears()) === t('signal.awaiting.you'))
  await field.fill('plus tard')
  await press('ArrowUp')
  await inField()
  await press('Escape')
  await field.fill('')
  await press('ArrowUp')
  const on = () => page.evaluate(() => { const node = document.activeElement; return { choice: node?.matches('[data-choice]') ?? false, group: node?.closest('[data-choices]')?.getAttribute('aria-label') } })
  assert.equal((await on()).choice, true)
  const [first, second] = [request.getByRole('radiogroup').nth(0), request.getByRole('radiogroup').nth(1)]
  await press('2')
  await first.getByRole('radio', { checked: true }).filter({ hasText: 'Les trois dernières' }).waitFor()
  await press('Escape')
  await inField()
  assert.equal(await statusOf(asked), 'awaiting_input', 'Going back to the message answers nothing')
  await press('ArrowUp')
  await press('Enter')
  await page.waitForFunction((name) => document.activeElement?.closest('[data-choices]')?.getAttribute('aria-label') === name, await second.getAttribute('aria-label'))
  await press('1')
  await shot('question')
  await press('Enter')
  await request.waitFor({ state: 'detached' })
  // Answered, it is a line of the thread, and the caret is back in the message.
  const answered = page.getByRole('button', { name: /Les trois dernières · Après dix minutes/ })
  await answered.waitFor()
  await inField()
  // One line, with the time it took: the call of the CLI behind it is not told a second time.
  await until('The answered question says how long it took', async () => /\d\s?(ms|s|min)\b/.test(await answered.innerText()))
  assert.equal(await page.locator('[data-thread-scroller]').getByText('AskUserQuestion').count(), 0)
  await until('What follows the answer is announced', async () => { const now = await hears(); return Boolean(now) && now !== t('signal.awaiting.you') })

  // 3. The sentence of the status row leads to a permission as well, whose answers are numbered.
  const allowed = await start('Contrôle : une permission', 'permission pour installer')
  await until('The permission waits', async () => (await statusOf(allowed)) === 'awaiting_input')
  await open(allowed)
  await request.waitFor()
  await said.filter({ hasText: t('signal.awaiting.you') }).click()
  await page.waitForFunction(() => document.activeElement?.closest('.sg-request-actions'))
  await press('1')
  await page.waitForFunction(() => document.activeElement === document.querySelector('.sg-request-actions > :is(button, a)'))
  await press('Enter')
  await page.getByText('C’est fait : la page est construite.', { exact: true }).waitFor()

  // What goes on beside a turn, and after it, stands over the field: the line under it says one thing at a time.
  const behind = await start('Contrôle : un serveur en fond', 'fond')
  await open(behind)
  const beside = page.locator('[data-signals]').getByText(t('signal.background.one', { count: 1 }), { exact: true })
  await beside.waitFor()
  await until('The turn is over', async () => (await statusOf(behind)) === 'idle')
  await beside.waitFor()
  const [chip, message] = [await beside.boundingBox(), await page.locator('main .sg-composer-frame').boundingBox()]
  assert.ok(chip.y + chip.height <= message.y, 'It stands over the field')
  await shot('beside')
  await beside.click()
  await page.locator('[data-panel]').getByText('Serveur de développement de Nimbus').first().waitFor()

  // 4. The thread is read without leaving the message.
  const read = await start('Contrôle : un long fil', 'raconte')
  await page.setViewportSize({ width: 1512, height: 560 })
  await open(read)
  await page.getByText('En résumé, la page s’ouvre tout de suite', { exact: false }).waitFor({ timeout: 60_000 })
  // Its last words can already be visible while the rest of the answer and its actions still arrive.
  await until('The long turn is over', async () => (await statusOf(read)) === 'idle')
  await beat.waitFor({ state: 'detached' })
  const scroller = page.locator('[data-thread-scroller]').first()
  const place = () => scroller.evaluate((node) => ({ top: node.scrollTop, bottom: node.scrollHeight - node.clientHeight - node.scrollTop, page: node.clientHeight }))
  const settles = (what, holds) => until(what, async () => holds(await place()))
  await settles('It opens on the latest', ({ bottom }) => bottom < 2)
  // Its time is written under each message, and the row of the step stays reserved below: nothing moves
  // when the one or the other comes.
  const finalFoot = page.locator("[data-thread-scroller] [data-by='agent'] .thread-meta").last()
  await finalFoot.waitFor()
  const line = await activity.boundingBox()
  const footer = await finalFoot.boundingBox()
  assert.ok(footer.y + footer.height <= line.y + 1, 'The timestamp stands above the reserved row')
  assert.equal(await finalFoot.evaluate((node) => getComputedStyle(node).opacity), '1', 'and is read without the pointer')
  await finalFoot.getByRole('button').first().click({ trial: true })
  await press('PageUp')
  await settles('A page up, less a line or two', ({ bottom, page: high }) => bottom > high / 2 && bottom < high)
  await press('PageDown')
  await settles('A page down', ({ bottom }) => bottom < 2)
  await press('Control+Home')
  await settles('The beginning', ({ top }) => top < 2)
  await press('Control+End')
  await settles('The end', ({ bottom }) => bottom < 2)
  await inField()
  await page.setViewportSize({ width: 1512, height: 982 })

  // 5. A question on the side is still there after an Escape; so is what had the focus, once concentration is left.
  await open(read)
  const side = page.locator('[data-key="side-question"]')
  const question = page.locator('[data-side-question] textarea')
  await side.click()
  await question.fill('Pourquoi un cache ?')
  await press('Escape')
  await question.waitFor({ state: 'detached' })
  await side.click()
  await question.waitFor()
  assert.equal(await question.inputValue(), 'Pourquoi un cache ?', 'Escape closes the window, not the text')
  await question.fill('')
  await press('Escape')
  await question.waitFor({ state: 'detached' })
  const concentration = page.locator('[data-concentration-toggle]')
  const [enters, exits] = [t('concentration.enter'), t('concentration.exit')]
  const holds = (label) => page.waitForFunction((name) => document.activeElement?.getAttribute('aria-label') === name, label)
  await concentration.focus()
  await press('Enter')
  await holds(exits)
  await press('Escape')
  await holds(enters)
  await field.focus()
  await concentration.click()
  await page.locator('[data-nav-rail]').waitFor({ state: 'hidden' })
  await press('Escape')
  await page.locator('[data-nav-rail]').waitFor()
  await inField()

  // 6. The next session that waits, from a page and in the window over the wall, which keeps its place.
  const waits = [await start('Contrôle : première attente', 'question sur le cache'), await start('Contrôle : seconde attente', 'question sur le cache')]
  for (const id of waits) await until('It waits', async () => (await statusOf(id)) === 'awaiting_input')
  await open(running)
  await press('Control+j')
  await page.waitForFunction((id) => !location.pathname.endsWith(id), running)
  await field.waitFor()
  await inField()
  await request.waitFor()
  await page.goto(`/wall?tile=${waits[0]}`)
  const window_ = page.getByRole('dialog').filter({ has: page.locator('[data-conversation-toolbar]') })
  await window_.waitFor()
  await inField()
  await press('Control+j')
  await page.waitForFunction((id) => { const tile = new URLSearchParams(location.search).get('tile'); return tile !== null && tile !== id }, waits[0])
  await inField()
  await shot('window')
  // One key opens the panel of the session there and closes it, without leaving its place.
  const key = window_.locator('[data-panel-toggle]:visible')
  const panel = window_.locator('[data-panel="workspace"]:visible')
  assert.deepEqual([await key.count(), await key.getAttribute('aria-label'), await panel.count()], [1, t('conversation.panel.open'), 0])
  const { x } = await key.boundingBox()
  await key.click()
  await panel.waitFor()
  await until('The key stands still', async () => (await key.count()) === 1 && Math.abs((await key.boundingBox()).x - x) < 1)
  assert.equal(await key.getAttribute('aria-label'), t('conversation.panel.close'))
  await key.click()
  await panel.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.matches('[data-panel-toggle]:not([aria-pressed])'))
  // There Escape closes what is open from the inside out, and never stops a turn.
  await window_.locator('[data-settings-key]').click()
  const settings = page.getByRole('dialog').filter({ has: page.locator('[data-setting-row]') })
  await settings.last().waitFor()
  await press('Escape')
  await page.locator('[data-setting-row]').first().waitFor({ state: 'detached' })
  assert.equal(await window_.count(), 1)
  await press('Escape')
  await window_.waitFor({ state: 'detached' })

  // 7. Before the first message: what the mouse chooses leaves the caret where one was writing, a key keeps its own.
  await page.goto(`${at}/c/new`)
  await inField()
  await page.keyboard.type('Bonjour')
  await page.locator('.start-account[role=radio]').nth(1).click()
  await inField()
  await page.keyboard.type(' à toi')
  assert.equal(await field.inputValue(), 'Bonjour à toi')
  const topic = page.locator('[data-start-topic]')
  const topics = page.locator('.start-pop [role=option]')
  await topic.click()
  await topics.nth(1).click()
  await inField()
  await topic.focus()
  await press('Enter')
  await topics.first().waitFor()
  await press('Home')
  await press('Enter')
  await page.waitForFunction(() => document.activeElement?.matches('[data-start-topic]'))
  await field.fill('')

  assert.deepEqual(desk.errors, [])
  console.log('desk-conversation-ui-check: ok')
} catch (error) {
  await shot('failed')
  throw error
} finally {
  for (const id of made) {
    await api('POST', `/api/conversations/${id}/interrupt`).catch(() => {})
    await api('DELETE', `/api/conversations/${id}`).catch(() => {})
  }
  await desk.stop()
}
