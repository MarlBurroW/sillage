import type { SpokenLanguage } from '@sillage/protocol'
import { providerError, requestJson, type VoiceClient } from './client.js'

/** Google names a region with each language. Portuguese is Brazil's, like the sentences voice mode says of its own. */
const LOCALES: Record<SpokenLanguage, string> = { en: 'en-US', fr: 'fr-FR', de: 'de-DE', es: 'es-ES', it: 'it-IT', nl: 'nl-NL', pt: 'pt-BR' }

export function googleLocale(language: string): string {
  return LOCALES[language as SpokenLanguage] ?? language
}

/** Gemini models all answer at one address, which keeps what it is asked unless told not to. */
export function geminiRequest(client: VoiceClient, request: object): { url: string; body: object } {
  return { url: `${client.baseUrl}/interactions`, body: { model: client.model, ...request, store: false } }
}

interface Interaction {
  status?: string
  errors?: { message?: string }[]
  steps?: { type?: string; content?: { type?: string; text?: string }[] }[]
}

/** What a Gemini model has to say, in text: the words of a recording, or an answer. Empty when it found nothing. */
export async function askGemini(client: VoiceClient, request: object, timeoutMs: number): Promise<string> {
  const { url, body } = geminiRequest(client, request)
  const { status, errors, steps = [] } = await requestJson(client, url, { body, timeoutMs }) as Interaction
  // Cut short, it would lose words without saying so.
  if (status !== 'completed') throw providerError(errors?.[0]?.message ?? `interaction ${status}`)
  return steps
    .flatMap(({ type, content = [] }) => (type === 'model_output' ? content : []))
    .map(({ text = '' }) => text)
    .join('')
}
