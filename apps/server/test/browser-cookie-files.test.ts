import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fromCookieFile, toCookieFile } from '../src/browser/cookie-files.js'

const later = Date.now() / 1000 + 3600

test('an export is the Cookie-Editor format, host-only cookies told apart', () => {
  assert.deepEqual(toCookieFile({ name: 'user_session', value: 'v', domain: 'github.com', path: '/', expires: later, session: false, httpOnly: true, secure: true, sameSite: 'Lax' }), {
    domain: 'github.com', expirationDate: later, hostOnly: true, httpOnly: true, name: 'user_session', path: '/', sameSite: 'lax', secure: true, session: false, storeId: '0', value: 'v',
  })
  const session = toCookieFile({ name: 'li_at', value: 'v', domain: '.linkedin.com', path: '/', expires: -1, session: true, httpOnly: false, secure: true })
  assert.equal(session.hostOnly, false)
  assert.equal(session.expirationDate, undefined)
  assert.equal(session.sameSite, 'unspecified')
})

test('an import sets host-only cookies through their host and domain ones through their domain', () => {
  const base = { value: 'v', path: '/', httpOnly: false, secure: true }
  assert.deepEqual(fromCookieFile({ ...base, name: 'a', domain: 'github.com', hostOnly: true, expirationDate: later, sameSite: 'no_restriction' }), {
    name: 'a', value: 'v', url: 'https://github.com/', path: '/', secure: true, httpOnly: false, sameSite: 'None', expires: later,
  })
  assert.equal(fromCookieFile({ ...base, name: 'b', domain: '.github.com', hostOnly: false, session: true })?.domain, '.github.com')
  // Playwright's state: no `hostOnly`, a dot for domain cookies, -1 for a session cookie.
  const playwright = fromCookieFile({ ...base, name: 'c', domain: 'example.com', expires: -1, sameSite: 'Lax' })
  assert.deepEqual([playwright?.url, playwright?.expires, playwright?.sameSite], ['https://example.com/', undefined, 'Lax'])
  // `__Host-` cookies are host-only by definition.
  assert.ok(fromCookieFile({ ...base, name: '__Host-id', domain: '.example.com' })?.url)
  assert.equal(fromCookieFile({ ...base, name: 'old', domain: 'example.com', expirationDate: 1 }), null, 'expired')
  assert.equal(fromCookieFile({ ...base, name: 'bad', domain: 'exa mple.com' }), null)
})
