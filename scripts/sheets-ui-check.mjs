import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { disabledAgents, startStack, t } from './checks/harness.mjs'
import { fingerOn } from './checks/touch.mjs'

/**
 * The layers of the app under a finger: windows, « More », the panel, notifications. A case per
 * way they behaved as web pages do: a stray tap that lost what was typed, a footer behind the
 * keyboard, Back that left the page, a panel that opened by itself, a notification over the
 * header. The image viewer has its own check (image-viewer-ui-check.mjs), and Chromium has no
 * keyboard: here only the visual viewport shrinks, as on iOS.
 */
const shots = process.env.SILLAGE_SHOTS ?? '/var/tmp/sillage-sheets-ui'
await mkdir(shots, { recursive: true })
const done = (message) => console.log(`OK : ${message}`)
const PHONE = { width: 440, height: 894 }
const KEYBOARD = 336

const stack = await startStack({ config: disabledAgents('claude', 'codex', 'opencode', 'grok') })
try {
  const api = async (path) => {
    const response = await stack.context.request.get(path)
    assert.ok(response.ok(), `${path}: ${response.status()}`)
    return response.json()
  }
  const project = (await api('/api/projects')).find((entry) => entry.name === 'Nimbus')
  const conversation = (await api(`/api/projects/${project.id}/conversations`)).find((entry) => !entry.archivedAt && !entry.scheduleId)
  const board = `/p/${project.id}/board`
  const thread = `/p/${project.id}/c/${conversation.id}`
  const errors = []

  const open = async (viewport, { touch = true, ...options } = {}) => {
    const context = await stack.newContext({ viewport, hasTouch: touch, isMobile: touch, ...options })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('dialog', (dialog) => { errors.push(`the browser's own box: ${dialog.message()}`); void dialog.dismiss() })
    await page.addInitScript(() => {
      const viewport = window.visualViewport
      const height = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(viewport), 'height').get
      let hidden = 0
      Object.defineProperty(viewport, 'height', { get: () => height.call(viewport) - hidden })
      window.keyboard = (px) => { hidden = px; viewport.dispatchEvent(new Event('resize')) }
    })
    let socket
    await page.routeWebSocket('**/api/ws', (route) => { socket = route; route.connectToServer() })
    return {
      context, page,
      finger: touch ? await fingerOn(page) : null,
      notify: (terminalId) => socket.send(JSON.stringify({ t: 'notify', notification: { kind: 'terminal', terminalId, projectId: project.id, projectName: project.name } })),
      sheets: page.locator('[role=dialog][data-state=open]'),
      question: page.getByRole('dialog', { name: t('sheet.discard.title') }),
      button: (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first(),
      /** Its place once it has stopped moving. */
      rest: async (locator) => {
        let last
        for (let i = 0; i < 60; i++) {
          const box = await locator.boundingBox()
          if (box && last && box.x === last.x && box.y === last.y && box.height === last.height) return box
          last = box
          await delay(80)
        }
        assert.fail('the layer never stops moving')
      },
      /** Entries of the history that belong to an open layer. */
      depth: () => page.evaluate(() => history.state?.sg?.depth ?? 0),
      back: async () => { await page.evaluate(() => history.back()); await delay(500) },
    }
  }

  // --- A phone whose browser shortens the page itself above the keyboard -----------------------------
  // Safari from 27.3 and Chrome, a moment after the keyboard has started to move, either way.
  {
    const { context, page, sheets, button, rest } = await open(PHONE)
    await page.goto(board)
    await button(t('board.create.title')).tap()
    const sheet = sheets.first()
    const resting = await rest(sheet)
    const edges = () => page.evaluate(() => {
      window.edges = []
      const started = performance.now()
      const step = () => {
        const box = document.querySelector('.sg-sheet').getBoundingClientRect()
        window.edges.push([Math.round(box.top), Math.round(box.bottom), Math.round(performance.now() - started)])
        if (performance.now() - started < 1100) requestAnimationFrame(step)
        else window.edges.done = true
      }
      step()
    })
    const seen = async () => { await page.waitForFunction(() => window.edges.done); return page.evaluate(() => [...window.edges]) }
    const field = sheet.getByRole('textbox').first()
    for (const time of ['a keyboard never seen before', 'one whose height is known']) {
      for (const [action, height] of [[() => field.tap(), PHONE.height - KEYBOARD], [() => page.evaluate(() => document.activeElement.blur()), PHONE.height]]) {
        await edges()
        await action()
        await delay(260)
        await page.setViewportSize({ width: PHONE.width, height })
        const frames = await seen()
        const label = `${time}, to ${height}: ${JSON.stringify(frames)}`
        assert.equal(frames.at(-1)[1], height, `it rests on the edge, ${label}`)
        assert.ok(frames.every(([top]) => top >= 0 && top <= resting.y + 1), `never off the screen, nor above its place, ${label}`)
        const way = Math.sign(height - frames[0][1])
        assert.ok(frames.every(([, bottom], i) => i === 0 || way * (bottom - frames[i - 1][1]) >= -1), `straight there, ${label}`)
        assert.ok(new Set(frames.map(([, bottom]) => bottom)).size > 2, `with the keyboard's movement, ${label}`)
      }
    }
    await context.close()
    done('a sheet rides the keyboard where the browser shortens the page')
  }

  // --- A form on a phone --------------------------------------------------------------------------
  {
    const { context, page, finger, sheets, question, button, rest, depth, back } = await open(PHONE)
    await page.goto('/settings/secrets')
    const opener = button(t('secrets.create.open'))
    await opener.tap()
    const sheet = sheets.first()
    const resting = await rest(sheet)
    assert.equal(Math.round(resting.y + resting.height), PHONE.height, 'the sheet stands on the bottom edge')
    assert.equal(await page.evaluate(() => document.activeElement.matches('input, textarea')), false, 'opening raises no keyboard')
    assert.equal(await depth(), 1)

    const field = sheet.getByRole('textbox').first()
    await field.tap()
    await page.evaluate((px) => window.keyboard(px), KEYBOARD)
    const typing = await rest(sheet)
    assert.ok(typing.y >= 0 && Math.abs(typing.y + typing.height - (PHONE.height - KEYBOARD)) <= 1, `the sheet stands on the keyboard: ${JSON.stringify(typing)}`)
    const submit = await sheet.locator('.sg-sheet-end button').last().boundingBox()
    assert.ok(submit.y + submit.height <= PHONE.height - KEYBOARD, 'its actions are in sight while typing')
    await page.keyboard.type('JETON')
    await page.screenshot({ path: join(shots, 'form-keyboard.png') })

    const outside = [PHONE.width / 2, 24]
    await page.touchscreen.tap(...outside)
    await page.evaluate(() => window.keyboard(0))
    await rest(sheet)
    assert.equal(await question.count(), 0, 'the first tap outside only lowers the keyboard')
    assert.equal(await field.inputValue(), 'JETON')
    await page.touchscreen.tap(...outside)
    await rest(question)
    await page.screenshot({ path: join(shots, 'form-question.png') })
    await question.getByRole('button', { name: t('sheet.discard.keep') }).tap()
    await question.waitFor({ state: 'detached' })
    assert.equal(await field.inputValue(), 'JETON', 'the answer keeps what was typed')

    // Escape on a hardware keyboard is possible even in the phone layout.
    await page.keyboard.press('Escape')
    await question.waitFor({ timeout: 2500 })
    await page.keyboard.press('Escape')
    await question.waitFor({ state: 'detached' })
    assert.equal(await field.inputValue(), 'JETON', 'Escape returns to the form without losing its contents')

    await back()
    await question.waitFor()
    assert.equal(new URL(page.url()).pathname, '/settings/secrets', 'Back asks too, on the same page')
    await back()
    assert.equal(await question.count(), 0, 'Back is an answer: it stays')
    await sheet.locator('[data-sheet-close]').tap()
    await question.getByRole('button', { name: t('sheet.discard.confirm') }).tap()
    await sheets.first().waitFor({ state: 'detached' })
    assert.equal((await page.content()).includes('JETON'), false, 'what was typed leaves the page at once, exit included')
    await delay(400)
    assert.equal(await depth(), 0)
    done('a form stands on the keyboard and is never lost by accident')

    // The finger moves the sheet.
    await opener.tap()
    const { y } = await rest(sheet)
    assert.equal(await sheet.getByRole('textbox').first().inputValue(), '')
    await finger.down([220, y + 30]); await finger.move([220, y + 130], { ms: 200 }); await delay(150)
    const held = (await sheet.boundingBox()).y - y
    // Less the few pixels that tell a pull from a tap.
    assert.ok(held > 75 && held <= 100, `the sheet is under the finger, moved by ${held}`)
    await finger.up()
    assert.equal((await rest(sheet)).y, y, 'let go of slowly near its place, it goes back')
    await finger.fling([220, y + 30], [220, y + 180])
    await sheet.waitFor({ state: 'detached' })
    await delay(500)
    assert.equal(await page.locator('[data-leaving]').count(), 0)
    assert.equal(await depth(), 0)
    done('a sheet follows the finger and leaves with it')

    // A long one scrolls under the finger, and only moves from its top.
    await page.goto(board)
    await button(t('board.options')).tap()
    await rest(sheet)
    await sheet.getByRole('button', { name: t('board.options.github') }).tap()
    await delay(500)
    await rest(sheet)
    const scroller = sheet.locator('.sg-sheet-body').first()
    const scrolled = () => scroller.evaluate((node) => node.scrollTop)
    await finger.down([220, 700]); await finger.move([220, 450], { ms: 250 }); await delay(200); await finger.up()
    await delay(300)
    const far = await scrolled()
    assert.ok(far > 40, `the content scrolls: ${far}`)
    await finger.down([220, 400]); await finger.move([220, 420], { ms: 100 }); await delay(150); await finger.up()
    assert.ok(await scrolled() < far && await sheets.count() === 1, 'pulled down away from its top, it scrolls back')
    done('the scroller of a sheet keeps its gesture')

    // A link followed from a sheet replaces it: Back returns to the page, without the sheet.
    await scroller.evaluate((node) => { node.scrollTop = 0 })
    await sheet.getByRole('link').first().tap()
    await page.waitForURL('**/settings/git')
    await sheets.first().waitFor({ state: 'detached' })
    await back()
    assert.equal(new URL(page.url()).pathname, board)
    assert.equal(await sheets.count(), 0)
    done('a link followed from a sheet leaves a clean history')

    // Layers over layers: Back takes the top one, and the page last.
    await page.goto(board)
    await page.locator('[data-card-tile]').first().tap()
    await button(t('board.card.menu')).tap()
    await page.getByRole('menuitem', { name: t('board.card.remove'), exact: true }).tap()
    await sheets.last().waitFor()
    await rest(sheets.last())
    const layers = await depth()
    assert.equal(layers, 2)
    await back()
    assert.equal(await depth(), 1)
    assert.equal(await page.locator('[data-card-screen]').count(), 1, 'only the question is gone')
    await page.reload()
    await page.locator('[data-card-tile]').first().waitFor()
    await delay(600)
    assert.equal(new URL(page.url()).pathname, board, 'reloaded on the same page')
    await back()
    await delay(300)
    const after = new URL(page.url()).pathname
    if (after === board) await back()
    assert.equal(new URL(page.url()).pathname, `/p/${project.id}/sessions`, 'Back then leaves for the list the board is part of, at once or after the card')
    done('Back closes the top layer and only it, through a reload too')
    await context.close()
  }

  // --- « More » and the panel ---------------------------------------------------------------------
  {
    const { context, page, finger, rest, depth, back, button } = await open(PHONE)
    await page.goto(thread)
    const field = page.locator('textarea').first()
    await field.tap()
    // The bar is under the list: typing left behind, nothing brings the keyboard back over it.
    await page.locator('[data-back]').first().tap()
    await page.locator('[data-tab=more]').tap()
    const more = page.locator('[data-more-sheet]')
    await rest(more)
    assert.equal(await depth(), 1)
    const top = (await more.boundingBox()).y
    await finger.fling([200, top + 24], [204, 880])
    await more.waitFor({ state: 'detached' })
    assert.equal(await page.evaluate(() => document.activeElement.matches('input, textarea')), false, 'closing it never brings the keyboard back')
    await delay(500)
    assert.equal(await depth(), 0)
    await page.locator('[data-tab=more]').tap()
    await rest(more)
    await back()
    await more.waitFor({ state: 'detached' })
    assert.ok(new URL(page.url()).pathname.endsWith('/sessions'))
    done('« More » follows the finger and closes on Back')

    await page.goto(thread)
    await field.waitFor()
    const panel = page.locator('[data-panel="workspace"]')
    await button(t('conversation.panel.open')).tap()
    await rest(panel)
    await finger.fling([60, 500], [300, 502])
    await panel.waitFor({ state: 'detached' })
    await delay(500)
    await button(t('conversation.panel.open')).tap()
    await rest(panel)
    await back()
    await panel.waitFor({ state: 'detached' })
    assert.equal(new URL(page.url()).pathname, thread)
    await button(t('conversation.panel.open')).tap()
    await rest(panel)
    // A window that grows and shrinks keeps the panel its reader has open.
    for (const size of [{ width: 1280, height: 800 }, PHONE]) {
      await page.setViewportSize(size)
      await delay(600)
      assert.equal(await panel.getAttribute('aria-hidden'), 'false', `the panel stays open at ${size.width}`)
    }
    await page.reload()
    await field.waitFor()
    await delay(800)
    assert.equal(await panel.count(), 0, 'the app starts on the conversation, not on the panel')
    // What covers the page without being a window: Back leaves it first, and the page stays.
    const opened = async (open, layer, path = thread) => {
      await open()
      await layer.waitFor()
      await delay(300)
      await back()
      await layer.waitFor({ state: 'detached' })
      assert.equal(new URL(page.url()).pathname, path)
    }
    await opened(() => button(t('toolbar.tool.find')).tap(), button(t('thread.search.close')))
    await opened(async () => {
      await page.locator('[data-session-line] [data-toolbar-more]').tap()
      await page.locator('[data-session-sheet] [data-tool="concentration"]').tap()
    }, button(t('concentration.exit')))
    // A menu takes no entry of its own: the page before it, one of the app's, is left and restored.
    const list = `/p/${project.id}/sessions`
    await page.goto(list)
    await page.locator('[data-phone-session]').first().waitFor()
    await page.evaluate(() => history.pushState(history.state, '', location.href))
    await opened(() => button(t('shell.project.actions', { name: project.name })).tap(), page.getByRole('menu'), list)
    done('the panel follows the finger, closes on Back, and is not reopened at launch')
    await context.close()
  }

  // --- Notifications on a phone -------------------------------------------------------------------
  {
    const { context, page, finger, rest, notify, sheets, button, question } = await open(PHONE)
    const toast = page.locator('[data-toaster] [data-toast]:not([data-leaving])')
    await page.goto(thread)
    await page.locator('textarea').first().waitFor()
    await delay(800)
    notify('one')
    const banner = await rest(toast)
    const header = await page.locator('.app-main header').first().boundingBox()
    assert.ok(banner.y >= header.y + header.height, `under the header, not over it: ${banner.y} / ${header.y + header.height}`)
    assert.ok(banner.height <= 90, `a banner, not a card: ${banner.height}`)
    notify('two'); notify('three')
    await toast.getByText(t('toast.others', { count: 2 }), { exact: true }).waitFor()
    assert.equal(await toast.count(), 1, 'one at a time')
    await rest(toast)
    await page.screenshot({ path: join(shots, 'toast.png') })
    const at = await rest(toast)
    await finger.fling([200, at.y + 20], [204, at.y - 40])
    await toast.getByText(t('toast.others', { count: 1 }), { exact: true }).waitFor()
    // Left alone, it folds into a line, and unfolds when touched.
    const pill = page.locator('[data-toaster] [data-toast-folded]:not([data-leaving])')
    await pill.waitFor()
    assert.ok((await rest(pill)).height <= 48)
    await pill.tap()
    await pill.waitFor({ state: 'detached' })
    await page.touchscreen.tap(220, 600)
    await pill.waitFor()
    done('notifications: one banner at a time under the header, swiped away, folding by itself')

    await page.goto('/settings/secrets')
    await button(t('secrets.create.open')).tap()
    const field = sheets.first().getByRole('textbox').first()
    await field.tap()
    await page.keyboard.type('JETON')
    notify('four')
    await rest(toast)
    await toast.getByRole('button', { name: t('common.close') }).tap()
    await toast.waitFor({ state: 'detached' })
    assert.equal(await question.count(), 0, 'putting a notification away is not leaving the sheet')
    assert.equal(await field.inputValue(), 'JETON')
    notify('five')
    await rest(toast)
    await toast.getByRole('button').first().tap()
    await question.waitFor()
    assert.equal(new URL(page.url()).pathname, '/settings/secrets', 'opening it asks before losing the form')
    await question.getByRole('button', { name: t('sheet.discard.confirm') }).tap()
    await page.waitForURL(`**/p/${project.id}/**`)
    assert.equal(await sheets.count(), 0)
    done('a notification is above every layer and outside none')
    await context.close()
  }

  // --- Larger screens -----------------------------------------------------------------------------
  {
    const size = { width: 820, height: 1180 }
    const { context, page, rest, depth, back, sheets, button } = await open(size)
    await page.goto('/settings/secrets')
    await button(t('secrets.create.open')).tap()
    const box = await rest(sheets.first())
    assert.ok(Math.abs(box.x + box.width / 2 - size.width / 2) < 2, 'a window in the middle of a tablet')
    // By its top, so that it does not move when its content grows.
    assert.ok(Math.abs(box.y - 120) < 1, `a window hangs from the same line: ${box.y}`)
    assert.equal(await depth(), 1)
    await back()
    await sheets.first().waitFor({ state: 'detached' })
    assert.equal(new URL(page.url()).pathname, '/settings/secrets')
    await context.close()
  }
  {
    const size = { width: 1280, height: 800 }
    const { context, page, rest, depth, sheets, button, notify } = await open(size, { touch: false })
    // Asked in the foot of the window itself, where a phone opens a second one.
    const question = page.getByRole('alertdialog', { name: t('sheet.discard.title') })
    await page.goto('/settings/secrets')
    await button(t('secrets.create.open')).click()
    const sheet = sheets.first()
    const box = await rest(sheet)
    assert.ok(Math.abs(box.x + box.width / 2 - size.width / 2) < 2, 'a window in the middle of the screen')
    assert.equal(await page.locator('.sg-grabber').count(), 0)
    assert.equal(await page.evaluate(() => document.activeElement.matches('input, textarea')), true, 'with a keyboard of its own, the first field is ready')
    assert.equal(await depth(), 0, 'a mouse leaves the history alone')
    await page.keyboard.type('JETON')
    await page.mouse.click(20, 400)
    await question.waitFor()
    await page.keyboard.press('Escape')
    await question.waitFor({ state: 'detached' })
    assert.equal(await sheet.getByRole('textbox').first().inputValue(), 'JETON')
    // Escape is pressed for so many other things: it asks too, and pressed again it goes on.
    await page.keyboard.press('Escape')
    await question.waitFor()
    await page.keyboard.press('Escape')
    await question.waitFor({ state: 'detached' })
    assert.equal(await sheet.getByRole('textbox').first().inputValue(), 'JETON')
    await page.keyboard.press('Escape')
    await question.getByRole('button', { name: t('sheet.discard.confirm') }).click()
    await sheet.waitFor({ state: 'detached' })
    assert.equal(await question.count(), 0)
    // Nothing typed, nothing asked.
    await button(t('secrets.create.open')).click()
    await rest(sheet)
    await page.keyboard.press('Escape')
    await sheet.waitFor({ state: 'detached' })
    assert.equal(await question.count(), 0)
    notify('six')
    const toast = await rest(page.locator('[data-toaster] [data-toast]:not([data-leaving])'))
    // What waits for the reader stands under the page's bar, clear of Send at the bottom.
    assert.ok(Math.abs(size.width - toast.x - toast.width - 16) < 1 && Math.abs(toast.y - 69) < 1, `cards keep their corner: ${JSON.stringify(toast)}`)
    await context.close()
    done('tablets and computers keep their window in the middle')
  }

  // --- Reduced motion -----------------------------------------------------------------------------
  {
    const { context, page, sheets, button, depth } = await open(PHONE, { reducedMotion: 'reduce' })
    await page.goto('/settings/secrets')
    await button(t('secrets.create.open')).tap()
    await sheets.first().waitFor()
    assert.equal(await sheets.first().evaluate((node) => node.getAnimations().filter((animation) => animation.effect.getKeyframes().some((frame) => frame.transform && frame.transform !== 'none')).length), 0, 'nothing slides')
    await sheets.first().locator('[data-sheet-close]').tap()
    await sheets.first().waitFor({ state: 'detached' })
    await delay(400)
    assert.equal(await depth(), 0)
    await context.close()
    done('nothing slides for who asked for less motion')
  }

  assert.deepEqual(errors, [])
} finally {
  await stack.stop()
}
