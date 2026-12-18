import assert from 'node:assert/strict'
import { join } from 'node:path'

export async function checkSettingsMenu(context, origin, width, profile, shots, admin = true) {
  const page = await context.newPage()
  await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  await page.goto(`${origin}/settings${width >= 1024 ? '/apparence' : ''}`)
  const menu = page.getByRole('navigation', { name: 'Réglages', exact: true })
  const search = menu.getByRole('searchbox', { name: 'Rechercher un réglage', exact: true })
  await search.waitFor()
  await search.fill('mot de passe')
  assert.equal(await menu.getByRole('link').count(), profile === 'desktop' ? 0 : 1)
  if (profile === 'desktop') await menu.getByText('Aucune catégorie ne correspond.', { exact: true }).waitFor()
  // Found by what they hold, and by the words people have for it.
  for (const [words, name] of [['dictee', 'Voix'], ['mains libres', 'Voix'], ['micro', 'Voix'], ['transcription', 'Voix'], ['Groq', 'Voix'], ['langue', 'Général'], ['fuseau', 'Général']]) {
    await search.fill(words)
    assert.equal(await menu.getByRole('link').count(), 1, words)
    await menu.getByRole('link', { name: new RegExp(`^${name}`) }).waitFor()
  }
  await search.fill('apparence')
  const appearance = menu.getByRole('link', { name: /Apparence/ })
  await appearance.waitFor()
  await appearance.click()
  await page.getByRole('navigation', { name: 'Catégories d’apparence', exact: true }).waitFor()
  if (width < 1024) await page.locator('main').getByRole('link', { name: 'Réglages', exact: true }).click()
  assert.equal(await search.inputValue(), 'apparence')
  await search.press('Escape')
  // Groups are plain headings: every category stays reachable without unfolding anything.
  assert.equal(await menu.getByRole('button', { name: /^Agents/ }).count(), 0)
  await menu.getByRole('heading', { name: 'Agents', exact: true }).waitFor()
  await menu.getByRole('link', { name: /^Comptes Grok/ }).waitFor()
  await search.fill('grok')
  await menu.getByRole('link', { name: /^Comptes Grok/ }).waitFor()
  await menu.getByRole('button', { name: 'Effacer la recherche', exact: true }).click()
  assert.equal(await search.inputValue(), '')
  await menu.locator('[data-settings-list]').evaluate((el) => { el.scrollTop = el.scrollHeight })
  assert.ok((await search.boundingBox()).y >= 0)
  await page.screenshot({ path: join(shots, `${profile}-${width}-${admin ? 'admin' : 'reader'}-settings-menu.png`), animations: 'disabled' })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.goto(`${origin}/settings/comptes-grok`)
  if (width < 1024) await page.locator('main').getByRole('link', { name: 'Réglages', exact: true }).click()
  else await menu.getByRole('link', { name: /^Comptes Grok/ }).and(page.locator('[aria-current="page"]')).waitFor()
  await page.close()
}
