import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { disabledAgents, startStack, t } from './checks/harness.mjs'
import { fingerOn } from './checks/touch.mjs'

// What the phone's screens are made of, on the page of the design catalog that gathers it: the one
// bar and its large title, rows, chips, segments, tiles, the round button, and the text size that
// iOS's settings give to all of them.
const shots = process.env.SILLAGE_SHOTS ?? '/var/tmp/sillage-phone-kit-ui'
await mkdir(shots, { recursive: true })
const done = (message) => console.log(`OK : ${message}`)
const near = (value, expected, message) => assert.ok(Math.abs(value - expected) <= 1, `${message}: ${value} instead of ${expected}`)

const stack = await startStack({ config: disabledAgents('claude', 'codex', 'opencode', 'grok') })
try {
  const errors = []
  /** An installed iPhone, whose bar clears the clock. `system` stands for the text size of its settings. */
  const phone = async ({ width = 440, height = 894, system = 0 } = {}) => {
    const context = await stack.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
    await context.addInitScript((size) => {
      if (!size) return
      const supports = CSS.supports.bind(CSS)
      CSS.supports = (...args) => args[1] === '-apple-system-body' || supports(...args)
      const style = document.createElement('style')
      window.__system = (px) => { style.textContent = `.sg-text-probe { font-size: ${px}px !important }` }
      window.__system(size)
      new MutationObserver((_, observer) => { if (document.head) { observer.disconnect(); document.head.append(style) } }).observe(document, { childList: true, subtree: true })
    }, system)
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    page.on('pageerror', (error) => errors.push(error.message))
    const finger = await fingerOn(page)
    const cdp = await context.newCDPSession(page)
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, topMax: 59, bottom: 34, bottomMax: 34 } })
    const kit = async () => {
      await page.goto('/design')
      await page.locator('[data-phone-kit]').waitFor()
      await delay(300)
    }
    return { context, page, finger, kit }
  }

  const { context, page, finger, kit } = await phone()
  await kit()
  const bar = page.locator('[data-phone-kit] > [data-screen-header]')
  const list = page.locator('[data-phone-kit] .scroll-y')
  const rect = (locator) => locator.evaluate((node) => { const { x, y, width, height, right, bottom } = node.getBoundingClientRect(); return { x, y, width, height, right, bottom } })
  const collapse = () => bar.evaluate((node) => ({
    p: Number(node.style.getPropertyValue('--p')),
    large: Number(getComputedStyle(node.querySelector('.screen-bar-large')).opacity),
    small: Number(getComputedStyle(node.querySelector('.screen-bar-title')).opacity),
    ground: Number(getComputedStyle(node.querySelector('.screen-bar-ground')).opacity),
    under: node.hasAttribute('data-under'),
  }))

  // --- The bar -----------------------------------------------------------------------------------
  assert.equal(await page.locator('.app-main > header').isVisible(), false, 'The shell draws no second bar above a screen that has its own')
  const top = await rect(bar)
  near(top.y, 0, 'The bar goes up to the top of the screen')
  near(top.height, 59 + 44, 'Under the clock, the bar is 44 px')
  for (const button of await bar.getByRole('button').all()) {
    const box = await rect(button)
    assert.ok(box.width >= 44 && box.height >= 44, `A button of the bar is a target of 44 px: ${box.width}x${box.height}`)
  }
  assert.equal(await bar.locator('[data-back]').count(), 0, 'A root has no chevron')
  near((await rect(list.locator('.tab-chip').first())).y + 6, 103 + 12, 'The list starts under the bar')
  assert.deepEqual(await collapse(), { p: 0, large: 1, small: 0, ground: 0, under: false }, 'At rest the title is large, on no ground')

  // A finger scrolls: nothing changes in the page but two numbers on the bar.
  await page.evaluate(() => {
    window.__touched = []
    new MutationObserver((records) => { for (const { target, attributeName } of records) window.__touched.push(`${target.className} ${attributeName}`) })
      .observe(document.querySelector('[data-phone-kit]'), { subtree: true, childList: true, characterData: true, attributes: true })
  })
  await finger.down([220, 640])
  await finger.move([220, 300], { ms: 400 })
  await delay(100)
  await finger.up()
  await delay(400)
  assert.deepEqual(await collapse(), { p: 1, large: 0, small: 1, ground: 1, under: true }, 'Once the page has scrolled, the title is in the bar')
  const touched = [...new Set(await page.evaluate(() => window.__touched))]
  assert.ok(touched.length > 0 && touched.every((what) => what.startsWith('screen-bar ')), `Scrolling renders nothing: ${touched}`)
  await page.screenshot({ path: join(shots, 'scrolled.png') })

  // Halfway, both faces lie one over the other.
  await list.evaluate((node) => { node.scrollTop = 26 })
  await delay(100)
  const faces = await bar.evaluate((node) => ['.screen-bar-large', '.screen-bar-title'].map((face) => node.querySelector(face).getBoundingClientRect().width))
  near(faces[0], faces[1], 'The large title gives way to one of the same width')

  await list.evaluate((node) => { node.scrollTop = 500 })
  await delay(100)
  await page.touchscreen.tap(180, 80)
  await page.waitForFunction(() => document.querySelector('[data-phone-kit] .scroll-y').scrollTop === 0)
  await delay(100)
  assert.equal((await collapse()).p, 0, 'A tap on the bar goes back to the top, where the title is large again')
  done('one bar: 44 px under the clock, large title gone into it without a render, tap to the top')

  // --- Rows, tiles, chips, segments --------------------------------------------------------------
  const line = await rect(list.locator('.list-line').first())
  near(line.height, 60, 'A row of a list is 60 px')
  near(line.width, 440, 'It goes from one edge to the other')
  const rows = await list.locator('.list-row').evaluateAll((nodes) => nodes.map((node) => ({ height: node.getBoundingClientRect().height, text: node.querySelector('span:not([aria-hidden])').getBoundingClientRect().x - node.getBoundingClientRect().x, detail: node.querySelectorAll('.type-13').length })))
  for (const row of rows.filter((row) => !row.detail)) near(row.height, 48, 'A row of a block is 48 px, with a switch too')
  for (const row of rows) near(row.text, 46, 'Titles line up after the icon')
  assert.equal(new Set(await list.locator('.tile').evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().y)))).size, 1, 'Four tiles stand on one line')
  assert.equal(await list.locator('.list-group a.list-row').first().getAttribute('href'), '/settings/apparence', 'A row that leads to a page is a link')

  const chips = list.locator('.tab-chips')
  const cut = chips.getByRole('tab').last()
  assert.ok((await rect(cut)).right > 440, 'The last chip is out of sight')
  await finger.down([400, (await rect(cut)).y + 22])
  await finger.move([250, (await rect(cut)).y + 22], { ms: 200 })
  await finger.up()
  await delay(500)
  assert.equal(await chips.getByRole('tab').first().getAttribute('aria-selected'), 'true', 'Dragging the chips chooses none')
  const box = await rect(cut)
  near(box.height, 44, 'A chip drawn 32 px high is a target of 44')
  await page.touchscreen.tap(Math.min(box.x + 12, 430), box.y + 2)
  await delay(500)
  assert.equal(await cut.getAttribute('aria-selected'), 'true')
  assert.ok((await rect(cut)).right <= 440, 'The chosen chip comes whole into view')
  assert.equal((await chips.getByRole('tab').first().textContent()).replace(/\D/g, ''), '3', 'A chip says how many')

  const segments = list.locator('.tab-segments')
  near((await rect(segments)).height, 44, 'Segments are 44 px high')
  const widths = await segments.getByRole('tab').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().width))
  near(Math.max(...widths), Math.min(...widths), 'Segments share the width')
  const second = await rect(segments.getByRole('tab').nth(1))
  await page.touchscreen.tap(second.x + 40, second.y - 2)
  await delay(400)
  assert.equal(await segments.getByRole('tab').nth(1).getAttribute('aria-selected'), 'true', 'The edge of the strip is part of the target')
  done('rows of 60 and 48 px, four tiles, chips and segments')

  // --- The round button and a sheet that is a menu -----------------------------------------------
  const round = page.locator('[data-phone-kit] > .round-button')
  const button = await rect(round)
  near(button.width, 56, 'The round button')
  near(440 - button.right, 14, 'Its place from the side')
  near(894 - button.bottom, 34 + 6, 'Its place from the bottom')
  await list.evaluate((node) => { node.scrollTop = node.scrollHeight })
  await delay(200)
  assert.ok((await rect(list.getByRole('button').last())).bottom <= button.y, 'Scrolled to its end, the list shows its last row whole')
  await round.tap()
  const sheet = page.getByRole('dialog', { name: t('composer.insert.session') })
  await sheet.waitFor()
  await delay(600)
  assert.ok((await rect(sheet.getByRole('button', { name: t('design.empty.reset') }))).height >= 44)
  assert.equal(await sheet.getByRole('button', { name: t('common.close'), exact: true }).count(), 1, 'A screen reader can still close a menu without a cross')
  await page.screenshot({ path: join(shots, 'sheet.png') })
  await page.touchscreen.tap(220, 100)
  await sheet.waitFor({ state: 'detached' })

  await finger.down(bar.getByRole('button', { name: t('shell.search'), exact: true }))
  await page.locator('.sg-held-name[data-open]').filter({ hasText: t('shell.search') }).waitFor()
  await finger.up()
  done('round button, sheet that is a menu, a held button says its name')
  await context.close()

  // --- Text size ---------------------------------------------------------------------------------
  const sizes = (page) => page.evaluate(() => ({
    root: parseFloat(getComputedStyle(document.documentElement).fontSize),
    title: parseFloat(getComputedStyle(document.querySelector('.list-line-title')).fontSize),
    reading: Number(getComputedStyle(document.documentElement).getPropertyValue('--sg-read-growth')) || 1,
    wide: document.documentElement.scrollWidth > innerWidth || document.querySelector('main').scrollWidth > innerWidth,
    follows: 'textSize' in document.documentElement.dataset,
  }))
  // What the conversation is written in, theme by theme: tokens.css sizes it for the light one alone.
  const reading = (page) => page.evaluate(() => {
    const [root, probe] = [document.documentElement, document.createElement('p')]
    const kept = root.dataset.theme
    probe.className = 'sg-reading'
    document.body.append(probe)
    const found = ['light', 'dark', 'dark-contrast'].map((theme) => {
      root.dataset.theme = theme
      const { fontSize, lineHeight } = getComputedStyle(probe)
      return { size: parseFloat(fontSize), leading: parseFloat(lineHeight) / parseFloat(fontSize) }
    })
    root.dataset.theme = kept
    probe.remove()
    return found
  })
  const reads = async (page, size, label) => {
    for (const found of await reading(page)) {
      assert.equal(found.size.toFixed(1), size.toFixed(1), `${label}: the conversation`)
      assert.equal(found.leading.toFixed(2), '1.50', `${label}: its lines`)
    }
  }
  const other = await phone()
  await other.kit()
  assert.deepEqual(await sizes(other.page), { root: 16, title: 16, reading: 1, wide: false, follows: false }, 'Without iOS’s font, nothing changes')
  await reads(other.page, 16, 'Without iOS’s font')
  await other.context.close()

  for (const [width, system, root, title] of [[440, 17, 17, 16], [440, 14, 16, 16 * 16 / 17], [440, 53, 24, 16 * 24 / 17], [360, 53, 20, 16 * 20 / 17]]) {
    const { context, page, kit } = await phone({ width, height: width === 360 ? 640 : 894, system })
    await kit()
    const found = await sizes(page)
    near(found.root, root, `iOS at ${system} px on ${width} px: the root`)
    near(found.title, title, `iOS at ${system} px on ${width} px: a title drawn at 16`)
    assert.equal(found.reading > 1, system === 53, 'Only accessibility sizes grow the conversation further')
    await reads(page, 16 * root / 17 * Math.min(1.75, Math.max(1, system / root)), `iOS at ${system} px on ${width} px`)
    assert.equal(found.wide, false, `iOS at ${system} px on ${width} px: the page keeps to the screen`)
    // iOS zooms into a field below 16 px, whatever the class it wears.
    const fields = await page.evaluate(() => ['nav-topic-input', 'wall-query-input', 'text-sm', 'text-xs'].map((name) => {
      const field = document.createElement('input')
      field.className = name
      document.body.append(field)
      const size = parseFloat(getComputedStyle(field).fontSize)
      field.remove()
      return size
    }))
    assert.ok(Math.min(...fields) >= 16, `iOS at ${system} px: fields of ${fields} px`)
    await page.screenshot({ path: join(shots, `text-${width}-${system}.png`) })
    if (system === 17) {
      await page.evaluate(() => window.__system(23))
      await page.waitForFunction(() => getComputedStyle(document.documentElement).fontSize === '23px')
      assert.ok((await rect(page.locator('[data-phone-kit] .list-line').first())).height >= 60, 'Changed from Control Center, the size changes at once')
    }
    await context.close()
  }
  const tablet = await phone({ width: 820, height: 1180, system: 23 })
  await tablet.page.goto('/design')
  await tablet.page.getByRole('heading', { name: t('design.title') }).first().waitFor()
  assert.equal(await tablet.page.evaluate(() => getComputedStyle(document.documentElement).fontSize), '16px', 'A tablet keeps its sizes')
  assert.equal(await tablet.page.locator('[data-phone-kit]').count(), 0, 'And the catalog of larger screens')
  await tablet.context.close()
  done('text size: iOS default, smallest and largest, changed while open, tablet and Android left alone, no field that zooms')

  // --- Contrast ----------------------------------------------------------------------------------
  const contrast = await phone()
  const { appearance } = await (await contrast.context.request.get('/api/me/settings')).json()
  await contrast.context.request.patch('/api/me/settings', { data: { appearance: { ...appearance, theme: 'dark-contrast' } } })
  await contrast.kit()
  await contrast.page.locator(':root[data-theme="dark-contrast"]').waitFor()
  assert.equal(await contrast.page.evaluate(() => getComputedStyle(document.querySelector('.screen-bar-ground')).backdropFilter), 'none', 'With high contrast nothing shows through the bar')
  await contrast.page.screenshot({ path: join(shots, 'contrast.png') })
  await contrast.context.close()
  done('high contrast')

  assert.deepEqual(errors, [])
} finally {
  await stack.stop()
}
