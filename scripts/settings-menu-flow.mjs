import assert from 'node:assert/strict'
import { join } from 'node:path'
import { t } from './checks/harness.mjs'
import { pageTabs } from './page-tabs.mjs'

/** One settings entry per CLI, under the CLI's product name, in the order of the CLI kinds. */
const CLI_ENTRIES = [['claude', 'Claude Code'], ['codex', 'Codex'], ['opencode', 'OpenCode'], ['grok', 'Grok Build'], ['antigravity', 'Google Antigravity'], ['copilot', 'GitHub Copilot']]

export async function checkSettingsMenu(context, origin, width, profile, shots, admin = true) {
  const page = await context.newPage()
  await context.addInitScript(() => localStorage.setItem('sillage.locale', 'fr'))
  await page.goto(`${origin}/settings${width >= 1024 ? '/apparence' : ''}`)
  const menu = page.getByRole('navigation', { name: 'Réglages', exact: true })
  // A phone has the field above the blocks of the list, which it scrolls away with.
  const phone = width < 768
  const search = page.getByRole('searchbox', { name: 'Rechercher un réglage', exact: true })
  const back = () => phone
    ? page.locator('[data-back]').click()
    : page.locator('main').getByRole('link', { name: 'Réglages', exact: true }).click()
  const agentsGroup = phone ? menu.getByRole('region', { name: 'Agents', exact: true }) : menu.getByRole('list', { name: 'Agents', exact: true })
  await search.waitFor()
  // On a phone the search finds categories; beside the pages, their settings too, each under its own.
  const categories = menu.locator('a:not([data-setting])')
  const none = 'aucun mot pareil'
  await search.fill('mot de passe')
  if (phone) {
    assert.equal(await categories.count(), profile === 'desktop' ? 0 : 1)
    if (profile === 'desktop') await menu.getByText('Aucune catégorie ne correspond.', { exact: true }).waitFor()
  } else {
    assert.equal(await categories.getByText('Compte', { exact: true }).count(), profile === 'desktop' ? 0 : 1)
    if (profile !== 'desktop') assert.equal(await menu.locator('[data-setting]').first().innerText(), 'Nouveau mot de passe')
    await search.fill(none)
    await menu.getByText(`Aucun réglage pour « ${none} »`, { exact: true }).waitFor()
    assert.equal(await menu.getByRole('link').count(), 0)
  }
  // Found by what they hold, and by the words people have for it.
  for (const [words, name] of [['dictee', 'Voix'], ['mains libres', 'Voix'], ['micro', 'Voix'], ['transcription', 'Voix'], ['Groq', 'Voix'], ['langue', 'Général'], ['fuseau', 'Général']]) {
    await search.fill(words)
    if (phone) assert.equal(await categories.count(), 1, words)
    // The one that answers best comes first.
    await categories.first().filter({ hasText: new RegExp(`^${name}`) }).waitFor()
  }
  await search.fill('apparence')
  const appearance = categories.filter({ hasText: /^Apparence/ })
  await appearance.waitFor()
  await appearance.click()
  await pageTabs(page, 'Catégories d’apparence', width).strip.waitFor()
  if (width < 1024) await back()
  assert.equal(await search.inputValue(), 'apparence')
  await search.press('Escape')
  // Groups are plain headings: every category stays reachable without unfolding anything.
  assert.equal(await menu.getByRole('button', { name: /^Agents/ }).count(), 0)
  await menu.getByRole('heading', { name: 'Agents', exact: true }).waitFor()
  // Each CLI has one entry holding all of its settings, before what concerns every CLI.
  const agents = agentsGroup.getByRole('link')
  assert.deepEqual(await agents.evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
    [...CLI_ENTRIES.map(([agent]) => `/settings/${agent}`), ...(admin ? ['/settings/other-agents'] : []), '/settings/limites', ...(admin ? ['/settings/outils-agents'] : [])])
  for (const [agent, label] of CLI_ENTRIES) assert.equal(await agents.filter({ hasText: new RegExp(`^${label}`) }).getAttribute('href'), `/settings/${agent}`)
  // Found by the CLI's name, and by its maker's (xAI also names a voice provider, so Voice shows too).
  for (const [words, found] of [['grok', ['/settings/grok']], ['xAI', ['/settings/voix', '/settings/grok']]]) {
    await search.fill(words)
    await menu.getByRole('link', { name: /^Grok Build/ }).waitFor()
    assert.deepEqual(await categories.evaluateAll((links) => links.map((link) => link.getAttribute('href'))), found, words)
  }
  await page.getByRole('button', { name: phone ? 'Effacer la recherche' : t('desk.search.clear'), exact: true }).click()
  assert.equal(await search.inputValue(), '')
  if (phone) await menu.getByRole('link').last().scrollIntoViewIfNeeded()
  else {
    await menu.locator('[data-settings-list]').evaluate((el) => { el.scrollTop = el.scrollHeight })
    assert.ok((await search.boundingBox()).y >= 0)
  }
  await page.screenshot({ path: join(shots, `${profile}-${width}-${admin ? 'admin' : 'reader'}-settings-menu.png`), animations: 'disabled' })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  // The former Grok accounts address opens Grok Build's page on its Accounts tab, keeping its query.
  await page.goto(`${origin}/settings/comptes-grok?from=bookmark`)
  await page.waitForURL((address) => address.pathname === '/settings/grok' && address.search === '?section=accounts&from=bookmark')
  await page.getByRole('heading', { name: 'Grok Build', exact: true }).waitFor()
  await page.getByRole('tab', { name: 'Comptes', exact: true, selected: true }).waitFor()
  if (width < 1024) await back()
  else await menu.getByRole('link', { name: /^Grok Build/ }).and(page.locator('[aria-current="page"]')).waitFor()
  await page.close()
}
