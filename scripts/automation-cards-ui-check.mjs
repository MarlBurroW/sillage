import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { disabledAgents, startStack, t } from './checks/harness.mjs'
import { fingerOn } from './checks/touch.mjs'

// A fixed set of histories so polling cannot change which segment is under the pointer.
const stack = await startStack({ config: disabledAgents('claude', 'codex', 'opencode', 'grok', 'copilot', 'antigravity') })
try {
  const { page, context } = stack
  const [watch] = await (await context.request.get('/api/schedules')).json()
  const shots = process.env.SILLAGE_SHOTS
  if (shots) await mkdir(shots, { recursive: true })
  const now = Date.now()
  function task(name, agent, pattern, extra = {}) {
    const runs = [...pattern].reverse().map((key, index) => {
      const status = { o: 'succeeded', x: 'failed', s: 'skipped', r: 'running', t: 'timed_out', n: 'notified' }[key]
      const startedAt = now - (index * 1440 + (key === 'r' ? 3 : 120)) * 60_000
      return { ...watch.runs[0], id: String(index), status, startedAt, conversationId: null, finishedAt: key === 'r' ? null : startedAt + 5000 }
    })
    return { ...watch, id: name, name, agent, runs, lastRunAt: runs[0]?.startedAt ?? null, ...extra }
  }
  const tasks = [
    task('Veille OpenCode', 'claude', 'noosoooxooooo'),
    task('Revue des PR', 'codex', 'ooxooosoooor'),
    task('Alerte CI', 'opencode', 'ooooooxoooxx', { webhook: { trippedAt: null, template: 'generic', verification: { kind: 'hmac', header: 'x-hub-signature-256' }, conditions: { match: 'all', rules: [] }, script: null }, cadence: { kind: 'webhook' }, nextRunAt: null }),
    task('Bilan de la semaine', 'claude', 'ooosoooostoo', { enabled: false, nextRunAt: null }),
    task('Relecture des changements en attente de validation', 'codex', ''),
  ]
  const path = '/automations?project=' + watch.projectId
  const open = async (view, theme) => {
    view.setDefaultTimeout(10_000)
    await view.route('**/api/schedules', (route) => route.fulfill({ json: tasks }))
    const settings = await context.request.patch('/api/me/settings', { data: { appearance: { theme, syntax: 'sillage', values: { hue: 318, tint: 0.25, lift: 0 } } } })
    assert.ok(settings.ok())
    await view.goto(path)
    await view.locator('html[data-theme="' + theme + '"]').waitFor()
    const list = view.locator('main ul').filter({ has: view.locator('[data-schedule]') }).first()
    const card = (i) => list.locator('[data-schedule="' + tasks[i].name + '"]')
    return { list, card, line: (i) => view.locator('main [data-schedule="' + tasks[i].name + '"]') }
  }

  // A line per automation, its last five runs as bars one points at, every run on its page.
  {
    const { line } = await open(page, 'dark')
    const first = line(0)
    await first.waitFor()
    if (shots) await page.screenshot({ path: join(shots, 'desktop.png'), animations: 'disabled' })
    const bars = first.locator('[data-run]')
    assert.deepEqual(await bars.evaluateAll((nodes) => nodes.map((node) => node.dataset.run)), ['succeeded', 'succeeded', 'succeeded', 'succeeded', 'succeeded'])
    // Under the pointer as from a screen reader, a bar says how it went and when.
    const failed = line(2).locator('[data-run=failed]').first()
    assert.match(await failed.getAttribute('aria-label'), new RegExp(`^${t('automations.run.failed')}, `))
    await failed.hover()
    await page.getByRole('tooltip').getByText(t('automations.run.failed'), { exact: true }).first().waitFor()
    // The last run is said in words, a failure with its date.
    await line(2).getByText(t('automations.run.failed'), { exact: true }).first().waitFor()
    await line(1).getByText(t('automations.run.running'), { exact: true }).waitFor()
    await line(4).getByText(t('automations.last.never'), { exact: true }).waitFor()
    // A webhook is started by what calls it: its line leads to its settings instead.
    assert.equal(await line(2).getByRole('button', { name: t('schedule.action.runNow') }).count(), 0)
    await line(2).getByRole('link', { name: t('automation.action.configure') }).waitFor()
    await line(3).getByRole('switch', { checked: false }).waitFor()
    await line(3).getByText(t('schedule.state.paused'), { exact: true }).waitFor()
    // While one runs, a second is not offered.
    assert.equal(await line(1).locator('[data-run-task]').getAttribute('aria-disabled'), 'true')
    // The same actions under « Plus » and under a right click.
    for (const reach of [() => first.getByRole('button', { name: t('actions.more'), exact: true }).click(), () => first.click({ button: 'right' })]) {
      await reach()
      await page.getByRole('menuitem', { name: t('schedule.action.edit'), exact: true }).waitFor()
      await page.getByRole('menuitem', { name: t('schedule.action.delete'), exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await page.getByRole('menu').waitFor({ state: 'detached' })
    }
  }

  // On a phone, a line each: how it went last and its switch; held, what can be done; tapped, its page with every run.
  {
    const phone = await (await stack.newContext({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true })).newPage()
    phone.on('pageerror', (error) => stack.errors.push(error.message))
    const { list, card } = await open(phone, 'light')
    await card(0).getByText(t('schedule.run.succeeded')).waitFor()
    await card(3).getByText(t('schedule.state.paused'), { exact: true }).waitFor()
    if (shots) await list.screenshot({ path: join(shots, 'phone.png'), animations: 'disabled' })
    assert.ok(await list.evaluate((node) => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth))
    assert.equal(await list.locator('[data-schedule]').count(), tasks.length)
    await card(0).getByRole('switch', { checked: true }).waitFor()
    await card(3).getByRole('switch', { checked: false }).waitFor()
    const finger = await fingerOn(phone)
    const menu = phone.locator('[role=menu]')
    for (const [index, edits] of [[0, 1], [2, 0]]) {
      await finger.hold(card(index).getByRole('link'))
      await menu.getByRole('menuitem', { name: t('schedule.action.delete'), exact: true }).waitFor()
      assert.equal(await menu.getByRole('menuitem', { name: t('schedule.action.edit'), exact: true }).count(), edits, 'A webhook is set up on its own page')
      await phone.keyboard.press('Escape')
      await menu.waitFor({ state: 'detached' })
    }
    await card(0).getByRole('link').tap()
    const runs = phone.getByRole('region', { name: t('schedule.history', { count: 13 }), exact: true }).locator('li')
    await runs.first().waitFor()
    assert.equal(await runs.count(), 13)
    assert.equal(await runs.getByText(t('schedule.run.failed'), { exact: true }).count(), 1)
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await phone.locator('[data-back]').tap()
    await card(4).waitFor()
  }
  assert.deepEqual(stack.errors, [])
  console.log('Automation cards: preview by mouse and keyboard, history, details and controls; the lines and pages of a phone OK')
} finally {
  await stack.stop()
}
