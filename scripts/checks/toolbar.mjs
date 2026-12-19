/**
 * Conversation actions wherever the account keeps them: a button in the toolbar, or a row of its
 * « More » menu. Checks about an action rather than about the toolbar go through here, so moving a
 * button between the bar and the menu breaks none of them. `toolbars-ui-check.mjs` checks the
 * toolbar itself.
 *
 *   await (await toolbarAction(page, t('export.title'))).click()
 */

/** The action's button, or its menu row with the menu opened for it. `within` scopes to one header. */
export async function toolbarAction(page, name, { within = page } = {}) {
  const bar = within.locator('[data-conversation-toolbar]').first()
  await bar.waitFor()
  const pinned = bar.locator(`button[aria-label="${name}"]`)
  if (await pinned.count() > 0) return pinned.first()
  await bar.locator('[data-toolbar-more]').click()
  const menu = page.locator('[data-more-menu]')
  await menu.waitFor()
  return menu.getByRole('menuitem', { name, exact: true })
}

/** Whether the conversation offers the action at all, pinned or in « More »; leaves the menu closed. */
export async function hasToolbarAction(page, name, { within = page } = {}) {
  const bar = within.locator('[data-conversation-toolbar]').first()
  await bar.waitFor()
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
