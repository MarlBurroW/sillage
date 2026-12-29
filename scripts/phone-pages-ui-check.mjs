import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { disabledAgents, startStack, t } from './checks/harness.mjs'
import { fingerOn } from './checks/touch.mjs'

/*
 * Every page of a phone beside the sessions, the board and the conversations: one bar on each of
 * them, whatever the address, with the large title at a root and the chevron everywhere else;
 * nothing wider than a narrow phone, large text included; Activity as a list one answers from, or
 * as the wall, remembered; the rows of Notifications under a finger; Settings; a project; the pages
 * before a session. Then what a computer keeps: its tabs on their own ground, and a window whose
 * first focus is a field rather than the info button.
 */
const shots = process.env.SILLAGE_UI_SHOTS
if (shots) await mkdir(shots, { recursive: true })
const stack = await startStack({ config: disabledAgents('codex', 'opencode', 'grok', 'copilot', 'antigravity') })
const errors = []
const settled = (ms = 350) => delay(ms)

/** Messages of an automation, as its runs leave them. */
function seedNotifications(projectId) {
  const db = new DatabaseSync(join(stack.data, 'data', 'sillage.db'))
  const user = db.prepare("select id from users where username = 'alex'").get()
  const insert = db.prepare(`insert into notification_records
    (id, user_id, project_id, kind, source_type, source_id, tag, title, body, url, data, actions, created_at, updated_at, read_at, resolved_at)
    values (?, ?, ?, 'notice', 'schedule', 'watch', ?, ?, ?, '/', ?, '[]', ?, ?, ?, null)`)
  const now = Date.now()
  for (const [index, title] of ['Fiche validée', 'Nouvelle version sortie', 'Rapport prêt', 'Vieille nouvelle'].entries()) {
    const at = now - (index + 1) * 60_000
    insert.run(`note-${index}`, user.id, projectId, `note-${index}`, title, 'Détail', JSON.stringify({ kind: 'notice', title, body: 'Détail', conversationId: null, projectId, projectName: 'Nimbus', sourceLabel: 'Veille', sourceKind: 'schedule' }), at, at, index === 3 ? now : null)
  }
  db.close()
}

