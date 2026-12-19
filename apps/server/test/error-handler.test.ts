import assert from 'node:assert/strict'
import { test } from 'node:test'
import Fastify from 'fastify'
import { DomainError, conflict, notFound, unauthorized } from '../src/errors.js'
import { registerErrorHandler } from '../src/http/errors.js'

/**
 * The error body every client reads: `{ error: { code, message, params? } }`. Services throw
 * `DomainError` from `src/errors.ts`; these bodies are the ones `HttpError` produced before it,
 * byte for byte, so the interface and API callers saw no change.
 */
test('a DomainError answers with its status and the same body as before', async (t) => {
  const app = Fastify()
  registerErrorHandler(app)
  const errors: Record<string, () => Error> = {
    'not-found': () => notFound('card_not_found', 'Card {number} not found.', { number: 7 }),
    conflict: () => conflict('conversation_busy', 'A turn is in progress.'),
    unauthorized,
    upstream: () => new DomainError('stt_provider_error', 'The provider refused the request: {detail}', { status: 502, params: { detail: 'quota' } }),
    // A refusal meant for an agent names no status: a route that lets one through answers 400.
    refusal: () => new DomainError('request_refused', 'Provide a title.'),
    plain: () => new Error('boom'),
  }
  for (const [name, make] of Object.entries(errors)) app.get(`/${name}`, async () => { throw make() })
  t.after(() => app.close())

  const answer = async (url: string) => {
    const response = await app.inject({ url })
    return [response.statusCode, response.body]
  }
  assert.deepEqual(await answer('/not-found'), [404, '{"error":{"code":"card_not_found","message":"Card {number} not found.","params":{"number":7}}}'])
  assert.deepEqual(await answer('/conflict'), [409, '{"error":{"code":"conversation_busy","message":"A turn is in progress."}}'])
  assert.deepEqual(await answer('/unauthorized'), [401, '{"error":{"code":"unauthorized","message":"Authentication required."}}'])
  assert.deepEqual(await answer('/upstream'), [502, '{"error":{"code":"stt_provider_error","message":"The provider refused the request: {detail}","params":{"detail":"quota"}}}'])
  assert.deepEqual(await answer('/refusal'), [400, '{"error":{"code":"request_refused","message":"Provide a title."}}'])
  assert.deepEqual(await answer('/plain'), [500, '{"error":{"code":"internal_error","message":"Erreur interne du serveur."}}'])
})
