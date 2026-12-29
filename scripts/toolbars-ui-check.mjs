import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { disabledAgents, startStack, t } from './checks/harness.mjs'

/**
 * The conversation toolbar and the rail keep the account's buttons in view and the rest in
 * « More »: defaults, pinning from the menu, putting away by right click, the customize window,
 * the layout surviving a reload, a signal carried by « More », the narrow row, and the rail's
 * Monitoring entry with its tabs.
 */
const shots = process.env.SILLAGE_SHOTS ?? '/var/tmp/sillage-toolbars-shots'
await mkdir(shots, { recursive: true })

const stack = await startStack({ config: disabledAgents('claude', 'codex', 'opencode', 'grok', 'copilot', 'antigravity') })
try {
  const { page, context } = stack
  page.setDefaultTimeout(15_000)
  // No CLI process: only the model catalog is stubbed, the thread and the settings are real.
  await page.route('**/api/agents/*/models*', (route) => route.fulfill({ json: {
    models: [{ value: 'test', displayName: 'Test model', description: '', hint: null, isDefault: true, efforts: [{ value: 'high', label: 'High' }], defaultEffort: 'high' }],
    modes: [], account: null, fetchedAt: Date.now(),
  } }))
  const projects = await (await context.request.get('/api/projects')).json()
  const project = projects.find((entry) => entry.name === 'Nimbus')
  const conversations = await (await context.request.get(`/api/projects/${project.id}/conversations`)).json()
  const hero = conversations.find((entry) => entry.title === 'Add offline caching for forecasts')

  // An action an agent proposed, waiting for review: the launcher's dot, carried by « More » once
  // the launcher is put away.
  let proposed = false
  await page.route('**/api/actions', async (route) => {
    const response = await route.fetch()
    const actions = await response.json()
    if (proposed) {
      actions.push({
        id: 'check-proposed', projectId: project.id, label: 'Lancer les tests', description: null, kind: 'task', command: 'pnpm test',
        subdir: null, url: null, status: 'proposed', agentConversationId: hero.id, agentConversationTitle: hero.title,
        createdAt: Date.now(), updatedAt: Date.now(), service: null, lastRun: null,
      })
    }
    await route.fulfill({ response, json: actions })
  })

  await page.goto(`/p/${project.id}/c/${hero.id}`)
  const toolbar = page.locator('[data-conversation-toolbar]')
  await toolbar.waitFor()
  // By attribute rather than role: an open menu or window hides the page from the accessibility
  // tree, and the bar behind it is what is checked.
  const button = (name) => toolbar.locator(`button[aria-label="${name}"]`)
  const more = toolbar.locator('[data-toolbar-more]')
  const menu = page.getByRole('menu')
  const openMenu = async (trigger) => { await trigger.click(); await menu.waitFor() }
  const closeMenu = async () => { await page.keyboard.press('Escape'); await menu.waitFor({ state: 'hidden' }) }
  /** The account has the layout: a page loaded again before that would come back with the former one. */
  const kept = (key, on) => page.waitForResponse((response) => response.request().method() === 'PATCH' && response.url().endsWith('/api/me/settings')
    && response.request().postData().includes(JSON.stringify({ key, on })))
  const entries = () => menu.locator('[data-more-entry]').evaluateAll((rows) => rows.map((row) => row.dataset.moreEntry))

  // Defaults: what is used mid-conversation in view, the occasional dialogs one click away.
  await button(t('conversation.search')).waitFor()
  await button(t('concentration.enter')).waitFor()
  assert.equal(await button(t('conversation.meta.details')).count(), 0)
  assert.equal(await button(t('export.title')).count(), 0)
  await page.screenshot({ path: join(shots, 'conversation-default.png') })
  await openMenu(more)
  assert.deepEqual((await entries()).slice(0, 3), ['turns', 'details', 'usage'])
  await page.screenshot({ path: join(shots, 'conversation-more.png') })
  await menu.getByRole('menuitem', { name: t('conversation.meta.details') }).click()
  const details = page.getByRole('dialog', { name: t('conversation.meta.details') })
  await details.waitFor()
  await page.keyboard.press('Escape')
  await details.waitFor({ state: 'hidden' })

  // The pin brings a button out, last in the bar, and the menu stays open. An open menu hides the
  // page from the accessibility tree: the button is looked for once it closes.
  await openMenu(more)
  await Promise.all([kept('export', true), menu.locator('[data-more-pin="export"]').click()])
  await menu.locator('[data-more-entry="export"]').waitFor({ state: 'detached' })
  await closeMenu()
  await button(t('export.title')).waitFor()
  const order = await toolbar.locator('[data-key]:visible, [data-toolbar-more]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-key') ?? 'more'))
  assert.equal(order[order.indexOf('more') - 1], 'export', `export sits just before More: ${order.join(' | ')}`)

  // The layout belongs to the account: it survives a reload.
  await page.reload()
  await button(t('export.title')).waitFor()

  // Right click puts a pinned button away, at the head of the menu.
  await button(t('conversation.search')).click({ button: 'right' })
  await page.getByRole('menuitem', { name: t('toolbar.unpin') }).click()
  await button(t('conversation.search')).waitFor({ state: 'detached' })
  await openMenu(more)
  assert.equal((await entries())[0], 'find')

  // The customize window: one switch per button, and the way back to the defaults.
  await menu.getByRole('menuitem', { name: t('toolbar.customize') }).click()
  const settings = page.getByRole('dialog', { name: t('toolbar.settings.title.conversation') })
  await settings.waitFor()
  await page.screenshot({ path: join(shots, 'conversation-customize.png') })
  await settings.getByRole('switch', { name: t('toolbar.pin', { item: t('toolbar.tool.concentration') }) }).click()
  await button(t('concentration.enter')).waitFor({ state: 'detached' })
  await settings.getByRole('button', { name: t('statusBar.settings.reset') }).click()
  await button(t('concentration.enter')).waitFor()
  await button(t('conversation.search')).waitFor()
  assert.equal(await button(t('export.title')).count(), 0)
  await page.keyboard.press('Escape')
  await settings.waitFor({ state: 'hidden' })

  // Focus mode hides the rest of the row: its way out stays in view, pinned or entered from « More ».
  for (const pinned of [true, false]) {
    if (pinned) await button(t('concentration.enter')).click()
    else {
      await button(t('concentration.enter')).click({ button: 'right' })
      await page.getByRole('menuitem', { name: t('toolbar.unpin') }).click()
      await button(t('concentration.enter')).waitFor({ state: 'detached' })
      await openMenu(more)
      await menu.getByRole('menuitem', { name: t('concentration.enter') }).click()
    }
    await button(t('concentration.exit')).click()
    await button(t('concentration.exit')).waitFor({ state: 'detached' })
  }

  // A signal waiting inside « More » shows on it.
  proposed = true
  await toolbar.locator(`button[aria-label^="${t('actions.launcher.label')}"]`).click({ button: 'right' })
  await Promise.all([kept('actions', false), page.getByRole('menuitem', { name: t('toolbar.unpin') }).click()])
  await page.reload()
  await toolbar.waitFor()
  await page.waitForFunction((label) => document.querySelector('[data-toolbar-more]')?.getAttribute('aria-label')?.includes(label), t('actions.badge.proposed'))
  await openMenu(more)
  assert.ok(await menu.locator('[data-more-entry="actions"] .bg-caution').count() === 1)
  await closeMenu()

  // The rail: Monitoring and the occasional entries wait in its « More ».
  const rail = page.locator('[data-nav-rail]')
  const railMore = rail.locator('[data-rail-more]')
  assert.equal(await rail.locator('[data-nav-space="supervision"]').count(), 0)
  assert.equal(await rail.locator('[data-quick-appearance]').count(), 0)
  await openMenu(railMore)
  assert.deepEqual(await entries(), ['benchmarks', 'automations', 'radio', 'supervision', 'appearance'])
  await page.screenshot({ path: join(shots, 'rail-more.png') })
  await menu.getByRole('menuitem', { name: t('supervision.title') }).click()
  await page.waitForURL('**/consumption')
  const tab = page.locator('[data-supervision-tab="resources"]')
  await tab.click()
  // The address changes first; the page is lazy, and the tab is remembered once it shows.
  await page.locator('[data-resources-page]').waitFor()
  assert.equal(await tab.evaluate((node) => node.getAttribute('aria-selected') ?? node.getAttribute('aria-current')), 'true')
  await page.screenshot({ path: join(shots, 'supervision-resources.png') })
  // Coming back through the rail reopens the last tab.
  await page.goto(`/p/${project.id}/c/${hero.id}`)
  await openMenu(railMore)
  await menu.locator('[data-more-pin="supervision"]').click()
  await closeMenu()
  await rail.locator('[data-nav-space="supervision"]').click()
  await page.locator('[data-resources-page]').waitFor()
  assert.equal(await rail.locator('[data-nav-space="supervision"]').getAttribute('aria-current'), 'page')

  // Appearance from the menu opens its panel beside « More », and it stays open.
  await openMenu(railMore)
  await menu.getByRole('menuitem', { name: t('settings.appearance.title') }).click()
  const panel = page.locator('[data-quick-appearance-panel]')
  await panel.waitFor()
  await page.waitForTimeout(300)
  assert.ok(await panel.isVisible(), 'the appearance panel stays open')
  const [panelBox, moreBox] = [await panel.boundingBox(), await railMore.boundingBox()]
  assert.ok(panelBox.x >= moreBox.x + moreBox.width - 1, 'the panel opens beside the rail')
  await page.screenshot({ path: join(shots, 'rail-appearance.png') })
  await page.keyboard.press('Escape')

  // A phone: the session's line above the field, and what does not fit waits in its sheet.
  const phone = await stack.newContext({ viewport: { width: 360, height: 760 }, hasTouch: true, isMobile: true })
  const small = await phone.newPage()
  await small.route('**/api/agents/*/models*', (route) => route.fulfill({ json: { models: [], modes: [], account: null, fetchedAt: Date.now() } }))
  await small.goto(`/p/${project.id}/c/${hero.id}`)
  const row = small.locator('[data-session-line]')
  await row.locator('[data-toolbar-more]').waitFor()
  const overflow = await row.evaluate((node) => node.scrollWidth - node.clientWidth)
  assert.ok(overflow <= 1, `the row does not scroll (${overflow}px)`)
  const [inLine, held] = [await row.locator('[data-tool]').count(), (await row.locator('[data-toolbar-more]').getAttribute('data-more-holds')).split(' ')]
  assert.ok(inLine >= 1, 'A pinned button stays in view, whatever the width')
  assert.ok(held.length > 0)
  await row.locator('[data-toolbar-more]').tap()
  for (const key of held) await small.locator(`[data-session-sheet] [data-tool="${key}"]`).waitFor()
  await small.screenshot({ path: join(shots, 'phone-conversation.png') })

  assert.deepEqual(stack.errors, [])
  console.log(`toolbars UI check passed; shots in ${shots}`)
} finally {
  await stack.stop()
}
