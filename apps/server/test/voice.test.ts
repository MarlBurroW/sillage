import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import multipart from '@fastify/multipart'
import websocket from '@fastify/websocket'
import { eq } from 'drizzle-orm'
import Fastify from 'fastify'
import { MsEdgeTTS } from 'msedge-tts'
import { openDatabase, projects, runMigrations, users } from '@sillage/db'
import { resolveVoiceJob, VOICE_JOBS, type ListenServerMessage, type VoiceJob, type VoicesDto } from '@sillage/protocol'
import type { Config } from '../src/config.js'
import type { AppContext } from '../src/http/context.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerSttRoutes } from '../src/http/routes/stt.js'
import { registerVoiceRoutes } from '../src/http/routes/voice.js'
import { SecretStore } from '../src/secrets/store.js'
import { readVoiceSettings } from '../src/settings/app-settings.js'
import { ParakeetService } from '../src/voice/parakeet/service.js'
import { voiceNote } from '../src/voice/voice-note.js'
import { wavHeader } from '../src/voice/wav.js'
import { registerListenHub } from '../src/ws/listen-hub.js'
import { EARS_KEY, GOOD_KEY, LIMIT_REACHED, redirectVoiceProviders, startVoiceProviders, type VoiceCall } from './fixtures/voice-providers.js'

/** Everything a browser may ask of voice, over real connections, with the providers on this machine. */
async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-voice-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  for (const [id, isAdmin] of [['admin', true], ['member', false]] as const) {
    db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', isAdmin, createdAt: 1 }).run()
  }
  await mkdir(join(dir, 'nimbus'))
  await writeFile(join(dir, 'nimbus', 'README.md'), '# Nimbus\nA weather app.')
  db.insert(projects).values({ id: 'nimbus', name: 'Nimbus', workspacePath: join(dir, 'nimbus'), ownerId: 'member', visibility: 'private', createdAt: 1 }).run()

  const providers = await startVoiceProviders()
  t.after(() => providers.close())
  t.after(redirectVoiceProviders(providers.url))

  const secrets = new SecretStore(db, randomBytes(32))
  const ctx = { db, config: { server: { publicUrl: '' } } as unknown as Config } as AppContext
  const app = Fastify({ forceCloseConnections: true })
  await app.register(multipart)
  await app.register(websocket)
  app.addHook('preHandler', async (request) => {
    // Browsers cannot give a socket any header: the account travels in its address here.
    const id = request.headers['x-user'] ?? (request.query as { user?: string }).user
    request.user = db.select().from(users).where(eq(users.id, String(id))).get()
  })
  registerErrorHandler(app)
  // Nothing to download: installing it only tries it.
  const parakeet = new ParakeetService(dir, { downloads: [], recognizer: fileURLToPath(new URL('./fixtures/fake-recognizer.mjs', import.meta.url)), memory: 8e9 })
  t.after(() => parakeet.close())
  registerVoiceRoutes(app, ctx, secrets, parakeet)
  registerSttRoutes(app, ctx, secrets, parakeet)
  registerListenHub(app, ctx, secrets)
  const address = await app.listen({ port: 0, host: '127.0.0.1' })
  t.after(() => app.close())

  const request = (method: string, path: string, body?: object, user = 'member') => fetch(`${address}${path}`, {
    method,
    headers: { 'x-user': user, ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) },
    body: body instanceof FormData ? body : body && JSON.stringify(body),
  })
  const admin = async (method: string, path: string, body?: object) => {
    const response = await request(method, path, body, 'admin')
    const answer = await response.json() as { error?: { code: string } }
    return { status: response.status, code: answer.error?.code }
  }
  return {
    address,
    providers,
    secrets,
    request,
    admin,
    connect: (provider: string, apiKey = GOOD_KEY, takes?: VoiceJob[]) => admin('PUT', `/api/voice/providers/${provider}`, { apiKey, takes }),
    voice: () => readVoiceSettings(db),
    doing: () => VOICE_JOBS.map((job) => resolveVoiceJob(readVoiceSettings(db), job)?.provider),
    /** Forgets what setting up asked. */
    quiet: () => { providers.calls.length = 0 },
  }
}

// --- Who does what ----------------------------------------------------------------------

test('Parakeet takes the microphone once installed, without a key, and gives it back when removed', async (t) => {
  const { admin, connect, request, doing } = await harness(t)
  await connect('mistral')
  assert.equal((await request('GET', '/api/voice/parakeet')).status, 403, 'for administrators')
  assert.equal((await admin('PUT', '/api/voice/providers/parakeet', {})).status, 400, 'nothing to connect before it is there')
  assert.equal((await admin('POST', '/api/voice/parakeet/install', { takes: ['listening'] })).status, 200)
  while (doing()[0] !== 'parakeet') await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(doing(), ['parakeet', 'mistral'])

  const body = new FormData()
  body.append('language', 'fr')
  body.append('file', new Blob([Buffer.concat([wavHeader(16_000, 32_000), Buffer.alloc(32_000)])], { type: 'audio/wav' }), 'speech.wav')
  assert.deepEqual(await (await request('POST', '/api/stt/transcribe', body)).json(), { text: '1s' })

  await admin('DELETE', '/api/voice/providers/parakeet')
  assert.deepEqual(doing(), ['mistral', 'mistral'])
})

