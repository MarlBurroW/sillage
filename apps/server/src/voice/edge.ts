import { providerError } from './client.js'

/** Edge Read Aloud is an online service. Never expose the library's connection URLs in errors. */
export async function edgeVoices() {
  const { MsEdgeTTS } = await import('msedge-tts')
  const edge = new MsEdgeTTS()
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      edge.getVoices(),
      new Promise<never>((_, reject) => { timeout = setTimeout(reject, 10_000) }),
    ])
  } catch {
    throw providerError('Edge TTS: voice list unavailable')
  } finally {
    clearTimeout(timeout)
  }
}

export async function* edgeAudio(voice: string, text: string, signal?: AbortSignal): AsyncGenerator<Uint8Array> {
  // Both parameters are interpolated into SSML by the library.
  if (!/^[a-z]{2,3}-[A-Za-z0-9-]+Neural$/.test(voice)) throw providerError('Edge TTS: invalid voice')
  const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const { MsEdgeTTS, OUTPUT_FORMAT } = await import('msedge-tts')
  // An occasional refused handshake succeeds on a fresh socket. Never replay a word already heard.
  let started = false
  for (let attempt = 0; attempt < 2; attempt++) {
    signal?.throwIfAborted()
    const edge = new MsEdgeTTS()
    const stop = () => edge.close()
    signal?.addEventListener('abort', stop, { once: true })
    try {
      await edge.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3)
      signal?.throwIfAborted()
      for await (const chunk of edge.toStream(escaped).audioStream as AsyncIterable<Uint8Array>) {
        started = true
        yield chunk
      }
      if (started) return
    } catch {
      if (started || signal?.aborted) break
    } finally {
      signal?.removeEventListener('abort', stop)
      stop()
    }
  }
  throw providerError('Edge TTS: synthesis unavailable')
}
