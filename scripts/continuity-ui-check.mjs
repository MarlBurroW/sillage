import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { disabledAgents, startStack, t } from './checks/harness.mjs'

/*
 * Nothing lost, nothing awaited, on a phone: the app opens on what it knew while the server is out
 * of reach, a message shows as soon as it is sent, a thread read before comes back at once, and
 * menus, notifications, drafts and lists are found as they were left. Only the CLI is simulated.
 */
const agent = join(import.meta.dirname, '../apps/server/test/fixtures/claude-memory-agent.mjs')
const shots = process.env.SILLAGE_UI_SHOTS
const claudeHome = await mkdtemp(join(tmpdir(), 'sillage-check-claude-'))
const stack = await startStack({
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

/** A device whose link to the server the check controls: `up`, `refused`, or `silent` as a tailnet that is down. */
async function openClient(options = phone) {
  const context = await stack.newContext(options)
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  page.on('pageerror', (error) => errors.push(error.message))
  const link = { state: 'up', sockets: [], requests: [] }
  const calls = new RegExp(`^${stack.base.replaceAll('.', '\\.')}/api/`)
  await page.route(calls, async (route) => {
    link.requests.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`)
    if (link.state === 'refused') return route.abort('connectionrefused')
    if (link.state === 'silent') return
    if (link.hold?.test(route.request().url())) await link.released
    if (link.answer?.test(route.request().url()) && route.request().method() === 'POST') return route.fulfill(link.answers)
    await route.continue().catch(() => {})
  })
  await page.routeWebSocket(/\/api\/ws/, (socket) => {
    if (link.state !== 'up') return void socket.close()
    socket.connectToServer()
    link.sockets.push(socket)
  })
  /** Holds the answers to these addresses until the returned function is called. */
  link.holding = (pattern) => {
    let release
    link.released = new Promise((resolve) => { release = resolve })
    link.hold = pattern
    return () => { link.hold = undefined; release() }
  }
  return { context, page, link }
}
const shot = async (page, name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }) }
const place = (page) => page.evaluate(() => ({ path: location.pathname, index: history.state?.idx ?? 0, entries: history.length }))
/** Back from a conversation to the list it is part of, where it was opened from. */
const list = async (page) => {
  await page.locator('[data-back]').first().tap()
  await page.locator('[data-phone-session]').first().waitFor()
  await delay(450)
}
/** Where the reader sees that the server is out of reach: beside the field, or in the bar while they type. */
const offline = (page) => page.locator('.app-main').getByText(t('signal.offline')).filter({ visible: true })
const choose = (page, id) => page.locator(`[data-phone-session="${id}"] a`).evaluate((row) => { row.scrollIntoView({ block: 'center' }); row.click() })
const send = async (page, text) => {
  await page.locator('.app-main textarea').last().fill(text)
  await page.getByRole('button', { name: t('composer.send.aria'), exact: true }).last().tap()
}

try {
  await api('PATCH', '/api/me/settings', { whatsNew: { lastSeenVersion: null, showAfterUpdate: false }, onboarding: { completedAt: Date.now() } })
  const projects = await api('GET', '/api/projects')
  const [project, neighbour] = projects
  const start = (title, text) => api('POST', `/api/projects/${project.id}/conversations`, {
    agent: 'claude', config: { agent: 'claude', model: 'claude-opus-5-5', effort: 'high', permissionMode: 'manual' }, title,
    firstMessage: { clientMessageId: randomUUID(), text },
  })
  const answers = async (id) => (JSON.stringify(await api('GET', `/api/conversations/${id}/events`)).match(/"text":"Still here \d+"/g) ?? []).length
  const [menu, payment] = await Promise.all([start('Refonte du menu', 'Range le menu'), start('Tests du paiement', 'Teste le paiement')])
  await Promise.all([menu, payment].map(({ id }) => until('the first answer', async () => await answers(id) >= 1)))
  const menuPath = `/p/${project.id}/c/${menu.id}`
  const paymentPath = `/p/${project.id}/c/${payment.id}`

  // The desktop list knows a session has finished before it is opened again.
  // Hold just its journal, never the list or the live status announcing the answer.
  {
    const { context, page, link } = await openClient({ viewport: { width: 1440, height: 940 } })
    const thread = page.locator('[data-thread-scroller]')
    const pick = (path) => page.locator(`a[href="${path}"]`).first().click()
    const journal = new RegExp(`/api/conversations/${payment.id}/(?:thread|events)\\?`)
    const ask = (text) => api('POST', `/api/conversations/${payment.id}/messages`, { clientMessageId: randomUUID(), text })
    await page.goto(paymentPath)
    await thread.getByText(/Still here/).last().waitFor()
    await pick(menuPath)
    await thread.getByText('Range le menu').waitFor()
    link.requests.length = 0
    const finish = link.holding(journal)
    await ask('Reprends le paiement')
    await until('the list fetching the missed answer', () => link.requests.some((url) => url.endsWith(`/${payment.id}/thread`)))
    const row = (await api('GET', '/api/conversations')).find((entry) => entry.id === payment.id)
    assert.ok(row.lastReadSeq < row.lastNotableSeq, 'Preparing the return must not mark the answer read')
    await pick(paymentPath)
    await page.locator('.sg-thread-loading').waitFor()
    assert.equal(await thread.getByText('Teste le paiement').count(), 0, 'No stale answer during the catch-up')
    assert.equal(link.requests.filter((url) => url.endsWith(`/${payment.id}/events`)).length, 0, 'Reuse the pending update')
    finish()
    await thread.getByText('Reprends le paiement').waitFor()

    await pick(menuPath)
    await thread.getByText('Range le menu').waitFor()
    const refreshed = page.waitForResponse(async (response) =>
      journal.test(response.url()) && response.ok() && !(await response.json()).building)
    await ask('Vérifie le dernier reçu')
    await refreshed
    const resume = link.holding(journal)
    await pick(paymentPath)
    await thread.getByText('Vérifie le dernier reçu').waitFor()
    assert.equal(await thread.getByText(/Still here/).count(), 3, 'The latest answer is visible before a new request can finish')
    resume()
    await context.close()
  }

  const { page, link } = await openClient()
  await page.addInitScript(() => {
    window.__icon = []
    navigator.setAppBadge = async (count) => { window.__icon.push(count) }
    navigator.clearAppBadge = async () => { window.__icon.push(0) }
  })
  const thread = page.locator('[data-thread-scroller]')
  await page.goto(menuPath)
  await thread.getByText('Range le menu').waitFor()
  // Marks this page: gone, the app was reloaded.
  await page.evaluate(() => { window.__same = true })
  const same = () => page.evaluate(() => window.__same === true)

  // A message is in the thread before the server has it, once, and the field is free again.
  let release = link.holding(/\/messages$/)
  await send(page, 'Une première consigne')
  await thread.getByText('Une première consigne').waitFor()
  assert.equal(await page.locator('.app-main textarea').last().inputValue(), '')
  await send(page, 'Une deuxième consigne')
  await thread.getByText('Une deuxième consigne').waitFor()
  await shot(page, 'sending')
  release()
  await until('both answers', async () => await answers(menu.id) >= 3)
  await delay(500)
  const said = await thread.innerText()
  for (const text of ['Une première consigne', 'Une deuxième consigne']) assert.equal(said.split(text).length, 2, `"${text}" once: ${said}`)
  assert.ok(said.indexOf('Une première consigne') < said.indexOf('Une deuxième consigne'), 'Messages keep their order')

  // Refused, it says so, stays in the thread and leaves again on demand.
  link.answer = /\/messages$/
  link.answers = { status: 400, json: { error: { code: 'invalid_request', message: 'refused' } } }
  await send(page, 'Un message refusé')
  await thread.getByText(t('outbox.failed'), { exact: false }).waitFor()
  await shot(page, 'failed')
  link.answer = undefined
  await thread.getByRole('button', { name: t('outbox.resend') }).tap()
  await until('the resent message', async () => await answers(menu.id) >= 4)
  await thread.getByText(t('outbox.failed'), { exact: false }).waitFor({ state: 'detached' })
  assert.equal((await thread.innerText()).split('Un message refusé').length, 2, 'Sent again, the message shows once')

  // The title of a session is up before the server answers for it; a thread read before, all of it.
  await list(page)
  release = link.holding(/\/api\/conversations\/[^/]+(\/events.*)?$/)
  await choose(page, payment.id)
  await page.locator('.app-main header').getByText('Tests du paiement').waitFor()
  release()
  await thread.getByText('Teste le paiement').waitFor()
  release = link.holding(/\/api\/conversations\/[^/]+(\/events.*)?$/)
  await list(page)
  await choose(page, menu.id)
  await thread.getByText('Une deuxième consigne').waitFor()
  release()

  // A short cut says nothing and moves nothing.
  await page.evaluate((words) => {
    window.__said = []
    new MutationObserver(() => { if (document.querySelector('.app-main').innerText.includes(words)) window.__said.push(1) }).observe(document.body, { subtree: true, childList: true, characterData: true })
  }, t('signal.offline'))
  const opened = link.sockets.length
  await link.sockets.at(-1).close()
  await until('the reconnection', () => link.sockets.length > opened)
  await delay(500)
  assert.deepEqual(await page.evaluate(() => window.__said), [], 'A reconnection shows no cut')

  // Looking at the sessions of another project opens none of them, and adds nothing to go back through.
  await list(page)
  const before = await place(page)
  link.requests.length = 0
  await page.locator(`[data-project-mark="${neighbour.id}"]`).tap()
  await page.waitForURL(`**/p/${neighbour.id}/sessions`)
  await shot(page, 'peek')
  await delay(600)
  assert.deepEqual({ ...await place(page), path: before.path }, before)
  assert.deepEqual(link.requests.filter((entry) => entry.endsWith('/read')), [], 'Nothing was opened, so nothing is read')
  await page.locator(`[data-project-mark="${project.id}"]`).tap()
  await page.waitForURL(`**/p/${project.id}/sessions`)
  await choose(page, menu.id)
  await thread.getByText('Une deuxième consigne').waitFor()

  // Refused once its author is elsewhere, a message says so there and leads back to its thread.
  link.answer = /\/messages$/
  release = link.holding(/\/messages$/)
  await send(page, 'Un mot resté en route')
  await thread.getByText('Un mot resté en route').waitFor()
  await list(page)
  await choose(page, payment.id)
  await page.locator('.app-main header').getByText('Tests du paiement').waitFor()
  release()
  const unsent = page.locator('[data-toaster] [data-toast]').filter({ hasText: t('outbox.failed.toast') })
  await unsent.getByText('Un mot resté en route').waitFor()
  await delay(400)
  await shot(page, 'failed-elsewhere')
  await unsent.getByRole('button', { name: t('toast.cli.open'), exact: true }).tap()
  await thread.getByText(t('outbox.failed'), { exact: false }).waitFor()
  await unsent.waitFor({ state: 'detached' })
  link.answer = undefined
  await thread.getByRole('button', { name: t('outbox.discard') }).tap()
  await thread.getByText('Un mot resté en route').waitFor({ state: 'detached' })

  // A tapped notification opens its page in the running app, over whatever is open, the draft kept.
  await page.locator('.app-main textarea').last().fill('Un brouillon en cours')
  const entries = (await place(page)).entries
  const notified = (url) => page.evaluate((url) => new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => resolve('answered')
    setTimeout(() => resolve('silence'), 3_000)
    navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'sillage:open', url }, ports: [port2] }))
  }), url)
  assert.equal(await notified(paymentPath), 'answered')
  await page.waitForURL(`**${paymentPath}`)
  await thread.getByText('Teste le paiement').waitFor()
  assert.ok(await same(), 'The app was not loaded again')
  assert.ok((await place(page)).entries <= entries, 'It takes the place of the page left there')
  await list(page)
  await page.locator('[data-tab=more]').tap()
  await page.locator('[data-more-sheet]').waitFor()
  assert.equal(await notified(menuPath), 'answered')
  await page.waitForURL(`**${menuPath}`)
  await until('the draft', async () => await page.locator('.app-main textarea').last().inputValue() === 'Un brouillon en cours')
  await page.locator('[data-more-sheet]').waitFor({ state: 'detached' })
  assert.equal((await place(page)).index, 1, 'The list stays under it')

  // What waits elsewhere is on the way back, and on the icon.
  const conversations = await api('GET', '/api/conversations')
  assert.ok(conversations.some((entry) => entry.status === 'awaiting_input'), 'The demo has a session waiting')
  const label = await page.locator('[data-back]').first().getAttribute('aria-label')
  const waiting = Number(await page.locator('[data-back]').first().textContent())
  assert.ok(waiting > 0 && label.includes(t('shell.overview.awaitingCount', { count: waiting })), label)
  assert.equal(await page.evaluate(() => window.__icon.at(-1)), waiting)

  // Found again with its text, a draft drops the file the server collected meanwhile, and says so.
  await page.locator('.app-main input[type=file]').first().setInputFiles({ name: 'mesures.txt', mimeType: 'text/plain', buffer: Buffer.from('12 ms') })
  await page.locator('.sg-composer-frame').getByText('mesures.txt').first().waitFor()
  await delay(600)
  const collected = (route) => route.fulfill({ status: 404, json: {} })
  await page.route(/\/api\/attachments\/[^/]+$/, collected)
  await page.reload()
  await page.locator('.app-main').getByText(t('composer.attachments.gone.one', { names: 'mesures.txt' })).waitFor()
  assert.equal(await page.locator('.app-main textarea').last().inputValue(), 'Un brouillon en cours')
  await page.unroute(/\/api\/attachments\/[^/]+$/, collected)

  // Closed by the system, the app comes back with the text being typed and the lists as they were.
  await list(page)
  await page.getByRole('button', { name: t('shell.project.actions', { name: project.name }), exact: true }).tap()
  await page.getByRole('menuitem', { name: t('shell.sessions.filter'), exact: true }).tap()
  const filter = page.locator('.bar-search input')
  await filter.fill('paiement')
  await page.locator(`[data-phone-session="${menu.id}"]`).waitFor({ state: 'detached' })
  await page.reload()
  await page.locator('[data-phone-session]').first().waitFor()
  assert.equal(await filter.inputValue(), 'paiement')
  await filter.fill('')
  await choose(page, menu.id)
  await until('the draft', async () => await page.locator('.app-main textarea').last().inputValue() === 'Un brouillon en cours')

  // The board keeps its column on the way back to it.
  await page.goto(`/p/${project.id}/board`)
  const third = page.locator('.app-main').getByRole('tab').nth(2)
  await third.tap()
  await until('the third column', async () => await third.getAttribute('aria-selected') === 'true')
  await delay(400)
  await list(page)
  await page.locator('[data-project-view=board]').tap()
  await until('the same column', async () => await third.getAttribute('aria-selected') === 'true')

  // The back link of a section returns to the list it came from, instead of stacking one more.
  await page.goto(menuPath)
  await thread.getByText('Range le menu').waitFor()
  await list(page)
  await page.locator('[data-tab=more]').tap()
  await page.locator('[data-more-entry=settings]').tap()
  await page.waitForURL('**/settings')
  const settings = await place(page)
  await page.locator('.app-main a[href="/settings/apparence"]').first().tap()
  await page.waitForURL('**/settings/apparence')
  await page.locator('[data-back]').first().tap()
  await page.waitForURL('**/settings')
  assert.equal((await place(page)).index, settings.index)

  // The server out of reach: the app opens where it was, says so, and never asks to sign in again.
  await page.goto(menuPath)
  await thread.getByText('Une deuxième consigne').waitFor()
  // Written behind, once the burst of answers is over.
  await delay(2_500)
  for (const state of ['refused', 'silent']) {
    link.state = state
    await page.goto('/')
    await page.waitForURL(`**${menuPath}`)
    await thread.getByText('Une deuxième consigne').waitFor({ timeout: 15_000 })
    await offline(page).first().waitFor()
    assert.equal(await page.locator('input[type=password]').count(), 0)
    assert.equal(await page.locator('#boot').count(), 0)
    await shot(page, `launch-${state}`)
  }
  // What the device kept does not tell whether a session is at work: Activity never says that all is quiet.
  await page.goto('/wall')
  await page.locator('[data-offline-notice]').getByText(t('signal.offline')).waitFor()
  await delay(500)
  for (const words of ['wall.empty.live', 'shell.activity.quiet']) assert.equal(await page.getByText(t(words)).count(), 0, words)
  await page.goto(menuPath)
  await thread.getByText('Une deuxième consigne').waitFor()
  await list(page)
  await page.locator('[data-offline-notice]').getByText(t('signal.offline')).waitFor()
  await page.locator(`[data-phone-session="${payment.id}"]`).first().waitFor()
  await shot(page, 'offline-list')
  await choose(page, menu.id)
  await thread.getByText('Une deuxième consigne').waitFor()

  // Written meanwhile, a message waits in the thread and leaves by itself.
  await send(page, 'Écrit sans liaison')
  await thread.getByText(t('outbox.waiting')).waitFor()
  await until('what holds the message, in view', () => page.evaluate((text) => {
    const line = [...document.querySelectorAll('[data-thread-scroller] [role=status]')].find((node) => node.textContent.includes(text))
    return line.getBoundingClientRect().bottom <= document.querySelector('.sg-composer-frame').getBoundingClientRect().top
  }, t('outbox.waiting')))
  await shot(page, 'waiting')
  link.state = 'up'
  await until('the end of the cut', async () => await offline(page).count() === 0, 45_000)
  await until('the message written offline', async () => await answers(menu.id) >= 5, 45_000)
  await thread.getByText(t('outbox.waiting')).waitFor({ state: 'detached' })
  assert.equal((await thread.innerText()).split('Écrit sans liaison').length, 2)

  // A page asked for during a cut comes by itself with the server.
  link.state = 'refused'
  for (const socket of link.sockets) await socket.close()
  await list(page)
  await page.locator(`[data-project-mark="${neighbour.id}"]`).tap()
  await page.locator(`a[href="/p/${neighbour.id}/board"]`).first().tap()
  await page.locator('.app-main').getByText(t('common.loadError')).first().waitFor()
  await shot(page, 'page-offline')
  link.state = 'up'
  await page.locator('.app-main').getByText(t('common.loadError')).first().waitFor({ state: 'detached', timeout: 45_000 })
  await page.locator('.app-main').getByRole('tab').first().waitFor()
  await page.locator('[data-offline-notice]').waitFor({ state: 'detached' })

  // Signed out, the device keeps nothing of the account.
  await page.context().clearCookies()
  await page.reload()
  await page.locator('input[type=password]').waitFor()
  const left = await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('sillage', 1)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const stores = request.result.transaction(['queries', 'threads'])
      const counts = ['queries', 'threads'].map((name) => new Promise((done) => { const all = stores.objectStore(name).count(); all.onsuccess = () => done(all.result) }))
      void Promise.all(counts).then(resolve)
    }
  }))
  assert.deepEqual(left, [0, 0], 'An ended session leaves no conversation on the device')

  assert.deepEqual(errors, [])
  console.log('Continuity UI check passed.')
} catch (error) {
  if (shots) for (const context of stack.browser?.contexts() ?? []) for (const page of context.pages()) await page.screenshot({ path: join(shots, 'error.png') }).catch(() => {})
  throw error
} finally {
  await stack.stop()
  await rm(claudeHome, { recursive: true, force: true })
}
