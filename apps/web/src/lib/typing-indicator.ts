import type { MessageKey } from './i18n'
import { createPreference } from './preference'

export const TYPING_INDICATORS = ['sillage', 'wave', 'orbit', 'ink', 'constellation', 'breath'] as const
export type TypingIndicatorStyle = (typeof TYPING_INDICATORS)[number]
export const DEFAULT_TYPING_INDICATOR: TypingIndicatorStyle = 'sillage'
export const TYPING_INDICATOR_LABELS: Record<TypingIndicatorStyle, MessageKey> = {
  sillage: 'typingIndicator.sillage',
  wave: 'typingIndicator.wave',
  orbit: 'typingIndicator.orbit',
  ink: 'typingIndicator.ink',
  constellation: 'typingIndicator.constellation',
  breath: 'typingIndicator.breath',
}

/** Removed styles and older accounts fall back to the logo instead of blank space. */
export const typingIndicator = createPreference({
  key: 'sillage.typingIndicator',
  values: TYPING_INDICATORS,
  fallback: DEFAULT_TYPING_INDICATOR,
  synced: 'typingIndicator',
})