test('local speech and transcription work without secrets, alone or with a cloud provider', async (t) => {
  const { admin, providers, request, doing, secrets, connect } = await harness(t)
  const put = (id: string, suffix = id) => admin('PUT', `/api/voice/providers/${id}`, { baseUrl: `${providers.url}/${suffix}` })
  assert.equal((await put('piper')).status, 200)
  assert.deepEqual(doing(), [undefined, 'piper'])
  assert.equal((await put('whisper')).status, 200)
  assert.deepEqual(doing(), ['whisper', 'piper'])
  assert.equal((await request('POST', '/api/voice/speech', { text: 'Bonjour', language: 'fr' })).headers.get('content-type'), 'audio/wav')
  assert.equal(providers.calls.at(-1)?.body['voice'], 'fr_FR-siwis-medium')
  assert.equal((await request('POST', '/api/voice/speech', { text: 'Bonjour', voice: '../other' })).status, 502)
  assert.equal((await put('kokoro', 'kokoro/v1')).status, 200)
  await admin('PATCH', '/api/voice/settings', { speaking: { provider: 'kokoro', model: null } })
  const voices = await (await request('GET', '/api/voice/voices?language=fr')).json() as VoicesDto
  assert.equal(voices.defaultId, 'ff_siwis')
  assert.deepEqual(secrets.list(), [])
  assert.equal((await connect('groq', '', ['listening'])).code, 'stt_key_rejected')
  assert.equal((await connect('groq', GOOD_KEY, ['speaking'])).status, 400)
  assert.equal((await connect('groq', GOOD_KEY, ['listening'])).status, 200)
  assert.deepEqual(doing(), ['groq', 'kokoro'])
  assert.equal(providers.calls.at(-1)?.body['model'], 'whisper-large-v3-turbo')
  assert.equal(secrets.list().length, 1)
  await admin('DELETE', '/api/voice/providers/groq')
  assert.deepEqual(doing(), ['whisper', 'kokoro'])
  assert.deepEqual(secrets.list(), [])
})

test('cloud providers use their own transcription and speech formats, including French defaults', async (t) => {
  const { connect, request, providers, admin } = await harness(t)
  for (const [id, voice] of [['deepgram', 'aura-2-agathe-fr'], ['cartesia', 'fr'], ['xai', 'eve'], ['openai', null]] as const) {
    assert.equal((await connect(id)).status, 200)
    providers.words = ['Bonjour Lou']
    assert.deepEqual(await (await request('POST', '/api/stt/transcribe', recording({ language: 'fr' }))).json(), { text: 'Bonjour Lou' })
    const last = providers.calls.at(-1)!
    assert.equal(last.query['language'] ?? last.body['language'] ?? last.body['languages[]'], 'fr')
    if (voice) {
      assert.equal(await (await request('POST', '/api/voice/speech', { language: 'fr', text: 'Bonjour' })).text(), 'start Bonjour')
      const { query, body } = providers.calls.at(-1)!
      assert.equal(query['model'] ?? body['voice_id'] ?? (body['voice'] as { id: string }).id, voice)
    }
    await admin('DELETE', `/api/voice/providers/${id}`)
  }
})

test('a key is tried on everything before it is stored, and one that fails changes nothing', async (t) => {
  const { connect, request, secrets, voice, doing, providers } = await harness(t)
  assert.equal((await request('PUT', '/api/voice/providers/elevenlabs', { apiKey: GOOD_KEY })).status, 403, 'for administrators')

  // A key with an accent cannot even travel in a header.
  for (const key of ['bad-key', 'clé…']) assert.equal((await connect('elevenlabs', key)).code, 'stt_key_rejected')
  assert.deepEqual(secrets.list(), [])
  assert.deepEqual(doing(), [undefined, undefined])

  assert.equal((await connect('elevenlabs')).status, 200)
  assert.deepEqual(doing(), ['elevenlabs', 'elevenlabs'])
  assert.ok(providers.calls.some(({ path }) => path === 'elevenlabs/v1/text-to-speech/sarah/stream'), 'a voice really spoke')
  assert.equal((await connect('elevenlabs', 'bad-key')).code, 'stt_key_rejected')
  assert.equal(secrets.resolve(voice().providers.elevenlabs!.secret), GOOD_KEY, 'the working one stays')
  assert.equal((await connect('unknown')).code, 'voice_provider_unknown')
})

