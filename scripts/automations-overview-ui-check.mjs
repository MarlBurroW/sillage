import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { disabledAgents, startStack, t } from './checks/harness.mjs'
import { pinRailEntries } from './checks/toolbar.mjs'

/**
 * Every automation in one place (card:341): the rail's Automations space and its column grouped by
 * project, the page's project filter, a task's own page kept in that space, the project's view
 * filtered with its way to all of them, the address notifications use for a scheduled task (it
 * used to say the automation no longer existed), creating from the column in a chosen project,
 * the palette leading to the task, and the phone drawer. Personal automations (card:342) head the
 * column and the page in a group of their own, have their filter, are created from the same menu
 * outside every project, and keep their page in the space. No agent runs: tasks are cron-dated.
 */
const shots = process.env.SILLAGE_SHOTS ?? '/var/tmp/sillage-automations-overview-shots'
await mkdir(shots, { recursive: true })

const stack = await startStack({ config: disabledAgents('claude', 'codex', 'opencode', 'grok', 'copilot', 'antigravity') })
try {
  const { page, context } = stack
  page.setDefaultTimeout(15_000)
  // No CLI process: the form only needs a model catalog to offer.
  await context.route('**/api/agents/*/models*', (route) => route.fulfill({ json: {
    models: [{ value: 'test', displayName: 'Test model', description: '', hint: null, isDefault: true, efforts: [{ value: 'high', label: 'High' }], defaultEffort: 'high' }],
    modes: [], account: null, fetchedAt: Date.now(),
  } }))
  const projects = await (await context.request.get('/api/projects')).json()
  const nimbus = projects.find((entry) => entry.name === 'Nimbus')
  const atlas = projects.find((entry) => entry.name === 'Atlas API')
  const docs = projects.find((entry) => entry.name === 'Docs')
  const watch = (await (await context.request.get('/api/schedules')).json()).find((task) => task.name === 'CLI release watch')
  assert.ok(watch && watch.projectId === nimbus.id, 'the demo seed has its weekly watch in Nimbus')
  const created = await context.request.post(`/api/projects/${atlas.id}/schedules`, { data: {
    name: 'Rapport de dépendances', agent: 'claude', config: watch.config, prompt: 'Liste les dépendances à mettre à jour.',
    cadence: { kind: 'cron', expression: '0 9 1 1 *' }, overlapPolicy: 'skip', maxDurationMinutes: 20,
  } })
  assert.ok(created.ok(), await created.text())
  const report = await created.json()
  const personalCreated = await context.request.post('/api/schedules', { data: {
    name: 'Revue de mes notes', agent: 'claude', config: watch.config, prompt: 'Résume mes notes de la semaine.',
    cadence: { kind: 'cron', expression: '0 8 1 1 *' }, overlapPolicy: 'skip', maxDurationMinutes: 20,
  } })
  assert.ok(personalCreated.ok(), await personalCreated.text())
  const notes = await personalCreated.json()
  assert.equal(notes.projectId, null)
  const personal = t('schedule.personal')

  // Kept in view for this check; by default the entry waits in « More » (toolbars-ui-check).
  await pinRailEntries(context.request, ['automations'])
  await page.goto('/wall')
  const rail = page.locator('[data-nav-rail]')
  await rail.locator('[data-nav-space="automations"]').click()
  await page.waitForURL('**/automations')
  const column = page.locator('[data-nav-column="automations"] [data-sidebar-automations]')
  await column.waitFor()
  await rail.locator('[data-nav-space="automations"][aria-current="page"]').waitFor()
  // The column: the personal tasks first, then every project's tasks under it, in the rail's order.
  await column.locator('[data-automation-project="Atlas API"] [data-automation="Rapport de dépendances"]').waitFor()
  await column.locator(`[data-automation-project="${personal}"] [data-automation="Revue de mes notes"]`).waitFor()
  assert.deepEqual(await column.locator('[data-automation-project]').evaluateAll((nodes) => nodes.map((node) => node.dataset.automationProject)), [personal, 'Nimbus', 'Atlas API'])
  // The page: the same groups, each task's card under its project.
  const main = page.locator('main')
  await main.locator('[data-automation-group="Nimbus"] [data-schedule="CLI release watch"]').waitFor()
  await main.locator('[data-automation-group="Atlas API"] [data-schedule="Rapport de dépendances"]').waitFor()
  await main.locator(`[data-automation-group="${personal}"] [data-schedule="Revue de mes notes"]`).waitFor()
  assert.equal(await main.locator('[data-automation-group]').first().getAttribute('data-automation-group'), personal)
  await page.screenshot({ path: join(shots, 'all-automations.png') })

  // A project's heading in the column filters the page, and says which one is shown.
  await column.locator('[data-automation-project="Atlas API"]').getByRole('link', { name: /Atlas API/ }).click()
  await page.waitForURL(`**/automations?project=${atlas.id}`)
  await main.locator('[data-schedule="CLI release watch"]').waitFor({ state: 'detached' })
  await main.locator('[data-automation-group]').first().waitFor({ state: 'detached' })
  await main.locator('[data-schedule="Rapport de dépendances"]').waitFor()
  await column.locator('[data-automation-project="Atlas API"] .nav-heading-link[aria-current="page"]').waitFor()
  // The page's filter offers the personal tasks too, and brings every task back.
  await main.getByRole('combobox').click()
  await page.getByRole('option', { name: personal, exact: true }).click()
  await page.waitForURL('**/automations?project=personal')
  await main.locator('[data-schedule="Rapport de dépendances"]').waitFor({ state: 'detached' })
  await main.locator('[data-schedule="Revue de mes notes"]').waitFor()
  await column.locator(`[data-automation-project="${personal}"] .nav-heading-link[aria-current="page"]`).waitFor()
  await main.getByRole('combobox').click()
  await page.getByRole('option', { name: t('schedule.filter.all'), exact: true }).click()
  await page.waitForURL((url) => url.pathname === '/automations' && !url.searchParams.has('project'))
  await main.locator('[data-schedule="CLI release watch"]').waitFor()

  // A personal task's page says it belongs to no project, and leads back to the space.
  await column.locator('[data-automation="Revue de mes notes"]').click()
  await page.waitForURL(`**/automations/${notes.id}`)
  await main.locator('header').getByText(t('schedule.personal.one'), { exact: true }).waitFor()
  await main.locator('[data-schedule="Revue de mes notes"]').waitFor()
  await page.screenshot({ path: join(shots, 'personal-task.png') })
  await main.getByRole('link', { name: t('automation.back'), exact: true }).click()
  await page.waitForURL((url) => url.pathname === '/automations')

  // A task's page stays in the space: the column remains, its row marked, the history open.
  await column.locator('[data-automation="CLI release watch"]').click()
  await page.waitForURL(`**/automations/${watch.id}`)
  await column.locator('[data-automation="CLI release watch"][aria-current="page"]').waitFor()
  const card = main.locator('[data-schedule="CLI release watch"]')
  await card.locator('button[aria-expanded="true"]').filter({ hasText: t('schedule.history', { count: watch.runs.length }) }).waitFor()
  assert.ok(watch.runs.length > 0, 'the demo watch has runs')
  await card.locator(`a[href="/p/${nimbus.id}/c/${watch.runs[0].conversationId}"]`).waitFor()
  await page.screenshot({ path: join(shots, 'task-page.png') })
  await main.getByRole('link', { name: t('automation.back'), exact: true }).click()
  await page.waitForURL((url) => url.pathname === '/automations')

  // The address a failure notification gives a scheduled task shows it, inside its project.
  await page.goto(`/p/${nimbus.id}/schedules/${watch.id}`)
  await main.locator('[data-schedule="CLI release watch"]').waitFor()
  assert.equal(await main.getByText(t('automation.notFound'), { exact: true }).count(), 0)
  await page.locator(`[data-nav-column="project:${nimbus.id}"]`).waitFor()
  await main.getByRole('link', { name: t('automation.back'), exact: true }).click()
  await page.waitForURL(`**/p/${nimbus.id}/schedules`)
  // The project's view lists its own, and leads to all of them.
  await main.locator('[data-all-automations]').waitFor()
  await main.locator('[data-schedule="CLI release watch"]').waitFor()
  assert.equal(await main.locator('[data-schedule="Rapport de dépendances"]').count(), 0)
  await main.locator('[data-all-automations]').click()
  await page.waitForURL('**/automations')

  // Creating from the column asks for the project first, then opens the form for it.
  await page.locator('[data-nav-column] .nav-column-head').getByRole('button', { name: t('schedule.new'), exact: true }).click()
  const menu = page.getByRole('menu')
  await menu.getByText(t('schedule.new.inProject'), { exact: true }).waitFor()
  await menu.getByRole('menuitem', { name: 'Docs', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(t('schedule.form.name'), { exact: true }).fill('Relecture des liens')
  await dialog.getByLabel(t('schedule.form.prompt'), { exact: true }).fill('Vérifie les liens cassés de la documentation.')
  await page.waitForURL((url) => url.pathname === '/automations' && !url.searchParams.has('new'))
  const saved = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith(`/api/projects/${docs.id}/schedules`))
  await dialog.getByRole('button', { name: t('schedule.form.create'), exact: true }).click()
  assert.ok((await saved).ok())
  await dialog.waitFor({ state: 'hidden' })
  await column.locator('[data-automation-project="Docs"] [data-automation="Relecture des liens"]').waitFor()

  // The same menu makes a personal one, outside every project: the form says where it goes.
  await page.locator('[data-nav-column] .nav-column-head').getByRole('button', { name: t('schedule.new'), exact: true }).click()
  await page.getByRole('menu').getByRole('menuitem', { name: new RegExp(t('schedule.new.personal')) }).click()
  await page.waitForURL((url) => url.pathname === '/automations' && !url.searchParams.has('new'))
  await dialog.locator('[data-schedule-place]').filter({ hasText: t('schedule.personal.one') }).waitFor()
  await dialog.getByLabel(t('schedule.form.name'), { exact: true }).fill('Tri du courrier')
  await dialog.getByLabel(t('schedule.form.prompt'), { exact: true }).fill('Trie mes courriels du jour.')
  await page.screenshot({ path: join(shots, 'personal-form.png') })
  const personalSaved = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/schedules')
  await dialog.getByRole('button', { name: t('schedule.form.create'), exact: true }).click()
  const mail = await (await personalSaved).json()
  assert.equal(mail.projectId, null)
  await dialog.waitFor({ state: 'hidden' })
  await column.locator(`[data-automation-project="${personal}"] [data-automation="Tri du courrier"]`).waitFor()

  // The palette finds a task by name and opens it, not its project's list.
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: t('shell.search'), exact: true })
  await palette.getByRole('combobox').fill('Rapport de dépendances')
  await palette.getByRole('option').filter({ hasText: 'Rapport de dépendances' }).first().waitFor()
  await page.keyboard.press('Enter')
  await page.waitForURL(`**/p/${atlas.id}/schedules/${report.id}`)
  await main.locator('[data-schedule="Rapport de dépendances"]').waitFor()
  // A personal one opens in the Automations space: it has no project to open in.
  await page.keyboard.press('Control+k')
  await palette.getByRole('combobox').fill('Revue de mes notes')
  await palette.getByRole('option').filter({ hasText: 'Revue de mes notes' }).first().waitFor()
  await page.keyboard.press('Enter')
  await page.waitForURL(`**/automations/${notes.id}`)
  await main.locator('[data-schedule="Revue de mes notes"]').waitFor()

  // On a phone, the drawer lists the space beside its rail; a row closes it on the task.
  const phone = await stack.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const mobile = await phone.newPage()
  mobile.setDefaultTimeout(15_000)
  await mobile.goto('/automations')
  await mobile.locator('main [data-automation-group="Nimbus"]').waitFor()
  // One way to the drawer: the page's own header, not the shell's generic bar above it.
  assert.equal(await mobile.locator('[data-navigation-trigger]').count(), 1)
  // The header's controls stay on screen: the page clips its overflow, so measure them.
  for (const control of [mobile.locator('main header').getByRole('button', { name: t('schedule.new'), exact: true }), mobile.locator('main header').getByRole('combobox')]) {
    const box = await control.boundingBox()
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390 + 1, 'a header control leaves the phone screen')
  }
  // The drawer slides: shots wait until it stands still.
  const drawerAt = (left) => mobile.waitForFunction((target) => {
    const aside = document.querySelector('[data-nav-rail]')?.closest('aside')
    return aside && Math.abs(aside.getBoundingClientRect().left - target) < 1
  }, left)
  await mobile.locator('[data-navigation-trigger]').first().click()
  const drawerColumn = mobile.locator('[data-sidebar-automations]')
  await drawerColumn.waitFor()
  await drawerAt(0)
  await mobile.screenshot({ path: join(shots, 'phone-drawer.png') })
  await drawerColumn.locator('[data-automation="CLI release watch"]').click()
  await mobile.waitForURL(`**/automations/${watch.id}`)
  // The drawer slides away rather than unmounting: the page behind it stops being inert.
  await mobile.locator('.app-main:not([inert])').waitFor()
  await mobile.locator('main [data-schedule="CLI release watch"]').waitFor()
  await drawerAt(-390)
  assert.equal(await mobile.locator('[data-navigation-trigger]').count(), 1)
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'nothing overflows the phone width')
  await mobile.screenshot({ path: join(shots, 'phone-task.png') })
  await phone.close()

  assert.deepEqual(stack.errors, [])
  console.log(`automations overview: ok (screenshots in ${shots})`)
} finally {
  await stack.stop()
}
