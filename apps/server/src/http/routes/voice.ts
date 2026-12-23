import { Readable } from 'node:stream'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  connectVoiceProviderBodySchema,
  installParakeetBodySchema,
  offersVoiceJob,
  resolveVoiceJob,
  speechBodySchema,
  spokenLanguageSchema,
  updateVoiceSettingsSchema,
  VOICE_JOBS,
  VOICE_PROVIDER_IDS,
  VOICE_PROVIDERS,
  voiceSecrets,
  voiceServerBodySchema,
  type ParakeetStatusDto,
  type VoiceJob,
  type VoiceProviderId,
  type VoiceSettings,
  type VoicesDto,
} from '@sillage/protocol'
import type { SecretStore } from '../../secrets/store.js'
import { readVoiceSettings, writeAppSettings } from '../../settings/app-settings.js'
import { clientFor } from '../../voice/clients.js'
import { keyRejected } from '../../voice/client.js'
import { checkedKey, tryCorrecting, tryHearing, tryProvider, trySpeaking } from '../../voice/connect.js'
import type { ParakeetService } from '../../voice/parakeet/service.js'
import { defaultVoice, listVoices, speak, voiceSample } from '../../voice/speech.js'
import type { AppContext } from '../context.js'
import { badRequest, notFound } from '../errors.js'
import { parseQuery } from '../query.js'
import { requireAdmin, requireUser } from '../require-user.js'

/** Names of its own: replacing a key here never breaks an MCP server using another one of the same provider. */
const providerSecret = (id: VoiceProviderId) => `VOICE_${id.toUpperCase()}_KEY`
const serverSecret = (job: VoiceJob) => `VOICE_${job.toUpperCase()}_SERVER_KEY`
/** Stored for voice alone, the last one by dictation's first setup. One picked among the secrets may serve elsewhere. */
const OWN_SECRETS: readonly string[] = [...VOICE_PROVIDER_IDS.map(providerSecret), ...VOICE_JOBS.map(serverSecret), 'DICTATION_API_KEY']

/**
 * Voice mode's speech and voices, and who does each voice job on this instance. Keys never leave the
 * server; the browser only receives sound. Listening goes through `routes/stt.ts` and
 * `ws/listen-hub.ts`.
 */
