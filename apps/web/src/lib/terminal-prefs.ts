import { createPreference } from './preference'

/**
 * Terminal text size, per device: a phone and a large screen want different sizes, so it stays in
 * this browser rather than following the account. Every open terminal follows a change at once.
 */

export const TERMINAL_FONT_SIZE = { min: 9, max: 24, default: 13 } as const

export const terminalFontSize = createPreference<number>({
  key: 'sillage.terminal.fontSize',
  values: (raw) => {
    const value = Number(raw)
    return Number.isInteger(value) && value >= TERMINAL_FONT_SIZE.min && value <= TERMINAL_FONT_SIZE.max ? value : null
  },
  fallback: TERMINAL_FONT_SIZE.default,
})

/** One step bigger (1), smaller (-1), or back to the default (0). */
export function zoomTerminal(step: 1 | -1 | 0): void {
  const size = terminalFontSize.current()
  const next = step === 0 ? TERMINAL_FONT_SIZE.default : Math.min(TERMINAL_FONT_SIZE.max, Math.max(TERMINAL_FONT_SIZE.min, size + step))
  if (next !== size) terminalFontSize.apply(next)
}
