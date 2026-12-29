import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { disabledAgents, startStack, t } from './checks/harness.mjs'
import { pinRailEntries } from './checks/toolbar.mjs'

/**
 * Every automation in one place (card:341): the rail's Automations space, a page alone with every
 * project's tasks under its name and a filter by project, a task's own page in its project (the
 * space's address for it leads there), the project's view filtered with its way to all of them, the address notifications use for a scheduled
 * task (it used to say the automation no longer existed), creating from the page in a chosen project,
 * the palette leading to the task, and the phone. Personal automations (card:342) have a group of
 * their own, their filter, are created from the same window outside every project, and keep their
 * page in the space. No agent runs: tasks are cron-dated.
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
  await rail.locator('[data-nav-space="automations"][aria-current="page"]').waitFor()
  // Every task under the name of its project, the personal ones in a group of their own. No column repeats them.
  const main = page.locator('main')
  const line = (name) => main.locator(`[data-schedule="${name}"]`)
  await main.locator('[data-automation-group="Nimbus"] [data-schedule="CLI release watch"]').waitFor()
  await main.locator('[data-automation-group="Atlas API"] [data-schedule="Rapport de dépendances"]').waitFor()
  await main.locator(`[data-automation-group="${personal}"] [data-schedule="Revue de mes notes"]`).waitFor()
  assert.deepEqual(await main.locator('[data-automation-group]').evaluateAll((nodes) => nodes.map((node) => node.dataset.automationGroup)), [personal, 'Nimbus', 'Atlas API'])
  assert.equal(await page.locator('[data-nav-column]').count(), 0)
  await page.screenshot({ path: join(shots, 'all-automations.png') })

  // The strip's filter keeps one project, and says which; it offers the personal tasks too, and brings every task back.
  const filter = main.locator('[data-automation-filter]')
  const only = async (name) => { await filter.click(); await page.getByRole('menuitem', { name, exact: true }).click() }
  await only('Atlas API')
  await page.waitForURL(`**/automations?project=${atlas.id}`)
  await line('CLI release watch').waitFor({ state: 'detached' })
  await line('Rapport de dépendances').waitFor()
  await filter.getByText('Atlas API', { exact: true }).waitFor()
  await only(personal)
  await page.waitForURL('**/automations?project=personal')
  await line('Rapport de dépendances').waitFor({ state: 'detached' })
  await line('Revue de mes notes').waitFor()
  await only(t('automations.project.all'))
  await page.waitForURL((url) => url.pathname === '/automations' && !url.searchParams.has('project'))
  await line('CLI release watch').waitFor()

  // A personal task's page says it belongs to no project, and leads back to the space.
  const back = () => main.locator('header').getByRole('link', { name: t('schedule.title'), exact: true }).click()
  await line('Revue de mes notes').getByRole('link', { name: /^Revue de mes notes/ }).click()
  await page.waitForURL(`**/automations/${notes.id}`)
  await main.locator('header').getByText(t('automations.task.personal'), { exact: true }).waitFor()
  await main.getByRole('heading', { name: 'Revue de mes notes', level: 1 }).waitFor()
  await page.screenshot({ path: join(shots, 'personal-task.png') })
  await back()
  await page.waitForURL((url) => url.pathname === '/automations')

  // A project's task has one page, in its project, with every run and its session.
  await line('CLI release watch').getByRole('link', { name: /^CLI release watch/ }).click()
  await page.waitForURL(`**/p/${nimbus.id}/schedules/${watch.id}`)
  await page.locator(`[data-nav-column="project:${nimbus.id}"]`).waitFor()
  assert.ok(watch.runs.length > 0, 'the demo watch has runs')
  await main.locator('[data-run-line]').first().waitFor()
  assert.equal(await main.locator('[data-run-line]').count(), watch.runs.length)
  await main.locator(`a[href="/p/${nimbus.id}/c/${watch.runs[0].conversationId}"]`).waitFor()
  await page.screenshot({ path: join(shots, 'task-page.png') })
  // Back from the page is back to the list it was opened from.
  await page.goBack()
  await page.waitForURL((url) => url.pathname === '/automations')
  // Its address in the space, kept in bookmarks, leads to that same page.
  await page.goto(`/automations/${watch.id}`)
  await page.waitForURL(`**/p/${nimbus.id}/schedules/${watch.id}`)

  // The address a failure notification gives a scheduled task shows it, inside its project.
  await page.goto(`/p/${nimbus.id}/schedules/${watch.id}`)
  await main.getByRole('heading', { name: 'CLI release watch', level: 1 }).waitFor()
  assert.equal(await main.getByText(t('automation.notFound'), { exact: true }).count(), 0)
  await page.locator(`[data-nav-column="project:${nimbus.id}"]`).waitFor()
  await back()
  await page.waitForURL(`**/p/${nimbus.id}/schedules`)
  // The project's view lists its own, and leads to all of them.
  await line('CLI release watch').waitFor()
  assert.equal(await line('Rapport de dépendances').count(), 0)
  await main.locator('[data-all-automations]').click()
  await page.waitForURL('**/automations')

  // Both bars offer New. Only the overview can choose a project, once its filter is back.
  await filter.waitFor()
  // Creating from here asks where it goes, in the window that writes it.
  const dialog = page.getByRole('dialog')
  const place = async (name) => {
    await main.locator('[data-new-automation]').click()
    await dialog.getByRole('combobox', { name: t('automations.form.place') }).click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  await place('Docs')
  await dialog.getByRole('textbox', { name: t('schedule.form.name'), exact: true }).fill('Relecture des liens')
  await dialog.getByRole('textbox', { name: t('schedule.form.prompt'), exact: true }).fill('Vérifie les liens cassés de la documentation.')
  const saved = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith(`/api/projects/${docs.id}/schedules`))
  await dialog.getByRole('button', { name: t('automations.form.create'), exact: true }).click()
  assert.ok((await saved).ok())
  await dialog.waitFor({ state: 'hidden' })
  await main.locator('[data-automation-group="Docs"] [data-schedule="Relecture des liens"]').waitFor()

  // The same window makes a personal one, outside every project.
  await place(t('automations.form.place.personal'))
  await dialog.getByRole('textbox', { name: t('schedule.form.name'), exact: true }).fill('Tri du courrier')
  await dialog.getByRole('textbox', { name: t('schedule.form.prompt'), exact: true }).fill('Trie mes courriels du jour.')
  await page.screenshot({ path: join(shots, 'personal-form.png') })
  const personalSaved = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/schedules')
  await dialog.getByRole('button', { name: t('automations.form.create'), exact: true }).click()
  const mail = await (await personalSaved).json()
  assert.equal(mail.projectId, null)
  await dialog.waitFor({ state: 'hidden' })
  await main.locator(`[data-automation-group="${personal}"] [data-schedule="Tri du courrier"]`).waitFor()

  // The palette finds a task by name and opens it, not its project's list.
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: t('shell.search'), exact: true })
  await palette.getByRole('combobox').fill('Rapport de dépendances')
  await palette.getByRole('option').filter({ hasText: 'Rapport de dépendances' }).first().waitFor()
  await page.keyboard.press('Enter')
  await page.waitForURL(`**/p/${atlas.id}/schedules/${report.id}`)
  await main.getByRole('heading', { name: 'Rapport de dépendances', level: 1 }).waitFor()
  // A personal one opens in the Automations space: it has no project to open in.
  await page.keyboard.press('Control+k')
  await palette.getByRole('combobox').fill('Revue de mes notes')
  await palette.getByRole('option').filter({ hasText: 'Revue de mes notes' }).first().waitFor()
  await page.keyboard.press('Enter')
  await page.waitForURL(`**/automations/${notes.id}`)
  await main.getByRole('heading', { name: 'Revue de mes notes', level: 1 }).waitFor()

  // On a phone, the space is a list: a row opens the task, and the chevron comes back.
  const phone = await stack.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const mobile = await phone.newPage()
  mobile.setDefaultTimeout(15_000)
  await mobile.goto('/automations')
  await mobile.locator('main [data-automation-group="Nimbus"]').waitFor()
  // The root of a space: the bar under it, and nothing to go back to.
  await mobile.locator('[data-bottom-bar-root]').waitFor()
  assert.equal(await mobile.locator('[data-back]').count(), 0)
  // The header's controls stay on screen: the page clips its overflow, so measure them.
  for (const name of ['schedule.new', 'schedule.filter']) {
    const control = mobile.locator('main [data-screen-header]').getByRole('button', { name: t(name), exact: true })
    const box = await control.boundingBox()
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390 + 1, 'a header control leaves the phone screen')
  }
  await mobile.screenshot({ path: join(shots, 'phone-list.png') })
  await mobile.locator('main').getByText('CLI release watch', { exact: true }).first().tap()
  await mobile.waitForURL(`**/automations/${watch.id}`)
  // The row it came from has the same name, and stays until the page is drawn.
  await mobile.locator('main [data-back]').waitFor()
  await mobile.locator('main [data-schedule="CLI release watch"]').waitFor()
  assert.equal(await mobile.locator('[data-back]').count(), 1, 'One way back')
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'nothing overflows the phone width')
  await mobile.screenshot({ path: join(shots, 'phone-task.png') })
  await phone.close()

  assert.deepEqual(stack.errors, [])
  console.log(`automations overview: ok (screenshots in ${shots})`)
} finally {
  await stack.stop()
}
