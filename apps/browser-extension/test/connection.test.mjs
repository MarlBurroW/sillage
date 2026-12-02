import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { enrollmentTarget, eligibleTab, requestPagePairing } from '../public/connection.js'

const origin = 'https://sillage.example.com'
const pathname = '/p/project-id/c/conversation-id'
const code = 'abcdefghijklmnopqrstuvwx12345678'

test('enrollment accepts signed-in Sillage routes and a one-use Desktop link', () => {
  assert.deepEqual(enrollmentTarget(origin + pathname), { origin, pathname })
  assert.deepEqual(enrollmentTarget(origin + '/settings/browsers'), { origin, pathname: '/settings/browsers' })
  assert.equal(enrollmentTarget('http://127.0.0.1:7317/browser-enrollment#code=' + code).code, code)
  for (const url of [origin + '/browser-enrollment#code=x', origin + '/browser-enrollment?code=' + code,
    origin + '/some-blog', 'http://example.org/settings/browsers', 'chrome://settings']) {
    assert.equal(enrollmentTarget(url), null)
  }
})

test('inventory excludes private, internal and enrollment pages, including pending navigations', () => {
  const ordinary = { id: 1, url: 'https://work.example/dashboard' }
  assert.ok(eligibleTab(ordinary, origin))
  for (const tab of [
    { ...ordinary, incognito: true }, { ...ordinary, url: origin }, { ...ordinary, pendingUrl: origin + '/settings' },
    ...['chrome://version', 'about:blank', 'chrome-extension://other/id', 'file:///local', 'https://chromewebstore.google.com/detail/item'].map(url => ({ ...ordinary, url })),
  ]) assert.equal(eligibleTab(tab, origin), false)
})

function pageRequest(fetch, location = { origin, pathname }) {
  // Chrome serializes injected functions without their module closure; use the same constraint.
  return runInNewContext(`(${requestPagePairing.toString()})(origin, pathname, conversationId)`, {
    location, fetch, AbortSignal, origin, pathname, conversationId: 'conversation-id',
  })
}

test('page pairing uses the existing signed-in page, returning only its short-lived code', async () => {
  let requests = 0
  const result = await pageRequest(async (url, options) => {
    requests++
    assert.equal(url, '/api/me/browser-devices/pair')
    assert.equal(options.method, 'POST')
    assert.equal(options.credentials, 'same-origin')
    assert.equal(options.redirect, 'error')
    assert.ok(options.signal instanceof AbortSignal)
    return { ok: true, json: async () => ({ code, unrelatedSecret: 'must not escape' }) }
  })
  assert.equal(requests, 1)
  assert.equal(JSON.stringify(result), JSON.stringify({ code }))
})

test('changing page before or during the pairing request cannot bind another conversation', async () => {
  let requests = 0
  const wrongPage = await pageRequest(async () => { requests++; throw new Error('must not fetch') }, { origin, pathname: '/discussions/another' })
  assert.equal(wrongPage.error, 'conversationChanged')
  assert.equal(requests, 0)
  for (const moment of ['response', 'body']) {
    const location = { origin, pathname }
    const result = await pageRequest(async () => {
      if (moment === 'response') location.origin = 'https://other.example.com'
      return { ok: true, json: async () => {
        if (moment === 'body') location.pathname = '/discussions/another'
        return { code }
      } }
    }, location)
    assert.equal(result.error, 'conversationChanged')
    assert.equal(result.code, undefined)
  }
})

test('page errors and unexpected content do not become pairing codes or leak response details', async () => {
  for (const [status, error] of [[401, 'signInFirst'], [403, 'conversationUnavailable'], [429, 'rateLimited'], [404, 'conversationUnavailable']]) {
    const result = await pageRequest(async () => ({ ok: false, status }))
    assert.equal(result.error, error)
  }
  for (const value of [null, 'tiny', '<script>not a code</script>', 'x'.repeat(129)]) {
    const result = await pageRequest(async () => ({ ok: true, json: async () => ({ code: value }) }))
    assert.equal(result.error, 'conversationUnavailable')
  }
  const result = await pageRequest(async () => { throw new Error('sensitive backend details') })
  assert.equal(JSON.stringify(result), JSON.stringify({ error: 'connectionFailed' }))
})
