import assert from 'node:assert/strict'
import { t } from './checks/harness.mjs'
import { openDesk } from './checks/desk-site.mjs'

/**
 * A window made narrow, or a tablet splitting its screen, passes from the larger screens' layout to
 * the phone's and back. Many windows are drawn by components of their own in each: what was typed in
 * one is still there in the other, and so is the secret of a new key, which is shown only once.
 * `pnpm test:desk-narrow-ui`; `--base <url>` on an instance that runs already: nothing typed is sent
 * but one API key, deleted at the end.
 */
const desk = await openDesk('narrow')
const { page, api, at, shot } = desk
const WIDE = { width: 1512, height: 982 }
const NARROW = { width: 390, height: 844 }
const TYPED = 'Une phrase tapée'
const KEY = 'Contrôle : étroit'

const button = (name) => page.getByRole('button', { name, exact: true }).first()
/** Closed by its key, what was typed given up: a window may ask first. */
const giveUp = async () => {
  await page.keyboard.press('Escape')
  const discard = button(t('sheet.discard.confirm'))
  for (const end = Date.now() + 6_000; await dialog.count() > 0; await page.waitForTimeout(50)) {
    assert.ok(Date.now() < end, 'The window closes')
    if (await discard.isVisible()) await discard.click()
  }
  // The entry it had in the history of a phone is given back a beat later: another address now would be called off.
  await page.waitForFunction(() => !history.state?.sg?.depth)
}
const press = (key) => () => button(t(key)).click()
const choose = async (menu, line) => {
  await menu.click()
  await page.getByRole('menuitem', { name: line, exact: true }).click()
}
const dialog = page.getByRole('dialog')
/** In whichever field of the window holds it: the two layouts do not give them the same names. */
const holds = (text, place = '[role=dialog]') => page.waitForFunction(
  ([wanted, around]) => [...document.querySelectorAll(`${around} :is(input, textarea)`)].some((field) => field.value === wanted && field.checkVisibility()),
  [text, place], { timeout: 6_000 },
).then(() => true, () => false)
const crossed = async (what, still) => {
  await page.setViewportSize(NARROW)
  assert.ok(await still(), `${what}: lost once the window is narrow`)
  await page.setViewportSize(WIDE)
  assert.ok(await still(), `${what}: lost once it is wide again`)
  // An edge dragged over the limit and straight back: the narrow page goes before its window has drawn what it holds.
  await page.setViewportSize(NARROW)
  await page.waitForTimeout(150)
  await page.setViewportSize(WIDE)
  await page.waitForTimeout(500)
  assert.ok(await still(), `${what}: lost by a width that goes over the limit and straight back`)
}

const discussion = (await api('GET', '/api/conversations')).find(({ projectId, title }) => !projectId && title.startsWith('Itinéraire'))
const profile = (await api('GET', '/api/browser-profiles')).profiles[0]
/** What it is, where, and how a larger screen opens it. */
const WINDOWS = [
  ['A new account', '/settings/comptes', press('users.create.open')],
  ['An account', '/settings/comptes', press('users.edit.open')],
  ['A new API key', '/settings/api', press('apiTokens.new')],
  ['A secret', '/settings/secrets', press('secrets.action.replace')],
  ['A new Git access', '/settings/git', press('gitCredentials.create.open')],
  ['A Git access', '/settings/git', press('gitCredentials.action.replace')],
  ['A new MCP server', '/settings/mcp', press('mcp.create.title')],
  ['An MCP server', '/settings/mcp', press('mcp.action.edit')],
  ['A new browser profile', '/settings/navigateurs-sillage', press('browserProfiles.add')],
  ['A browser profile', '/settings/navigateurs-sillage', () => choose(button(t('browserProfiles.actions', { name: profile.name })), t('browserProfiles.edit'))],
  ['An added agent', '/settings/acp-agent-maison', press('mcp.action.edit')],
  ['A tag of the board', `${at}/board`, () => choose(page.locator('.desk-bar').getByRole('button', { name: t('toolbar.more'), exact: true }), t('board.tags.manage'))],
  ['A new card', `${at}/board`, press('board.create.title')],
  ['A new personal note', '/discussions/memory', press('discussions.memory.add')],
  ['A personal note', '/discussions/memory', () => page.locator('[data-memory-file]').first().click()],
  ['The project of a discussion', `/discussions/${discussion.id}`, press('toolbar.tool.create-project')],
  ['An answer', '/decisions', press('decision.other')],
]

try {
  for (const [what, path, open] of WINDOWS) {
    await page.goto(path)
    await open()
    await dialog.waitFor()
    await dialog.locator(':is(input:not([type=checkbox], [type=radio], [type=search], [type=number]), textarea):enabled').first().fill(TYPED)
    await crossed(what, () => holds(TYPED))
    await giveUp()
  }

  // Written in the page itself: the text of a project, whose tabs each layout frames in its own way.
  await page.goto(`${at}?section=instructions`)
  await page.locator('main textarea:enabled').first().fill(TYPED)
  await crossed('The instructions of a project', () => holds(TYPED, 'main'))
  await button(t('common.cancel')).click()

  // Shown once: a new key's secret would be gone for good.
  await page.goto('/settings/api')
  await button(t('apiTokens.new')).click()
  await dialog.getByRole('textbox', { name: t('apiTokens.label.label'), exact: true }).fill(KEY)
  const [answer] = await Promise.all([page.waitForResponse((one) => one.url().endsWith('/api/tokens') && one.request().method() === 'POST'), dialog.getByRole('button', { name: t('apiKeys.create'), exact: true }).click()])
  const { secret } = await answer.json()
  const shown = () => dialog.getByText(secret, { exact: true }).first().waitFor({ timeout: 6_000 }).then(() => true, () => false)
  assert.ok(await shown(), 'A new key shows its secret')
  await crossed('The secret of a new key', shown)
  await shot('secret')
  // Read, then closed: it does not come back.
  await dialog.getByRole('button', { name: t('apiTokens.secret.dismiss'), exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await page.setViewportSize(NARROW)
  await page.getByText(KEY, { exact: true }).waitFor()
  assert.equal(await dialog.count(), 0, 'What was closed stays closed')

  // Given up, a window opens again as it stands on the server.
  await page.setViewportSize(WIDE)
  await page.goto('/settings/api')
  await button(t('apiTokens.new')).click()
  await dialog.getByRole('textbox', { name: t('apiTokens.label.label'), exact: true }).fill(TYPED)
  await giveUp()
  await button(t('apiTokens.new')).click()
  assert.equal(await dialog.getByRole('textbox', { name: t('apiTokens.label.label'), exact: true }).inputValue(), '', 'A form given up starts empty')

  assert.deepEqual(desk.errors, [])
  console.log('desk-narrow-ui-check: ok')
} catch (error) {
  await shot('failed')
  throw error
} finally {
  for (const key of (await api('GET', '/api/tokens')).filter(({ label }) => label === KEY)) {
    if (!key.revokedAt) await api('PATCH', `/api/tokens/${key.id}`, { revoked: true })
    await api('DELETE', `/api/tokens/${key.id}`)
  }
  await desk.stop()
}
