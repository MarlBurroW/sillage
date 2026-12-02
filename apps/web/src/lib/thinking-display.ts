import { useSyncExternalStore } from 'react'
import type { MessageKey } from './i18n'

/**
 * How threads show the agent's reasoning. Display only: the CLIs keep sending it, so changing
 * the choice also changes past messages. Hidden leaves the activity line as the sign of thinking.
 */
export const THINKING_DISPLAYS = ['hidden', 'folded', 'live'] as const
export type ThinkingDisplay = (typeof THINKING_DISPLAYS)[number]
// Most readers do not follow the reasoning; one line still says that it happened, and where.
export const DEFAULT_THINKING_DISPLAY: ThinkingDisplay = 'folded'
export const THINKING_DISPLAY_LABELS: Record<ThinkingDisplay, MessageKey> = {
  hidden: 'thinkingDisplay.hidden',
  folded: 'thinkingDisplay.folded',
  live: 'thinkingDisplay.live',
}

const STORAGE_KEY = 'sillage.thinkingDisplay'

/** Accounts that never chose, and values from a newer client, get the default. */
export function resolveThinkingDisplay(value: unknown): ThinkingDisplay {
  return THINKING_DISPLAYS.includes(value as ThinkingDisplay)
    ? value as ThinkingDisplay
    : DEFAULT_THINKING_DISPLAY
}

let current = resolveThinkingDisplay(localStorage.getItem(STORAGE_KEY))
const listeners = new Set<() => void>()

export function currentThinkingDisplay(): ThinkingDisplay {
  return current
}

export function subscribeThinkingDisplay(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function applyThinkingDisplay(next: ThinkingDisplay): void {
  if (next === DEFAULT_THINKING_DISPLAY) localStorage.removeItem(STORAGE_KEY)
  else localStorage.setItem(STORAGE_KEY, next)
  current = next
  for (const listener of listeners) listener()
}

export function useThinkingDisplay(): [ThinkingDisplay, (next: ThinkingDisplay) => void] {
  return [useSyncExternalStore(subscribeThinkingDisplay, currentThinkingDisplay), applyThinkingDisplay]
}

/** Whether reasoning takes a place in threads at all, for `buildRows`. */
export function useThinkingShown(): boolean {
  return useSyncExternalStore(subscribeThinkingDisplay, currentThinkingDisplay) !== 'hidden'
}

/**
 * Reasoning time in whole seconds: tenths say nothing about a thought. Null under a second, where
 * a figure would only add noise to the line.
 */
export function thinkingDuration(ms: number): string | null {
  const seconds = Math.round(ms / 1000)
  if (seconds < 1) return null
  if (seconds < 60) return `${seconds} s`
  return `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, '0')} s`
}
