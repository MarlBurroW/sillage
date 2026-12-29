import assert from 'node:assert/strict'
import { t } from './checks/harness.mjs'

/**
 * The search of the settings' column, on the settings check's disposable profiles: down to a single
 * setting, whose line is shown, lit and focused under its tab, with the mouse and with the keyboard.
 * Every kind of line has its case; the list itself is `components/settings/setting-index.ts`.
 */
const LINES = [
  // A row of the page's own tab, of another tab, of a table, and a whole group.
  ['settings.clock.title', '/settings/general', null],
  ['appearance.readingSize.title', '/settings/apparence', 'reading'],
  ['fonts.mono.title', '/settings/apparence', 'fonts'],
  ['toolStyle.title', '/settings/apparence', 'tools'],
  ['features.radio', '/settings/fonctionnalites', null],
  ['voice.option.pause', '/settings/voix', 'mode'],
  ['sounds.volume', '/settings/sons', null],
  ['usageLimits.resume.message', '/settings/limites', null],
  ['agentTools.family.coordination', '/settings/outils-agents', null],
  ['archiving.after', '/settings/archivage', null],
  ['about.website', '/settings/a-propos', null],
]

export async function checkSettingsSearch(context, origin) {
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  // The light is an animation of the browser, which leaves nothing in the page to read. A whole group has only its card lit.
  await page.addInitScript(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (frames, ...rest) {
      if (JSON.stringify(frames).includes('100vmax')) (window.litUp ??= []).push((this.matches('.desk-card') ? this.closest('.desk-group') ?? this : this).textContent)
      return animate.call(this, frames, ...rest)
    }
  })
  await page.goto(`${origin}/settings/general`)
  const column = page.getByRole('navigation', { name: t('settings.title'), exact: true })
  const search = column.getByRole('searchbox', { name: t('settings.search'), exact: true })
  const lines = column.locator('[data-setting]')
  const lit = (name) => page.waitForFunction((wanted) => window.litUp?.at(-1)?.includes(wanted), name)
    .catch(async () => assert.fail(`${name} is not lit up: ${await page.evaluate(() => window.litUp?.at(-1))}`))

  for (const [key, path, section] of LINES) {
    const name = t(key)
    await search.fill(name)
    await lines.getByText(name, { exact: true }).first().click()
    await page.waitForURL((url) => url.pathname === path && url.searchParams.get('section') === section)
    await lit(name)
    const focused = await page.evaluate(() => {
      const at = document.activeElement
      const box = at?.getBoundingClientRect()
      return { inPage: at?.closest('main') !== null, seen: Boolean(box && box.top >= 0 && box.bottom <= innerHeight) }
    })
    assert.deepEqual(focused, { inPage: true, seen: true }, `${name}: its control has the focus and is in sight`)
    assert.equal(await search.inputValue(), name, 'the search keeps its words')
  }

  // With the keyboard: the first line is ready, the arrows choose another, Enter opens it from the field.
  await search.fill(t('appearance.category.reading'))
  await search.fill(t('settings.words.readingSize').split(' ')[0])
  const chosen = () => search.getAttribute('aria-activedescendant')
  const first = await chosen()
  assert.ok(first && await page.locator(`[id="${first}"]`).count() === 1)
  await search.press('ArrowDown')
  assert.notEqual(await chosen(), first)
  await search.press('ArrowUp')
  assert.equal(await chosen(), first)
  await search.fill(t('sounds.volume'))
  await search.press('Enter')
  await page.waitForURL((url) => url.pathname === '/settings/sons')
  await lit(t('sounds.volume'))
  // A category answers Enter by the focus going to its page.
  await search.fill(t('settings.section.skills'))
  await search.press('Enter')
  await page.waitForURL((url) => url.pathname === '/settings/skills')
  await page.waitForFunction(() => document.activeElement?.closest('main'))

  await search.fill('zzz introuvable')
  await column.getByRole('status').getByText(t('settings.search.none', { text: 'zzz introuvable' }), { exact: true }).waitFor()
  assert.equal(await column.getByRole('link').count(), 0)
  await search.press('Escape')
  assert.equal(await search.inputValue(), '')
  // Back to the whole list, with the page one is on in sight.
  // The address goes ahead of the page, which waits for its code: so does the line of the list.
  const current = column.locator('[aria-current=page][href="/settings/skills"]')
  await current.waitFor()
  assert.equal(await column.locator('[aria-current=page]').count(), 1)
  const [box, list] = [await current.boundingBox(), await column.locator('[data-settings-list]').boundingBox()]
  assert.ok(box.y >= list.y - 1 && box.y + box.height <= list.y + list.height + 1, 'the current category is in sight')
  assert.deepEqual(errors, [])
  await page.close()
}
