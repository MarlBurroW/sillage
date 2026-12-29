import assert from 'node:assert/strict'
import { t } from './checks/harness.mjs'
import { openDesk } from './checks/desk-site.mjs'

/**
 * Automations on a desk: one written in its window, that fires by itself, run by hand while it is
 * paused, read on its page and deleted; a webhook settled on a real call, its page, its bench and
 * the calls it got; the pull requests an agent follows. What test:schedule-ui proves next to CLIs that
 * may be real is proved here too, on the stand-ins, its phone included.
 * `pnpm test:desk-automations-ui`; `--base <url>` on an instance that runs already. The CLIs are
 * stand-ins: a run really starts, no model answers.
 */
const desk = await openDesk('automations')
const { page, api, project, at, shot, base } = desk
const tasks = new Set()
const sessions = new Set()

const NAME = 'Contrôle : veille'
const HOOK = 'Contrôle : issues'
const line = (name) => page.locator(`[data-schedule="${name}"]`)
const dialog = (name) => page.getByRole('dialog', { name, exact: true })
const task = async (id) => (await api('GET', '/api/schedules')).find((one) => one.id === id)
const named = async (name) => (await api('GET', '/api/schedules')).find((one) => one.name === name)
const until = async (what, holds, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(200)) { const value = await holds(); if (value) return value }
  assert.fail(what)
}
const ended = (run) => !['checking', 'running'].includes(run.status)