test('a key limited to transcription is kept for that, and what it cannot do is known', async (t) => {
  const { connect, voice, doing } = await harness(t)
  await connect('elevenlabs', EARS_KEY)
  assert.deepEqual(voice().providers.elevenlabs?.lacks, ['speaking'])
  assert.deepEqual(doing(), ['elevenlabs', undefined])
  await connect('mistral')
  assert.deepEqual(doing(), ['elevenlabs', 'mistral'], 'the next one fills the gap')
})

test('a second provider takes nothing from the first, and gives its jobs back when it leaves', async (t) => {
  const { admin, connect, secrets, voice, doing } = await harness(t)
  await connect('elevenlabs')
  await connect('mistral')
  assert.deepEqual(doing(), ['elevenlabs', 'elevenlabs'])

  await admin('PATCH', '/api/voice/settings', { listening: { provider: 'mistral', model: null } })
  assert.deepEqual(doing(), ['mistral', 'elevenlabs'])
  await admin('DELETE', '/api/voice/providers/mistral')
  assert.deepEqual(doing(), ['elevenlabs', 'elevenlabs'])
  assert.deepEqual(secrets.list().map(({ name }) => name), [voice().providers.elevenlabs!.secret], 'its key is gone with it')
})

test('a provider connected for a job takes that one alone, if its key allows it', async (t) => {
  const { connect, doing } = await harness(t)
  await connect('mistral')
  await connect('elevenlabs', EARS_KEY, ['speaking'])
  assert.deepEqual(doing(), ['mistral', 'mistral'])
  await connect('elevenlabs', EARS_KEY, ['listening', 'speaking'])
  assert.deepEqual(doing(), ['elevenlabs', 'mistral'])
  await connect('elevenlabs', GOOD_KEY, ['speaking'])
  assert.deepEqual(doing(), ['elevenlabs', 'elevenlabs'])
})

test('a correction model that no longer answers leaves dictation on without it', async (t) => {
  const { connect, voice, providers } = await harness(t)
  providers.refuses = ({ path }) => path.endsWith('/chat/completions')
  assert.equal((await connect('mistral')).status, 200)
  assert.equal(voice().cleanup, false)
})

test('a good key is kept while a limit of the day is reached, which the voice then tells', async (t) => {
  const { connect, voice, doing, providers, request } = await harness(t)
  assert.equal((await connect('google', 'bad-key')).code, 'stt_key_rejected')
  providers.limits = ({ body }) => JSON.stringify(body).includes('-tts')
  assert.equal((await connect('google')).status, 200)
  assert.deepEqual(voice().providers.google?.lacks, [])
  assert.deepEqual(doing(), ['google', 'google'])
  const { error } = await (await request('POST', '/api/voice/speech', { text: 'Bonjour' })).json() as { error: { code: string; params: { detail: string } } }
  assert.deepEqual([error.code, error.params.detail], ['stt_limit_reached', LIMIT_REACHED], "in the provider's words: how long, and what to do")
})

test('a server of one\'s own takes one job, once it has answered', async (t) => {
  const { admin, doing, voice, secrets, providers, request } = await harness(t)
  const server = { baseUrl: `${providers.url}/openai/v1/`, model: 'kokoro', voice: 'ff_siwis', apiKey: GOOD_KEY }
  assert.equal((await admin('PUT', '/api/voice/servers/speaking', { ...server, apiKey: 'bad-key' })).code, 'stt_key_rejected')
  assert.deepEqual(doing(), [undefined, undefined])
  assert.equal((await admin('PUT', '/api/voice/servers/speaking', server)).status, 200)
  assert.deepEqual(doing(), [undefined, 'custom'])
  assert.equal(await (await request('POST', '/api/voice/speech', { text: 'Bonjour', language: 'fr' })).text(), 'start Bonjour')
  assert.deepEqual(providers.calls.at(-1)!.body, { model: 'kokoro', input: 'Bonjour', voice: 'ff_siwis', response_format: 'mp3' })

  // Changed without its key: the stored one stays, and leaves with the server.
  const { apiKey: _, ...changed } = { ...server, voice: 'am_michael' }
  assert.equal((await admin('PUT', '/api/voice/servers/speaking', changed)).status, 200)
  const { voices, defaultId } = await (await request('GET', '/api/voice/voices')).json() as VoicesDto
  assert.deepEqual([voices.map(({ id }) => id), defaultId], [['ff_siwis', 'am_michael'], 'am_michael'])
  assert.equal(secrets.list().length, 1)
  await admin('PATCH', '/api/voice/settings', { speaking: null })
  assert.equal(voice().speaking, null)
  assert.deepEqual(secrets.list(), [])
})

// --- Speaking ---------------------------------------------------------------------------

