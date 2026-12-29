import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { disabledAgents, startStack, t } from './checks/harness.mjs'
import { fingerOn } from './checks/touch.mjs'

/*
 * Going about on a phone: a bar under the root of each space, one page over it at most, and a way
 * back that always leads to the list. The lists of projects, sessions and discussions, what a held
 * row offers, « More », the addresses only a phone shows, and what the same addresses do beside a
 * rail. Only the CLI is simulated.
 */
const agent = join(import.meta.dirname, '../apps/server/test/fixtures/claude-memory-agent.mjs')
const shots = process.env.SILLAGE_UI_SHOTS
const claudeHome = await mkdtemp(join(tmpdir(), 'sillage-check-claude-'))
const stack = await startStack({
  // This journey reloads the document on several tablet routes. Serve one bundle to bound Chromium's temporary files.
  web: 'build',
  env: { CLAUDE_CONFIG_DIR: claudeHome },
  config: (dir) => {
    const binary = join(dir, 'claude')
    writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${agent}" "$@"\n`, { mode: 0o755 })
    return disabledAgents('codex', 'opencode', 'grok', 'copilot', 'antigravity') + `[agents.claude]\nbinary = ${JSON.stringify(binary)}\n`
  },
})
const phone = { viewport: { width: 440, height: 894 }, hasTouch: true, isMobile: true }
const errors = []
const api = async (method, path, data) => {
  const response = await stack.context.request.fetch(path, { method, data })
  assert.ok(response.ok(), `${method} ${path} ${response.status()} ${(await response.text()).slice(0, 400)}`)
  return response.status() === 204 ? null : response.json()
}
const until = async (what, check, timeoutMs = 30_000) => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await delay(100)
  }
}
const place = (page) => page.evaluate(() => ({ path: location.pathname, index: history.state?.idx ?? 0 }))
const at = async (page, path, index, what) => {
  await until(`${what}: ${path}`, async () => (await place(page)).path === path)
  assert.deepEqual(await place(page), { path, index }, what)
}
const settled = () => delay(450)

