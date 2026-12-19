import { formatDuration } from './format'
import type { MessageKey } from './i18n'
import { createPreference, withProfileDefault } from './preference'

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

/**
 * The display in effect: the one chosen, else the default for this person's profile. The choice
 * is null until made, and values from a newer client count as none.
 */
export const thinkingDisplay = withProfileDefault(createPreference({
  key: 'sillage.thinkingDisplay',
  values: THINKING_DISPLAYS,
  fallback: null,
  synced: 'thinkingDisplay',
}), DEFAULT_THINKING_DISPLAY)

/** Whether reasoning takes a place in threads at all, for `buildRows`. */
export function useThinkingShown(): boolean {
  return thinkingDisplay.use() !== 'hidden'
}

/**
 * Reasoning time in whole seconds: tenths say nothing about a thought. Null under a second, where
 * a figure would only add noise to the line.
 */
export function thinkingDuration(ms: number): string | null {
  const seconds = Math.round(ms / 1000)
  return seconds < 1 ? null : formatDuration(seconds * 1000)
}
