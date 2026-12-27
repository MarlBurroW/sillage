import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { disabledAgents, startStack, t } from './checks/harness.mjs'
import { installKeyboard } from './checks/keyboard.mjs'

/**
 * Typing on a phone, screen by screen: what the keyboard leaves of the thread, what lowers it, what
 * brings it back, and lists and fields that must end above it. The keyboard's own movement, and the
 * size of the app above it, are the business of viewport-ui-check.mjs.
 */
const shots = process.env.SILLAGE_SHOTS ?? '/var/tmp/sillage-typing-ui'
await mkdir(shots, { recursive: true })
const done = (message) => console.log(`OK : ${message}`)

const PHONE = { width: 390, height: 844 }
const KEYBOARD = 336
const ABOVE = PHONE.height - KEYBOARD
/** Less than this and a reply can no longer be read while answering it. */
const THREAD_MIN = 160

const stack = await startStack({ config: disabledAgents('claude', 'codex', 'opencode', 'grok') })
try {
  const api = async (path) => (await stack.context.request.get(path)).json()
  const project = (await api('/api/projects')).find((entry) => entry.name === 'Nimbus')
  const hero = (await api(`/api/projects/${project.id}/conversations`)).find((entry) => entry.title === 'Add offline caching for forecasts')
  const errors = []

  const open = async (viewport, { touch = true, models = true } = {}) => {
    const context = await stack.newContext({ viewport, isMobile: touch, hasTouch: touch })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    page.on('pageerror', (error) => errors.push(error.message))
    await installKeyboard(page)
    // Nothing is delivered: what matters is what left, and when.
    const sent = []
    await page.route('**/api/conversations/*/messages', (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      sent.push(route.request().postDataJSON().text)
      return route.fulfill({ json: {} })
    })
    // No CLI runs here: without a list, the composer says it could not read one.
    if (models) {
      await page.route('**/api/agents/*/models*', (route) => route.fulfill({ json: {
        models: [{ value: 'test', displayName: 'Test model', description: '', hint: null, isDefault: true, efforts: [{ value: 'high', label: 'High' }], defaultEffort: 'high' }],
        modes: [], account: null, fetchedAt: Date.now(),
      } }))
    }
    await page.goto(`/p/${project.id}/c/${hero.id}`)
    const composer = page.locator('[data-composer-input]')
    const box = async (selector) => {
      const bounds = await page.locator(selector).first().boundingBox()
      return bounds && { top: Math.round(bounds.y), bottom: Math.round(bounds.y + bounds.height), height: Math.round(bounds.height) }
    }
    /** The keyboard as the phone draws it, then the time the app takes to follow. */
    const keyboard = async (px) => { await page.evaluate((px) => window.keyboard(px), px); await delay(350) }
    const isUp = () => page.evaluate(() => document.documentElement.dataset.keyboard === 'open')
    const focused = () => page.evaluate(() => document.activeElement?.hasAttribute('data-composer-input') === true)
    /** The thread runs under the bars of a phone: what can be read of it is what they leave between them. */
    const readable = () => page.evaluate(() => Math.round(document.querySelector('.sg-composer-frame').getBoundingClientRect().top - document.querySelector('[data-screen] header').getBoundingClientRect().bottom))
    return { context, page, sent, composer, box, keyboard, isUp, focused, readable, shot: (name) => page.screenshot({ path: join(shots, `${name}.png`) }) }
  }

  // With that notice over the field, the tightest case.
  const s = await open(PHONE, { models: false })
  const { page, composer, sent, box, keyboard, isUp, focused, readable } = s
  await composer.waitFor()
  await page.locator('[data-thread-scroller]').waitFor()
  await delay(500)
  const folds = () => page.locator('.keyboard-fold:visible').evaluateAll((rows) => rows.map((row) => Math.round(row.getBoundingClientRect().height)))

  // --- The rows around the thread leave their room to it --------------------------------------------
  const atRest = await folds()
  assert.ok(await page.locator('[data-session-line]').isVisible() && atRest.every((height) => height > 20), `The session's line and the notice are there at rest: ${atRest}`)
  await composer.tap()
  await keyboard(KEYBOARD)
  assert.ok((await folds()).every((height) => height === 0), `They fold while typing: ${await folds()}`)
  assert.ok((await box('.sg-composer-frame')).bottom <= ABOVE, 'The field and its buttons are above the keyboard')
  await s.shot('typing')
  await composer.fill(Array.from({ length: 12 }, (_, i) => `Ligne ${i + 1}`).join('\n'))
  await delay(100)
  const left = await readable()
  assert.ok(left >= THREAD_MIN, `A long draft leaves the thread readable: ${left} px`)
  await s.shot('typing-long')
  await composer.fill('')
  done('ligne de session repliée pendant la frappe, fil toujours lisible')

  // --- Return writes, the button sends --------------------------------------------------------------
  await composer.pressSequentially('Première ligne')
  await page.keyboard.press('Enter')
  await composer.pressSequentially('Suite')
  // iOS reports Shift on Return whenever the next letter would be a capital.
  await page.keyboard.press('Shift+Enter')
  assert.equal(await composer.inputValue(), 'Première ligne\nSuite\n')
  assert.deepEqual(sent, [])
  await page.locator('.sg-composer-frame button[type=submit]').tap()
  await page.waitForFunction(() => document.querySelector('[data-composer-input]').value === '')
  assert.deepEqual(sent, ['Première ligne\nSuite'])
  assert.ok(await isUp() && await focused(), 'The keyboard stays up for the next message')
  done('Retour ajoute une ligne, le bouton envoie, le clavier reste')

  // --- A sheet opened while typing gives the keyboard back ------------------------------------------
  const insert = page.getByRole('button', { name: t('composer.insert.trigger'), exact: true })
  const sheet = page.locator('[role=dialog][data-state=open]')
  await composer.fill('Voir ')
  await insert.tap()
  await sheet.waitFor()
  await delay(50)
  assert.equal(await isUp(), false, 'The sheet has the whole screen')
  await keyboard(0)
  await sheet.getByRole('button', { name: t('common.close'), exact: true }).tap()
  assert.ok(await focused() && await isUp(), 'Closing it goes back to typing')
  await keyboard(KEYBOARD)
  await insert.tap()
  await keyboard(0)
  await sheet.getByRole('button', { name: t('composer.insert.card'), exact: true }).tap()
  assert.ok(await focused() && await isUp(), 'Choosing what to insert goes on typing')
  assert.equal(await composer.inputValue(), 'Voir #')
  await keyboard(KEYBOARD)
  const suggestions = page.getByRole('listbox').first()
  await suggestions.waitFor()
  assert.ok((await suggestions.boundingBox()).y >= 0, 'Suggestions stay on the screen')
  await composer.fill('')
  // Not while typing: nobody asked for the keyboard.
  await page.evaluate(() => document.activeElement.blur())
  await keyboard(0)
  await insert.tap()
  await sheet.getByRole('button', { name: t('common.close'), exact: true }).tap()
  await sheet.waitFor({ state: 'detached' })
  assert.equal(await focused(), false)
  done('la feuille « + » rend le clavier à qui écrivait')

  // --- Searching the thread --------------------------------------------------------------------------
  await page.getByRole('button', { name: t('conversation.search'), exact: true }).tap()
  const search = page.getByPlaceholder(t('thread.search.placeholder'), { exact: true })
  await search.waitFor()
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('enterkeyhint')), 'search', 'Ready to type, with a Search key')
  await keyboard(KEYBOARD)
  await search.pressSequentially('cache')
  const results = page.locator('[data-thread-search-results]')
  await results.getByRole('button', { name: t('thread.search.next'), exact: true }).waitFor()
  await delay(300)
  assert.equal((await box('[data-thread-search]')).top, 0, 'The search takes the place of the header')
  assert.equal(await page.locator('.sg-composer-frame').isVisible(), false, 'and its results the place of the composer')
  assert.ok((await box('[data-thread-search-results]')).bottom <= ABOVE)
  const [found, over] = [await box('[data-thread-search]'), await box('[data-thread-search-results]')]
  assert.ok(over.top - found.bottom > ABOVE / 2, 'Most of what is left shows the thread')
  await s.shot('search')
  // Drawn over the others: under them, its text would take their colour on its own.
  assert.ok(await page.evaluate(() => CSS.highlights.get('sg-find-current').priority > CSS.highlights.get('sg-find').priority), 'The current result stands out among the others')
  await results.getByRole('button', { name: t('thread.search.next'), exact: true }).tap()
  assert.ok(await isUp(), 'Going through the results leaves the keyboard as it is')
  await page.keyboard.press('Enter')
  await delay(50)
  assert.equal(await isUp(), false, 'The Search key uncovers them')
  await keyboard(0)
  await page.getByRole('button', { name: t('thread.search.close'), exact: true }).tap()
  await page.locator('.sg-composer-frame').waitFor()
  done('recherche dans le fil à la place de l’en-tête et du champ')

  // --- Lists end above the keyboard ------------------------------------------------------------------
  await page.keyboard.press('Control+k')
  const palette = sheet.getByRole('listbox')
  await palette.waitFor()
  await delay(400)
  await keyboard(KEYBOARD)
  await page.keyboard.type('a')
  await palette.getByRole('option').first().waitFor()
  await delay(500)
  await palette.evaluate((list) => { list.scrollTop = list.scrollHeight })
  const last = await palette.getByRole('option').last().boundingBox()
  assert.ok(last.y + last.height <= ABOVE, `The last result can be reached: ${last.y + last.height} for ${ABOVE}`)
  await s.shot('palette')
  await page.evaluate(() => document.activeElement.blur())
  await keyboard(0)
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'detached' })
  done('dernier résultat de la palette au-dessus du clavier')

  // --- Git panel -------------------------------------------------------------------------------------
  await page.getByRole('button', { name: t('conversation.panel.open'), exact: true }).tap()
  const panel = page.locator('[data-panel="workspace"]')
  await panel.waitFor()
  await delay(500)
  await panel.getByRole('button', { name: t('panel.tab.git'), exact: true }).tap()
  await panel.getByRole('tab', { name: t('panel.tab.history'), exact: true }).tap()
  const commits = panel.getByPlaceholder(t('git.graph.search'), { exact: true })
  await commits.waitFor()
  await panel.locator('[data-git-commit]').first().waitFor()
  assert.equal(await panel.locator('.git-history-footer').isVisible(), false, 'Keyboard hints say nothing to a finger')
  await commits.tap()
  await keyboard(KEYBOARD)
  const list = await box('[data-git-scroll]')
  assert.ok(list.bottom <= ABOVE && list.height >= 2 * 44, `Commits found stay in view: ${JSON.stringify(list)}`)
  await page.evaluate(() => document.activeElement.blur())
  await keyboard(0)
  await panel.getByRole('tab', { name: /^Changements/ }).tap()
  const message = panel.getByRole('textbox', { name: t('git.commit.message') })
  await message.waitFor()
  await message.tap()
  await keyboard(KEYBOARD)
  await message.pressSequentially('Un message')
  await page.keyboard.press('Enter')
  const field = await message.boundingBox()
  assert.ok(field.y >= 0 && field.y + field.height <= ABOVE, `The commit message is above the keyboard: ${JSON.stringify(field)}`)
  assert.equal(await message.inputValue(), 'Un message\n')
  await s.shot('commit')
  await s.context.close()
  done('recherche de commits et message de commit au-dessus du clavier')

  // --- A phone held sideways is still a phone ----------------------------------------------------------
  {
    const s = await open({ width: 844, height: 390 })
    await s.composer.waitFor()
    await delay(500)
    assert.equal(await s.page.locator('[data-nav-rail]:visible').count(), 0, 'Navigation is behind the way back')
    assert.equal((await s.page.locator('[data-thread-scroller]').boundingBox()).x, 0, 'and not beside the thread')
    await s.shot('sideways')
    const rest = await s.readable()
    assert.ok(rest >= 200, `The thread has most of the screen: ${rest}`)
    await s.composer.tap()
    await s.keyboard(200)
    assert.ok(await s.readable() >= 90, 'and some of it above the keyboard')
    assert.ok((await s.box('.sg-composer-frame')).bottom <= 190)
    await s.shot('sideways-typing')
    await s.context.close()
    done('téléphone à l’horizontale : disposition du téléphone')
  }

  // --- A computer's keyboard ---------------------------------------------------------------------------
  {
    const s = await open({ width: 1440, height: 900 }, { touch: false })
    await s.composer.click()
    await s.composer.pressSequentially('Une ligne')
    await s.page.keyboard.press('Shift+Enter')
    await s.composer.pressSequentially('Deux')
    await s.page.keyboard.press('Enter')
    await s.page.waitForFunction(() => document.querySelector('[data-composer-input]').value === '')
    assert.deepEqual(s.sent, ['Une ligne\nDeux'], 'Enter sends, Shift+Enter adds a line')
    assert.ok((await s.page.locator('.keyboard-fold:visible').evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height))).some((height) => height > 20), 'Nothing folds')
    await s.context.close()
    done('sur un ordinateur, Entrée envoie toujours')
  }

  assert.deepEqual(errors, [])
} finally {
  await stack.stop()
}
