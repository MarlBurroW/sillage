import { DEFAULT_USER_BROWSER_THEME, type AppearancePrefs, type UserBrowserTheme } from '@sillage/protocol'

/**
 * The account's look as the extension needs it. The server stores the interface's choices without
 * knowing them: theme names come from `apps/web/src/lib/theme.ts` (light, dark, dark-contrast; none
 * means the system's), sliders from `appearance.ts`, whose bounds are repeated here.
 */
export function userBrowserTheme(appearance: AppearancePrefs | null): UserBrowserTheme {
  const theme = appearance?.theme ?? null
  const mode = theme === 'light' ? 'light' : theme?.startsWith('dark') ? 'dark' : 'system'
  return {
    mode,
    hue: within(appearance?.values?.hue, 0, 360, DEFAULT_USER_BROWSER_THEME.hue),
    tint: within(appearance?.values?.tint, 0, 2.5, DEFAULT_USER_BROWSER_THEME.tint),
  }
}

function within(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
}
