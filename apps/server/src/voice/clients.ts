import { resolveCleanup, resolveVoiceJob, type VoiceJob, type VoiceTarget } from '@sillage/protocol'
import type { Db } from '@sillage/db'
import { badRequest } from '../http/errors.js'
import type { SecretStore } from '../secrets/store.js'
import { readVoiceSettings } from '../settings/app-settings.js'
import type { VoiceClient } from './client.js'

/** Who does a job on this instance, ready to call. Throws what to tell someone when nobody does. */
export function clientFor(db: Db, secrets: SecretStore, job: VoiceJob): VoiceClient & { voice: string } {
  const target = resolveVoiceJob(readVoiceSettings(db), job)
  if (!target) {
    throw job === 'speaking'
      ? badRequest('voice_not_configured', 'No speech provider is configured on this instance.')
      : badRequest('stt_not_configured', 'Dictation is not configured on this instance.')
  }
  const client = unlock(secrets, target)
  if (!client) throw badRequest('stt_secret_missing', 'Secret {name} does not exist.', { name: target.secret })
  return { ...client, voice: target.voice }
}

/** The chat model correcting dictated text, when there is one: dictation does without rather than fail. */
export function cleanupClient(db: Db, secrets: SecretStore): VoiceClient | null {
  const target = resolveCleanup(readVoiceSettings(db))
  return target && unlock(secrets, target)
}

/** Null once the secret it names is gone. */
function unlock(secrets: SecretStore, { provider, baseUrl, model, secret }: VoiceTarget): VoiceClient | null {
  const apiKey = secret ? secrets.resolve(secret) : ''
  return apiKey === undefined ? null : { provider, baseUrl, model, apiKey }
}