try {
  // 1. A project without automations says so, and offers the first one.
  const all = await api('GET', '/api/schedules')
  const bare = (await api('GET', '/api/projects')).find((one) => !one.archivedAt && !all.some((entry) => entry.projectId === one.id))
  assert.ok(bare, 'The demo keeps a project without automations')
  await page.goto(`/p/${bare.id}/schedules`)
  await page.getByText(t('schedule.empty'), { exact: true }).waitFor()
  assert.equal(await page.locator('[data-new-automation]').count(), 1, 'An empty page has one way to create, not two')
  await shot('empty')

  // 2. The window: what is missing is said, and leads to its field; a cadence that means nothing is refused.
  await page.goto(`${at}/schedules`)
  await line((all.find((one) => one.projectId === project.id)).name).waitFor()
  await page.locator('[data-new-automation]').click()
  const form = dialog(t('automation.form.createTitle'))
  const create = form.getByRole('button', { name: t('automations.form.create'), exact: true })
  assert.ok(await create.isDisabled())
  await form.getByRole('button', { name: t('automations.form.missing.name'), exact: true }).click()
  await page.keyboard.type(NAME)
  await form.getByRole('button', { name: t('automations.form.missing.prompt'), exact: true }).click()
  await page.keyboard.type('Réponds seulement « OK ».')
  await create.and(page.locator(':enabled')).waitFor()
  const part = (key) => form.getByRole('tab', { name: t(key), exact: true }).click()
  await part('schedule.form.section.calendar')
  const every = form.getByRole('spinbutton', { name: t('schedule.form.every'), exact: true })
  await every.fill('0')
  await every.press('Tab')
  assert.equal(await every.inputValue(), '1', 'Never less than one')
  await form.getByRole('radio', { name: t('schedule.form.kind.cron'), exact: true }).click()
  await form.getByRole('textbox', { name: t('schedule.form.cron'), exact: true }).fill('jamais')
  await form.getByRole('alert').waitFor()
  assert.ok(await create.isDisabled(), 'Nothing is sent without a cadence')
  await form.getByRole('button', { name: t('schedule.form.preset.weekly'), exact: true }).click()
  await form.getByText('À 09:00, uniquement le lundi', { exact: true }).waitFor()
  assert.ok(await form.getByRole('list', { name: t('automations.form.upcoming'), exact: true }).getByRole('listitem').count() >= 3, 'The next runs are listed')
  await form.getByRole('status').getByText('Claude Code, à 09:00, uniquement le lundi', { exact: true }).waitFor()
  await form.getByRole('radio', { name: t('schedule.form.kind.interval'), exact: true }).click()
  await every.fill('1')
  await form.getByRole('combobox', { name: t('schedule.form.unit') }).click()
  await page.getByRole('option', { name: t('schedule.form.unit.minutes'), exact: true }).click()
  await part('schedule.form.section.safeguards')
  await form.getByRole('spinbutton', { name: t('automations.task.limit') }).fill('3')
  await shot('window')
  // What is written is not lost to a slip of the finger: leaving asks first.
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: t('sheet.discard.keep'), exact: true }).click()
  await create.click()
  await form.waitFor({ state: 'detached' })
  const made = await until('The automation is created', () => named(NAME))
  tasks.add(made.id)
  assert.deepEqual(made.cadence, { kind: 'interval', minutes: 1 })
  assert.equal(made.maxDurationMinutes, 3)
  await line(NAME).getByRole('switch', { name: t('schedule.action.pause'), exact: true, checked: true }).waitFor()
  await line(NAME).getByText('Toutes les minutes', { exact: true }).waitFor()
  // The view bar of the project counts it at once.
  const figure = page.locator(`.nav-column a[href="${at}/schedules"] .nav-view-figure`)
  const counted = async () => (await api('GET', '/api/schedules')).filter((one) => one.projectId === project.id).length
  await figure.getByText(String(await counted()), { exact: true }).waitFor()

  // 3. While its minute goes by, a webhook: a template and a name, then its page.
  await page.locator('[data-new-automation]').click()
  await form.getByRole('radio', { name: t('automation.form.trigger.webhook'), exact: true }).click()
  assert.equal(await form.locator('textarea').count(), 0, 'Its prompt is written on its page, on a real call')
  const hookName = form.getByRole('textbox', { name: t('schedule.form.name'), exact: true })
  assert.notEqual(await hookName.inputValue(), '', 'A template names it')
  await hookName.fill(HOOK)
  await form.getByRole('button', { name: t('automation.form.createAndConfigure'), exact: true }).click()
  await page.waitForURL(/\/schedules\/[0-9a-f-]{36}/)
  const hook = await until('The webhook is created', () => named(HOOK))
  tasks.add(hook.id)
  const bench = page.locator('[data-hook-bench]')
  const verdict = (outcome) => bench.locator(`.hook-verdict[data-outcome=${outcome}]`)
  const section = (key) => page.getByRole('tab', { name: new RegExp(`^${t(key)}`) }).click()
  await verdict('launch').waitFor()
  await bench.locator('[data-hook-out] mark').first().waitFor()

  // Its address, its secret, shown only when asked for.
  const url = await page.locator('[data-hook-url]').textContent()
  assert.match(url, /\/api\/hooks\/[\w-]{20,}$/)
  await page.getByRole('button', { name: t('automation.address.reveal'), exact: true }).click()
  assert.match(await page.locator('[data-hook-secret=shown]').textContent(), /^[0-9a-f]{64}$/)

  // The bench answers at each change: another call, a condition made from one of its fields, a field in the prompt.
  const call = bench.getByRole('combobox', { name: t('automation.bench.call') })
  await call.click()
  await page.getByRole('option', { name: /« bug »/ }).click()
  await verdict('ignored').waitFor()
  await call.click()
  await page.getByRole('option', { name: /« sillage »/ }).click()
  await verdict('launch').waitFor()
  await bench.getByRole('tab', { name: t('automation.bench.tab.call'), exact: true }).click()
  await bench.getByRole('button', { name: t('automation.tree.filter', { path: 'payload.sender.login' }), exact: true }).click()
  await page.locator('[data-hook-rule="payload.sender.login"]').waitFor()
  await bench.getByRole('button', { name: t('automation.tree.insert', { path: 'payload.repository' }), exact: true }).click()
  const words = page.getByRole('textbox', { name: t('automation.prompt.title'), exact: true })
  assert.match(await words.inputValue(), /\{\{payload\.repository\}\}/)
  await bench.locator('[data-hook-by-hand]').click()
  await bench.locator('.cm-content').click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('{"action":"labeled","label":{"name":"sillage"},"issue":{"number":7,"title":"Écrit à la main"},"sender":{"login":"alex"}}')
  await verdict('launch').filter({ hasText: '7' }).waitFor()
  await bench.getByText(t('automation.bench.edited')).waitFor()
  await shot('bench')

  // A script that sets the call aside: its verdict, and what it returned.
  await section('automation.navigation.trigger')
  await page.locator('[data-hook-script=add]').click()
  await page.locator('[data-hook-part=trigger] .cm-content').click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type("export default () => ({ skip: 'auteur exclu' })")
  await verdict('ignored').filter({ hasText: 'auteur exclu' }).waitFor()
  await bench.getByRole('tab', { name: t('automation.bench.tab.script'), exact: true }).click()
  await bench.locator('[data-hook-script-says]').getByText(/"skip": "auteur exclu"/).waitFor()

  // Ctrl S keeps all of its parts at once, from a field.
  await page.keyboard.press('Control+s')
  await until('The settings are saved', async () => (await task(hook.id)).webhook.script.includes('auteur exclu'))
  const saved = await task(hook.id)
  assert.ok(saved.webhook.conditions.rules.some((rule) => rule.path === 'payload.sender.login'))
  assert.match(saved.prompt, /\{\{payload\.repository\}\}/)
  await page.locator('[data-webhook-save]:disabled').waitFor()

  // A call that really comes is told with its reason, and goes on the bench in one click.
  const answer = await page.context().request.post(url.replace(/^https?:\/\/[^/]+/, base), { data: { zen: 'x' }, headers: { 'x-github-event': 'ping' } })
  assert.ok(answer.status() < 500)
  await page.getByRole('tab', { name: new RegExp(`^${t('automations.task.runs')}`) }).click()
  const got = page.locator('[data-hook-call]')
  await got.first().waitFor()
  await shot('calls')
  await page.goto(`${at}/schedules/${hook.id}?view=history`)
  await got.first().waitFor()

  // Its name changes at once, whatever else is being written; its switch is in the bar.
  await page.locator('[data-switch-task=on]').click()
  await page.locator('[data-switch-task=off]').waitFor()
  assert.equal((await task(hook.id)).enabled, false)

  // 4. The other one has fired by itself, at its minute; paused, it still runs by hand and stays paused.
  await page.goto(`${at}/schedules`)
  const fired = await until('The planned run starts', async () => (await task(made.id)).runs.find((run) => run.conversationId), 100_000)
  sessions.add(fired.conversationId)
  assert.equal(fired.trigger, 'schedule')
  const thread = (await api('GET', '/api/conversations')).find((one) => one.id === fired.conversationId)
  assert.equal(thread.scheduleId, made.id)
  assert.ok(thread.title.startsWith(`${NAME} · `), 'Its session says which automation started it')
  await line(NAME).getByRole('switch', { name: t('schedule.action.pause'), exact: true }).click()
  await until('It is paused', async () => { const now = await task(made.id); return !now.enabled && now.nextRunAt === null })
  await line(NAME).getByText(t('schedule.state.paused'), { exact: true }).waitFor()
  await until('The planned run ends', async () => (await task(made.id)).runs.every(ended), 60_000)
  assert.equal((await task(made.id)).runs.find((one) => one.id === fired.id).status, 'succeeded')
  assert.equal(await page.locator(`.nav-column a[href$="/c/${fired.conversationId}"]`).count(), 0, 'A run is not among the sessions of the project')

  await line(NAME).locator('[data-run-task]').click()
  const second = await until('The run by hand starts', async () => (await task(made.id)).runs.find((run) => run.trigger === 'manual' && run.conversationId), 30_000)
  sessions.add(second.conversationId)
  assert.equal((await task(made.id)).enabled, false, 'Run by hand, it stays paused')

  // One of its last runs on the line, over the line's own link: it opens its session.
  await line(NAME).locator(`[data-run][href$="/c/${second.conversationId}"]`).click()
  await page.waitForURL(`**/c/${second.conversationId}`)
  await page.goBack()

  // 5. Its page: its settings, every run with its session, « Modifier » in the bar.
  await line(NAME).getByRole('link', { name: new RegExp(`^${NAME}`) }).click()
  await page.waitForURL(`**/schedules/${made.id}`)
  const run = page.locator(`[data-run-line] a[href$="/c/${second.conversationId}"], a[data-run-line][href$="/c/${second.conversationId}"]`)
  await run.waitFor()
  await page.getByText(t('automations.run.byHand'), { exact: true }).waitFor()
  await until('The run by hand ends', async () => (await task(made.id)).runs.every(ended), 60_000)
  await page.locator('[data-run-line=succeeded]').first().getByText(t('automations.run.succeeded'), { exact: true }).waitFor()
  await shot('page')
  await run.click()
  await page.waitForURL(`**/c/${second.conversationId}`)
  // The agent is told, in English like all that Sillage tells it, that it works alone.
  await page.getByText(/nobody is at the keyboard/).first().waitFor()
  await page.goBack()
  await page.locator('[data-edit-task]').click()
  const edit = dialog(t('automations.form.edit'))
  const name = edit.getByRole('textbox', { name: t('schedule.form.name'), exact: true })
  assert.equal(await name.inputValue(), NAME)
  await name.fill(`${NAME} 2`)
  await edit.getByRole('button', { name: t('schedule.form.save'), exact: true }).click()
  await edit.waitFor({ state: 'detached' })
  await page.getByRole('heading', { name: `${NAME} 2`, exact: true }).waitFor()

  // On a phone a task is a line, then a screen of its own: run there, read there, written there, and back.
  const phone = await desk.newPage({ width: 390, height: 844, touch: true })
  const slip = phone.locator(`[data-schedule="${NAME} 2"]`)
  await phone.goto(`${at}/schedules`)
  await slip.getByText(t('schedule.state.paused'), { exact: true }).waitFor()
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await slip.getByRole('link').click()
  await slip.getByRole('button', { name: t('schedule.action.runNow'), exact: true }).click()
  const third = await until('The run from the phone starts', async () => (await task(made.id)).runs.find((one) => one.trigger === 'manual' && one.id !== second.id && one.conversationId), 30_000)
  sessions.add(third.conversationId)
  assert.equal((await task(made.id)).enabled, false, 'Run from the phone, it stays paused')
  await slip.locator(`a[href$="/c/${third.conversationId}"]`).waitFor()
  assert.equal(await slip.locator('a[href*="/c/"]').count(), 3)
  await slip.getByRole('button', { name: t('toolbar.more'), exact: true }).click()
  await phone.getByRole('menuitem', { name: t('schedule.action.edit'), exact: true }).click()
  const sheet = phone.getByRole('dialog', { name: t('schedule.form.editTitle'), exact: true })
  assert.equal(await sheet.getByRole('textbox', { name: t('schedule.form.name'), exact: true }).inputValue(), `${NAME} 2`)
  await phone.waitForTimeout(500) // the sheet has risen
  const saveBox = await sheet.getByRole('button', { name: t('schedule.form.save'), exact: true }).boundingBox()
  assert.ok(saveBox.y + saveBox.height <= 844, 'On a phone the save action stays in sight')
  assert.ok(await sheet.evaluate((node) => node.scrollWidth <= node.clientWidth))
  await shot('phone-form', phone)
  await sheet.getByRole('button', { name: t('common.cancel'), exact: true }).click()
  await sheet.waitFor({ state: 'detached' })
  // The window has taken its step out of the history, as it has long before a finger reaches the bar.
  await phone.waitForFunction(() => !history.state?.sg?.depth)
  await phone.locator('[data-back]').first().click()
  await phone.waitForURL((url) => url.pathname === `${at}/schedules`)
  await slip.getByRole('link').waitFor()
  await phone.locator('[data-back]').first().click()
  await phone.locator('[data-project-view=schedules]').click()
  await slip.waitFor()
  await until('The run from the phone ends', async () => (await task(made.id)).runs.every(ended), 60_000)
  await phone.context().close()

  // 6. The list of all of them: searched, filtered, by project; a right click has what « Plus » has.
  await page.goto('/automations')
  await line(`${NAME} 2`).waitFor()
  await page.getByRole('searchbox', { name: t('automations.search'), exact: true }).fill('contrôle')
  await page.waitForFunction(() => document.querySelectorAll('[data-schedule]').length === 2)
  await page.getByRole('radio', { name: new RegExp(`^${t('automations.show.failed')}`) }).click()
  await page.getByText(t('automations.none.shown'), { exact: true }).or(page.getByText(/contrôle/)).first().waitFor()
  await page.getByRole('radio', { name: t('automations.show.all'), exact: true }).click()
  await line(`${NAME} 2`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: t('schedule.action.delete'), exact: true }).click()
  const sure = page.getByRole('dialog').or(page.getByRole('alertdialog'))
  await sure.getByRole('button', { name: t('schedule.action.delete'), exact: true }).click()
  await line(`${NAME} 2`).waitFor({ state: 'detached' })
  // Its sessions stay, as archived ones.
  const left = (await api('GET', '/api/conversations')).filter((one) => sessions.has(one.id))
  assert.equal(left.length, sessions.size)
  assert.ok(left.every((one) => one.scheduleId === null && one.archivedAt !== null))
  await page.goto(`${at}/schedules`)
  await figure.getByText(String(await counted()), { exact: true }).waitFor()

  // 7. Followed pull requests: a line opens what waits, its story and what one can do of it.
  await page.goto(`${at}/schedules?tab=pulls`)
  const watch = page.locator('[data-watch]')
  await watch.first().waitFor()
  await shot('pulls')
  await page.locator('[data-watch-detail]').first().click()
  const story = page.locator('[data-watch-window]')
  await story.waitFor()
  await story.getByText(t('pr.history')).first().waitFor()
  await shot('pull')
  await page.keyboard.press('Escape')
  await story.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.matches('[data-watch-detail]'))

  assert.deepEqual(desk.errors, [])
  console.log('desk-automations-ui-check: ok')
} catch (error) {
  await shot('failed')
  throw error
} finally {
  for (const id of tasks) await api('DELETE', `/api/schedules/${id}`).catch(() => {})
  for (const id of sessions) await api('DELETE', `/api/conversations/${id}`).catch(() => {})
  await desk.stop()
}