export function registerVoiceRoutes(app: FastifyInstance, ctx: AppContext, secrets: SecretStore, parakeet: ParakeetService): void {
  app.post('/api/voice/speech', async (request, reply) => {
    requireUser(request)
    const { voice, ...passage } = speechBodySchema.parse(request.body)
    const client = clientFor(ctx.db, secrets, 'speaking')

    // Interrupted speech is dropped by the browser: stop paying for it too.
    const gone = new AbortController()
    reply.raw.on('close', () => gone.abort())
    const id = voice || client.voice || await defaultVoice(client, passage.language)
    if (!id) throw badRequest('voice_missing', 'This speech provider lists no voice: name one in the settings.')
    const { type, sound } = await speak(client, { ...passage, voice: id, signal: gone.signal })
    return reply.type(type).header('cache-control', 'no-store').send(Readable.from(sound, { objectMode: false }))
  })

  app.get('/api/voice/voices', async (request): Promise<VoicesDto> => {
    requireUser(request)
    const client = clientFor(ctx.db, secrets, 'speaking')
    return { voices: await listVoices(client), defaultId: client.voice || await defaultVoice(client, languageOf(request)) || null }
  })

  app.get<{ Params: { id: string } }>('/api/voice/voices/:id/sample', async (request, reply) => {
    requireUser(request)
    const sample = await voiceSample(clientFor(ctx.db, secrets, 'speaking'), request.params.id, languageOf(request))
    if (!sample?.body) throw notFound('voice_sample_missing', 'This voice has no recording.')
    const type = sample.headers.get('content-type')
    return reply.type(type?.startsWith('audio/') ? type : 'audio/mpeg').header('cache-control', 'private, max-age=86400').send(sample.body)
  })

  // --- Who listens and speaks, for the whole instance ---------------------------------

  app.patch('/api/voice/settings', async (request): Promise<VoiceSettings> => {
    requireAdmin(request)
    const patch = updateVoiceSettingsSchema.parse(request.body)
    for (const job of VOICE_JOBS) {
      const choice = patch[job]
      if (choice && !offersVoiceJob(choice.provider, job)) throw badRequest('voice_provider_unknown', 'No such voice provider.')
    }
    return save({ ...readVoiceSettings(ctx.db), ...patch })
  })

  /** The key is tried first, and stored only once it works: a wrong one never replaces a working one. */
  app.put<{ Params: { id: string } }>('/api/voice/providers/:id', async (request): Promise<VoiceSettings> => {
    requireAdmin(request)
    const id = oneOf(VOICE_PROVIDER_IDS, request.params.id)
    const { apiKey, takes, baseUrl: address } = connectVoiceProviderBodySchema.parse(request.body)
    const before = readVoiceSettings(ctx.db)
    const info = VOICE_PROVIDERS[id]
    if (info.builtIn) throw badRequest('voice_provider_unknown', 'This provider is installed, not connected.')
    if (Boolean(info.keyUrl) !== Boolean(apiKey)) throw keyRejected()
    if (takes.some((job) => !offersVoiceJob(id, job))) throw badRequest('voice_provider_unknown', 'No such voice provider.')
    // A regional address already in use is kept: the key belongs to it.
    const baseUrl = (info.local ? address : undefined) ?? before.providers[id]?.baseUrl ?? info.baseUrl
    const { lacks, corrects } = await tryProvider(id, baseUrl, apiKey)

    const secret = apiKey ? providerSecret(id) : ''
    if (secret) secrets.put(secret, apiKey)
    const after = withProvider(before, id, { baseUrl, secret, lacks }, takes)
    if (VOICE_PROVIDERS[id].cleanupModel && !corrects && resolveVoiceJob(after, 'listening')?.provider === id) after.cleanup = false
    return save(after)
  })

  app.delete<{ Params: { id: string } }>('/api/voice/providers/:id', async (request): Promise<VoiceSettings> => {
    requireAdmin(request)
    const id = oneOf(VOICE_PROVIDER_IDS, request.params.id)
    if (VOICE_PROVIDERS[id].builtIn) await parakeet.remove()
    const before = readVoiceSettings(ctx.db)
    const after: VoiceSettings = { ...before, providers: { ...before.providers, [id]: null } }
    for (const job of VOICE_JOBS) if (before[job]?.provider === id) after[job] = null
    return save(after)
  })

  // --- Parakeet, which Sillage installs and runs on this machine ----------------------

  app.get('/api/voice/parakeet', async (request): Promise<ParakeetStatusDto> => {
    requireAdmin(request)
    return parakeet.status()
  })

  /** Connected by the server once it works, however long that takes and whoever is still looking. */
  app.post('/api/voice/parakeet/install', async (request): Promise<ParakeetStatusDto> => {
    requireAdmin(request)
    const { takes } = installParakeetBodySchema.parse(request.body ?? {})
    if (takes.some((job) => !offersVoiceJob('parakeet', job))) throw badRequest('voice_provider_unknown', 'No such voice provider.')
    parakeet.install(() => {
      save(withProvider(readVoiceSettings(ctx.db), 'parakeet', { baseUrl: VOICE_PROVIDERS.parakeet.baseUrl, secret: '', lacks: [] }, takes))
    })
    return parakeet.status()
  })

  app.post('/api/voice/parakeet/cancel', async (request): Promise<ParakeetStatusDto> => {
    requireAdmin(request)
    await parakeet.cancel()
    return parakeet.status()
  })

  /** Another server for one job, in OpenAI's format. It must answer before it is kept, like a provider's key. */
  app.put<{ Params: { job: string } }>('/api/voice/servers/:job', async (request): Promise<VoiceSettings> => {
    requireAdmin(request)
    const job = oneOf(VOICE_JOBS, request.params.job)
    const { baseUrl, model, apiKey, cleanupModel, voice } = voiceServerBodySchema.parse(request.body)
    const before = readVoiceSettings(ctx.db)
    const current = before[job]
    const kept = apiKey === undefined && current?.provider === 'custom' ? current.secret : ''
    const client = { provider: 'custom' as const, baseUrl, model, apiKey: checkedKey(apiKey ?? (kept ? secrets.resolve(kept) ?? '' : '')) }

    if (job === 'speaking') await trySpeaking(client, voice)
    else await tryHearing(client)
    if (cleanupModel) await tryCorrecting({ ...client, model: cleanupModel })

    const secret = kept || (apiKey ? serverSecret(job) : '')
    if (apiKey) secrets.put(secret, apiKey)
    return save({ ...before, [job]: { provider: 'custom', baseUrl, model, secret, cleanupModel, voice } })
  })

  /** A key leaves with the last thing that used it. */
  function save(voice: VoiceSettings): VoiceSettings {
    const before = voiceSecrets(readVoiceSettings(ctx.db))
    const after = voiceSecrets(voice)
    writeAppSettings(ctx.db, { voice })
    for (const name of OWN_SECRETS) if (before.includes(name) && !after.includes(name)) secrets.delete(name)
    return readVoiceSettings(ctx.db)
  }
}

/** The settings with one more provider, given the jobs nobody does and those it `takes`. */
function withProvider(before: VoiceSettings, id: VoiceProviderId, connection: NonNullable<VoiceSettings['providers'][VoiceProviderId]>, takes: readonly VoiceJob[]): VoiceSettings {
  const after: VoiceSettings = { ...before, providers: { ...before.providers, [id]: connection } }
  for (const job of VOICE_JOBS) {
    // A second provider takes nothing from the first: what that one did unasked becomes a choice.
    const current = resolveVoiceJob(before, job)?.provider
    if (!before[job] && current && current !== id && current !== 'custom') after[job] = { provider: current, model: null }
    // Except the jobs it was connected for.
    if (takes.includes(job) && !connection.lacks.includes(job)) after[job] = { provider: id, model: null }
  }
  return after
}

/** The language a voice is picked and sampled in; an unknown one gets English, like a missing one. */
const languageQuerySchema = z.object({ language: spokenLanguageSchema.catch('en') })

function languageOf(request: FastifyRequest) {
  return parseQuery(languageQuerySchema, request).language
}

function oneOf<T extends string>(values: readonly T[], value: string): T {
  const found = values.find((candidate) => candidate === value)
  if (!found) throw notFound('voice_provider_unknown', 'No such voice provider.')
  return found
}
