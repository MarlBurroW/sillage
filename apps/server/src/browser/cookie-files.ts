import type { BrowserCookieExport } from '@sillage/protocol'
import type { CdpCookie, CdpCookieParam } from './manager.js'

/**
 * Cookie files people move sessions with (card #216): the JSON of the Cookie-Editor and
 * EditThisCookie extensions, which most tools read and write, and Playwright's `storageState`
 * cookies. Export writes the first; import reads both.
 */

const TO_FILE_SAME_SITE = { Strict: 'strict', Lax: 'lax', None: 'no_restriction' } as const

export function toCookieFile(cookie: CdpCookie): BrowserCookieExport {
  return {
    domain: cookie.domain,
    ...(cookie.session ? {} : { expirationDate: cookie.expires }),
    hostOnly: !cookie.domain.startsWith('.'),
    httpOnly: cookie.httpOnly,
    name: cookie.name,
    path: cookie.path,
    sameSite: cookie.sameSite ? TO_FILE_SAME_SITE[cookie.sameSite] : 'unspecified',
    secure: cookie.secure,
    session: cookie.session,
    storeId: '0',
    value: cookie.value,
  }
}

/** A browser's own cookie as DevTools sets it in another browser; null once expired. */
export function toCookieParam(cookie: CdpCookie, now = Date.now()): CdpCookieParam | null {
  return fromCookieFile(toCookieFile(cookie), now)
}

function sameSiteOf(value: string | null | undefined): CdpCookieParam['sameSite'] {
  switch ((value ?? '').toLowerCase()) {
    case 'strict': return 'Strict'
    case 'lax': return 'Lax'
    case 'none':
    case 'no_restriction': return 'None'
    default: return undefined
  }
}

/**
 * A file's cookie as DevTools sets it, or null when it cannot be one (expired, no domain). A
 * host-only cookie is set through a URL of its host: given a `domain`, DevTools would make it a
 * domain cookie, sent to every subdomain. `__Host-` cookies are host-only by definition.
 */
export function fromCookieFile(entry: BrowserCookieExport, now = Date.now()): CdpCookieParam | null {
  const domain = entry.domain.trim().toLowerCase()
  const host = domain.replace(/^\./, '')
  if (!host || /[/\s]/.test(host)) return null
  const expires = entry.expirationDate ?? (entry.expires !== undefined && entry.expires > 0 ? entry.expires : undefined)
  const session = entry.session === true || expires === undefined
  if (!session && expires !== undefined && expires * 1000 <= now) return null
  const path = entry.path || '/'
  // Both formats write a domain cookie's domain with a leading dot; Cookie-Editor also says it.
  const hostOnly = entry.hostOnly ?? !domain.startsWith('.')
  const sameSite = sameSiteOf(entry.sameSite)
  return {
    name: entry.name,
    value: entry.value,
    ...(hostOnly || entry.name.startsWith('__Host-') ? { url: `${entry.secure ? 'https' : 'http'}://${host}${path}` } : { domain: `.${host}` }),
    path,
    secure: entry.secure,
    httpOnly: entry.httpOnly,
    ...(sameSite ? { sameSite } : {}),
    ...(session ? {} : { expires }),
  }
}
