import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  DEFAULT_VOICE_PREFS,
  resolveVoiceJob,
  type AppSettingsDto,
  type SpokenLanguage,
  type UpdateVoiceSettings,
  type VoiceJob,
  type VoicePrefs,
  type VoiceProviderId,
  type VoiceServerBody,
  type VoiceSettings,
  type VoicesDto,
  type VoiceTarget,
} from '@sillage/protocol'
import { api, ApiRequestError } from '../api'
import { APP_SETTINGS_KEY, useAppSettings } from '../app-settings'
import { locale, translate, translateError } from '../i18n'
import { SECRETS_KEY } from '../secrets'
import { useSpokenLanguage, useUserSettings } from '../user-settings'
import type { SpeechRequest, SpeechSink } from './speaker'

/** Everything a voice conversation runs on: the account's preferences over the instance's providers. */
export interface VoiceSetup {
  prefs: VoicePrefs
  /** Spoken on both sides. */
  language: SpokenLanguage
  projectId: string | undefined
  /** Null when nobody does it, or before the settings are known. */
  listening: VoiceTarget | null
  speaking: VoiceTarget | null
  /** Null for the voice Sillage picks in that language. */
  voice: string | null
}

export const DEFAULT_VOICE_SETUP: VoiceSetup = { prefs: DEFAULT_VOICE_PREFS, language: 'en', projectId: undefined, listening: null, speaking: null, voice: null }

export function useVoiceSetup(projectId?: string | null): VoiceSetup {
  const { data: settings } = useAppSettings()
  const { data: user } = useUserSettings()
  const { data: voices } = useVoices()
  const language = useSpokenLanguage()
  return useMemo(() => {
    const prefs = user?.voice ?? DEFAULT_VOICE_PREFS
    const speaking = settings ? resolveVoiceJob(settings.voice, 'speaking') : null
    const chosen = speaking ? prefs.voices[speaking.provider] : undefined
    return {
      prefs,
      language,
      projectId: projectId ?? undefined,
      listening: settings ? resolveVoiceJob(settings.voice, 'listening') : null,
      speaking,
      // One removed at the provider's since counts as none.
      voice: chosen && (!voices || voices.voices.some(({ id }) => id === chosen)) ? chosen : null,
    }
  }, [settings, user?.voice, voices, language, projectId])
}

/** Whether this instance can hear and speak; undefined until its settings are known. */
export function useVoiceReady(): boolean | undefined {
  const { data: settings } = useAppSettings()
  return settings && resolveVoiceJob(settings.voice, 'listening') !== null && resolveVoiceJob(settings.voice, 'speaking') !== null
}

/** A passage in the account's voice, poured out as it is made. Plain `fetch`: the answer is audio, or the usual error as JSON. */
export async function streamSpeech(
  { prefs, language, speaking, voice }: VoiceSetup,
  { text, previous }: SpeechRequest,
  signal: AbortSignal,
  sink: SpeechSink,
): Promise<void> {
  const response = await fetch('/api/voice/speech', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      text,
      previous,
      language,
      voice,
      tuning: (speaking && prefs.tuning[speaking.model]) ?? {},
      tone: (speaking && prefs.tones[speaking.provider]) ?? '',
    }),
    signal,
  })
  if (response.ok) {
    sink.restart()
    const reader = response.body!.getReader()
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) sink.push(chunk.value)
    return
  }
  const error = (await response.json().catch(() => null) as { error?: { code: string; message: string; params?: Record<string, string | number> } } | null)?.error
  throw new ApiRequestError(
    response.status,
    error?.code ?? 'unknown',
    error ? translateError(error.code, error.message, error.params) : translate('error.http', { status: response.status }),
  )
}

/** The voices of whoever speaks. Asking for them also opens the server's connection to it, ready for the first reply. */
export function useVoices() {
  const { data: settings } = useAppSettings()
  const language = useSpokenLanguage()
  const speaking = settings ? resolveVoiceJob(settings.voice, 'speaking') : null
  return useQuery({
    queryKey: ['voices', speaking?.provider, speaking?.baseUrl, language],
    queryFn: ({ signal }) => api.get<VoicesDto>(`/api/voice/voices?language=${language}`, signal),
    enabled: speaking !== null,
    staleTime: 10 * 60_000,
  })
}

// --- Who listens and speaks, for the whole instance -------------------------------------

/** « listening and voice », inside a sentence. */
export function jobNames(jobs: readonly VoiceJob[]): string {
  const names = jobs.map((job) => translate(`voice.job.${job}`).toLocaleLowerCase(locale()))
  return new Intl.ListFormat(locale()).format(names)
}

/** One change to the instance's voice settings; every answer is all of them, as they now stand. */
export function useUpdateVoice() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (change: VoiceChange) => {
      switch (change.kind) {
        case 'settings': return api.patch<VoiceSettings>('/api/voice/settings', change.settings)
        case 'connect': return api.put<VoiceSettings>(`/api/voice/providers/${change.provider}`, { apiKey: change.apiKey, takes: change.takes, baseUrl: change.baseUrl })
        case 'disconnect': return api.delete<VoiceSettings>(`/api/voice/providers/${change.provider}`)
        case 'server': return api.put<VoiceSettings>(`/api/voice/servers/${change.job}`, change.server)
      }
    },
    onSuccess: (voice) => {
      queryClient.setQueryData<AppSettingsDto>(APP_SETTINGS_KEY, (previous) => previous && { ...previous, voice })
      return Promise.all([SECRETS_KEY, ['voices']].map((queryKey) => queryClient.invalidateQueries({ queryKey })))
    },
  })
}

export type VoiceChange =
  | { kind: 'settings'; settings: UpdateVoiceSettings }
  /** The server tries the key and stores nothing that does not work. `takes`: jobs to take from whoever does them. */
  | { kind: 'connect'; provider: VoiceProviderId; apiKey: string; baseUrl?: string; takes: readonly VoiceJob[] }
  | { kind: 'disconnect'; provider: VoiceProviderId }
  | { kind: 'server'; job: VoiceJob; server: VoiceServerBody }
