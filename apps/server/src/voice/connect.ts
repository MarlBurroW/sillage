import { offersVoiceJob, recommendedModel, VOICE_JOBS, VOICE_PROVIDERS, type VoiceJob, type VoiceProviderId } from '@sillage/protocol'
import { HttpError } from '../http/errors.js'
import { complete, transcribe } from '../stt/provider.js'
import { keyRejected, type VoiceClient } from './client.js'
import { defaultVoice, speak } from './speech.js'
import { wavHeader } from './wav.js'

/**
 * Tries a key on everything it would be used for, with one second of sound and two letters, and says
 * what it may not do: providers let a key be limited to some of their services. Throws when it is
 * good for nothing.
 */
export async function tryProvider(provider: VoiceProviderId, baseUrl: string, apiKey: string): Promise<{ lacks: VoiceJob[]; corrects: boolean }> {
  const client = (model: string): VoiceClient => ({ provider, baseUrl, model, apiKey: checkedKey(apiKey) })
  const { cleanupModel } = VOICE_PROVIDERS[provider]
  const jobs = VOICE_JOBS.filter((job) => offersVoiceJob(provider, job))
  const probes = jobs.map((job) => (job === 'listening' ? tryHearing : trySpeaking)(client(recommendedModel(provider, job))))
  const [correction, ...results] = await Promise.allSettled([
    cleanupModel ? tryCorrecting(client(cleanupModel)) : Promise.resolve(),
    ...probes,
  ])
  if (results.every((result) => result.status === 'rejected')) throw results[0]!.reason
  return { lacks: jobs.filter((_, index) => refused(results[index]!)), corrects: !refused(correction) }
}

/** A limit reached today is no refusal: the key may do it, and will again. */
function refused(tried: PromiseSettledResult<void>): boolean {
  return tried.status === 'rejected' && !(tried.reason instanceof HttpError && tried.reason.code === 'stt_limit_reached')
}

/** Anything else cannot travel in a header, and fetch would report an unreachable provider. */
export function checkedKey(apiKey: string): string {
  if (apiKey && !/^[\x21-\x7e]+$/.test(apiKey)) throw keyRejected()
  return apiKey
}

export async function tryHearing(client: VoiceClient): Promise<void> {
  await transcribe(client, { content: testTone(), filename: 'test.wav', mimeType: 'audio/wav' }, {})
}

export async function trySpeaking(client: VoiceClient, voice?: string): Promise<void> {
  const id = voice || await defaultVoice(client, 'en') || ''
  const { sound } = await speak(client, { text: 'OK', voice: id, language: 'en', tuning: {}, tone: '', previous: '' })
  // Its first sound is proof enough: leaving the loop drops the rest.
  for await (const _ of sound) break
}

export async function tryCorrecting(client: VoiceClient): Promise<void> {
  await complete(client, 'You are a connectivity check.', 'Reply with the single word OK.')
}

const TONE_RATE = 16_000

/** One second of a quiet note as a WAV file: enough for a transcription to be accepted, with nothing to write down. */
function testTone(): Buffer {
  const samples = Buffer.alloc(TONE_RATE * 2)
  for (let i = 0; i < TONE_RATE; i++) samples.writeInt16LE(Math.round(1_000 * Math.sin((i / TONE_RATE) * 440 * 2 * Math.PI)), i * 2)
  return Buffer.concat([wavHeader(TONE_RATE, samples.length), samples])
}