test('Edge TTS needs no secret, escapes SSML and closes even a one-chunk connection check', async (t) => {
  const { connect, request, doing, secrets } = await harness(t)
  const close = t.mock.method(MsEdgeTTS.prototype, 'close', () => {})
  const metadata = t.mock.method(MsEdgeTTS.prototype, 'setMetadata', async () => {})
  t.mock.method(MsEdgeTTS.prototype, 'getVoices', async () => [
    { ShortName: 'fr-CA-SylvieNeural', Locale: 'fr-CA', Gender: 'Female' },
    { ShortName: 'fr-FR-YvetteNeural', Locale: 'fr-FR', Gender: 'Female' },
  ])
  t.mock.method(MsEdgeTTS.prototype, 'toStream', (input: string) => ({ audioStream: Readable.from([Buffer.from(input)]) }))
  assert.equal((await connect('edge', '')).status, 200)
  assert.deepEqual(doing(), [undefined, 'edge'])
  assert.deepEqual(secrets.list(), [])
  assert.equal(close.mock.callCount(), 1)
  await connect('groq')
  assert.deepEqual(doing(), ['groq', 'edge'])
  const response = await request('POST', '/api/voice/speech', { language: 'fr', text: 'a < b & c' })
  assert.equal(await response.text(), 'a &lt; b &amp; c')
  assert.equal(metadata.mock.calls.at(-1)?.arguments[0], 'fr-FR-YvetteNeural')
  assert.equal(close.mock.callCount(), 2)
  assert.equal((await request('POST', '/api/voice/speech', { voice: '"><x/>', text: 'test' })).status, 502)
})

test('speech is passed on as the provider makes it', async (t) => {
  const { connect, request, providers } = await harness(t)
  for (const provider of ['elevenlabs', 'mistral', 'google']) {
    providers.speech = (text) => [Buffer.from(text)]
    await connect(provider)
    let finish = () => {}
    providers.speech = async function* () {
      yield Buffer.from('first ')
      await new Promise<void>((resolve) => { finish = resolve })
      yield Buffer.from('then the rest')
    }
    const response = await request('POST', '/api/voice/speech', { text: 'Bonjour' })
    const bare = provider === 'google'
    assert.equal(response.headers.get('content-type'), bare ? 'audio/wav' : 'audio/mpeg')
    const reader = response.body!.getReader()
    const read = async () => Buffer.from((await reader.read()).value!).toString('latin1')
    const first = await read()
    if (bare) assert.equal(first.slice(0, 4), 'RIFF', 'samples alone are no file')
    assert.equal(first.slice(bare ? 44 : 0), 'first ', `${provider}: heard while the end is still being made`)
    finish()
    assert.equal(await read(), 'then the rest')
    await request('DELETE', `/api/voice/providers/${provider}`, undefined, 'admin')
  }
})

test('ElevenLabs is asked in its own words', async (t) => {
  const { connect, request, admin, providers, quiet } = await harness(t)
  await connect('elevenlabs')
  quiet()
  const speak = async (body: object) => {
    await (await request('POST', '/api/voice/speech', { text: 'Bonjour', language: 'fr', ...body })).text()
    return providers.calls.at(-1)!
  }
  const first = await speak({})
  assert.equal(first.path, 'elevenlabs/v1/text-to-speech/camille/stream', 'a voice made in that language, not the one merely able to speak it, nor a clone')
  assert.equal(first.key, GOOD_KEY)
  assert.deepEqual(first.body, { text: 'Bonjour', model_id: 'eleven_v4_turbo', language_code: 'fr' })

  const { path, body } = await speak({ voice: 'sarah', tuning: { stability: 0.3, similarity: 0.9, unknown: 1 }, previous: 'x'.repeat(300) })
  assert.equal(path, 'elevenlabs/v1/text-to-speech/sarah/stream')
  assert.deepEqual(body['voice_settings'], { stability: 0.3, similarity_boost: 0.9 })
  assert.equal(String(body['previous_text']).length, 100, 'v4 refuses a longer one')

  await admin('PATCH', '/api/voice/settings', { speaking: { provider: 'elevenlabs', model: 'eleven_flash_v2_5' } })
  assert.equal((await speak({})).body['apply_text_normalization'], 'on')
})

test('Mistral is asked in its own words', async (t) => {
  const { connect, request, providers } = await harness(t)
  await connect('mistral')
  await (await request('POST', '/api/voice/speech', { text: 'Bonjour', language: 'fr', tuning: { expressiveness: 4 } })).text()
  const { body, key } = providers.calls.at(-1)!
  assert.equal(key, GOOD_KEY)
  assert.deepEqual(body, { model: 'voxtral-mini-tts-3-0', input: 'Bonjour', voice_id: 'voice_592', response_format: 'mp3', stream: true, expressiveness: 4 })
})

