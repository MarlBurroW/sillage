import { serverOrigin } from './cdp.js'

const codePattern = /^[A-Za-z0-9_-]{20,128}$/

export function enrollmentTarget(value) {
  try {
    const url = new URL(value)
    const origin = serverOrigin(url.origin)
    if (url.username || url.password) return null
    if (url.pathname === '/browser-enrollment') {
      const code = new URLSearchParams(url.hash.slice(1)).get('code')
      return code && codePattern.test(code) ? { origin, pathname: url.pathname, code } : null
    }
    if (!/^\/(?:settings(?:\/|$)|p\/|discussions(?:\/|$)|activity(?:\/|$))/.test(url.pathname)) return null
    return { origin, pathname: url.pathname }
  } catch { return null }
}

export function eligiblePage(value, origin) {
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false
    return url.origin !== origin && url.hostname !== 'chromewebstore.google.com' &&
      !(url.hostname === 'chrome.google.com' && url.pathname.startsWith('/webstore'))
  } catch { return false }
}

export function eligibleTab(tab, origin) {
  return Number.isInteger(tab?.id) && !tab.incognito && eligiblePage(tab.url, origin) &&
    (!tab.pendingUrl || eligiblePage(tab.pendingUrl, origin))
}

// Chrome serializes injected functions. Keep the cookie and the one-use code out of the DOM.
export async function requestPagePairing(origin, pathname) {
  const matches = () => location.origin === origin && location.pathname === pathname
  if (!matches()) return { error: 'conversationChanged' }
  try {
    const response = await fetch('/api/me/browser-devices/pair', {
      method: 'POST', credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(10_000),
    })
    if (!matches()) return { error: 'conversationChanged' }
    if (!response.ok) return { error: response.status === 401 ? 'signInFirst' : response.status === 429 ? 'rateLimited' : 'conversationUnavailable' }
    const data = await response.json()
    if (!matches()) return { error: 'conversationChanged' }
    if (typeof data.code !== 'string' || !/^[A-Za-z0-9_-]{20,128}$/.test(data.code)) return { error: 'conversationUnavailable' }
    return { code: data.code }
  } catch { return { error: 'connectionFailed' } }
}
