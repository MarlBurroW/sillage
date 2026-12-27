import { APPEARANCE_THEMES } from '@sillage/protocol'
import type { MessageKey } from './i18n'
import { useSyncExternalStore } from 'react'

/** Shared with the server, which the welcome agent asks to set one. */
export const THEMES = APPEARANCE_THEMES
export type Theme = (typeof THEMES)[number]

export const THEME_LABELS: Record<Theme, MessageKey> = {
  light: 'theme.light',
  dark: 'theme.dark',
  'dark-contrast': 'theme.darkContrast',
}

/*
 * Written out rather than declared with `createPreference`: the theme in effect is the `data-theme`
 * attribute, which index.html derives from the system's appearance until one is chosen and check
 * pages set directly, not a value read back from storage.
 */
const STORAGE_KEY = 'sillage.theme'
const listeners = new Set<() => void>()

const swatch = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d', { willReadFrequently: true })

/** A computed colour as sRGB hex: the strips are drawn by the system, which may not read `oklch`. */
export function hexOf(color: string): string {
  if (!swatch) return color
  swatch.clearRect(0, 0, 1, 1)
  swatch.fillStyle = color
  swatch.fillRect(0, 0, 1, 1)
  const [red, green, blue, alpha] = swatch.getImageData(0, 0, 1, 1).data
  return alpha === 255 ? `#${[red, green, blue].map((channel) => channel!.toString(16).padStart(2, '0')).join('')}` : color
}

/**
 * Copy the resolved canvas color into `theme-color`. Installed iOS apps use it for status-bar and
 * home-indicator strips outside the viewport. A hardcoded value retained the default dark blue and
 * clashed with light themes. Both theme and appearance write `<html>`, so one observer covers both
 * without either knowing this tag. Replace the tag rather than changing content: iOS ignores
 * in-place updates and kept the launch color until app closure. Since only `<html>` is observed,
 * replacement does not retrigger it.
 */
export function watchThemeColor(): void {
  const initial = document.querySelector('meta[name="theme-color"]')
  if (!(initial instanceof HTMLMetaElement)) return
  let meta: HTMLMetaElement = initial

  const sync = () => {
    const canvas = hexOf(getComputedStyle(document.documentElement).backgroundColor)
    // Appearance sliders emit bursts of mutations: replace the tag only when the color actually changes.
    if (!canvas || canvas === meta.content) return
    // For the next start, whose first frames come before this code (index.html).
    try {
      localStorage.setItem(`sillage.canvas.${currentTheme()}`, canvas)
    } catch {
      // Refused storage: the default colour does for those frames.
    }

    const next = document.createElement('meta')
    next.name = 'theme-color'
    next.content = canvas
    meta.replaceWith(next)
    meta = next
  }

  sync()
  new MutationObserver(sync).observe(document.documentElement, {
    attributeFilter: ['data-theme', 'style'],
  })
}

export function currentTheme(): Theme {
  const value = document.documentElement.dataset.theme
  return THEMES.includes(value as Theme) ? (value as Theme) : 'dark'
}

/** Until a theme is chosen, index.html picks one from the system's appearance at each load. */
export function hasChosenTheme(): boolean {
  return localStorage.getItem(STORAGE_KEY) !== null
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function applyTheme(next: Theme): void {
  document.documentElement.dataset.theme = next
  localStorage.setItem(STORAGE_KEY, next)
  for (const listener of listeners) listener()
}

export function useTheme(): [Theme, (theme: Theme) => void] {
  const theme = useSyncExternalStore(subscribeTheme, currentTheme, () => 'dark' as Theme)
  return [theme, applyTheme]
}
