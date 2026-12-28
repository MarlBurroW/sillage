/**
 * Keep IPC names separate so the preload does not bundle electron-updater.
 */
export const UPDATE_CHANNELS = {
  state: 'sillage:updates:state',
  check: 'sillage:updates:check',
  install: 'sillage:updates:install',
  changed: 'sillage:updates:changed',
} as const

export const FILE_CHANNELS = { choose: 'sillage:files:choose', perform: 'sillage:files:perform' } as const

export const WINDOW_CHANNELS = {
  menu: 'sillage:window:menu',
  colors: 'sillage:window:colors',
  layout: 'sillage:window:layout',
} as const

export const DIAGNOSTIC_CHANNELS = { export: 'sillage:diagnostics:export', record: 'sillage:diagnostics:record' } as const

export const REMOTE_ACCESS_CHANNELS = { changed: 'sillage:remote-access:changed' } as const