try {
  const api = async (method, path, data) => {
    const response = await stack.context.request.fetch(path, { method, data })
    assert.ok(response.ok(), `${method} ${path} ${response.status()}`)
    return response.status() === 204 ? null : response.json()
  }
  await api('PATCH', '/api/me/settings', { whatsNew: { lastSeenVersion: null, showAfterUpdate: false } })
  const projects = await api('GET', '/api/projects')
  const project = projects.find((entry) => entry.name === 'Nimbus')
  const [task] = await api('GET', '/api/schedules')
  assert.ok(project && task, 'The demo has a project and an automation')
  const webhook = await api('POST', `/api/projects/${project.id}/schedules`, {
    name: 'Issues à traiter', prompt: 'Traite {{payload.issue.title}}', agent: task.agent, config: task.config,
    cadence: { kind: 'webhook' }, webhook: { template: 'github_issue_label' },
  })
  seedNotifications(project.id)

  const open = async (viewport, options = {}) => {
    const context = await stack.newContext({ viewport, hasTouch: true, isMobile: true, colorScheme: 'dark', ...options })
    const page = await context.newPage()
    page.setDefaultTimeout(20_000)
    page.on('pageerror', (error) => errors.push(error.message))
    return { context, page }
  }
  const { page } = await open({ width: 360, height: 740 })
  const finger = await fingerOn(page)
  const shot = async (name) => { if (shots) await page.screenshot({ path: join(shots, `phone-pages-${name}.png`) }) }
  const header = page.locator('[data-screen-header]')
  const back = page.locator('[data-back]')
  const chip = (name) => header.getByRole('tab', { name }).or(header.getByRole('link', { name }))

  /** The page's bar, what goes past the screen, and any other bar or menu button in sight. */
  const inspect = () => page.evaluate(() => {
    const seen = (node) => { const box = node.getBoundingClientRect(); return box.width > 0 && box.height > 0 }
    const wide = []
    for (const node of document.querySelectorAll('[data-screen] *')) {
      const box = node.getBoundingClientRect()
      if (box.width === 0 || box.right <= innerWidth + 1) continue
      // What scrolls sideways or is cut on purpose has its own end.
      let held = false
      for (let up = node.parentElement; up && !up.matches('[data-screen]'); up = up.parentElement) held ||= getComputedStyle(up).overflowX !== 'visible' && up.getBoundingClientRect().right <= innerWidth + 1
      if (!held) wide.push(`${node.tagName}.${String(node.className).slice(0, 60)}`)
    }
    // The list passes under the bar, and starts where it ends: a padding of its own would hide its first lines.
    const bar = document.querySelector('[data-screen-header]:not([data-flow])')?.getBoundingClientRect().bottom ?? 0
    const under = [...document.querySelectorAll('[data-screen] .scroll-y')].filter(seen)
      .filter((node) => node.getBoundingClientRect().top + parseFloat(getComputedStyle(node).paddingTop) < bar - 1)
      .map((node) => `${node.tagName}.${node.className.slice(0, 60)}`)
    return {
      under,
      headers: [...document.querySelectorAll('[data-screen-header]')].filter(seen).length,
      large: Boolean(document.querySelector('[data-screen-header][data-large]')),
      back: Boolean(document.querySelector('[data-screen-header] [data-back]')),
      title: document.querySelector('[data-screen-header] h1')?.textContent?.trim() ?? '',
      wide: wide.slice(0, 3),
      page: document.documentElement.scrollWidth <= innerWidth,
    }
  })
  /** As a link would, without starting the app again: there are dozens of pages to see. */
  const visit = (path) => page.evaluate((path) => {
    history.pushState({ idx: 1 }, '', path)
    dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
  }, path)
  const check = async (path, root) => {
    await visit(path)
    await settled(150)
    await header.first().waitFor()
    // The page itself, not the bar that stands in while its code is on its way.
    await page.waitForFunction(() => !document.querySelector('[data-page-loading]') && document.querySelector('[data-screen-header] h1')?.textContent?.trim())
    await settled(200)
    const found = await inspect()
    assert.deepEqual({ headers: found.headers, wide: found.wide, under: found.under, page: found.page }, { headers: 1, wide: [], under: [], page: true }, `${path}: ${JSON.stringify(found)}`)
    assert.equal(found.back, !root, `${path}: ${root ? 'a root has no way back' : 'the chevron leads back'}`)
    assert.equal(found.large, root, `${path}: the large title is the root's`)
  }

  // One bar per page, at 360 px.
  await page.goto('/notifications')
  await header.first().waitFor()
  for (const root of ['/wall', '/notifications', '/automations', '/benchmarks', '/services', '/settings']) await check(root, true)
  const conversationless = ['/notifications/note-3', '/decisions', `/automations/${task.id}`, '/benchmarks/new', '/resources', '/consumption', '/discussions/memory', '/discussions/files', '/projects/new']
  for (const path of conversationless) await check(path, path === '/resources' || path === '/consumption')
  for (const view of ['section=connection', 'section=trigger', 'section=prompt', 'section=agent', 'section=guards', 'view=test', 'view=history']) await check(`/automations/${webhook.id}?${view}`, false)
  for (const section of ['general', 'agents', 'instructions', 'memory', 'skills', 'mcp', 'browsers', 'worktrees']) await check(`/p/${project.id}?section=${section}`, false)

  // Settings: rows that say their value, a search that keeps the few that match, and every section, also with large text.
  await visit('/settings')
  const list = page.locator('[data-settings-list]')
  const rows = list.getByRole('link')
  await rows.first().waitFor()
  await rows.filter({ hasText: t('settings.section.account') }).filter({ hasText: 'Alex' }).waitFor()
  const sections = await rows.evaluateAll((links) => links.map((link) => link.getAttribute('href')))
  assert.ok(sections.length > 20, `Every section is a row: ${sections.length}`)
  await list.getByRole('searchbox').fill(t('settings.section.appearance'))
  await page.waitForFunction((count) => document.querySelectorAll('[data-settings-list] a').length < count, sections.length)
  await rows.filter({ hasText: t('settings.section.appearance') }).tap()
  await page.waitForURL('**/settings/apparence*')
  await back.tap()
  await page.waitForURL('**/settings')
  for (const path of sections) await check(path, false)
  await page.evaluate(() => document.documentElement.style.setProperty('font-size', '22px', 'important'))
  for (const path of ['/settings', '/settings/general', '/settings/apparence', '/settings/notifications', '/settings/claude?section=defaults', '/settings/claude?section=accounts', '/settings/voix', '/settings/api', '/settings/git', '/settings/comptes', '/settings/stockage', `/p/${project.id}`]) await check(path, path === '/settings')
  await shot('large-text')
  // Boxes that share a row hold their text, a cost in the thousands included.
  await page.evaluate(() => document.documentElement.style.setProperty('--sg-text-size', '24px'))
  const spilled = (selector) => page.locator(selector).evaluateAll((boxes) => boxes.filter((box) => {
    const text = document.createRange()
    text.selectNodeContents(box)
    const [inside, around] = [text.getBoundingClientRect(), box.getBoundingClientRect()]
    return inside.left < around.left + 4 || inside.right > around.right - 4
  }).map((box) => box.textContent))
  const cards = await api('GET', `/api/projects/${project.id}/cards`)
  await visit(`/p/${project.id}/board?carte=${cards.find((entry) => entry.column === 'in_progress').number}`)
  await page.locator('.phone-dock button').first().waitFor()
  assert.equal(await page.locator('.phone-dock button').count(), 2)
  assert.deepEqual(await spilled('.phone-dock button'), [])
  await visit('/consumption')
  const figures = page.locator('dl dd:nth-of-type(1)')
  await figures.first().waitFor()
  await figures.first().evaluate((figure) => { figure.textContent = '1\u202f178,83\u00a0$US'; figure.style.width = 'max-content' })
  assert.ok(await figures.first().evaluate((figure) => figure.getBoundingClientRect().right <= figure.parentElement.getBoundingClientRect().right - parseFloat(getComputedStyle(figure.parentElement).paddingRight) + 1), 'A cost stays in its tile')

  const { page: tall, context: tallContext } = await open({ width: 440, height: 894 })
  const thumb = await fingerOn(tall)
  const tallHeader = tall.locator('[data-screen-header]')

  // Activity: a list first, answered in place, its chips, then the wall, kept for this phone.
  const answered = []
  await tallContext.route('**/api/conversations/*/permissions/*', (route) => {
    answered.push(route.request().postDataJSON())
    return route.fulfill({ status: 204 })
  })
  await tall.goto('/wall')
  const waiting = tall.locator('[data-activity-section="awaiting"] [data-activity-request="permission"]')
  await waiting.waitFor()
  await tall.locator('[data-activity-section="running"]').waitFor()
  const allow = waiting.getByRole('button', { name: t('permission.allow'), exact: true })
  const button = await allow.boundingBox()
  assert.ok(button.height >= 40, `The answer fits a thumb: ${button.height}`)
  await allow.tap()
  await tall.waitForFunction(() => true)
  for (let i = 0; i < 100 && answered.length === 0; i++) await delay(50)
  assert.deepEqual(answered, [{ decision: 'allowed', scope: 'once' }], 'Answered from the list, once')
  assert.equal(new URL(tall.url()).pathname, '/wall', 'and without leaving it')
  await tallHeader.getByRole('tab', { name: t('activityList.tab.awaiting') }).tap()
  await tall.waitForURL('**/wall?show=awaiting')
  await tall.locator('[data-activity-section="running"]').waitFor({ state: 'detached' })
  await tall.locator('[data-activity-wall]').tap()
  await tall.locator('.wall-grid').waitFor()
  await tall.reload()
  await tall.locator('.wall-grid').waitFor()
  await tallHeader.getByRole('button', { name: t('activityList.list') }).tap()
  await tall.locator('[data-activity-screen]').waitFor()
  await tall.reload()
  await tall.locator('[data-activity-screen]').waitFor()

  // Notifications: a row dragged aside shows what it does, pushed the other way it is read, held it opens its menu.
  await tall.goto('/notifications')
  const notes = tall.locator('[data-notification-row]')
  const note = (title) => notes.filter({ hasText: title })
  await note('Fiche validée').waitFor()
  assert.equal(await notes.count(), 4)
  const swipe = async (locator, from, to) => {
    const box = await locator.boundingBox()
    const y = box.y + box.height / 2
    await thumb.down([from, y])
    await thumb.move([to, y], { ms: 220 })
    await delay(120)
    await thumb.up()
    await settled()
  }
  const remove = tall.locator('[data-swipe-open] .swipe-action').filter({ hasText: t('notifications.delete.one') })
  await swipe(note('Fiche validée'), 380, 240)
  await remove.waitFor()
  assert.equal(new URL(tall.url()).pathname, '/notifications', 'A drag never opens the row')
  // Another row opens in its place; its button then deletes.
  await swipe(note('Rapport prêt'), 380, 240)
  assert.equal(await tall.locator('[data-swipe-open]').count(), 1, 'One row open at a time')
  await remove.tap()
  await note('Rapport prêt').waitFor({ state: 'detached' })
  assert.equal(await note('Nouvelle version sortie').getAttribute('data-unread'), 'true')
  await swipe(note('Nouvelle version sortie'), 120, 290)
  await tall.waitForFunction(() => !document.querySelector('[data-unread][href$="note-1"]'))
  await thumb.hold(note('Fiche validée'))
  await tall.getByRole('menuitem', { name: t('notifications.delete.this'), exact: true }).waitFor()
  await tall.keyboard.press('Escape')
  await tall.locator('[role=menu]').waitFor({ state: 'detached' })
  await tallHeader.getByRole('tab', { name: t('notifications.filter.unread') }).tap()
  await note('Vieille nouvelle').waitFor({ state: 'detached' })
  await note('Fiche validée').tap()
  await tall.waitForURL('**/notifications/note-0')
  await tall.locator('[data-back]').tap()
  await tall.waitForURL(/\/notifications(\?|$)/)

  // A project: its sections are chips, which add no page to go back through; leaving it is asked first.
  await tall.goto(`/p/${project.id}/sessions`)
  await tall.goto(`/p/${project.id}`)
  await tallHeader.getByRole('link', { name: t('project.section.memory') }).or(tallHeader.getByRole('tab', { name: t('project.section.memory') })).tap()
  await tall.waitForURL('**section=memory**')
  await tall.goBack()
  await tall.waitForURL(`**/p/${project.id}/sessions`)
  await tall.goto(`/p/${project.id}`)
  assert.equal(await tall.getByText(t('project.settings.remove.notice')).count(), 0, 'What removing does is said when it is asked')
  await tall.getByRole('button', { name: t('project.settings.remove.project'), exact: true }).tap()
  const asked = tall.getByRole('alertdialog').or(tall.getByRole('dialog'))
  await asked.getByText(t('project.settings.remove.confirm', { name: project.name })).waitFor()
  await asked.getByRole('button', { name: t('common.cancel'), exact: true }).tap()
  assert.ok((await api('GET', '/api/projects')).some((entry) => entry.id === project.id), 'Still there')

  // Before a session: the same bar, with the language in it.
  const { page: guest } = await open({ width: 360, height: 640 }, { signIn: false })
  await guest.goto('/login')
  await guest.getByLabel(t('login.username.label')).waitFor()
  const language = guest.locator('[data-screen-header]').getByRole('group', { name: 'Language' })
  assert.equal(await language.getByRole('button').count(), 2)
  assert.ok(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

  // A computer keeps its own looks: tabs in the bar of the page, and a window that opens on its first field.
  const desk = stack.page
  await desk.goto('/automations')
  const tabs = desk.locator('main [role=tablist]').first()
  await tabs.waitFor()
  assert.ok(await tabs.evaluate((node) => {
    const bar = node.closest('.desk-bar')
    return bar?.querySelector('h1') && Math.abs(bar.getBoundingClientRect().bottom - bar.closest('[data-page]').getBoundingClientRect().top - 53) < 1
  }), 'The tabs of Automations stand in its bar, beside its title')
  assert.equal(await desk.locator('[data-screen-header]').count(), 0, 'No phone bar on a computer')
  await desk.goto('/benchmarks/new')
  await desk.getByRole('button', { name: t('benchmark.lineup.addModels'), exact: true }).click()
  const dialog = desk.getByRole('dialog', { name: t('benchmark.lineup.addModels.title') })
  await dialog.waitFor()
  await settled()
  assert.deepEqual(await dialog.evaluate((node) => ({ inside: node.contains(document.activeElement) && node !== document.activeElement, info: document.activeElement?.hasAttribute('data-info') })), { inside: true, info: false }, 'The first focus skips the info button')
  assert.equal(await desk.getByRole('tooltip').count(), 0, 'and no tooltip opens over the window')

  // A window made narrow, then wide again, changes the frame of a page and nothing of what it holds.
  const wide = desk.viewportSize()
  const narrow = { width: 500, height: 800 }
  const name = () => desk.locator('main').getByLabel(t('project.settings.name'), { exact: true })
  await desk.goto(`/p/${project.id}`)
  await name().fill('Nom en cours')
  for (const [viewport, bars] of [[narrow, 1], [wide, 0]]) {
    await desk.setViewportSize(viewport)
    await desk.waitForFunction((count) => document.querySelectorAll('main [data-screen-header]').length === count, bars)
    assert.equal(await name().inputValue(), 'Nom en cours', `A draft outlives the change of layout, ${viewport.width} px`)
  }
  await name().fill(project.name)
  await desk.goto('/settings/secrets')
  await desk.getByRole('button', { name: t('secrets.create.open'), exact: true }).click()
  const form = desk.getByRole('dialog').filter({ visible: true })
  await form.getByRole('textbox').first().fill('BROUILLON')
  await desk.setViewportSize(narrow)
  await desk.locator('[data-screen-header]').first().waitFor({ state: 'attached' })
  await settled()
  assert.equal(await form.getByRole('textbox').first().inputValue(), 'BROUILLON', 'So does an open window')

  assert.deepEqual([...errors, ...stack.errors], [])
  console.log('Phone pages: one bar on each, 360 px and large text, Activity, Notifications, Settings, project, sign-in; the computer keeps its own.')
} catch (error) {
  // What was on screen says more than the selector that never came.
  if (shots) for (const [index, page] of stack.browser.contexts().flatMap((context) => context.pages()).entries()) await page.screenshot({ path: join(shots, `phone-pages-failed-${index}.png`) }).catch(() => {})
  throw error
} finally {
  await stack.stop()
}
