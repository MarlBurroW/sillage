import type { NativeAppsDto } from '@sillage/protocol'
import { api } from './api'
import { workspaceApiBase, type WorkspaceScope } from './workspace-scope'

const UNAVAILABLE: NativeAppsDto = { available: false, apps: [], canReveal: false }

/**
 * Applications are cached per scope and extension: the system offers the same ones for every file
 * of a type, and asking costs a Launch Services query on each click otherwise. The cache also keeps
 * a remote browser's "unavailable" answer, so its later clicks open the panel without waiting.
 */
const cache = new Map<string, Promise<NativeAppsDto>>()

function extensionOf(path: string): string {
  return path.slice(path.lastIndexOf('.') + 1).toLowerCase()
}

export function nativeApps(scope: WorkspaceScope, path: string): Promise<NativeAppsDto> {
  const key = `${scope}\n${extensionOf(path)}`
  const cached = cache.get(key)
  if (cached) return cached
  const query = api
    .get<NativeAppsDto>(`${workspaceApiBase(scope)}/files/native-apps?path=${encodeURIComponent(path)}`)
    // A failure (file gone, server offline) must not stick: the next click asks again.
    .catch(() => {
      cache.delete(key)
      return UNAVAILABLE
    })
  cache.set(key, query)
  return query
}

export function openNative(scope: WorkspaceScope, path: string, options: { app?: string; reveal?: boolean } = {}): Promise<void> {
  return api.post<void>(`${workspaceApiBase(scope)}/files/open-native`, { path, ...options })
}
