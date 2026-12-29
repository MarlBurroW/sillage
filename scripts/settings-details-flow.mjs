import assert from 'node:assert/strict'

/**
 * What the settings owe whoever looks closely, on the settings check's disposable profiles and at a
 * computer's widths: a page opened for the first time fills in without moving what is already drawn,
 * the column shows the line it is on, and Appearance's lists and preview are aligned, whole and at rest.
 */
export async function checkSettingsDetails(context, origin) {
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const column = page.locator('[data-settings-list]')
  const loaded = async (path) => {
    await page.goto(origin + path)
    await page.locator('[data-page] .desk-bar h1').waitFor()
    await page.waitForLoadState('networkidle')
  }

  // A list nobody saw on this device yet is taken for one that holds something: this one is empty, and says so from the next visit on.
  await loaded('/settings/skills')
  for (const [width, height] of [[1440, 900], [820, 1180]]) {
    await page.setViewportSize({ width, height })
    await loaded('/settings/general')
    const paths = await column.getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('href')))
    for (const path of paths.filter((path) => path !== '/settings/general')) {
      // Loaded again each time: a page's code and its answers are only waited for once.
      await loaded('/settings/general')
      await column.locator(`a[href="${path}"]`).scrollIntoViewIfNeeded()
      const sample = path === '/settings/sessions' && width === 820 ? Promise.withResolvers() : null
      if (sample) {
        // An empty machine gives the shortest value. Its limit used to jump back onto the first line.
        await page.route('**/api/resources', async (route) => {
          const response = await route.fetch()
          const resources = await response.json()
          await sample.promise
          await route.fulfill({ response, json: { ...resources, envelope: null, consumers: [] } })
        }, { times: 1 })
      }
      await page.evaluate(watchOpening, path)
      await column.locator(`a[href="${path}"]`).click()
      await page.waitForURL((url) => url.pathname === path)
      if (sample) {
        // The previous page may already be network-idle. Observe both the pending and the empty state.
        try {
          await page.locator('.desk-shares-bar').waitFor()
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
        } finally { sample.resolve() }
        await page.locator('.desk-shares > p').waitFor()
      }
      await page.waitForLoadState('networkidle')
      await page.waitForTimeout(400)
      const { tops, moved } = await page.evaluate(() => window.opening())
      assert.equal(tops.length, 1, `${path} at ${width} px: what is under the bar moved: ${tops}`)
      assert.deepEqual(moved, [], `${path} at ${width} px`)
    }
  }

  // Opened by its address, a page far down the list has its line in sight, and the keyboard goes from its bar to its first control.
  await page.setViewportSize({ width: 1180, height: 600 })
  for (const path of ['/settings/a-propos', '/settings/archivage', '/settings/general']) {
    await loaded(path)
    const line = await column.evaluate((list) => {
      const [box, current] = [list, list.querySelector('[aria-current=page]')].map((node) => node.getBoundingClientRect())
      return { above: Math.round(current.top - box.top), below: Math.round(box.bottom - current.bottom) }
    })
    assert.ok(line.above >= 0 && line.below >= 0, `${path}: its line is out of sight in the column: ${JSON.stringify(line)}`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await loaded('/settings/notifications')
  await page.locator('[data-page] .desk-bar [role=tab][aria-selected=true]').focus()
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab')
    const role = await page.evaluate(() => document.activeElement?.getAttribute('role'))
    assert.notEqual(role, 'tabpanel', 'a panel whose content answers the keyboard is no stop of its own')
    if (await page.evaluate(() => document.activeElement === document.body)) break
  }

  // The words at the end of an unpictured choice are a column, and the preview beside them cuts none.
  for (const width of [1440, 1180]) {
    await page.setViewportSize({ width, height: 900 })
    for (const section of ['interface', 'fonts', 'code', 'tools']) {
      await loaded(`/settings/apparence?section=${section}`)
      const ends = await page.locator('.desk-picks:not([data-pictured]):visible').evaluateAll((lists) => lists.map((list) =>
        [...new Set([...list.querySelectorAll('.desk-pick-detail')].map((detail) => Math.round(detail.getBoundingClientRect().right)))]))
      assert.ok(ends.every((list) => list.length <= 1), `${section} at ${width} px: ${JSON.stringify(ends)}`)
    }
    // The tools of the preview, drawn under the last of these tabs, give a word whole or not at all.
    const cut = await page.locator('.desk-look [data-tool-style-preview] .sg-tool-heading :not(:has(*)):visible').evaluateAll((words) => words
      .filter((word) => getComputedStyle(word).overflowX === 'hidden' && word.scrollWidth > word.clientWidth + 1).map((word) => word.textContent))
    assert.deepEqual(cut, [], `cut in the preview at ${width} px`)
  }

  // The preview shows an agent at work, then is as still as any page nobody touches; another choice sets it off again.
  await page.setViewportSize({ width: 1440, height: 900 })
  const moving = (within) => page.evaluate((within) => document.getAnimations()
    .filter((one) => one.playState === 'running' && one.effect?.target?.closest(within)).length, within)
  for (const [section, within] of [['interface', '.desk-look'], ['motion', '.desk-look, .desk-picks']]) {
    await loaded(`/settings/apparence?section=${section}`)
    await page.waitForTimeout(5000)
    assert.equal(await moving(within), 0, `${section}: nothing loops where nothing happens`)
  }
  await page.locator('.desk-picks:visible').first().getByRole('radio', { checked: false }).first().click()
  await page.waitForFunction(() => document.getAnimations().some((one) => one.playState === 'running' && one.effect?.target?.closest('.desk-look')))

  // The words a group offers beside its name end on one line from page to page, over what its rows end on.
  const ends = []
  for (const path of ['/settings/mcp', '/settings/navigateurs-sillage', '/settings/voix?section=providers']) {
    await loaded(path)
    ends.push(...await page.locator('.desk-group-action:visible').evaluateAll((actions) => actions.map((action) => {
      const last = [...action.children].filter((child) => child.getBoundingClientRect().width).at(-1)
      const card = action.closest('section')?.querySelector('.desk-card')
      if (!last || !card) return null
      const words = document.createRange()
      words.selectNodeContents(last)
      return Math.round(card.getBoundingClientRect().right - words.getBoundingClientRect().right)
    }).filter((end) => end !== null)))
  }
  assert.ok(ends.length > 0 && new Set(ends).size === 1, `the actions of the groups end apart: ${ends}`)
  // The switch of a bar's second line ends under the button of the first.
  await loaded('/settings/veille')
  const watch = await page.evaluate(() => ['.desk-strip [role=switch]', '.desk-bar .desk-primary'].map((one) => Math.round(document.querySelector(one).getBoundingClientRect().right)))
  assert.equal(watch[0], watch[1], 'the switch of the watch ends under the button of its bar')

  assert.deepEqual(errors, [])
  await page.close()
}

