import { useSyncExternalStore } from 'react'

/**
 * Terminal text size, per device: a phone and a large screen want different sizes, so it stays in
 * this browser rather than following the account. Every open terminal follows a change at once.
 */

export const TERMINAL_FONT_SIZE = { min: 9, max: 24, default: 13 } as const

const STORAGE_KEY = 'sillage.terminal.fontSize'
const listeners = new Set<() => void>()

function stored(): number {
  const value = Number(localStorage.getItem(STORAGE_KEY))
  return Number.isInteger(value) && value >= TERMINAL_FONT_SIZE.min && value <= TERMINAL_FONT_SIZE.max
    ? value
    : TERMINAL_FONT_SIZE.default
}

let size = stored()

export function terminalFontSize(): number {
  return size
}

export function subscribeTerminalFontSize(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** One step bigger (1), smaller (-1), or back to the default (0). */
export function zoomTerminal(step: 1 | -1 | 0): void {
  const next = step === 0 ? TERMINAL_FONT_SIZE.default : Math.min(TERMINAL_FONT_SIZE.max, Math.max(TERMINAL_FONT_SIZE.min, size + step))
  if (next === size) return
  size = next
  if (next === TERMINAL_FONT_SIZE.default) localStorage.removeItem(STORAGE_KEY)
  else localStorage.setItem(STORAGE_KEY, String(next))
  for (const listener of listeners) listener()
}

export function useTerminalFontSize(): number {
  return useSyncExternalStore(subscribeTerminalFontSize, terminalFontSize, () => TERMINAL_FONT_SIZE.default)
}
