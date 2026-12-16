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
