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

/** A display this client knows, else null: never chosen, or chosen on a newer client. */
export function knownThinkingDisplay(value: unknown): ThinkingDisplay | null {
  return THINKING_DISPLAYS.includes(value as ThinkingDisplay) ? value as ThinkingDisplay : null
}

/** Accounts that never chose, and values from a newer client, get the default. */
export function resolveThinkingDisplay(value: unknown): ThinkingDisplay {
  return knownThinkingDisplay(value) ?? DEFAULT_THINKING_DISPLAY
}

// Null until the person chooses: their profile's default stands in meanwhile (`appearance-sync`).
let chosen = knownThinkingDisplay(localStorage.getItem(STORAGE_KEY))
let fallback: ThinkingDisplay = DEFAULT_THINKING_DISPLAY
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

/** The display in effect: the one chosen, else the default for this person's profile. */
export function currentThinkingDisplay(): ThinkingDisplay {
  return chosen ?? fallback
}

/** What the account keeps: null until the person chooses. */
export function chosenThinkingDisplay(): ThinkingDisplay | null {
  return chosen
}

export function subscribeThinkingDisplay(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Kept even when it matches the default, which depends on the profile: someone who picked Folded
 * keeps it whatever their profile says. Null forgets the choice.
 */
export function applyThinkingDisplay(next: ThinkingDisplay | null): void {
  if (next === null) localStorage.removeItem(STORAGE_KEY)
  else localStorage.setItem(STORAGE_KEY, next)
  chosen = next
  notify()
}

/** The default for someone who has not chosen, from their profile. */
export function setThinkingDisplayFallback(next: ThinkingDisplay): void {
  if (next === fallback) return
  fallback = next
  notify()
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