test('Google is asked in its own words', async (t) => {
  const { connect, request, providers } = await harness(t)
  await connect('google')
  const speak = async (body: object) => {
    await (await request('POST', '/api/voice/speech', { text: 'Bonjour', language: 'fr', ...body })).arrayBuffer()
    return providers.calls.at(-1)!
  }
  const { path, key, query, body } = await speak({ previous: 'Avant.' })
  assert.deepEqual([path, key, query], ['google/v1beta/interactions', GOOD_KEY, {}], 'never the key in an address')
  assert.deepEqual(body, {
    model: 'gemini-3.8-flash-lite-tts',
    input: [{ type: 'user_input', content: [{ type: 'text', text: 'Bonjour' }] }],
    response_format: { type: 'audio', mime_type: 'audio/l16', sample_rate: 24_000 },
    // From France and made to converse, before a voice from Québec or one that also answers calls.
    generation_config: { speech_config: [{ voice: 'fr-fr-assistant-2', language: 'fr-FR' }] },
    stream: true,
    store: false,
  })
  const other = (await speak({ voice: 'kore', tone: 'calm and warm' })).body
  assert.deepEqual(other['generation_config'], { speech_config: [{ voice: 'kore', language: 'fr-FR' }] }, 'an American voice speaking French')
  assert.deepEqual(other['input'], [{ type: 'user_input', content: [{ type: 'text', text: 'Bonjour', annotations: [{ type: 'speech_metadata', style: 'calm and warm' }] }] }])

  assert.deepEqual((await speak({ voice: 'fr-ca-assistant-1' })).body['generation_config'], { speech_config: [{ voice: 'fr-ca-assistant-1', language: 'fr-CA' }] }, 'with the accent it was made with')

  const { voices, defaultId } = await (await request('GET', '/api/voice/voices?language=fr')).json() as VoicesDto
  assert.equal(voices.length, 1_922, 'from every page')
  assert.equal(defaultId, 'fr-fr-assistant-2')
  const described = { languages: ['fr'], language: 'fr', own: false, fineTuned: [], sample: false }
  assert.deepEqual(voices.find(({ id }) => id === 'fr-fr-assistant-2'), { ...described, id: 'fr-fr-assistant-2', name: 'Digital Assistant 2', description: 'Companion & Peer (Friend) · Conversational / Edu', accent: 'Paris', gender: 'male' }, 'without saying twice what its name and its language say')
  assert.equal(voices.find(({ id }) => id === 'fr-fr-advisor-3')!.gender, null)
  const { own, description } = voices.find(({ id }) => id === 'voice_mine')!
  assert.deepEqual([own, description], [true, 'Recorded at home'])
  const french = voices.filter(({ language }) => language === 'fr').map(({ id }) => id)
  assert.deepEqual(french.slice(0, 2), ['fr-fr-assistant-2', 'fr-fr-assistant-3'])
  assert.deepEqual([159, 160, 161, 168, 169].map((at) => french[at]), ['fr-fr-advisor-1', 'fr-fr-advisor-2', 'fr-fr-advisor-3', 'fr-fr-advisor-10', 'fr-fr-advisor-11'], 'then the rest of France, 2 before 10')
  assert.equal(french[480], 'fr-ca-assistant-2', 'then Québec')
})

test('a voice that breaks off says why', async (t) => {
  const { connect, request, providers } = await harness(t)
  await connect('google')
  providers.speech = () => []
  const { error } = await (await request('POST', '/api/voice/speech', { text: 'Bonjour' })).json() as { error: { code: string } }
  assert.equal(error.code, 'stt_provider_error')
})

test('voices say what they are, and let themselves be heard for free', async (t) => {
  const { connect, request, providers, quiet } = await harness(t)
  await connect('elevenlabs')
  const list = async (language: string) => (await request('GET', `/api/voice/voices?language=${language}`)).json() as Promise<VoicesDto>
  const { voices, defaultId } = await list('fr')
  assert.equal(defaultId, 'camille', 'made in French, before one able to speak it')
  assert.equal((await list('en')).defaultId, 'sarah', "the provider's own, before one shared by a user")
  assert.deepEqual(voices[1], { id: 'sarah', name: 'Sarah', description: 'Mature, Reassuring', language: 'en', languages: ['en', 'fr'], accent: null, gender: 'female', own: false, fineTuned: [], sample: true })
  assert.equal(voices[2]!.accent, 'parisian')
  assert.deepEqual([voices[3]!.id, voices[3]!.own, voices[3]!.fineTuned], ['mine', true, ['eleven_v4_turbo']], 'the second page is read too')

  quiet()
  const sample = await request('GET', '/api/voice/voices/sarah/sample?language=fr')
  assert.equal(sample.headers.get('content-type'), 'audio/mpeg', 'their host serves them as text')
  assert.deepEqual(providers.calls.map(({ path, key }) => [path, key]), [['samples/sarah-fr.mp3', '']], 'a public file never gets the key')
  assert.equal((await request('GET', '/api/voice/voices/nobody/sample')).status, 404)
})

