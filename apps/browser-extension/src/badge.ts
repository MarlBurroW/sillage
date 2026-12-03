/**
 * The toolbar icon carries the state at a glance, like an ad blocker's: grey when Sillage may not
 * touch the browser, coloured when it may, with the number of controlled tabs, and an amber “!”
 * when a session is waiting for the switch. Colours from Sillage's default theme, as in the popup.
 */
export async function renderBadge(state: { enabled: boolean; held: number; ringing: boolean }): Promise<void> {
  const variant = state.enabled ? 'on' : 'off'
  await chrome.action.setIcon({ path: { 16: `icons/${variant}-16.png`, 32: `icons/${variant}-32.png` } })
  if (!state.enabled && state.ringing) {
    await chrome.action.setBadgeBackgroundColor({ color: '#cf7b00' })
    await chrome.action.setBadgeTextColor({ color: '#1a131c' })
    await chrome.action.setBadgeText({ text: '!' })
    return
  }
  await chrome.action.setBadgeBackgroundColor({ color: '#a341be' })
  await chrome.action.setBadgeTextColor({ color: '#ffffff' })
  await chrome.action.setBadgeText({ text: state.enabled && state.held > 0 ? String(state.held) : '' })
}
