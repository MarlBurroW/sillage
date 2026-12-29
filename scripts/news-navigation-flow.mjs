import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pageTabs } from './page-tabs.mjs'

export async function checkNewsNavigation(context, origin, width, profile) {
  const page = await context.newPage()
  // A phone turns pages; a computer has every line, and the page scrolls.
  const phone = width < 768
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(15000)
  const original = (await (await context.request.get(`${origin}/api/me/settings`)).json()).news
  await page.goto(`${origin}/settings/veille`)
  const { tab, current } = pageTabs(page, 'Rubriques de veille', width)
  const go = async (name) => {
    await tab(name).click()
    await current(name).waitFor()
  }
  const articles = page.getByRole('region', { name: 'Articles récents', exact: true })
  if (phone) {
    await articles.getByRole('status').filter({ hasText: '23 résultats' }).waitFor()
    assert.equal(await articles.locator('li').count(), 10)
    await articles.getByRole('button', { name: 'Suivant', exact: true }).click()
    await articles.getByRole('status').filter({ hasText: 'Page 2 / 3' }).waitFor()
    await articles.getByRole('button', { name: 'Suivant', exact: true }).click()
    assert.equal(await articles.locator('li').count(), 3)
  } else {
    await articles.getByRole('link').first().waitFor()
    assert.equal(await articles.locator('li').count(), 23)
  }
  const search = page.getByRole('searchbox', { name: 'Rechercher un article', exact: true })
  await search.fill('elephant')
  await articles.getByRole('link', { name: /Éléphant/ }).waitFor()
  assert.equal(await articles.locator('li').count(), 1)
  await go('Sources')
  const sources = page.getByRole('region', { name: 'Sources', exact: true })
  const sourceSearch = page.getByRole('searchbox', { name: 'Rechercher une source', exact: true })
  /** The address of a feed: whole on a phone, without its « https:// » and before its last reading on a computer. */
  const address = (path) => sources.getByText(new RegExp(`^(https://)?example\\.org/${path}(, .*)?$`))
  const lines = sources.getByRole('switch')
  /** How many there are: a computer shows them all. */
  const holds = async (count) => {
    if (phone) return sources.getByRole('status').filter({ hasText: `${count} résultats` }).waitFor()
    await lines.nth(count - 1).waitFor()
    await lines.nth(count).waitFor({ state: 'detached' })
  }
  await lines.first().waitFor()
  assert.equal(await lines.count(), phone ? 6 : 13)
  await sourceSearch.fill('feed-12')
  await address('feed-12').waitFor()
  await sourceSearch.fill('')
  if (phone) {
    await sources.getByRole('button', { name: 'Suivant', exact: true }).click()
    await sources.getByRole('button', { name: 'Suivant', exact: true }).click()
    await sources.getByRole('status').filter({ hasText: 'Page 3 / 3' }).waitFor()
  }
  await sources.getByRole('button', { name: 'Retirer Flux 12', exact: true }).click()
  if (phone) await sources.getByRole('status').filter({ hasText: 'Page 2 / 2' }).waitFor()
  else {
    // A computer asks first, and « Cancel » keeps it.
    const asked = page.getByRole('dialog', { name: 'Retirer Flux 12 ?', exact: true })
    await asked.getByRole('button', { name: 'Annuler', exact: true }).click()
    await asked.waitFor({ state: 'detached' })
    assert.equal(await lines.count(), 13)
    await sources.getByRole('button', { name: 'Retirer Flux 12', exact: true }).click()
    await asked.getByRole('button', { name: 'Retirer', exact: true }).click()
  }
  await holds(12)
  await page.locator('[data-news-add]').click()
  const url = page.getByLabel('Ajouter un flux RSS ou Atom', { exact: true })
  await url.fill('https://example.org/atom')
  await page.getByRole('button', { name: 'Tester le flux', exact: true }).click()
  const preview = page.locator('[data-news-preview]')
  // The form is a modal dialog now: the tabs behind it cannot be switched while it is open.
  await preview.waitFor()
  /** Beside what was read on a phone, in the foot of the window on a computer. */
  const keep = (phone ? preview : page.getByRole('dialog')).getByRole('button', { name: 'Ajouter la source', exact: true }).and(page.locator(':not([data-info])'))
  const saveUrl = `${origin}/api/me/news`
  await page.route(saveUrl, (route) => route.fulfill({ status: 503, json: { error: { code: 'test_failure', message: 'RSS save failed for test' } } }))
  await keep.click()
  await page.getByText('RSS save failed for test', { exact: true }).waitFor()
  assert.equal(await url.inputValue(), 'https://example.org/atom')
  await preview.waitFor()
  await page.unroute(saveUrl)
  await keep.click()
  await address('atom').waitFor()
  if (phone) await sources.getByRole('status').filter({ hasText: 'Page 3 / 3' }).waitFor()
  await holds(13)
  const saved = (await (await context.request.get(`${origin}/api/me/settings`)).json()).news
  assert.ok(saved.sources.some((source) => source.url === 'https://example.org/atom'))
  await page.locator('[data-news-add]').click()
  await url.fill('https://example.org/atom')
  await page.getByText('Ce flux est déjà dans tes sources.', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Tester le flux', exact: true }).isDisabled(), true)
  await page.getByRole('button', { name: 'Annuler', exact: true }).click()
  // A window asks in its own foot before it loses an address; a phone's Cancel leaves at once.
  if (width >= 768) await page.getByRole('alertdialog', { name: 'Abandonner ta saisie ?', exact: true }).getByRole('button', { name: 'Abandonner', exact: true }).click()
  await go('Articles récents')
  await search.fill('')
  await page.screenshot({ path: join('/var/tmp', `sillage-${profile}-${width}-news-articles.png`), animations: 'disabled' })
  assert.ok(await page.locator('main').evaluate((el) => el.scrollHeight <= el.clientHeight + 1))
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await go('Sources')
  await page.screenshot({ path: join('/var/tmp', `sillage-${profile}-${width}-news-sources.png`), animations: 'disabled' })
  await page.reload()
  await sources.waitFor()
  const full = { enabled: true, sources: Array.from({ length: 20 }, (_, i) => ({ url: `https://example.org/feed-${i}`, enabled: true })) }
  assert.ok((await context.request.put(saveUrl, { data: full })).ok())
  await page.reload()
  await page.locator('[data-news-add]:is(:disabled, [aria-disabled=true])').waitFor()
  assert.ok((await context.request.put(saveUrl, { data: { enabled: false, sources: [] } })).ok())
  await page.reload()
  await page.getByText('Ajoute un flux pour composer ta veille.', { exact: true }).waitFor()
  await go('Articles récents')
  await page.getByText(phone ? 'Active la veille pour collecter les articles de tes sources.' : 'La veille est en pause', { exact: true }).waitFor()
  assert.ok((await context.request.put(saveUrl, { data: original })).ok())
  assert.deepEqual(errors, [])
  await page.close()
}