test('nothing configured says so instead of calling anyone', async (t) => {
  const { request, providers } = await harness(t)
  const { error } = await (await request('POST', '/api/voice/speech', { text: 'Bonjour' })).json() as { error: { code: string } }
  assert.equal(error.code, 'voice_not_configured')
  assert.equal(providers.calls.length, 0)
})

// --- Listening --------------------------------------------------------------------------

function recording(fields: Record<string, string>): FormData {
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) form.append(name, value)
  form.append('file', new Blob(['sound'], { type: 'audio/wav' }), 'speech.wav')
  return form
}

test('a recording is written down with the project\'s words, as it was said', async (t) => {
  const { connect, request, providers, quiet } = await harness(t)
  await connect('mistral')
  quiet()
  providers.words = ['ajoute une nimbus card']
  const answer = await request('POST', '/api/stt/transcribe', recording({ projectId: 'nimbus', language: 'fr' }))
  assert.deepEqual(await answer.json(), { text: 'ajoute une nimbus card' })
  const heard = providers.calls.find(({ path }) => path.endsWith('/transcriptions'))!
  assert.equal(heard.body['model'], 'voxtral-mini-transcribe-3')
  assert.equal(heard.body['language'], 'fr')
  assert.deepEqual(heard.body['context_bias'], ['NimbusCard', 'Nimbus shows the weather.'])
  assert.equal((await request('POST', '/api/stt/transcribe', recording({ projectId: 'nimbus' }), 'admin')).status, 404, "another account's private project")

  await connect('elevenlabs', GOOD_KEY, ['listening'])
  quiet()
  providers.words = ['bonjour']
  assert.deepEqual(await (await request('POST', '/api/stt/transcribe', recording({ language: 'fr' }))).json(), { text: 'bonjour' })
  const [{ path, body }] = providers.calls as [VoiceCall]
  assert.equal(path, 'elevenlabs/v1/speech-to-text')
  assert.deepEqual({ ...body, file: undefined }, { model_id: 'scribe_v3', tag_audio_events: 'false', no_verbatim: 'true', language_code: 'fr', file: undefined })
})

test('Google writes recordings down and corrects them, all at one address', async (t) => {
  const { connect, request, providers, quiet } = await harness(t)
  await connect('google')
  quiet()
  providers.words = ['ajoute une nimbus card', '']
  const answer = await request('POST', '/api/stt/transcribe', recording({ projectId: 'nimbus', language: 'fr' }))
  assert.deepEqual(await answer.json(), { text: 'ajoute une nimbus card' })
  assert.deepEqual(new Set(providers.calls.map(({ path }) => path)), new Set(['google/v1beta/interactions']))
  const heard = providers.calls.find(({ body }) => body['model'] === 'gemini-transcribe-1')!
  assert.deepEqual(heard.body, {
    model: 'gemini-transcribe-1',
    input: [{ type: 'audio', mime_type: 'audio/wav', data: Buffer.from('sound').toString('base64') }],
    generation_config: { transcription_config: { mode: 'verbatim', language_codes: ['fr-FR'], custom_vocabulary: ['NimbusCard'] } },
    store: false,
  })
  assert.deepEqual(await (await request('POST', '/api/stt/transcribe', recording({ language: 'fr' }))).json(), { text: '' }, 'silence is no failure')

  const corrected = await request('POST', '/api/stt/correct', { text: 'ajoute une nimbus card', projectId: 'nimbus', language: 'fr' })
  assert.deepEqual(await corrected.json(), { text: 'ajoute une nimbus card.' })
  const { system_instruction: system, input, ...asked } = providers.calls.at(-1)!.body
  assert.deepEqual(asked, { model: 'gemini-3.5-flash-lite', generation_config: { thinking_level: 'minimal' }, store: false })
  assert.match(String(system), /never answer the request/)
  assert.match(String(input), /Glossary: NimbusCard/)
})