/** In the page: notes, from the moment `path` is on screen, where its content starts and what moves up or down. */
function watchOpening(path) {
  const started = performance.now()
  const tops = []
  const moved = []
  const shifts = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) for (const source of entry.sources) {
      const node = source.node?.nodeType === 1 ? source.node : source.node?.parentElement
      const { previousRect: from, currentRect: to } = source
      // Within its row, a sentence may give way to another, and what holds the controls grow round its middle: the row and what is under it stay.
      if (!node?.closest('[data-page]') || node.closest('.desk-row-main') || entry.startTime < started || !from.width || !to.width) continue
      if (Math.abs(to.y - from.y) < 2 || Math.abs(to.y + to.height / 2 - from.y - from.height / 2) < 2) continue
      moved.push(`${node.tagName}.${node.className?.baseVal ?? node.className} « ${(node.innerText ?? '').slice(0, 24)} » ${Math.round(to.y - from.y)} px`)
    }
  })
  shifts.observe({ type: 'layout-shift' })
  let watching = true
  const frame = () => {
    // The address changes a frame before the page does: the column tells which one is drawn.
    const body = document.querySelector(`[data-settings-list] [aria-current=page][href="${path}"]`) && document.querySelector('[data-page] .desk-body')
    const top = body ? Math.round(body.getBoundingClientRect().top) : null
    if (top !== null && tops.at(-1) !== top) tops.push(top)
    if (watching) requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
  window.opening = () => { watching = false; shifts.disconnect(); return { tops, moved } }
}