try {
  await api('PATCH', '/api/me/settings', { whatsNew: { lastSeenVersion: null, showAfterUpdate: false }, onboarding: { completedAt: Date.now() } })
  const projects = await api('GET', '/api/projects')
  const project = projects.find((entry) => entry.name === 'Nimbus') ?? projects[0]
  const neighbour = projects.find((entry) => entry.id !== project.id)
  const conversations = await api('GET', '/api/conversations')
  const resting = conversations.filter((entry) => entry.projectId === project.id && entry.archivedAt === null && entry.status === 'idle' && !entry.topicId && !entry.scheduleId && !entry.benchmarkId)
  assert.ok(resting.length >= 2, 'The demo has sessions at rest outside any topic')
  const [first, second] = resting
  const sessions = `/p/${project.id}/sessions`
  const thread = (entry) => `/p/${project.id}/c/${entry.id}`

  const context = await stack.newContext(phone)
  // Counts the pages that slid, without waiting for how fast this machine draws them.
  await context.addInitScript(() => {
    window.__slides = []
    const start = document.startViewTransition?.bind(document)
    if (start) document.startViewTransition = (commit) => {
      const transition = start(commit)
      queueMicrotask(() => window.__slides.push(document.documentElement.dataset.pageMotion))
      return transition
    }
  })
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  page.on('pageerror', (error) => errors.push(error.message))
  const finger = await fingerOn(page)
  const shot = async (name) => { if (shots) await page.screenshot({ path: join(shots, `phone-nav-${name}.png`) }) }
  const row = (entry) => page.locator(`[data-phone-session="${entry.id}"]`)
  const bar = page.locator('[data-bottom-bar-root]')
  const tab = (name) => page.locator(`[data-tab="${name}"]`)
  const back = page.locator('[data-back]')
  const item = (name) => page.getByRole('menuitem', { name, exact: true })
  const menu = page.locator('[role=menu]')
  const slides = () => page.evaluate(() => window.__slides.splice(0))
  /** What a held item offers, still open. */
  const held = async (locator) => {
    // While pages slide, the screen is a picture of them, which a finger does not press.
    await page.waitForFunction(() => !document.documentElement.dataset.pageMotion)
    await delay(100)
    await finger.hold(locator)
    await menu.first().waitFor()
    await delay(250)
  }

  // The app opens on the sessions of a project, with the bar and without a way back.
  await page.goto('/')
  await page.waitForURL('**/p/*/sessions')
  await page.locator('[data-phone-session]').first().waitFor()
  await page.goto(sessions)
  await row(first).waitFor()
  await bar.waitFor()
  assert.equal(await back.count(), 0, 'A root has nowhere to go back to')
  assert.equal(await tab('projects').getAttribute('aria-current'), 'page')
  for (const name of ['projects', 'activity', 'notifications', 'more']) {
    const box = await tab(name).boundingBox()
    assert.ok(box.width >= 44 && box.height >= 44, `${name} fits a finger: ${JSON.stringify(box)}`)
    assert.ok(await tab(name).getAttribute('aria-label'), `${name} says its name`)
  }
  await shot('root')

  // A row opens over the list and slides; the chevron goes back to it, the row marked.
  await slides()
  await row(first).tap()
  await at(page, thread(first), 1, 'a session over its list')
  assert.deepEqual(await slides(), ['push'])
  await bar.waitFor({ state: 'detached' })
  await settled()
  await back.tap()
  await at(page, sessions, 0, 'the chevron')
  assert.deepEqual(await slides(), ['pop'])
  assert.equal(await row(first).locator('a').getAttribute('data-current'), 'true', 'The row one comes back from is marked')
  // The browser's own Back moves pages its own way, or not at all, but never twice.
  await row(second).tap()
  await at(page, thread(second), 1, 'another session')
  await settled()
  await page.goBack()
  await at(page, sessions, 0, 'Back')

  // A finger faster than the slide: its tap ends the movement and lands on the page underneath.
  const still = async () => { await settled(); await page.waitForFunction(() => !document.documentElement.dataset.pageMotion) }
  await still()
  await row(second).tap()
  await still()
  const chevron = await back.boundingBox()
  await back.tap()
  await at(page, sessions, 0, 'the list, before the quick taps')
  await still()
  const [firstRow, secondRow] = [await row(first).boundingBox(), await row(second).boundingBox()]
  const press = (box) => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
  const slow = await page.addStyleTag({ content: '::view-transition-old(root), ::view-transition-new(root) { animation-duration: 20s !important }' })
  // Pages that take more than a moment to draw come without the movement. Here they slide however
  // slow the machine is: a finger alone ends it.
  await page.evaluate(() => {
    const skip = ViewTransition.prototype.skipTransition
    ViewTransition.prototype.skipTransition = function () { if (window.event?.type === 'pointerdown') skip.call(this) }
    window.restoreSkip = () => { ViewTransition.prototype.skipTransition = skip }
  })
  const sliding = () => page.waitForFunction(() => document.getAnimations().some((animation) => animation.effect?.pseudoElement === '::view-transition-new(root)' && animation.playState === 'running'))
  await press(secondRow)
  await sliding()
  await press(chevron)
  await at(page, sessions, 0, 'the chevron, tapped while its page came in')
  await sliding()
  await press(firstRow)
  await at(page, thread(first), 1, 'a row, tapped while the list came back')
  await page.evaluate(() => window.restoreSkip())
  await slow.evaluate((style) => style.remove())
  await still()
  await back.tap()
  await at(page, sessions, 0, 'the list, after the quick taps')
  // Tapped twice in a row, before anything has moved: one page further, and one page back.
  await still()
  const twice = async (box) => { await press(box); await press(box) }
  await twice(secondRow)
  await at(page, thread(second), 1, 'a row tapped twice')
  await still()
  await twice(chevron)
  await at(page, sessions, 0, 'the chevron tapped twice')
  await still()
  await at(page, sessions, 0, 'the list, a moment after')

  // Reloaded, a page keeps its place; opened from outside, it has its list under it.
  await row(first).tap()
  await at(page, thread(first), 1, 'the session again')
  await page.reload()
  await back.waitFor()
  await at(page, thread(first), 1, 'reloaded')
  const cold = await context.newPage()
  await cold.goto(thread(second))
  await cold.locator('[data-back]').waitFor()
  await at(cold, thread(second), 1, 'a cold start on a session')
  await cold.goBack()
  await at(cold, sessions, 0, 'the list laid under it')
  await cold.close()
  await back.tap()
  await at(page, sessions, 0, 'the list')

  // The list keeps its scroll while a session is read.
  await page.setViewportSize({ width: 440, height: 560 })
  const list = page.locator('[data-project-sessions] .scroll-y').first()
  await list.evaluate((node) => { node.scrollTop = 160 })
  const scrolled = await list.evaluate((node) => node.scrollTop)
  assert.ok(scrolled > 100, `The list scrolls: ${scrolled}`)
  await row(second).evaluate((node) => node.querySelector('a').click())
  await at(page, thread(second), 1, 'a session from the middle of the list')
  await back.tap()
  await at(page, sessions, 0, 'back in the middle of it')
  await until('the scroll of the list', async () => Math.abs(await list.evaluate((node) => node.scrollTop) - scrolled) < 4)
  // Its own tab again: up to the top.
  await tab('projects').tap()
  await until('the top of the list', () => list.evaluate((node) => node.scrollTop < 2))
  await page.setViewportSize(phone.viewport)

  // From one root to another: the same place in the history, and nothing slides.
  await slides()
  for (const [name, path] of [['activity', '/wall'], ['notifications', '/notifications'], ['projects', sessions]]) {
    await tab(name).tap()
    await at(page, path, 0, `the tab ${name}`)
    assert.equal(await tab(name).getAttribute('aria-current'), 'page')
  }
  assert.deepEqual(await slides(), [])

  // Another project takes the place of the one on screen.
  await page.locator(`[data-project-mark="${neighbour.id}"]`).tap()
  await at(page, `/p/${neighbour.id}/sessions`, 0, 'the other project')
  await page.locator(`[data-project-sessions="${neighbour.id}"]`).waitFor()
  await page.locator(`[data-project-mark="${project.id}"]`).tap()
  await at(page, sessions, 0, 'the first project again')
  await page.locator(`[data-project-sessions="${project.id}"]`).waitFor()

  // A project's own pages stand over its list, and Back leads there.
  for (const [name, path] of [['board', `/p/${project.id}/board`], ['files', `/p/${project.id}/files`], ['memory', `/p/${project.id}`]]) {
    await page.locator(`[data-project-view="${name}"]`).evaluate((node) => { node.scrollIntoView({ inline: 'center' }); node.click() })
    await at(page, path, 1, `the project's ${name}`)
    await back.first().waitFor()
    await back.first().tap()
    await at(page, sessions, 0, `back from ${name}`)
  }

  // The round button starts a session here, and says what else it starts once held.
  await held(page.locator('[data-new-conversation]'))
  assert.deepEqual(await page.getByRole('menuitem').allInnerTexts(), [t('draft.title'), t('discussions.new'), t('projects.create.title')])
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  await page.locator('[data-new-conversation]').tap()
  await at(page, `/p/${project.id}/c/new`, 1, 'a new session')
  await settled()
  await back.first().tap()
  await at(page, sessions, 0, 'back from the draft')

  // Held, a row says what can be done with it, and has the focus again once its menu is gone.
  await held(row(first))
  await shot('held')
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  await at(page, sessions, 0, 'still on the list')
  await until('the focus on the row', () => row(first).evaluate((node) => node.contains(document.activeElement)))
  // A tap beside a menu closes it, and opens nothing under the finger.
  await held(row(first))
  const beside = await page.evaluate(() => {
    const [menu, bar] = ['[role=menu]', '[data-bottom-bar-root]'].map((name) => document.querySelector(name).getBoundingClientRect())
    const rows = [...document.querySelectorAll('[data-phone-session]')].map((node) => node.getBoundingClientRect())
    const clear = rows.find((box) => box.top > 100 && box.bottom < bar.top && (box.bottom < menu.top || box.top > menu.bottom))
    return [clear.left + 60, clear.top + clear.height / 2]
  })
  await page.touchscreen.tap(...beside)
  await menu.waitFor({ state: 'detached' })
  await delay(300)
  await at(page, sessions, 0, 'a tap beside a menu')

  // Renamed in place, with the field ready to type in.
  await held(row(first))
  await item(t('shell.rename')).tap()
  await until('the field of the name', () => page.evaluate(() => document.activeElement?.matches('.phone-rename') ?? false))
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Icônes neuves')
  await page.keyboard.press('Enter')
  await row(first).getByText('Icônes neuves').waitFor()

  // Held then carried, a row goes to another topic, drawn under the finger all the way.
  const topic = page.locator('section[data-topic]:not([data-topic=""])').last()
  const topicId = await topic.getAttribute('data-topic')
  await finger.down(row(first))
  await delay(700)
  const target = await topic.locator('[data-phone-session]').last().boundingBox()
  await finger.move([target.x + 120, target.y + target.height / 2 + 4], { ms: 500 })
  const carried = await page.locator('.phone-carried').boundingBox()
  assert.ok(Math.abs(carried.y + carried.height / 2 - (target.y + target.height / 2 + 4)) < 24, `The row follows the finger: ${JSON.stringify(carried)}`)
  await shot('carried')
  await finger.up()
  await until('the row in its new topic', async () => await topic.locator(`[data-phone-session="${first.id}"]`).count() === 1)
  await until('the topic, kept', async () => (await api('GET', '/api/conversations')).find((entry) => entry.id === first.id).topicId === topicId)
  assert.equal(await menu.count(), 0, 'Carried away, the row leaves its menu')
  await at(page, sessions, 0, 'and opens nothing')

  // A topic folds, and stays folded.
  const heading = topic.locator('.phone-topic').first()
  await heading.tap()
  await until('the folded topic', async () => await topic.locator('[data-phone-session]').count() === 0)
  await until('the fold, kept', async () => (await api('GET', '/api/me/settings')).collapsedTopics.includes(topicId))
  await page.reload()
  await heading.waitFor()
  // The device may show the settings of a moment ago first.
  await until('the topic still folded', async () => await heading.getAttribute('aria-expanded') === 'false')
  await heading.tap()
  await topic.locator('[data-phone-session]').first().waitFor()

  // The filter, asked for from the menu, is typed in at once.
  const actions = page.getByRole('button', { name: t('shell.project.actions', { name: project.name }), exact: true })
  await actions.tap()
  await item(t('shell.sessions.filter')).tap()
  const field = page.locator('.bar-search input')
  await until('the filter, ready to type in', () => field.evaluate((node) => node === document.activeElement))
  await delay(400)
  assert.ok(await field.evaluate((node) => node === document.activeElement), 'and still once the menu is gone')
  await page.keyboard.type('Icônes')
  await until('the filtered list', async () => await page.locator('[data-phone-session]').count() === 1)
  await shot('filter')
  await page.locator('.bar-search').getByRole('button', { name: t('common.close'), exact: true }).tap()
  await until('the whole list', async () => await page.locator('[data-phone-session]').count() > 2)

  // « More » holds what the bar leaves out, and lets one choose what it holds.
  await tab('more').tap()
  const more = page.locator('[data-more-sheet]')
  await more.locator('[data-more-entry=settings]').waitFor()
  await settled()
  await shot('more')
  await page.goBack()
  await more.waitFor({ state: 'detached' })
  await at(page, sessions, 0, 'Back closes the sheet')
  await until('the focus on « More »', () => tab('more').evaluate((node) => node === document.activeElement))
  await tab('more').tap()
  await more.locator('[data-more-entry=settings]').tap()
  await at(page, '/settings', 0, 'the settings, a root of their own')
  assert.equal(await tab('more').getAttribute('aria-current'), 'page', 'The bar says where one is')
  await tab('projects').tap()
  await at(page, sessions, 0, 'the projects again')
  await tab('more').tap()
  await more.getByRole('button', { name: t('phoneNav.edit'), exact: true }).tap()
  const pinned = await page.locator('[data-bottom-bar-root] [data-tab]').evaluateAll((nodes) => nodes.map((node) => node.dataset.tab))
  const extra = pinned.find((name) => !['projects', 'activity', 'notifications', 'more'].includes(name))
  assert.ok(extra, `Something pinned stands in the bar: ${pinned}`)
  await settled()
  await shot('edit')
  await page.goBack()
  await settled()
  await page.goBack()
  await more.waitFor({ state: 'detached' })

  // The bar leaves while one types, and lists end above it otherwise.
  assert.ok(await page.evaluate(() => {
    const bar = document.querySelector('[data-bottom-bar-root] nav').getBoundingClientRect()
    const list = document.querySelector('[data-project-sessions] .scroll-y')
    list.scrollTop = list.scrollHeight
    const last = [...document.querySelectorAll('[data-project-sessions] :is([data-phone-session], [data-phone-archives])')].at(-1).getBoundingClientRect()
    return last.bottom <= bar.top + 1
  }), 'The last row comes above the bar')

  // What a session does shows in its row, and what it asks in the bar.
  const start = (title, text) => api('POST', `/api/projects/${project.id}/conversations`, {
    agent: 'claude', config: { agent: 'claude', model: 'claude-opus-5-5', effort: 'high', permissionMode: 'manual' }, title,
    firstMessage: { clientMessageId: randomUUID(), text },
  })
  const waiting = async () => Number(await tab('activity').locator('.phone-tab-count').textContent().catch(() => '0'))
  const before = await waiting()
  const asking = await start('Un dossier à créer', 'ASK-PERMISSION')
  await row(asking).getByText(t('sessionDoing.asks.command')).waitFor()
  await until('one more in the bar', async () => await waiting() === before + 1)
  const banner = page.locator('[data-toaster] [data-toast]').filter({ hasText: 'Un dossier à créer' })
  await banner.waitFor()
  await settled()
  await shot('asking')
  // Opened by its row, its banner has nothing left to say.
  await row(asking).evaluate((node) => node.querySelector('a').click())
  await at(page, thread(asking), 1, 'the session that asks')
  await banner.waitFor({ state: 'detached' })
  assert.ok(!(await back.first().getAttribute('aria-label')).includes(t('shell.overview.awaitingCount', { count: before + 1 })), 'The chevron counts what waits elsewhere')
  await back.first().tap()
  await at(page, sessions, 0, 'the list')

  // Without motion, the same places and nothing that slides.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await slides()
  await row(second).evaluate((node) => { node.scrollIntoView({ block: 'center' }); node.querySelector('a').click() })
  await at(page, thread(second), 1, 'a session')
  await back.first().tap()
  await at(page, sessions, 0, 'its list')
  assert.deepEqual(await slides(), [])

  // Beside a rail these addresses show the page they stand for, and nothing of the phone.
  const wide = await stack.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true })
  const tablet = await wide.newPage()
  tablet.on('pageerror', (error) => errors.push(error.message))
  for (const path of [sessions, `/p/${project.id}/files`, '/projects', '/discussions']) {
    await tablet.goto(path)
    await until(`${path} sent on`, async () => (await place(tablet)).path !== path)
    await tablet.locator('.nav-rail-projects-list').first().waitFor()
    assert.equal(await tablet.locator('[data-bottom-bar-root]').count(), 0)
  }
  // A window made narrow, then wide again, keeps the page.
  await tablet.goto(thread(second))
  await tablet.locator('[data-thread-scroller]').waitFor()
  await tablet.setViewportSize({ width: 440, height: 820 })
  await tablet.locator('[data-back]').tap()
  await until('the list', async () => (await place(tablet)).path === sessions)
  await tablet.setViewportSize({ width: 1180, height: 820 })
  await until('a page beside the rail', async () => (await place(tablet)).path !== sessions)

  assert.deepEqual(errors, [])
  console.log('phone navigation: ok')
} finally {
  await stack.stop()
  await rm(claudeHome, { recursive: true, force: true })
}
