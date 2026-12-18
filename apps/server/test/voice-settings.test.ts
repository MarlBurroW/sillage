import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  connectedProviders,
  DEFAULT_VOICE_SETTINGS,
  liveModel,
  livePause,
  resolveCleanup,
  resolveVoiceJob,
  VOICE_JOBS,
  VOICE_PAUSES,
  VOICE_PROVIDER_IDS,
  voiceSettingsSchema,
  VOICE_PROVIDERS,
  voiceProviderOf,
  voiceSecrets,
  voiceSettingsFromDictation,
  type VoiceJob,
  type VoiceProviderId,
  type VoiceSettings,
} from '@sillage/protocol'

/** Who does what, once voice is set up one way or another. */
function connected(...providers: (VoiceProviderId | [VoiceProviderId, VoiceJob[]])[]): VoiceSettings {
  const entries = providers.map((entry) => {
    const [id, lacks] = typeof entry === 'string' ? [entry, []] : entry
    return [id, { baseUrl: VOICE_PROVIDERS[id].baseUrl, secret: id.toUpperCase(), lacks }] as const
  })
  return { ...DEFAULT_VOICE_SETTINGS, providers: { ...DEFAULT_VOICE_SETTINGS.providers, ...Object.fromEntries(entries) } }
}
const summary = (voice: VoiceSettings) => VOICE_JOBS.map((job) => {
  const target = resolveVoiceJob(voice, job)
  return target && `${target.provider} ${target.model}`
})
const groq = { provider: 'custom', baseUrl: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3', secret: 'GROQ', cleanupModel: '', voice: '' } as const

test('one key is enough for every job, each with the recommended model', () => {
  assert.deepEqual(summary(DEFAULT_VOICE_SETTINGS), [null, null])
  assert.deepEqual(summary(connected('elevenlabs')), ['elevenlabs scribe_v3', 'elevenlabs eleven_v4_turbo'])
  assert.deepEqual(summary(connected('mistral')), ['mistral voxtral-mini-transcribe-3', 'mistral voxtral-mini-tts-3-0'])
  assert.deepEqual(summary(connected('google')), ['google gemini-transcribe-1', 'google gemini-3.8-flash-lite-tts'])
})

test('each job may go to another provider or model, and skips a key that does not allow it', () => {
  const both = connected('elevenlabs', 'mistral')
  assert.deepEqual(
    summary({ ...both, listening: { provider: 'mistral', model: null }, speaking: { provider: 'elevenlabs', model: 'eleven_v4' } }),
    ['mistral voxtral-mini-transcribe-3', 'elevenlabs eleven_v4'],
  )
  const deafMute = connected(['elevenlabs', ['speaking']], 'mistral')
  assert.deepEqual(connectedProviders(deafMute, 'speaking'), ['mistral'])
  assert.equal(resolveVoiceJob({ ...deafMute, speaking: { provider: 'elevenlabs', model: 'eleven_v4' } }, 'speaking')?.model, 'voxtral-mini-tts-3-0')
  // One disconnected since: its choice must not outlive it.
  assert.equal(summary({ ...connected('mistral'), speaking: { provider: 'elevenlabs', model: null } })[1], 'mistral voxtral-mini-tts-3-0')
})

test('a server of one\'s own does the job it was given, whoever else could, and is not assumed to do the other', () => {
  const alone = { ...DEFAULT_VOICE_SETTINGS, listening: groq }
  assert.deepEqual(summary(alone), ['custom whisper-large-v3', null])
  assert.deepEqual(summary({ ...connected('mistral'), listening: groq }), ['custom whisper-large-v3', 'mistral voxtral-mini-tts-3-0'])
  // Word by word only comes with a provider's own API.
  assert.equal(liveModel('custom'), null)
  assert.deepEqual(VOICE_PROVIDER_IDS.filter((id) => liveModel(id)), ['elevenlabs', 'mistral', 'google', 'deepgram', 'cartesia', 'xai', 'openai'])
  assert.deepEqual(
    resolveVoiceJob({ ...alone, speaking: { ...groq, baseUrl: 'http://127.0.0.1:8880/v1', model: 'kokoro', secret: '', voice: 'ff_siwis' } }, 'speaking'),
    { provider: 'custom', baseUrl: 'http://127.0.0.1:8880/v1', model: 'kokoro', secret: '', voice: 'ff_siwis' },
  )
})

test('dictated text is corrected by the provider that listens unless told not to, by another one only when asked', () => {
  const corrector = (voice: VoiceSettings) => resolveCleanup(voice)?.model ?? null
  assert.equal(corrector(connected('mistral')), 'mistral-small-latest')
  assert.equal(corrector({ ...connected('mistral'), cleanup: false }), null)
  const both = { ...connected('elevenlabs', 'mistral'), listening: { provider: 'elevenlabs' as const, model: null } }
  assert.equal(corrector(both), null)
  assert.equal(corrector({ ...both, cleanup: true }), 'mistral-small-latest')
  assert.equal(corrector({ ...connected('elevenlabs'), cleanup: true }), null)
  assert.equal(corrector({ ...DEFAULT_VOICE_SETTINGS, listening: { ...groq, cleanupModel: 'gpt-oss-120b' } }), 'gpt-oss-120b')
})

test('dictation set up before voice had settings of its own keeps working', () => {
  const legacy = { baseUrl: 'https://api.mistral.ai/v1', model: 'voxtral-mini-transcribe-3', secret: 'MISTRAL', cleanupModel: 'mistral-small-latest' }
  const mistral = voiceSettingsFromDictation(legacy)
  assert.deepEqual(summary(mistral), summary(connected('mistral')), 'and its key now speaks too')
  assert.equal(resolveCleanup(mistral)?.secret, 'MISTRAL')
  assert.equal(resolveCleanup(voiceSettingsFromDictation({ ...legacy, cleanupModel: '' })), null)

  assert.deepEqual(voiceSettingsFromDictation({ ...legacy, model: 'voxtral-mini-latest' }), mistral, 'its model was for recordings, which dictation no longer makes')
  const other = voiceSettingsFromDictation({ baseUrl: groq.baseUrl, model: groq.model, secret: 'GROQ', cleanupModel: 'gpt-oss-120b' })
  assert.deepEqual(summary(other), ['custom whisper-large-v3', null])
  assert.deepEqual(voiceSecrets(other), ['GROQ'])
  assert.deepEqual(voiceSettingsFromDictation({ ...legacy, secret: '' }), DEFAULT_VOICE_SETTINGS)
})

test('a look-alike address never passes for a provider', () => {
  assert.equal(voiceProviderOf('https://api.eu.residency.elevenlabs.io/v1'), 'elevenlabs')
  assert.equal(voiceProviderOf('https://generativelanguage.googleapis.com/v1beta'), 'google')
  const others = [
    'https://mistral.ai.example.com/v1',
    'https://example.com/api.mistral.ai/v1',
    'https://notmistral.ai/v1',
    // Google's other speech services, then Gemini in OpenAI's format.
    'https://speech.googleapis.com/v1',
    'https://generativelanguage.googleapis.com/v1beta/openai/',
  ]
  for (const address of others) {
    assert.equal(voiceProviderOf(address), undefined, address)
  }
})

test('silence is waited for less after a finished sentence, more in the middle of one', () => {
  for (const pause of ['short', 'normal', 'long'] as const) {
    assert.ok(livePause(pause, 0.95) < VOICE_PAUSES[pause] && VOICE_PAUSES[pause] < livePause(pause, 0.05), pause)
    assert.ok(livePause(pause, 0.5) < livePause(pause, 0.4))
  }
  assert.ok(livePause('short', 1) < livePause('normal', 1) && livePause('normal', 1) < livePause('long', 1))
})

test('single-purpose providers fill only their own job, even when a saved selection is stale', () => {
  assert.deepEqual(summary(connected('groq')), ['groq whisper-large-v3-turbo', null])
  assert.deepEqual(summary(connected('edge')), [null, 'edge edge-neural'])
  const pair = connected('edge', 'groq')
  assert.deepEqual(summary({ ...pair, speaking: { provider: 'groq', model: null } }), ['groq whisper-large-v3-turbo', 'edge edge-neural'])
  assert.deepEqual(summary(voiceSettingsSchema.parse({ providers: { groq: pair.providers.groq } })), ['groq whisper-large-v3-turbo', null])
})
