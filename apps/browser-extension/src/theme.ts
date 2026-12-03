import type { Theme } from './protocol.js'

/** Sillage's own look: an account that chose nothing, or a browser not linked yet. */
export const DEFAULT_THEME: Theme = { mode: 'system', hue: 318, tint: 0.25 }

/** The look the daemon sent, kept within what Sillage's settings allow. */
export function readTheme(value: unknown): Theme {
  const theme = (value ?? {}) as Partial<Theme>
  const mode = theme.mode === 'light' || theme.mode === 'dark' ? theme.mode : 'system'
  const number = (input: unknown, min: number, max: number, fallback: number) =>
    typeof input === 'number' && Number.isFinite(input) ? Math.min(max, Math.max(min, input)) : fallback
  return { mode, hue: number(theme.hue, 0, 360, DEFAULT_THEME.hue), tint: number(theme.tint, 0, 2.5, DEFAULT_THEME.tint) }
}
