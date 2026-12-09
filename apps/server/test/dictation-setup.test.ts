import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import multipart from '@fastify/multipart'
import { eq } from 'drizzle-orm'
import Fastify from 'fastify'
import { openDatabase, runMigrations, users } from '@sillage/db'
import type { Config } from '../src/config.js'
import type { AppContext } from '../src/http/context.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerSttRoutes } from '../src/http/routes/stt.js'
import { transcribe } from '../src/stt/provider.js'
import { SecretStore } from '../src/secrets/store.js'
import { readAppSettings } from '../src/settings/app-settings.js'

/** The guided dictation setup: one call tries a provider and its key, and stores only what works. */
async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-dictation-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  for (const [id, isAdmin] of [['admin', true], ['member', false]] as const) {
    db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', isAdmin, createdAt: 1 }).run()
  }

  // A provider that knows one key, and whose `picky` chat model refuses any temperature.
  const provider = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => { body += String(chunk) })
    request.on('end', () => {
      const reply = (status: number, payload: object) => {
        response.writeHead(status, { 'content-type': 'application/json' })
        response.end(JSON.stringify(payload))
      }
      if (request.headers.authorization !== 'Bearer good') return reply(401, { error: { message: 'Invalid API Key' } })
      if (request.url === '/v1/audio/transcriptions') return reply(200, { text: 'hello' })
      const chat = JSON.parse(body) as { model: string; temperature?: number }
      if (chat.model === 'retired') return reply(404, { error: { message: 'model not found' } })
      if (chat.model === 'picky' && chat.temperature !== undefined) return reply(400, { error: { message: 'temperature' } })
      reply(200, { choices: [{ message: { content: 'OK' } }] })
    })
  }).listen(0, '127.0.0.1')
  await once(provider, 'listening')
  t.after(() => provider.close())

  const secrets = new SecretStore(db, randomBytes(32))
  const ctx = { db, config: { server: { publicUrl: '' }, retention: { autoArchiveDays: 0, autoArchiveSchedule: '0 4 * * *' }, limits: { maxConcurrentSessions: 4 } } as unknown as Config } as AppContext
  const app = Fastify()
  await app.register(multipart)
  app.addHook('preHandler', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user']))).get()
  })
  registerErrorHandler(app)
  registerSttRoutes(app, ctx, secrets)
  t.after(() => app.close())

  const setup = async (fields: Record<string, string>, user = 'admin') => {
    const form = new FormData()
    const values = { baseUrl: `http://127.0.0.1:${(provider.address() as AddressInfo).port}/v1/`, model: 'whisper', cleanupModel: 'chat', apiKey: 'good', ...fields }
    for (const [name, value] of Object.entries(values)) form.append(name, value)
    form.append('file', new Blob(['tone'], { type: 'audio/webm' }), 'test.webm')
    const encoded = new Response(form)
    const response = await app.inject({
      method: 'POST', url: '/api/stt/setup',
      headers: { 'x-user': user, 'content-type': encoded.headers.get('content-type')! },
      payload: Buffer.from(await encoded.arrayBuffer()),
    })
    return { status: response.statusCode, body: response.json() as { cleanup?: string; error?: { code: string } } }
  }
  return { setup, secrets, settings: () => readAppSettings(db, ctx.config) }
}

test('a working key is stored and dictation configured in one call', async (t) => {
  const { setup, secrets, settings } = await harness(t)
  assert.deepEqual(await setup({}), { status: 200, body: { cleanup: 'ok' } })
  const saved = settings()
  assert.equal(saved.sttModel, 'whisper')
  assert.equal(saved.sttCleanupModel, 'chat')
  assert.ok(!saved.sttBaseUrl.endsWith('/'))
  assert.equal(secrets.resolve(saved.sttSecret), 'good')
})

test('a refused key changes nothing, even over a working setup', async (t) => {
  const { setup, secrets, settings } = await harness(t)
  assert.equal((await setup({ apiKey: 'bad' })).body.error?.code, 'stt_key_rejected')
  assert.equal(settings().sttSecret, '')
  assert.deepEqual(secrets.list(), [])

  await setup({})
  const before = settings()
  for (const apiKey of ['bad', 'clé…']) {
    assert.equal((await setup({ apiKey, model: 'other' })).body.error?.code, 'stt_key_rejected')
  }
  assert.deepEqual(settings(), before)
  assert.equal(secrets.resolve(before.sttSecret), 'good')
})

test('a cleanup model that does not answer leaves dictation on without it', async (t) => {
  const { setup, settings } = await harness(t)
  assert.equal((await setup({ cleanupModel: 'retired' })).body.cleanup, 'failed')
  assert.equal(settings().sttModel, 'whisper')
  assert.equal(settings().sttCleanupModel, '')
  assert.equal((await setup({ cleanupModel: 'picky' })).body.cleanup, 'ok')
  assert.equal((await setup({ cleanupModel: '' })).body.cleanup, 'none')
})

test('only an administrator sets dictation up', async (t) => {
  const { setup, settings } = await harness(t)
  assert.equal((await setup({}, 'member')).status, 403)
  assert.equal(settings().sttBaseUrl, '')
})

test('ElevenLabs is called in its own format', async (t) => {
  const real = globalThis.fetch
  t.after(() => { globalThis.fetch = real })
  let reply = { status: 200, body: '{"text":"bonjour"}' }
  const calls: { url: string; headers: Headers; body: FormData }[] = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: new Headers(init?.headers), body: init?.body as FormData })
    return new Response(reply.body, { status: reply.status })
  }
  const provider = { baseUrl: 'https://api.elevenlabs.io/v1', model: 'scribe_v3', apiKey: 'sk_x' }
  const run = () => transcribe(provider, { content: Buffer.from('tone'), filename: 'a.webm', mimeType: 'audio/webm' }, { language: 'fr', prompt: 'Nimbus' })

  assert.equal(await run(), 'bonjour')
  const [call] = calls
  assert.equal(call!.url, 'https://api.elevenlabs.io/v1/speech-to-text')
  assert.equal(call!.headers.get('xi-api-key'), 'sk_x')
  assert.equal(call!.headers.get('authorization'), null)
  assert.equal(call!.body.get('model_id'), 'scribe_v3')
  assert.equal(call!.body.get('language_code'), 'fr')
  assert.equal(call!.body.get('prompt'), null)

  // A malformed key comes back as a 400; a 401 may mean a valid key that lacks a permission.
  reply = { status: 400, body: '{"detail":{"code":"invalid_api_key","message":"API key must start with sk_"}}' }
  await assert.rejects(run(), { code: 'stt_key_rejected' })
  reply = { status: 401, body: '{"detail":{"status":"missing_permissions","message":"missing the permission speech_to_text"}}' }
  await assert.rejects(run(), { code: 'stt_provider_error' })
})
