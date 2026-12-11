import { useSyncExternalStore } from 'react'
import type { SpokenLanguage } from '@sillage/protocol'
import { ApiRequestError } from '../api'
import { translate } from '../i18n'
import { streamSpeech, type VoiceSetup } from './api'
import { PHRASES } from './phrases'
import { Speaker, type SpeechRequest, type SpeechSink } from './speaker'

/** A voice being tried, from the settings or over a conversation. One at a time: the next one stops it. */
export interface Sample {
  /** A voice's id, or `CURRENT`. */
  id: string | null
  /** It can be heard, rather than being on its way. */
  started: boolean
  error: string | null
}

/** Every setting as it stands, rather than one voice of the list. */
export const CURRENT = 'current'

const NONE: Sample = { id: null, started: false, error: null }
let sample = NONE
/** Grows with each sample: what an older one still reports is late. */
let turn = 0
let silence = () => {}
const listeners = new Set<() => void>()

export function subscribeSample(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getSample(): Sample {
  return sample
}

export function useSample(): Sample {
  return useSyncExternalStore(subscribeSample, getSample, getSample)
}

export function stopSample(): void {
  end(NONE)
}

/** A voice's own recording, made by its provider: hearing it costs nothing. */
export function playVoice(id: string, language: SpokenLanguage): void {
  const audio = new Audio(`/api/voice/voices/${encodeURIComponent(id)}/sample?language=${language}`)
  const { started, over } = begin(id, () => audio.pause())
  audio.onplaying = started
  audio.onended = () => over()
  audio.onerror = () => over(translate('voice.error.speech'))
  // Stopped before its first sound, it refuses too.
  audio.play().catch(() => {})
}

/** Sentences already said, by everything that shapes them: hearing one again to compare costs nothing. */
const said = new Map<string, Uint8Array[]>()
const MAX_SAID = 20

async function sayOnce(setup: VoiceSetup, request: SpeechRequest, signal: AbortSignal, sink: SpeechSink): Promise<void> {
  const { prefs, speaking, voice, language } = setup
  const key = JSON.stringify([speaking, voice, language, speaking && prefs.tuning[speaking.model], speaking && prefs.tones[speaking.provider]])
  let sound = said.get(key)
  if (sound) {
    sink.restart()
    for (const chunk of sound) sink.push(chunk)
    return
  }
  sound = []
  await streamSpeech(setup, request, signal, {
    restart: () => {
      sound.length = 0
      sink.restart()
    },
    push: (chunk) => {
      sound.push(chunk)
      sink.push(chunk)
    },
  })
  said.set(key, sound)
  if (said.size > MAX_SAID) said.delete(said.keys().next().value!)
}

/** A sentence said with every current setting, exactly as the next reply will be; in another voice when `id` is one's. */
export function playSetup(current: VoiceSetup, id: string = CURRENT): void {
  const setup = id === CURRENT ? current : { ...current, voice: id }
  // Made inside the tap: browsers only let sound start from a gesture, and the first words take a moment.
  const context = new AudioContext()
  const { started, over } = begin(id, () => {
    speaker.close()
    void context.close().catch(() => {})
  })
  const speaker = new Speaker(context, (request, signal, sink) => sayOnce(setup, request, signal, sink).catch((err: unknown) => {
    over(err instanceof ApiRequestError ? err.message : translate('voice.error.speech'))
    throw err
  }), {
    onPassage: (passage) => { if (passage === null) over(); else started() },
    onError: () => {},
  })
  speaker.speed = setup.prefs.speed
  speaker.say([PHRASES[setup.language].sample])
}

function begin(id: string, stop: () => void): { started: () => void; over: (error?: string) => void } {
  stopSample()
  const mine = turn
  silence = stop
  set({ id, started: false, error: null })
  return {
    started: () => { if (mine === turn) set({ id, started: true, error: null }) },
    over: (error) => { if (mine === turn) end(error ? { ...NONE, error } : NONE) },
  }
}

function end(next: Sample): void {
  turn++
  const stop = silence
  silence = () => {}
  stop()
  if (sample !== next) set(next)
}

function set(next: Sample): void {
  sample = next
  for (const listener of [...listeners]) listener()
}
