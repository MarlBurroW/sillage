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
    task('Alerte CI', 'opencode', 'ooooooxoooxx', { webhook: { trippedAt: null }, cadence: { kind: 'webhook' }, nextRunAt: null }),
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
    return { list, card: (i) => list.locator('[data-schedule="' + tasks[i].name + '"]') }
  }

  // A card per automation, with its last runs as segments one points at.
  {
    const { list, card } = await open(page, 'dark')
    const first = card(0)
    const history = first.getByRole('button', { name: t('schedule.history', { count: 13 }), exact: true })
    await history.waitFor()
    if (shots) await list.screenshot({ path: join(shots, 'desktop.png'), animations: 'disabled' })
    assert.ok(await list.evaluate((node) => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth))
    const segments = first.locator('button[aria-pressed]')
    assert.equal(await segments.count(), 12)
    assert.equal(await segments.last().getAttribute('aria-pressed'), 'true')
    await segments.nth(6).hover()
    await history.getByText(t('schedule.run.failed'), { exact: true }).waitFor()
    await page.mouse.move(0, 0)
    await history.getByText(t('schedule.run.succeeded'), { exact: true }).waitFor()
    await segments.nth(2).focus()
    await history.getByText(t('schedule.run.skipped'), { exact: true }).waitFor()
    await history.click()
    assert.equal(await first.locator('ul > li').count(), 13)
    assert.ok(await first.evaluate((node) => node.scrollWidth <= node.clientWidth))
    await history.click()
    const title = first.getByRole('button', { name: tasks[0].name, exact: true })
    assert.equal(await first.locator('dl').count(), 0)
    await title.click()
    await first.locator('dl').waitFor()
    await title.click()
    assert.equal(await card(1).getByRole('button', { name: t('schedule.action.runNow') }).count(), 0)
    await card(2).getByRole('link', { name: t('automation.action.configure') }).waitFor()
    await card(3).getByRole('switch', { checked: false }).waitFor()
    await card(4).getByText(t('schedule.history.empty')).waitFor()
    await first.getByRole('button', { name: t('actions.more'), exact: true }).click()
    await page.getByRole('menuitem', { name: t('schedule.action.edit'), exact: true }).waitFor()
    await page.keyboard.press('Escape')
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
