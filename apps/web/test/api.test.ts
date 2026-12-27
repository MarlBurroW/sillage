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
