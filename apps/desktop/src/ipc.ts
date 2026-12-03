/**
 * Keep IPC names separate so the preload does not bundle electron-updater.
 */
export const UPDATE_CHANNELS = {
  state: 'sillage:updates:state',
  check: 'sillage:updates:check',
  install: 'sillage:updates:install',
  changed: 'sillage:updates:changed',
} as const

export const WINDOW_CHANNELS = {
  menu: 'sillage:window:menu',
  colors: 'sillage:window:colors',
  layout: 'sillage:window:layout',
} as const

export const DIAGNOSTIC_CHANNELS = { export: 'sillage:diagnostics:export', record: 'sillage:diagnostics:record' } as const

export const REMOTE_ACCESS_CHANNELS = { changed: 'sillage:remote-access:changed' } as const

export const EXTENSION_CHANNELS = { reveal: 'sillage:extension:reveal' } as const

/**
 * Folder the server writes the browser extension to, in its data directory (Settings › Browser).
 * Same as `USER_BROWSER_EXTENSION_FOLDER` in `packages/protocol`: the app imports no protocol code
 * at runtime, and `apps/server/test/user-browser.test.ts` checks the two agree.
 */
export const EXTENSION_FOLDER = 'sillage-extension'