test('a dictated text is corrected with the project\'s spellings, or left as it is', async (t) => {
  const { admin, connect, request, providers, quiet } = await harness(t)
  const correct = async (body: object, user?: string) => (await request('POST', '/api/stt/correct', body, user)).json()
  await connect('elevenlabs')
  quiet()
  assert.deepEqual(await correct({ text: 'ajoute une carte' }), { text: 'ajoute une carte' })
  assert.equal(providers.calls.length, 0, 'it has no chat model')

  await connect('mistral', GOOD_KEY, ['listening'])
  quiet()
  assert.deepEqual(await correct({ text: 'ajoute une nimbus card', projectId: 'nimbus', language: 'fr' }), { text: 'ajoute une nimbus card.' })
  assert.match(JSON.stringify(providers.calls.at(-1)!.body['messages']), /Glossary: NimbusCard/)
  assert.deepEqual(await correct({ text: 'rien', projectId: 'nimbus' }, 'admin'), { error: { code: 'project_not_found', message: 'Project not found.' } })

  // A model that takes no temperature but its own is asked again without one.
  providers.refuses = ({ body }) => body['temperature'] !== undefined
  assert.deepEqual(await correct({ text: 'autre chose' }), { text: 'autre chose.' })
  // One that answers nothing at all costs the correction, not the text.
  providers.refuses = ({ path }) => path.endsWith('/chat/completions')
  assert.deepEqual(await correct({ text: 'encore' }), { text: 'encore' })

  providers.refuses = () => false
  await admin('PATCH', '/api/voice/settings', { cleanup: false })
  quiet()
  assert.deepEqual(await correct({ text: 'tel quel' }), { text: 'tel quel' })
  assert.equal(providers.calls.length, 0)
})

/** A browser speaking into the live socket, and what comes back. */
async function listener(t: TestContext, address: string, query = 'user=member&language=fr') {
  const socket = new WebSocket(`${address.replace('http', 'ws')}/api/voice/listen?${query}`)
  const told: ListenServerMessage[] = []
  let notice = () => {}
  socket.onmessage = ({ data }) => { told.push(JSON.parse(String(data)) as ListenServerMessage); notice() }
  t.after(() => socket.close())
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onclose = ({ code }) => reject(new Error(String(code))) })
  return {
    told,
    send: (message: object) => socket.send(JSON.stringify(message)),
    /** Some sound: a tenth of a second at a time. */
    speak: (ms: number) => { for (let sent = 0; sent < ms; sent += 100) socket.send(new Uint8Array(3_200)) },
    until: async (wanted: (message: ListenServerMessage) => boolean) => {
      while (!told.some(wanted)) await new Promise<void>((resolve) => { notice = resolve })
      return told.find(wanted)!
    },
  }
}

for (const provider of ['elevenlabs', 'mistral', 'google', 'deepgram', 'cartesia', 'openai', 'xai']) {
  const tells = provider === 'elevenlabs' || provider === 'mistral'

  test(`${provider}: words come back while they are spoken, and the last ones once the person is done`, { timeout: 10_000 }, async (t) => {
    const { address, connect, providers } = await harness(t)
    await connect(provider)
    providers.words = ['Ajoute un bouton', '', 'Oui']
    const { told, send, speak, until } = await listener(t, address)

    send({ t: 'turn', turn: 1 })
    speak(400)
    const first = await until(({ t: kind }) => kind === 'partial') as Extract<ListenServerMessage, { t: 'partial' }>
    assert.deepEqual({ ...first, finished: null }, { t: 'partial', turn: 1, text: 'Ajoute', finished: null })
    assert.ok(tells ? first.finished! < 0.3 : first.finished === null, 'in the middle of a sentence')
    speak(600)
    await until((message) => message.t === 'partial' && message.text === 'Ajoute un bouton' && (!tells || message.finished! >= 0.7))
    send({ t: 'commit', turn: 1 })
    assert.deepEqual(await until(({ t: kind }) => kind === 'final'), { t: 'final', turn: 1, text: 'Ajoute un bouton' })

    // A cough, then an answer: the second is never taken for the first.
    if (provider === 'elevenlabs') { send({ t: 'turn', turn: 2 }); speak(300); send({ t: 'drop', turn: 2 }) } else providers.words.shift()
    send({ t: 'turn', turn: 3 })
    speak(300)
    send({ t: 'commit', turn: 3 })
    assert.deepEqual(await until(({ turn }) => turn === 3 && told.at(-1)!.t === 'final') && told.at(-1), { t: 'final', turn: 3, text: 'Oui' })
    assert.ok(!told.some(({ turn }) => turn === 2), 'noise is never spoken of')
  })

  test(`${provider}: a turn the provider loses is told, and the next one starts afresh`, { timeout: 10_000 }, async (t) => {
    const { address, connect, providers } = await harness(t)
    await connect(provider)
    providers.words = ['Ajoute un bouton', 'Oui']
    const { send, speak, until } = await listener(t, address)
    send({ t: 'turn', turn: 1 })
    speak(400)
    await until(({ t: kind }) => kind === 'partial')
    providers.hangUp()
    assert.equal((await until(({ t: kind }) => kind === 'failed')).turn, 1)

    // The browser went on sending its sound until it knew.
    const before = providers.calls.length
    speak(300)
    providers.words = ['Oui']
    send({ t: 'turn', turn: 2 })
    speak(300)
    send({ t: 'commit', turn: 2 })
    assert.deepEqual(await until(({ t: kind }) => kind === 'final'), { t: 'final', turn: 2, text: 'Oui' })
    assert.equal(providers.calls.length, before + 1, 'nobody is called again for a lost turn')
  })
}

