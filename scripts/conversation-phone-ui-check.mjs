import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { disabledAgents, startStack, t } from './checks/harness.mjs'
import { installKeyboard } from './checks/keyboard.mjs'
import { fingerOn } from './checks/touch.mjs'

/**
 * The frame of a conversation on a phone: its header, the session's line and sheet, the message
 * field at rest and while writing, Stop, and the bars that yield to reading. How the thread moves is
 * the business of thread-gestures-ui-check.mjs; what the keyboard leaves of it, of typing-ui-check.mjs.
 */
const shots = process.env.SILLAGE_SHOTS ?? '/var/tmp/sillage-conversation-phone-ui'
await mkdir(shots, { recursive: true })
const done = (message) => console.log(`OK : ${message}`)

const PHONE = { width: 440, height: 894 }
const KEYBOARD = 336
const THREAD = '[data-thread-scroller]'

const stack = await startStack({ config: disabledAgents('claude', 'codex', 'opencode', 'grok') })
try {
  const api = async (path) => (await stack.context.request.get(path)).json()
  const project = (await api('/api/projects')).find((entry) => entry.name === 'Nimbus')
  const conversations = await api(`/api/projects/${project.id}/conversations`)
  const conversation = conversations.find((entry) => entry.title === 'Add offline caching for forecasts')
  const errors = []

  const open = async (viewport, { touch = true } = {}) => {
    const context = await stack.newContext({ viewport, isMobile: touch, hasTouch: touch })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    page.on('pageerror', (error) => errors.push(error.message))
    await installKeyboard(page)
    let socket
    let cut = false
    await page.routeWebSocket('**/api/ws', (route) => { if (cut) return void route.close(); socket = route; route.connectToServer() })
    await page.route('**/api/agents/*/models*', (route) => route.fulfill({ json: {
      models: [{ value: 'test', displayName: 'Test model', description: '', hint: null, isDefault: true, efforts: [{ value: 'high', label: 'High' }], defaultEffort: 'high' }],
      modes: [], account: null, fetchedAt: Date.now(),
    } }))
    const interrupted = []
    await page.route('**/api/conversations/*/interrupt', (route) => { interrupted.push(route.request().url()); return cut ? route.abort() : route.fulfill({ json: {} }) })
    await page.goto(`/p/${project.id}/c/${conversation.id}`)
    await page.locator('[data-composer-input]').waitFor()
    await page.waitForFunction((THREAD) => { const n = document.querySelector(THREAD); return n && n.scrollHeight - n.clientHeight - n.scrollTop < 2 && !document.querySelector('.sg-conversation-width.opacity-0') }, THREAD)
    let seq = conversation.lastSeq
    const send = (event) => socket.send(JSON.stringify({ t: 'event', conversationId: conversation.id, seq: ++seq, ts: Date.now(), event }))
    return {
      context, page, interrupted, send,
      /** The network goes, or comes back: neither a socket nor Stop reaches the server. */
      network: async (up) => { cut = !up; if (!up) await socket.close() },
      status: (value) => socket.send(JSON.stringify({ t: 'status', conversationId: conversation.id, status: value, background: 0, loops: 0, warm: true, appliedConfig: null, lastNotableSeq: conversation.lastSeq, metrics: {} })),
      keyboard: async (px) => { await page.evaluate((px) => window.keyboard(px), px); await delay(350) },
      box: async (selector) => {
        const { x, y, width, height } = await page.locator(selector).first().boundingBox()
        return { left: Math.round(x), top: Math.round(y), right: Math.round(x + width), bottom: Math.round(y + height), width: Math.round(width), height: Math.round(height) }
      },
      shot: (name) => page.screenshot({ path: join(shots, `${name}.png`) }),
    }
  }

  // Every button waits in « More » on the large screen: its menu then names all that exist here.
  const pinned = (keys) => stack.context.request.patch('/api/me/settings', { data: { conversationToolbar: keys.map((key) => ({ key, on: true })) } })
  await pinned([])
  const wide = await open({ width: 1440, height: 900 }, { touch: false })
  assert.equal(await wide.page.locator('[data-session-line], [data-thread-dock]').count(), 0, 'A large screen keeps its own bars')
  await wide.page.locator('[data-conversation-toolbar] [data-toolbar-more]').click()
  await wide.page.getByRole('menu').locator('[data-more-entry]').first().waitFor()
  const offered = await wide.page.getByRole('menu').locator('[data-more-entry]').evaluateAll((rows) => rows.map((row) => row.dataset.moreEntry))
  assert.ok(offered.length >= 10, `The large screen offers ${offered}`)
  await wide.context.close()
  await pinned(['find', 'side-question'])

  const s = await open(PHONE)
  const { page, box, keyboard, status, send, network, interrupted } = s
  const field = page.locator('[data-composer-input]')
  const sheet = page.locator('[data-session-sheet]:not([data-leaving])')
  const stop = page.locator('[data-composer-stop]')
  const end = () => { send({ type: 'turn.completed', stopReason: 'success', outcome: 'completed', costUsd: 0, inputTokens: 1, outputTokens: 1 }); status('idle') }
  // The demo leaves it in the middle of a turn.
  await stop.waitFor()
  await delay(500)
  end()
  await stop.waitFor({ state: 'detached' })

  // --- Header ----------------------------------------------------------------------------------------
  const header = page.locator('[data-screen] header')
  assert.equal(await header.count(), 1)
  assert.match(await header.innerText(), /Add offline caching for forecasts\s+Nimbus/)
  assert.ok((await header.innerText()).includes('#2'), 'Its card is named under the title')
  const finger = await fingerOn(page)
  await finger.hold(header.getByText(conversation.title, { exact: true }))
  const menu = page.getByRole('dialog').or(page.getByRole('menu')).filter({ has: page.getByText(t('shell.conversation.favorite'), { exact: true }) })
  await menu.waitFor()
  // Not Back: without a touch before it, the layer has no entry in the history to give back.
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  done('en-tête : titre, projet, carte ; un appui long ouvre le menu de la session')

  // --- The column of the thread --------------------------------------------------------------------------
  const column = await page.locator('.sg-conversation-content').first().evaluate((node) => {
    const { paddingLeft, paddingRight } = getComputedStyle(node)
    return [paddingLeft, paddingRight]
  })
  assert.deepEqual(column, ['16px', '16px'], 'The thread keeps 16 px on each side')
  const prose = await page.locator('.sg-reading').first().evaluate((node) => {
    const { fontSize, lineHeight } = getComputedStyle(node)
    return `${fontSize}/${lineHeight}`
  })
  assert.equal(prose, '16px/24px')
  done('fil : 16 px de marge, texte de 16 sur 24')

  // --- The session's line and its sheet ----------------------------------------------------------------
  const line = page.locator('[data-session-line]')
  assert.ok((await line.innerText()).includes('feat/offline-cache'), 'The branch is always there')
  assert.equal(await line.locator('.session-line-place svg').count() > 0, true, 'With the state of its worktree')
  assert.deepEqual(await line.locator('[data-tool]').evaluateAll((nodes) => nodes.map((node) => node.dataset.tool)), ['find', 'side-question'])
  const pill = await box('.sg-composer-frame')
  for (const target of await line.locator('button').all()) {
    // What a finger meets, drawn or not: the target of each button is taller than its picture.
    const reach = await target.evaluate((node) => {
      const { left, width, top, height } = node.getBoundingClientRect()
      const x = left + width / 2
      const meets = (y) => node.contains(document.elementFromPoint(x, y))
      let [first, last] = [top + height / 2, top + height / 2]
      while (meets(first - 1)) first--
      while (meets(last + 1)) last++
      return { first, last }
    })
    assert.ok(reach.last - reach.first >= 42, `A target of 44 px, not ${reach.last - reach.first}`)
    assert.ok(reach.last <= pill.top, `Nothing of it over the field: ${reach.last}, the field from ${pill.top}`)
  }
  await line.locator('.session-line-state').tap()
  await sheet.waitFor()
  const inSheet = await sheet.locator('[data-tool]').evaluateAll((nodes) => nodes.map((node) => node.dataset.tool))
  assert.deepEqual(offered.filter((key) => !inSheet.includes(key)), [], 'Every tool of the large screen is in the sheet')
  for (const part of ['place', 'model', 'mcp', 'skills', 'status', 'rename']) assert.equal(await sheet.locator(`[data-session-${part}]`).count(), 1, `The sheet has « ${part} »`)
  await s.shot('sheet')
  await sheet.locator('[data-session-model]').tap()
  const over = page.getByRole('dialog').last()
  await over.getByText('Test model').first().waitFor()
  await page.goBack()
  await sheet.waitFor()
  // What the status bar says under the field of a larger screen, and its settings.
  await sheet.locator('[data-session-status]').tap()
  // Not the picture that a sheet leaves behind as it closes (lib/overlay-exit.ts).
  const figures = page.locator('[data-session-status-sheet]:not([data-leaving])')
  await figures.locator('li').first().waitFor()
  await figures.getByRole('button', { name: t('session.sheet.customize'), exact: true }).tap()
  const settings = page.getByRole('dialog', { name: t('statusBar.settings.title'), exact: true })
  await settings.getByRole('switch').first().waitFor()
  await page.goBack()
  await figures.locator('li').first().waitFor()
  await page.goBack()
  await figures.waitFor({ state: 'detached' })
  await sheet.locator('[data-session-rename]').tap()
  const renaming = page.getByRole('dialog').filter({ has: page.locator('input') })
  await renaming.locator('input').fill('Cache hors ligne')
  await renaming.getByRole('button', { name: t('common.save'), exact: true }).tap()
  await header.getByText('Cache hors ligne', { exact: true }).waitFor()
  await renaming.waitFor({ state: 'hidden' })
  done(`ligne et feuille Session : ${offered.length} outils retrouvés, renommage`)

  // --- The field: a pill at rest, a block while writing -------------------------------------------------
  await delay(400)
  const rest = await box('.sg-composer-frame')
  assert.ok(rest.height >= 46 && rest.height <= 50, `A pill of 48 px at rest: ${rest.height}`)
  assert.equal(await page.locator('.sg-composer-frame button[type=submit]:visible').count(), 0, 'Nothing to send, nothing that sends')
  await field.tap()
  assert.equal(await page.evaluate(() => document.activeElement.hasAttribute('data-composer-input')), true, 'The first tap is not lost')
  await keyboard(KEYBOARD)
  const writing = await box('.sg-composer-frame')
  assert.ok(writing.height > 80, `A block while writing: ${writing.height}`)
  assert.ok(writing.bottom <= PHONE.height - KEYBOARD, 'Above the keyboard')
  assert.equal(await line.isVisible() && (await box('[data-session-line]')).height > 4, false, 'The line leaves its room to the thread')
  await s.shot('writing')
  await field.fill('Une idée')
  await page.locator('.composer-send').waitFor()
  // Its text stays in view when the keyboard goes, and the block with it.
  await field.evaluate((node) => node.blur())
  await keyboard(0)
  assert.ok((await box('.sg-composer-frame')).height > 80, 'A message begun keeps its block')
  await field.fill('')
  await field.evaluate((node) => node.blur())
  await delay(400)
  assert.equal((await box('.sg-composer-frame')).height, rest.height)
  done('champ : capsule au repos, bloc pendant l’écriture, premier appui gardé')

  // --- A turn runs: said once in the line, Stop alone, then beside the two ways of sending ----------------
  status('running')
  send({ type: 'turn.started' })
  await stop.waitFor()
  // With the time it has taken.
  await line.locator('[data-signals="running"]').filter({ hasText: /^\d+:\d\d$/ }).waitFor()
  assert.equal(await page.locator('[data-signals="running"]:visible').count(), 1, 'One place says that it runs')
  assert.equal(await page.locator('.sg-composer-frame button[type=submit]:visible').count(), 0)
  await field.tap()
  await keyboard(KEYBOARD)
  await delay(300)
  const before = await box('[data-composer-stop]')
  assert.equal(await page.locator('.composer-queue:visible, .composer-steer:visible').count(), 0, 'Without a text, nothing to send now or later')
  await field.pressSequentially('E')
  await page.locator('.composer-queue:visible').waitFor()
  assert.equal(await page.locator('.composer-steer:visible').count(), 1)
  assert.deepEqual(await box('[data-composer-stop]'), before, 'Stop does not move when the first letter arrives')
  await s.shot('running')
  await stop.tap()
  await delay(200)
  assert.equal(interrupted.length, 1)
  assert.equal(await stop.getAttribute('aria-busy'), 'true', 'A turn that takes its time to end does not leave Stop looking unheard')
  assert.equal(await page.evaluate(() => document.activeElement.hasAttribute('data-composer-input')), true, 'The keyboard stays')

  // The turn ends under a finger on its way to Stop: Voice has taken its place, and must not get the press.
  await field.fill('')
  await field.evaluate((node) => node.blur())
  await keyboard(0)
  await delay(400)
  const slot = await box('[data-composer-stop]')
  // A message in the queue takes over at once: the next turn is not the one that was stopped.
  send({ type: 'turn.completed', stopReason: 'interrupted', outcome: 'interrupted', costUsd: 0, inputTokens: 1, outputTokens: 1 })
  await delay(20)
  send({ type: 'turn.started' })
  await page.locator('[data-composer-stop][aria-busy="false"]').waitFor({ timeout: 3000 })
  end()
  await stop.waitFor({ state: 'detached' })
  await page.touchscreen.tap((slot.left + slot.right) / 2, (slot.top + slot.bottom) / 2)
  await delay(300)
  assert.equal(await page.getByRole('dialog').count(), 0, 'A press aimed at Stop opens nothing')
  done('tour en cours : annoncé une fois, Stop fixe, envois seulement avec un texte')

  // --- Stop that reaches nobody ------------------------------------------------------------------------------
  status('running')
  send({ type: 'turn.started' })
  await stop.waitFor()
  // A button that just took another's place lets a first press go.
  await delay(700)
  await network(false)
  await stop.tap()
  // The connection has 2.5 s to come back before anything is said; a press that failed does not wait for them.
  await line.locator('[data-signals="offline"]').waitFor({ timeout: 1500 })
  assert.equal(await stop.getAttribute('aria-busy'), 'false', 'Stop can be pressed again')
  await network(true)
  await line.locator('[data-signals="offline"]').waitFor({ state: 'detached' })
  if (await stop.count()) end()
  await stop.waitFor({ state: 'detached' })
  done('Stop hors ligne : la coupure est dite tout de suite')

  // --- The bars yield to reading ----------------------------------------------------------------------------
  const reading = () => page.evaluate(() => document.querySelector('[data-screen][data-reading]') !== null)
  const geometry = () => page.evaluate((THREAD) => { const n = document.querySelector(THREAD); const { top, height } = n.getBoundingClientRect(); return { top, height, text: n.scrollHeight, padding: getComputedStyle(n).padding } }, THREAD)
  const position = () => page.evaluate((THREAD) => document.querySelector(THREAD).scrollTop, THREAD)
  const drag = async (from, to) => { await finger.down([220, from]); await finger.move([220, to], { ms: 260 }); await delay(120); await finger.up(); await delay(450) }
  const whole = await geometry()
  await drag(300, 700)
  await drag(300, 700)
  assert.equal(await reading(), false, 'Going up brings nothing out of the way')
  const top = await position()
  await drag(560, 440)
  assert.equal(await reading(), true, 'Reading on, the bars leave')
  assert.deepEqual(await geometry(), whole, 'The thread keeps its size and its margins')
  assert.ok(Math.abs(await position() - top - 120) < 25, `The text followed the finger alone: ${await position() - top} px`)
  await s.shot('reading')
  assert.equal(await line.getByRole('button').first().evaluate((node) => node.checkVisibility({ visibilityProperty: true })), true, 'A screen reader still finds what they hold')
  await drag(400, 440)
  assert.equal(await reading(), false, 'The finger turns back: they return')
  await drag(560, 440)
  assert.equal(await reading(), true)
  await field.focus()
  await delay(300)
  assert.equal(await reading(), false, 'Writing brings them back')
  await field.evaluate((node) => node.blur())
  await delay(200)
  await page.evaluate((THREAD) => { document.querySelector(THREAD).scrollTop += 60 }, THREAD)
  await delay(300)
  assert.equal(await reading(), false, 'What moves by itself does not hide them')
  await drag(560, 480)
  assert.equal(await reading(), true)
  await page.getByRole('button', { name: t('conversation.scroll.bottom'), exact: true }).last().tap()
  await delay(1000)
  assert.equal(await reading(), false, 'They are there at the end')
  done('lecture : les barres s’effacent au doigt, le fil ne bouge pas, elles reviennent')

  assert.deepEqual(errors, [])
} finally {
  await stack.stop()
}
