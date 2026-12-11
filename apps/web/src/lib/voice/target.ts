import { useEffect, useSyncExternalStore } from 'react'
import { setRadioStatus } from '../radio'
import { voiceEngine } from './engine'

/**
 * Which conversation voice mode serves: its id, or a draft's key until its first words
 * create it. Kept outside the pages, because that creation replaces one page with another while the
 * microphone stays open.
 */
export interface VoiceTarget {
  key: string
  /** Created by voice: everything in it was said to this person, starting with the first reply. */
  fresh: boolean
}

let target: VoiceTarget | null = null
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function set(next: VoiceTarget | null): void {
  target = next
  for (const listener of [...listeners]) listener()
}

/** From a tap: the browser grants sound to the gesture. */
export function openVoice(key: string): void {
  // Music would be taken for speech, and drown the replies.
  setRadioStatus('off')
  set({ key, fresh: false })
  void voiceEngine.start()
}

/** The draft became a conversation: the same talk goes on there. */
export function moveVoice(from: string, to: string): void {
  if (target?.key === from) set({ key: to, fresh: true })
}

export function closeVoice(key?: string): void {
  if (!target || (key !== undefined && target.key !== key)) return
  set(null)
  voiceEngine.stop()
}

/** The mode when it serves this conversation, else null. */
export function useVoiceTarget(key: string | undefined): VoiceTarget | null {
  const current = useSyncExternalStore(subscribe, () => target, () => null)
  return key !== undefined && current?.key === key ? current : null
}

/** Pages showing the mode, by conversation: the microphone never outlives the last one. */
const shown = new Map<string, number>()

export function useVoicePresence(key: string): void {
  useEffect(() => {
    shown.set(key, (shown.get(key) ?? 0) + 1)
    return () => {
      shown.set(key, (shown.get(key) ?? 1) - 1)
      // Not at once: React may unmount and remount the same page.
      setTimeout(() => {
        if (shown.get(key)) return
        shown.delete(key)
        closeVoice(key)
      })
    }
  }, [key])
}