test('live listening says what it is told: language, model, and the project\'s words', { timeout: 10_000 }, async (t) => {
  const { address, connect, providers, request, quiet } = await harness(t)
  await connect('elevenlabs')
  const eleven = await listener(t, address, 'user=member&language=de')
  eleven.send({ t: 'turn', turn: 1 })
  eleven.speak(300)
  providers.words = ['Ja']
  await eleven.until(({ t: kind }) => kind === 'partial')
  const opened = providers.calls.at(-1)!
  assert.deepEqual([opened.path, opened.key], ['elevenlabs/v1/speech-to-text/realtime', GOOD_KEY])
  assert.deepEqual(opened.query, { model_id: 'scribe_v3_live', audio_format: 'pcm_16000', commit_strategy: 'manual', language_code: 'de', no_verbatim: 'true' })

  await request('DELETE', '/api/voice/providers/elevenlabs', undefined, 'admin')
  await connect('mistral')
  quiet()
  const mistral = await listener(t, address, 'user=member&language=fr&projectId=nimbus')
  // The glossary is written by a model: the first sentence does not wait for it, the next ones have it.
  for (let i = 0; i < 100 && !providers.calls.some(({ path }) => path.endsWith('/chat/completions')); i++) await new Promise((resolve) => { setTimeout(resolve, 10) })
  await new Promise((resolve) => { setTimeout(resolve, 50) })
  providers.words = ['Oui']
  mistral.send({ t: 'turn', turn: 1 })
  mistral.speak(300)
  await mistral.until(({ t: kind }) => kind === 'partial')
  const { body } = providers.calls.at(-1)!
  assert.deepEqual(body, { audio_format: { encoding: 'pcm_s16le', sample_rate: 16_000 }, language: 'fr', turn_detection: {}, context_bias: ['NimbusCard'] })

  await request('DELETE', '/api/voice/providers/mistral', undefined, 'admin')
  await connect('google')
  const google = await listener(t, address, 'user=member&language=pt&projectId=nimbus')
  await new Promise((resolve) => { setTimeout(resolve, 50) })
  quiet()
  providers.words = ['Sim']
  google.send({ t: 'turn', turn: 1 })
  google.speak(300)
  await google.until(({ t: kind }) => kind === 'partial')
  const [session] = providers.calls as [VoiceCall]
  assert.deepEqual([session.key, session.query], [GOOD_KEY, {}])
  assert.deepEqual(session.body, {
    model: 'models/gemini-transcribe-live-1',
    generationConfig: { responseModalities: ['TEXT'] },
    realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
    inputAudioTranscription: { languageCodes: ['pt-BR'], customVocabulary: ['NimbusCard'] },
  })
})

test("Google's last words are waited for, whatever the order they come in", { timeout: 10_000 }, async (t) => {
  const { address, connect, providers } = await harness(t)
  await connect('google')
  const { send, speak, until } = await listener(t, address)
  let turn = 0
  const say = async (words: string, ms: number) => {
    providers.words = [words]
    send({ t: 'turn', turn: ++turn })
    speak(ms)
    send({ t: 'commit', turn })
    const message = await until((told) => told.turn === turn && told.t !== 'partial')
    return message.t === 'final' ? message.text : message.t
  }
  // Too short for a single guess to come before its end.
  assert.equal(await say('Oui', 200), 'Oui')
  providers.googleEnds = 'words last'
  assert.equal(await say('Oui', 200), 'Oui')
  assert.equal(await say('Ajoute un bouton', 700), 'Ajoute un bouton', 'its last word had not come yet')
  providers.googleEnds = 'with a guess'
  assert.equal(await say('Ajoute un bouton', 1_000), 'Ajoute un bouton')
  assert.equal(await say('', 300), '', 'a cough')
})

test('live listening needs an account and someone to listen', { timeout: 10_000 }, async (t) => {
  const { address, admin, providers } = await harness(t)
  const refusal = async (query: string) => {
    const socket = new WebSocket(`${address.replace('http', 'ws')}/api/voice/listen?${query}`)
    const [event] = await once(socket, 'close') as [{ code: number }]
    return event.code
  }
  assert.equal(await refusal('user=nobody'), 4401)
  assert.equal(await refusal('user=member'), 4400)
  // Whole recordings only: the browser sends them itself.
  await admin('PUT', '/api/voice/servers/listening', { baseUrl: `${providers.url}/openai/v1`, model: 'whisper', apiKey: GOOD_KEY })
  assert.equal(await refusal('user=member'), 4400)
})

test('the full voice guidance comes first, then again now and then', () => {
  assert.match(voiceNote(0), /No Markdown/)
  assert.ok(voiceNote(1).length < 250)
  assert.equal(voiceNote(12), voiceNote(0))
})
