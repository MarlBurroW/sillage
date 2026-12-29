import assert from 'node:assert/strict'
import { t } from './checks/harness.mjs'
import { openDesk } from './checks/desk-site.mjs'
import { fingerOn } from './checks/touch.mjs'

/**
 * What the rail and its column do on the way, which no picture at rest shows: the page closing up
 * behind a column put away, a list whose answers come one after the other, a page that alone knows
 * its project, a finger that rests on an icon, a drag told by its names, and what was being written
 * when one went to look elsewhere. Also the way back from a page opened from a list, and what a
 * notification leaves in reach. `pnpm test:desk-navigation-ui`; `--base <url>` on an instance that
 * runs already: a session is renamed, then given its name back.
 */
const desk = await openDesk('navigation')
const { page, api, at, project, shot } = desk
const WIDE = { width: 1512, height: 982 }
const NARROW = { width: 390, height: 844 }

const entry = (space, on = page) => on.locator(`[data-nav-rail] [data-nav-space="${space}"]`)
const column = (space, on = page) => on.locator(`.nav-column[data-nav-column="${space}"]`)
/** An answer kept back, on every path the pattern names, until the function it returns is called. */
const hold = async (on, path) => {
  const held = Promise.withResolvers()
  await on.route(path, async (route) => {
    await held.promise
    await route.continue().catch(() => {})
  })
  return async () => {
    held.resolve()
    await on.unroute(path)
  }
}
/** What `read` says at each frame, repeats left out, from `act` until what it leads to is there. */
const film = async (on, read, act) => {
  await on.evaluate((read) => {
    const look = new Function(`return (${read})()`)
    const said = window.__film = []
    const step = () => {
      const now = JSON.stringify(look())
      if (said.at(-1) !== now) said.push(now)
      if (window.__film === said) requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }, String(read))
  await act()
  await on.waitForTimeout(100)
  return on.evaluate(() => {
    const said = window.__film
    window.__film = null
    return said.map((one) => JSON.parse(one))
  })
}

try {
  const sessions = await api('GET', `/api/projects/${project.id}/conversations`)
  const shown = sessions.find(({ title }) => title.startsWith('Garder')) ?? sessions.find(({ archivedAt }) => !archivedAt)

  // The column put away and back: every piece goes straight to its place, and the keys at the right have none to go to.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  for (const [where, path] of [['a conversation', `${at}/c/${shown.id}`], ['the board', `${at}/board`], ['the settings', '/settings/compte']]) {
    await page.goto(path)
    await page.locator('.nav-column').waitFor()
    await page.locator('.desk-bar-title h1').waitFor()
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(600)
    for (const way of ['folded', 'opened']) {
      const frames = await film(page, () => {
        const box = (selector) => [...document.querySelectorAll(selector)].filter((node) => node.getClientRects().length).at(-1)?.getBoundingClientRect()
        return { title: box('.desk-bar-title h1')?.left ?? 0, key: box('.desk-bar-keys > *')?.right ?? 0 }
      }, async () => {
        await page.keyboard.press('Control+b')
        await page.waitForTimeout(600)
      })
      const titles = frames.map(({ title }) => title)
      const sign = way === 'folded' ? -1 : 1
      assert.ok((titles.at(-1) - titles[0]) * sign > 100, `${where}, ${way}: the title goes with the edge of the column (${titles[0]} to ${titles.at(-1)})`)
      for (const [index, left] of titles.entries()) if (index) assert.ok((left - titles[index - 1]) * sign > -1, `${where}, ${way}: the title never goes back (${titles.map(Math.round).join(' ')})`)
      const keys = frames.map(({ key }) => key)
      assert.ok(Math.max(...keys) - Math.min(...keys) <= 1, `${where}, ${way}: the last key stays where it is (${[...new Set(keys.map(Math.round))].join(' ')})`)
    }
    assert.equal(await page.locator('[data-sliding], [data-goes-on]').count(), 0, `${where}: nothing of the movement is left`)
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })

  // The topics answer after the sessions: the list waits for them, rather than showing it flat first.
  // On a first visit: later ones draw from what the device kept.
  const fresh = await desk.newPage()
  const giveTopics = await hold(fresh, '**/api/projects/*/topics')
  await fresh.goto('/wall')
  await column('activity', fresh).waitFor()
  const nimbus = column(`project:${project.id}`, fresh)
  const lists = await film(fresh, () => {
    const list = document.querySelector('.nav-column[data-nav-column^="project:"]')
    return list && { rows: list.querySelectorAll('.desk-side-row').length > 0, filed: Boolean(list.querySelector('[data-topic]')) }
  }, async () => {
    await entry(`project:${project.id}`, fresh).click()
    await nimbus.waitFor()
    await fresh.waitForTimeout(400)
    await giveTopics()
    await nimbus.locator('[data-topic]').first().waitFor()
  })
  assert.ok(lists.some((one) => one && !one.rows), 'bones stand there while the topics are awaited')
  assert.ok(lists.at(-1)?.filed, 'then the list, filed')
  assert.ok(!lists.some((one) => one?.rows && !one.filed), 'and never the list before its topics')

  // From the filter to its first answer, by the arrow.
  await fresh.getByRole('button', { name: t('shell.sessions.filter'), exact: true }).click()
  await fresh.getByRole('searchbox', { name: t('shell.sessions.search'), exact: true }).press('ArrowDown')
  const focused = () => fresh.evaluate(() => [...document.querySelectorAll('.nav-column .desk-side-row .desk-open')].indexOf(document.activeElement))
  assert.equal(await focused(), 0, '↓ goes from the filter to the first session')
  await fresh.keyboard.press('ArrowDown')
  assert.equal(await focused(), 1, 'then to the next')

  // What waits on the wall comes first, its decisions known: a tile keeps the place it was given.
  const visitor = await desk.newPage()
  const tiles = visitor.locator('.wall-tile-title')
  const giveDecisions = await hold(visitor, '**/api/decisions?**')
  await visitor.goto('/wall')
  await column('activity', visitor).waitFor()
  await visitor.waitForTimeout(800)
  assert.equal(await tiles.count(), 0, 'no tile takes a place before the decisions are known')
  await giveDecisions()
  await tiles.first().waitFor()
  assert.match(await visitor.locator('.wall-tile').first().innerText(), new RegExp(t('signal.awaiting.you')), 'the first tile is one that waits')
  const unlucky = await desk.newPage()
  await unlucky.route('**/api/decisions?**', (route) => route.fulfill({ status: 500, json: {} }))
  await unlucky.goto('/wall')
  await unlucky.locator('.wall-tile-title').first().waitFor()

  // A page that alone knows whose it is: opened by its address, it never shows another space first.
  const { profiles } = await api('GET', '/api/browser-profiles')
  for (const profile of [profiles.find((one) => !one.projectId), profiles.find((one) => one.projectId)].filter(Boolean)) {
    const space = profile.projectId ? `project:${profile.projectId}` : 'settings'
    const alone = await desk.newPage()
    await alone.addInitScript(() => {
      window.__spaces = []
      const see = () => {
        const space = document.querySelector('.nav-column')?.dataset.navColumn
        if (space && window.__spaces.at(-1) !== space) window.__spaces.push(space)
        requestAnimationFrame(see)
      }
      see()
    })
    const giveProfiles = await hold(alone, '**/api/browser-profiles*')
    await alone.goto(`/browser-profiles/${profile.id}`)
    await alone.locator('.nav-column').waitFor()
    await alone.waitForTimeout(400)
    await giveProfiles()
    await column(space, alone).waitFor()
    assert.deepEqual(await alone.evaluate(() => window.__spaces), [space], `the profile ${profile.name} opens beside its own list`)
  }

  // Beside an open message, the tabs of the notifications come before their keys, which have « Plus » to go to.
  const messages = await api('GET', '/api/notifications')
  await page.setViewportSize({ width: 1180, height: 820 })
  await page.goto(`/notifications/${(messages.items ?? messages.notifications ?? messages)[0].id}`)
  await page.locator('.nav-column').waitFor()
  await page.keyboard.press('Control+b')
  await page.locator('.nav-column').waitFor({ state: 'detached' })
  await page.waitForTimeout(300)
  assert.equal(await page.locator('.desk-bar [role=tablist], .desk-bar-tabs').first().evaluate((tabs) => [tabs, ...tabs.querySelectorAll('*')].reduce((most, node) => Math.max(most, node.scrollWidth - node.clientWidth), 0) > 1), false, 'every tab of the notifications is in sight at 1180')
  await page.keyboard.press('Control+b')
  await page.setViewportSize(WIDE)

  // The name being typed is kept when the window passes to the phone's layout, which has no such field.
  await page.goto(`${at}/c/${shown.id}`)
  const row = page.locator(`.nav-column [data-sidebar-session="${shown.id}"]`)
  await row.hover()
  await row.locator('[data-session-menu]').click()
  await page.getByRole('menuitem', { name: t('shell.rename'), exact: true }).click()
  const name = page.locator('.nav-column').getByRole('textbox')
  await name.fill('Un nom tapé puis laissé')
  await page.setViewportSize(NARROW)
  await name.waitFor({ state: 'detached' })
  await page.setViewportSize(WIDE)
  await row.getByText('Un nom tapé puis laissé', { exact: true }).waitFor()
  await api('PATCH', `/api/conversations/${shown.id}`, { title: shown.title })

  // Carried by the mouse, a project of the rail is told by its name, and no name opens under it on the way.
  const marks = page.locator('[data-nav-rail] button[data-nav-space^="project:"]')
  const first = (await marks.first().getAttribute('data-nav-space')).slice('project:'.length)
  const projects = (await api('GET', '/api/projects')).filter(({ id }) => id === first)
  const [from, to] = [await marks.nth(0).boundingBox(), await marks.nth(1).boundingBox()]
  const [x, y] = [from.x + from.width / 2, from.y + from.height / 2]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + 12, { steps: 4 })
  await page.mouse.move(x, to.y + to.height / 2, { steps: 8 })
  await page.waitForFunction((name) => [...document.querySelectorAll('[id^=DndLiveRegion]')].some((region) => region.textContent.includes(name)), projects[0].name)
  await page.waitForTimeout(700)
  assert.equal(await page.locator('.desk-tip').count(), 0, 'no name opens while a project is carried')
  await page.keyboard.press('Escape')
  await page.mouse.up()

  // Instructions half written wait while another page is looked at.
  await page.goto('/settings/consignes')
  const written = page.locator('main textarea').first()
  const before = await written.inputValue()
  await written.fill(`${before} Une ligne de plus.`)
  await entry('notifications').click()
  await page.waitForURL('**/notifications**')
  await page.goBack()
  await written.waitFor()
  assert.equal(await written.inputValue(), `${before} Une ligne de plus.`, 'a text not saved is still there')
  await written.fill(before)

  // The mouse's own Back over a form that was begun asks first, where the form is.
  await page.goto('/notifications')
  await page.locator('[data-nav-rail]').getByRole('button', { name: new RegExp(`^${t('toolbar.more')}`) }).click()
  await page.getByRole('menuitem', { name: t('schedule.title') }).click()
  await page.waitForURL('**/automations')
  await page.getByRole('button', { name: t('schedule.new'), exact: true }).filter({ visible: true }).first().click()
  const form = page.getByRole('dialog')
  const what = form.getByRole('textbox').first()
  await what.fill('Une tâche commencée')
  await page.goBack()
  await page.getByRole('button', { name: t('sheet.discard.keep'), exact: true }).click()
  assert.equal(new URL(page.url()).pathname, '/automations')
  assert.equal(await what.inputValue(), 'Une tâche commencée')

  // The arrow of a bar goes back to the list the page was opened from, or to the page's own when it was
  // opened by its address.
  const path = () => new URL(page.url()).pathname
  const back = async (name, where) => {
    await page.locator('[data-page-back]').and(page.getByRole('link', { name, exact: true })).click()
    await page.waitForFunction((where) => location.pathname === where, where)
  }
  await page.goto('/benchmarks')
  await page.locator('main a[href^="/benchmarks/"]:not([href$="/new"])').first().click()
  await page.waitForURL(/\/benchmarks\/[0-9a-f-]{36}/)
  const benchmark = path()
  await back(t('benchmark.back'), '/benchmarks')
  const run = (await api('GET', `/api${benchmark}`)).runs.find(({ conversationId }) => conversationId)
  const { projectId } = await api('GET', `/api/conversations/${run.conversationId}`)
  await page.goto(projectId ? `/p/${projectId}/c/${run.conversationId}` : `/discussions/${run.conversationId}`)
  await back(t('benchmark.back.one'), benchmark)
  for (const list of ['/automations', `${at}/schedules`]) {
    await page.goto(list)
    await page.locator('main a[href*="/schedules/"]').first().click()
    await page.locator('[data-page-back]').waitFor()
    await back(t('automation.back'), list)
  }
  const [task] = await api('GET', '/api/schedules')
  await page.goto(`/p/${task.projectId}/schedules/${task.id}`)
  await back(t('automation.back'), `/p/${task.projectId}/schedules`)

  // A notification that stays covers nothing one works with: neither the bar, nor its tabs once they
  // take a line of their own, nor the line of filters under it.
  for (const width of [1440, 860]) {
    await page.setViewportSize({ width, height: 900 })
    for (const where of [`${at}/board`, '/automations', '/benchmarks', benchmark, '/wall', '/services', `${at}/c/${shown.id}`]) {
      await page.goto(where)
      const tray = page.locator('[data-toaster]:not([data-passing])')
      await tray.waitFor({ state: 'attached' })
      await page.locator('[data-window-top]').first().waitFor()
      await tray.evaluate((node) => node.append(Object.assign(document.createElement('div'), { style: 'height: 80px', className: 'check-notice' })))
      const covered = () => tray.evaluate((node) => {
        const own = node.querySelector('.check-notice').getBoundingClientRect()
        return [...document.querySelectorAll('[data-window-top], .desk-bar-tabs, .desk-strip, .wall-band')].filter((bar) => {
          const box = bar.getBoundingClientRect()
          return bar.checkVisibility({ visibilityProperty: true }) && Math.min(box.right, own.right) - Math.max(box.left, own.left) > 1 && Math.min(box.bottom, own.bottom) - Math.max(box.top, own.top) > 1
        }).map((bar) => bar.className)
      })
      // A page still loading may give its bars later.
      for (const end = Date.now() + 5000; (await covered()).length && Date.now() < end;) await page.waitForTimeout(100)
      assert.deepEqual(await covered(), [], `a notification covers a bar of ${where}, ${width} wide`)
    }
  }
  await page.setViewportSize(WIDE)

  // Under a finger: an icon says its name, and does nothing.
  const tablet = await desk.newPage({ width: 820, height: 1180, touch: true })
  await tablet.goto(`${at}/board`)
  const finger = await fingerOn(tablet)
  const view = tablet.locator('a.nav-view-cell:not([aria-current])').first()
  const address = tablet.url()
  await finger.down(view)
  await tablet.locator('.sg-held-name[data-open]').waitFor()
  await finger.up()
  assert.equal(tablet.url(), address, 'held, a view of the project says its name and does not open')

  // A window with little height: the rail scrolls, and no entry stands on another.
  await tablet.setViewportSize({ width: 1180, height: 420 })
  const over = await tablet.locator('[data-nav-rail]').evaluate((rail) => {
    const list = rail.querySelector('.nav-rail-projects-list')
    const cut = list.getBoundingClientRect()
    const items = [...rail.querySelectorAll('.nav-rail-item')].map((item) => {
      const box = item.getBoundingClientRect()
      const inside = list.contains(item)
      return { name: item.getAttribute('aria-label'), top: inside ? Math.max(box.top, cut.top) : box.top, bottom: inside ? Math.min(box.bottom, cut.bottom) : box.bottom }
    }).filter(({ top, bottom }) => bottom > top).toSorted((a, b) => a.top - b.top)
    return { scrolls: rail.scrollHeight > rail.clientHeight, over: items.slice(1).filter((item, index) => items[index].bottom > item.top + 1).map(({ name }) => name) }
  })
  assert.deepEqual(over, { scrolls: true, over: [] }, 'the rail scrolls, one entry under the other')

  assert.deepEqual(desk.errors, [])
  console.log('desk-navigation-ui-check: ok')
} catch (error) {
  await shot('failed')
  throw error
} finally {
  await desk.stop()
}
