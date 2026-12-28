import assert from 'node:assert/strict'
import { test } from 'node:test'
import { api, ApiRequestError, outOfReach } from '../src/lib/api'
import { translate } from '../src/lib/i18n'

/** The next request ends this way. */
const answer = (send: () => Promise<Response>) => { globalThis.fetch = send }

test('a request the network loses says so in our words, and is still told from a refusal', async () => {
  const lost = new TypeError('Load failed')
  answer(() => Promise.reject(lost))
  await assert.rejects(api.get('/api/projects'), (error: Error) => {
    assert.ok(error instanceof TypeError)
    assert.equal(error.message, translate('error.unreachable'))
    assert.equal(error.cause, lost)
    return outOfReach(error)
  })

  // Cut while the answer was coming.
  answer(async () => ({ status: 200, ok: true, text: () => Promise.reject(new TypeError('network error')) }) as unknown as Response)
  await assert.rejects(api.get('/api/projects'), { name: 'TypeError', message: translate('error.unreachable') })

  answer(async () => new Response(JSON.stringify({ error: { code: 'anything', message: 'Not like that.' } }), { status: 400 }))
  await assert.rejects(api.get('/api/projects'), (error) => error instanceof ApiRequestError && error.message === 'Not like that.' && !outOfReach(error))
})

test('a request given up on purpose is no lost network', async () => {
  answer(() => Promise.reject(new DOMException('Aborted', 'AbortError')))
  await assert.rejects(api.get('/api/projects'), { name: 'AbortError', message: 'Aborted' })
})

test('an answer that is not ours, a proxy\'s own page for one, is told by its status and never by the parser', async () => {
  answer(async () => new Response('<html>Bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } }))
  await assert.rejects(api.get('/api/projects'), (error) =>
    error instanceof ApiRequestError && error.status === 502 && error.code === 'unknown' && error.message === translate('error.http', { status: 502 }) && outOfReach(error))

  // JSON all the same, but with nothing in it that says what happened.
  answer(async () => new Response('"upstream"', { status: 503 }))
  await assert.rejects(api.get('/api/projects'), { name: 'ApiRequestError', message: translate('error.http', { status: 503 }) })

  // « Fine », from a page that asks to sign in to the network: nothing one can read as data.
  answer(async () => new Response('<html>Welcome to the hotel</html>', { status: 200 }))
  await assert.rejects(api.get('/api/projects'), (error: Error) => error instanceof TypeError && error.message === translate('error.unreachable') && outOfReach(error))
})
