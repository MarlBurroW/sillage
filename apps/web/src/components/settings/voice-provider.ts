import { resolveCleanup, resolveVoiceJob, VOICE_JOBS, VOICE_PROVIDERS, type VoiceProviderId, type VoiceSettings } from '@sillage/protocol'
import { useParakeet } from '../../lib/voice/parakeet'

/** Where a voice provider stands on this instance, for its line in the settings: one hook for the list of a phone and the table of larger screens. */
export function useVoiceProvider(id: VoiceProviderId, voice: VoiceSettings) {
  const { data: parakeet } = useParakeet()
  return voiceProvider(id, voice, parakeet)
}

export function voiceProvider(id: VoiceProviderId, voice: VoiceSettings, parakeet: ReturnType<typeof useParakeet>['data']) {
  const { name, keyUrl, local, builtIn } = VOICE_PROVIDERS[id]
  const connection = voice.providers[id]
  return {
    id, name, keyUrl, local, builtIn, connection,
    /** Its installation, while it runs: a share of 100. */
    coming: builtIn && parakeet?.state === 'installing' ? Math.floor(parakeet.received / parakeet.total * 100) : null,
    /** What its key was refused for. */
    lacks: connection?.lacks ?? [],
    used: [...VOICE_JOBS.map((job) => resolveVoiceJob(voice, job)), resolveCleanup(voice)].some((target) => target?.provider === id),
  }
}
export type VoiceProviderState = ReturnType<typeof voiceProvider>
