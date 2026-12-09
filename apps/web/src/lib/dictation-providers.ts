/**
 * Transcription providers the guided setup knows. They only fill in an address and its
 * models: the server speaks the OpenAI format to all of them but ElevenLabs, which it recognizes by
 * its address. Any other OpenAI-compatible provider is entered by hand.
 *
 * Providers retire models every few months, and setup is one click with no field to correct:
 * check each id against the provider's deprecation page when touching this list.
 * Last checked 9 Dec 2026.
 */
export interface DictationProvider {
  id: string
  name: string
  baseUrl: string
  model: string
  /** Empty where the provider has no chat model. */
  cleanupModel: string
  /** Page where the user creates an API key. */
  keyUrl: string
}

export const DICTATION_PROVIDERS: DictationProvider[] = [
  {
    id: 'groq',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'whisper-large-v3-turbo',
    cleanupModel: 'openai/gpt-oss-120b',
    keyUrl: 'https://console.groq.com/keys',
  },
  {
    id: 'mistral',
    name: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    model: 'voxtral-mini-transcribe-3',
    cleanupModel: 'mistral-small-latest',
    keyUrl: 'https://console.mistral.ai/api-keys',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-transcribe',
    cleanupModel: 'gpt-6-luna',
    keyUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'elevenlabs',
    name: 'ElevenLabs',
    baseUrl: 'https://api.elevenlabs.io/v1',
    model: 'scribe_v3',
    cleanupModel: '',
    keyUrl: 'https://elevenlabs.io/app/developers/api-keys',
  },
]

/** The known provider behind an address, whatever its models; none for a custom one. */
export function dictationProviderOf(baseUrl: string): DictationProvider | undefined {
  return DICTATION_PROVIDERS.find((provider) => provider.baseUrl === baseUrl)
}
