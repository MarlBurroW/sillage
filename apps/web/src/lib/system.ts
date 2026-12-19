import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ProjectContributors, ReleaseHistory, UpdateStatus, VersionInfo } from '@sillage/protocol'
import { api } from './api'
import { useDesktopUpdate } from './desktop-updates'
import { useCurrentUser } from './session'
import { queryKeys } from './query-keys'

const versionQuery = {
  queryKey: queryKeys.system.version(),
  queryFn: () => api.get<VersionInfo>('/api/system/version'),
  // The server already caches GitHub replies for an hour: avoid requesting on every settings navigation.
  staleTime: 30 * 60 * 1000,
}

export function useVersionInfo() {
  return useQuery(versionQuery)
}

/** Every recent release with its notes, for the release notes page only: the payload is the bodies. */
export function useReleaseHistory() {
  return useQuery({
    queryKey: queryKeys.system.releases(),
    queryFn: () => api.get<ReleaseHistory>('/api/system/releases'),
    staleTime: versionQuery.staleTime,
  })
}

/**
 * Whether an update awaits an administrator: only administrators can launch it, so do not prompt
 * others. The sidebar uses this, checking at app opening rather than only in settings; server
 * caching still limits GitHub to one request per hour. Desktop only signals ready
 * downloads, falling back to release availability for unsupported or failed updates.
 */
export function useUpdateNotice(): boolean {
  const { data: user } = useCurrentUser()
  const isAdmin = user?.isAdmin === true
  const { data } = useQuery({ ...versionQuery, enabled: isAdmin })
  const desktop = useDesktopUpdate()
  if (!isAdmin) return false
  if (desktop) {
    const status = desktop.state?.status
    if (status !== 'unsupported' && status !== 'error') return status === 'ready'
  }
  return data?.updateAvailable === true
}

/** Forced administrator refresh bypassing the one-hour server cache. */
export function useRefreshVersionInfo() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.get<VersionInfo>('/api/system/version?refresh=1'),
    onSuccess: (info) => queryClient.setQueryData(queryKeys.system.version(), info),
  })
}

export function useStartUpdate() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<UpdateStatus>('/api/system/update'),
    onSuccess: (status) => queryClient.setQueryData(queryKeys.system.update(), status),
  })
}

/** Poll an ongoing update: server restart severs persistent connections, while polling naturally survives. */
export function useUpdateStatus(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.system.update(),
    queryFn: () => api.get<UpdateStatus>('/api/system/update/status'),
    enabled,
    refetchInterval: 1000,
    // Requests fail during restart: keep the latest known state visible instead of showing an error.
    retry: false,
    placeholderData: (previous) => previous,
  })
}

export function useProjectContributors() {
  return useQuery({
    queryKey: queryKeys.system.contributors(),
    queryFn: () => api.get<ProjectContributors>('/api/system/contributors'),
    staleTime: versionQuery.staleTime,
  })
}
