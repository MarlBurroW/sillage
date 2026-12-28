import type { NativeAppsDto } from '@sillage/protocol'
import { api } from './api'
import { workspaceApiBase, type WorkspaceScope } from './workspace-scope'

const UNAVAILABLE: NativeAppsDto = { available: false, apps: [], canReveal: false }

/** Launch Services can choose different defaults for two documents with the same extension. */
export function nativeApps(scope: WorkspaceScope, path: string): Promise<NativeAppsDto> {
  return api
    .get<NativeAppsDto>(`${workspaceApiBase(scope)}/files/native-apps?path=${encodeURIComponent(path)}`)
    .catch(() => UNAVAILABLE)
}

export function openNative(scope: WorkspaceScope, path: string, options: { app?: string; reveal?: boolean } = {}): Promise<void> {
  return api.post<void>(`${workspaceApiBase(scope)}/files/open-native`, { path, ...options })
}

/** Only the local Electron window has a bridge, including when a Desktop account also uses a browser. */
export function desktopFiles() {
  return typeof window === 'undefined' ? undefined : window.sillageDesktop?.files
}

export function revealLabel(folder = false) {
  switch (window.sillageDesktop?.window?.platform) {
    case 'darwin': return folder ? 'native.folderFinder' : 'openWith.revealFinder'
    case 'win32': return folder ? 'native.folderExplorer' : 'native.revealExplorer'
    default: return folder ? 'native.folder' : 'native.parent'
  }
}

export function showOnDisk(path: string, scope?: WorkspaceScope): void {
  void desktopFiles()?.perform(scope
    ? { action: 'reveal', base: workspaceApiBase(scope), path }
    : { action: 'folder', path })
}

export async function openOnDisk(scope: WorkspaceScope, path: string): Promise<boolean> {
  return await desktopFiles()?.perform({ action: 'open', base: workspaceApiBase(scope), path }).catch(() => false) ?? false
}
