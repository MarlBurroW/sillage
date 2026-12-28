import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { fingerOn } from './checks/touch.mjs'
import { startStack, t } from './checks/harness.mjs'

/**
 * Every screen but the conversation, under a finger on a phone: one case per way they used to
 * stick, trap the finger or lose their heading. Chromium's touch stands for the iPhone's; the
 * bounce of its lists and the pull that leans on it only show on a real one.
 *
 * SCREENS_CASE='pull,tabs' plays those cases alone.
 */
const PHONE = { viewport: { width: 440, height: 894 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
const SETTINGS = '[data-settings-page]'
/** What scrolls in it: its bar, and the chips or segments of that bar, stay above. */
const LIST = `${SETTINGS} .scroll-y`
const STRIP = `${SETTINGS} [data-screen-header] .phone-bar-row`

async function open(stack, options = {}) {
  const context = await stack.newContext({ ...PHONE, ...options })
  await context.request.patch('/api/me/settings', { data: { whatsNew: { lastSeenVersion: null, showAfterUpdate: false } } })
  const page = await context.newPage()
  page.on('pageerror', (error) => stack.errors.push(error.message))
  const top = (selector) => page.locator(selector).evaluate((node) => Math.round(node.scrollTop))
  /** Waits for a smooth scroll, or a glide, to end. */
  const settled = async (selector) => {
    for (let before = -1, now = await top(selector); before !== now; now = await top(selector)) { before = now; await delay(150) }
    return top(selector)
  }
  /** One finger from a height to another, resting before it lifts so that nothing glides. */
  const drag = async (from, to, { x = 220 } = {}) => {
    const finger = await fingerOn(page)
    await finger.down([x, from])
    await finger.move([x, to])
    await delay(100)
    await finger.up()
  }
  return { context, page, top, settled, drag, go: async (path, ready) => { await page.goto(path); await page.locator(ready).filter({ visible: true }).first().waitFor(); await delay(300) } }
}

const cases = {
  /** One bar at the top, a way back always in the same place or the bar of the spaces, one thing that scrolls, and it does. */
  async screens(stack, project) {
    const { context, page, drag, go } = await open(stack)
    const places = new Map()
    for (const path of ['/settings', '/settings/apparence', '/settings/veille', '/settings/notifications', `/p/${project.id}`, '/wall', '/consumption', '/services', '/resources', '/notifications', '/decisions', '/benchmarks', '/automations', '/discussions/memory']) {
      await go(path, '.app-main .scroll-y')
      const read = () => page.evaluate(() => {
        const seen = (node) => node.getClientRects().length > 0 && !node.closest('[inert]')
        const boxes = [...document.querySelectorAll('.app-main .scroll-y')].filter(seen)
        return {
          root: Boolean(document.querySelector('[data-bottom-bar-root]')),
          ways: [...document.querySelectorAll('[data-back]')].filter(seen).map((node) => { const box = node.getBoundingClientRect(); return `${box.left},${box.top},${box.height}` }),
          titles: [...document.querySelectorAll('.app-main h1, .app-main h2')].filter((node) => seen(node) && node.getBoundingClientRect().top < 52).length,
          boxes: boxes.length,
          room: boxes[0].scrollHeight - boxes[0].clientHeight,
          top: Math.round(boxes[0].scrollTop),
          bottom: Math.round(boxes[0].getBoundingClientRect().bottom),
          sideways: document.documentElement.scrollWidth - innerWidth,
        }
      })
      const at = await read()
      assert.equal(at.ways.length, at.root ? 0 : 1, `${path}: the bar of the spaces, or one way back`)
      if (!at.root) places.set(at.ways[0], [...places.get(at.ways[0]) ?? [], path])
      assert.ok(at.titles <= 1, `${path}: one title at the top, not ${at.titles}`)
      assert.equal(at.boxes, 1, `${path}: one scroller`)
      assert.equal(at.bottom, 894, `${path}: content runs to the edge of the screen`)
      assert.equal(at.sideways, 0, `${path}: nothing wider than the screen`)
      if (at.room > 40) {
        await drag(760, 460)
        const { top } = await read()
        // The first pixels of a movement decide that it is a scroll.
        assert.ok(top >= Math.min(at.room, 300) - 40, `${path}: a finger moved it by ${top} of ${Math.min(at.room, 300)}`)
      }
    }
    assert.equal(places.size, 1, `the way back stays put from a page to the next: ${JSON.stringify([...places])}`)
    await context.close()
  },

  /** The board keeps Back where the other pages have it, and its columns on one line that scrolls. */
  async board(stack, project) {
    const { context, page, go } = await open(stack, { viewport: { width: 360, height: 640 } })
    const back = async () => { const { x, y } = await page.locator('[data-back]').filter({ visible: true }).first().boundingBox(); return [Math.round(x), Math.round(y)] }
    await go('/settings/apparence', '.app-main .scroll-y')
    const place = await back()
    await go(`/p/${project.id}/board`, '[data-card-tile]')
    assert.deepEqual(await back(), place)
    const tabs = await page.getByRole('tablist', { name: t('project.board.title'), exact: true }).evaluate((list) => {
      const boxes = [...list.querySelectorAll('[role=tab]')].map((node) => node.getBoundingClientRect())
      return { tops: new Set(boxes.map((box) => Math.round(box.top))).size, count: boxes.length, cut: [...list.querySelectorAll('[role=tab]')].filter((node) => node.scrollWidth > node.clientWidth + 1).length }
    })
    assert.ok(tabs.count >= 4, `every column has its tab: ${tabs.count}`)
    assert.equal(tabs.tops, 1, 'the columns share one line')
    assert.equal(tabs.cut, 0, 'and none is cut')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'nothing wider than the screen')
    await context.close()
  },

  /** Title and Back stay however far one scrolls; a tap on the bar, or on the active tab, goes back up. */
  async header(stack) {
    const { context, page, top, settled, drag, go } = await open(stack)
    await go('/settings/apparence', `${STRIP} [aria-current]`)
    await drag(800, 200)
    assert.ok(await top(LIST) > 400)
    const box = await page.locator(`${SETTINGS} [data-back]`).boundingBox()
    assert.ok(box.y >= 0 && box.y + box.height <= 52, `Back stays in the bar: ${JSON.stringify(box)}`)
    await page.touchscreen.tap(300, 26)
    assert.equal(await settled(LIST), 0, 'a tap on the bar goes to the top')

    await drag(800, 200)
    assert.ok(await top(LIST) > 400)
    await page.locator(STRIP).getByText(t('appearance.category.interface'), { exact: true }).tap()
    assert.equal(await settled(LIST), 0, 'a tap on the tab one is on goes to the top')
    await context.close()
  },

  /** Tabs never move under the finger that taps them, the one asked for by a link is in view, and a finger along them brings the others. */
  async tabs(stack, project) {
    const { context, page, top, drag, go } = await open(stack, { viewport: { width: 390, height: 760 } })
    const strip = page.locator('.app-main [data-screen-header] .phone-bar-row').first()
    const y = async () => Math.round((await strip.boundingBox()).y)
    await go('/settings/apparence', `${STRIP} [aria-current]`)
    const at = await y()
    await drag(700, 300)
    const left = await top(LIST)
    assert.ok(left > 300)
    assert.equal(await y(), at, 'the list goes under the tabs, which stay')
    for (const name of ['reading', 'fonts', 'interface']) {
      const tab = t(`appearance.category.${name}`)
      await strip.getByText(tab, { exact: true }).tap()
      await page.getByRole('region', { name: tab, exact: true }).waitFor()
      await delay(300)
      assert.equal(await y(), at, `${name}: the tabs have not moved`)
      assert.equal(await top(LIST), name === 'interface' ? left : 0, `${name}: a tab opens at its beginning, or where it was left`)
    }

    await go(`/p/${project.id}?section=worktrees`, '.app-main [data-screen-header] .phone-bar-row [data-tab-active]')
    const tab = await strip.locator('[data-tab-active]').boundingBox()
    assert.ok(tab.x >= 0 && tab.x + tab.width <= 390, `the tab of the address is in view: ${JSON.stringify(tab)}`)
    assert.ok(tab.height >= 44)

    await go('/settings/apparence', `${STRIP} [aria-current]`)
    const row = strip.locator('.edge-fade')
    assert.equal(await row.evaluate((node) => node.scrollLeft), 0)
    const kept = await top(LIST)
    const finger = await fingerOn(page)
    const middle = await y() + 20
    await finger.down([320, middle])
    await finger.move([120, middle])
    await delay(100)
    await finger.up()
    assert.ok(await row.evaluate((node) => node.scrollLeft) > 100, 'a finger along the tabs brings the next ones')
    assert.equal(await top(LIST), kept)
    await context.close()
  },

  /** Back finds a list where it was left; a page opened from it starts at its top. */
  async memory(stack) {
    const { context, page, top, drag, go } = await open(stack)
    const list = '[data-settings-list] .scroll-y'
    await go('/settings', '[data-settings-list] a')
    await drag(760, 400)
    const left = await top(list)
    assert.ok(left > 200)
    await page.locator('[data-settings-list] a[href="/settings/veille"]').tap()
    await page.locator(`${STRIP} [aria-current]`).waitFor()
    assert.equal(await top(LIST), 0)
    // Pressed while the page still slides in, it is a picture of the button that the finger meets.
    await page.locator('html:not([data-page-motion])').waitFor()
    await page.locator(`${SETTINGS} [data-back]`).tap()
    await page.locator('[data-settings-list]').waitFor()
    await delay(500)
    assert.equal(await top(list), left)
    await context.close()
  },

  /** The first movement of a scroll is the scroll's; a clear pull at the top refreshes. */
  async pull(stack) {
    const { context, page, top, drag, go } = await open(stack, { viewport: { width: 440, height: 560 } })
    const list = '.app-main .scroll-y'
    let refreshed = 0
    page.on('request', (request) => { if (request.method() === 'GET' && new URL(request.url()).pathname === '/api/conversations') refreshed++ })
    await page.addInitScript(() => {
      window.held = 0
      const { preventDefault } = Event.prototype
      Event.prototype.preventDefault = function () { if (this.type === 'touchmove') window.held++; return preventDefault.call(this) }
    })
    await go('/wall', '[data-screen-header] [role=tab]')
    await delay(1500)
    refreshed = 0
    await drag(480, 380)
    assert.ok(await top(list) > 60, 'the list moves from the first pixels')
    assert.equal(await page.evaluate(() => window.held), 0, 'nothing held the finger back')
    await page.locator(list).evaluate((node) => { node.scrollTop = 0 })
    await drag(300, 330)
    await delay(500)
    assert.equal(refreshed, 0, 'a hesitation is no pull')
    await drag(220, 520)
    await delay(500)
    assert.equal(refreshed, 1, 'a pull refreshes, once')
    assert.equal(await page.evaluate(() => window.held), 0)
    await context.close()
  },

  /** A long text in a page is cut, not a second scroller: the finger moves the page, a tap shows it all. */
  async text(stack) {
    const { context, page, top, drag, go } = await open(stack, { viewport: { width: 360, height: 640 } })
    const [task] = await (await context.request.get('/api/schedules')).json()
    const steps = async (count) => {
      const prompt = Array.from({ length: count }, (_, step) => `Step ${step + 1}: compare the installed version with the published one.`).join('\n')
      const saved = await context.request.patch(`/api/schedules/${task.id}`, { data: { prompt } })
      assert.ok(saved.ok(), await saved.text())
      await go(`/automations/${task.id}`, 'text=Step 1: compare')
    }
    await steps(25)
    const box = await page.locator('[data-clamped]').boundingBox()
    await page.getByRole('button', { name: t('common.showAll') }).tap()
    await delay(500)
    assert.ok(await page.locator('.app-main .scroll-y').evaluate((node) => node.scrollHeight - node.clientHeight) > 300, 'the page grew with the text')
    await drag(box.y + 180, box.y + 20)
    assert.ok(await top('.app-main .scroll-y') > 100, 'a finger on the text moves the page')

    // Too long to open in place: a sheet of its own.
    await steps(120)
    await page.getByRole('button', { name: t('common.showAll') }).tap()
    await page.getByRole('dialog', { name: task.name }).getByText('Step 120:').waitFor()
    await context.close()
  },

  /** No setting's name is cut: it takes a second line, and its controls the next when they must. */
  async rows(stack) {
    const { context, page, go } = await open(stack, { viewport: { width: 360, height: 640 } })
    const NAMES = `${LIST} :is(.setting-row-text, .setting-row-text span, label, h3)`
    for (const path of ['notifications', 'claude', 'general', 'voix', 'sons', 'archivage']) {
      await go(`/settings/${path}`, NAMES)
      await delay(500)
      const cut = await page.locator(NAMES).evaluateAll((nodes) => nodes
        .filter((node) => node.getClientRects().length > 0 && node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline')
        .map((node) => node.textContent))
      assert.deepEqual(cut, [], `/settings/${path}`)
    }
    await context.close()
  },

  /** The form, the help and the water fit a phone: the sign-in page has nothing to scroll. */
  async login(stack) {
    for (const viewport of [{ width: 440, height: 894 }, { width: 393, height: 852 }]) {
      const { context, page, go } = await open(stack, { viewport, signIn: false })
      await go('/login', 'form')
      assert.equal(await page.locator('.app-layer').evaluate((node) => node.scrollHeight - node.clientHeight), 0)
      assert.ok((await page.locator('form').boundingBox()).y > 0)
      await context.close()
    }
  },
}

const only = process.env.SCREENS_CASE?.split(',')
// The built app: over Vite, each full navigation after a drag has Chromium reserve about 1.4 GB of shared memory
// in the temporary folder and keep it. This many of them filled the disk of the machine.
const stack = await startStack({ web: 'build', config: '[agents.codex]\nenabled = false\n[agents.opencode]\nenabled = false\n' })
try {
  const projects = await (await stack.context.request.get('/api/projects')).json()
  const project = projects.find((entry) => entry.name === 'Nimbus')
  for (const [name, run] of Object.entries(cases)) {
    if (only && !only.includes(name)) continue
    await run(stack, project)
    console.log(`ok ${name}`)
  }
  assert.deepEqual(stack.errors, [])
} finally {
  await stack.stop()
}
