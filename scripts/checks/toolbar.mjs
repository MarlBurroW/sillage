import { translator } from './harness.mjs'

/**
 * Conversation actions wherever the account keeps them: a button in the toolbar, or a row of its
 * « More » menu; on a phone, a button of the session's line, or a tile of its sheet. Checks about an
 * action rather than about the toolbar go through here, so moving a button between the bar and the
 * menu breaks none of them. `toolbars-ui-check.mjs` checks the toolbar itself, and
 * `conversation-phone-ui-check.mjs` the phone's line and sheet.
 *
 *   await (await toolbarAction(page, t('export.title'))).click()
 */

/** Under its picture a tile has a word where the toolbar has a sentence: both carry the tool's key. */
const TOOL_LABELS = {
  'find': 'conversation.search',
  'side-question': 'conversation.aside.open',
  'card': 'conversation.card.link',
  'actions': 'actions.launcher.label',
  'create-project': 'discussions.project.create',
  'concentration': 'concentration.enter',
  'turns': 'toolbar.tool.turns',
  'details': 'conversation.meta.details',
  'usage': 'conversation.usage.title',
  'instructions': 'conversation.instructions',
  'compact': 'conversation.compact.action',
  'export': 'export.title',
  'handoff': 'conversation.handoff.menu',
  'move': 'conversation.move.title',
}

function toolNamed(name) {
  const key = Object.keys(TOOL_LABELS).find((key) => ['fr', 'en'].some((locale) => translator(locale)(TOOL_LABELS[key]) === name))
  if (!key) throw new Error(`No conversation tool is called « ${name} »`)
  return `[data-tool="${key}"]`
}

/** The session's line of a phone, or null when the page has the toolbar of a larger screen. */
async function sessionLine(page, within) {
  await within.locator('[data-conversation-toolbar], [data-session-line]').first().waitFor()
  const line = within.locator('[data-session-line]').first()
  return await line.count() > 0 ? line : null
}

async function openSessionSheet(page, line) {
  await line.locator('[data-toolbar-more]').click()
  const sheet = page.locator('[data-session-sheet]:not([data-leaving])')
  await sheet.waitFor()
  return sheet
}

/** The action's button, or its menu row with the menu opened for it. `within` scopes to one header. */
export async function toolbarAction(page, name, { within = page } = {}) {
  const line = await sessionLine(page, within)
  if (line) {
    const shown = line.locator(toolNamed(name))
    return await shown.count() > 0 ? shown : (await openSessionSheet(page, line)).locator(toolNamed(name))
  }
  const bar = within.locator('[data-conversation-toolbar]').first()
  const pinned = bar.locator(`button[aria-label="${name}"]`)
  if (await pinned.count() > 0) return pinned.first()
  await bar.locator('[data-toolbar-more]').click()
  const menu = page.locator('[data-more-menu]')
  await menu.waitFor()
  return menu.getByRole('menuitem', { name, exact: true })
}

/** Whether the conversation offers the action at all, pinned or in « More »; leaves the menu closed. */
export async function hasToolbarAction(page, name, { within = page } = {}) {
  const line = await sessionLine(page, within)
  if (line) {
    if (await line.locator(toolNamed(name)).count() > 0) return true
    const sheet = await openSessionSheet(page, line)
    const found = await sheet.locator(toolNamed(name)).count() > 0
    await page.keyboard.press('Escape')
    await sheet.waitFor({ state: 'hidden' })
    return found
  }
  const bar = within.locator('[data-conversation-toolbar]').first()
  if (await bar.locator(`button[aria-label="${name}"]`).count() > 0) return true
  await bar.locator('[data-toolbar-more]').click()
  const menu = page.locator('[data-more-menu]')
  await menu.waitFor()
  const found = await menu.getByRole('menuitem', { name, exact: true }).count() > 0
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  return found
}

/**
 * A rail entry the account may keep in view or in « More » (discussions, benchmarks, automations, radio,
 * supervision, appearance): matches the entry or the « More » holding it, so `waitFor()` says the
 * rail offers it and `waitFor({ state: 'detached' })` that it does not.
 */
export function railOffers(page, key) {
  return page.locator(`[data-nav-rail] :is([data-rail-entry="${key}"], [data-more-holds~="${key}"])`)
}

/**
 * Keeps these rail entries in view for the signed-in account, for checks about one of them rather
 * than about where it stands. `request` is a signed-in context's; `headers` carries the origin a
 * Desktop server asks of writes. Discussions stay in view, as by default (`DEFAULT_RAIL_ENTRIES`);
 * entries left out of a stored layout go to « More ».
 */
export async function pinRailEntries(request, keys, { base = '', headers } = {}) {
  const pinned = [...new Set(['discussions', ...keys])]
  const response = await request.patch(`${base}/api/me/settings`, { headers, data: { railEntries: pinned.map((key) => ({ key, on: true })) } })
  if (!response.ok()) throw new Error(`Pinning ${keys.join(', ')} failed: ${response.status()} ${await response.text()}`)
}

/**
 * Keeps only these conversation buttons in view, in this order, for the signed-in account: for a
 * check about how a pinned button looks (a label, a state) rather than about where it stands. The
 * others go to « More », so the given ones fit even on a phone. Reload for an open page to follow.
 */
export async function pinConversationTools(request, keys, { base = '', headers } = {}) {
  const response = await request.patch(`${base}/api/me/settings`, { headers, data: { conversationToolbar: keys.map((key) => ({ key, on: true })) } })
  if (!response.ok()) throw new Error(`Pinning ${keys.join(', ')} failed: ${response.status()} ${await response.text()}`)
}
