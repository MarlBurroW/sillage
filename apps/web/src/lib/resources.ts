import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { DiskUsageDto, ResourcesDto } from '@sillage/protocol'
import { api } from './api'

/**
 * Machine resources and who uses them. The server samples only while someone reads, so poll only
 * while a screen shows them: `enabled` false lets the sampler stop.
 */
export function useResources(enabled = true) {
  return useQuery({
    queryKey: ['resources'],
    queryFn: () => api.get<ResourcesDto>('/api/resources'),
    enabled,
    refetchInterval: (query) => (enabled ? query.state.data?.intervalMs ?? 3000 : false),
    // Rates and histories belong to the moment: an hour-old sample would read as live.
    gcTime: 0,
  })
}

/**
 * Memory and disk for a glance: one sample every two minutes. Each read keeps the server's sampler
 * awake for half a minute, so a glance must not hold it running like the Resources page does.
 */
export function useResourcesGlance(enabled = true) {
  return useQuery({
    queryKey: ['resources', 'glance'],
    queryFn: () => api.get<ResourcesDto>('/api/resources'),
    enabled,
    refetchInterval: enabled ? 120_000 : false,
  })
}

const DISK_KEY = ['resources', 'disk']

/** Folder sizes, measured on demand (a full walk of the home): administrators only. */
export function useDiskUsage(enabled: boolean) {
  return useQuery({
    queryKey: DISK_KEY,
    queryFn: () => api.get<DiskUsageDto>('/api/resources/disk'),
    enabled,
    refetchInterval: (query) => (query.state.data?.state === 'measuring' ? 2000 : false),
  })
}

export function useMeasureDisk() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (force: boolean) => api.post<DiskUsageDto>('/api/resources/disk/measure', { force }),
    onSuccess: (usage) => client.setQueryData(DISK_KEY, usage),
  })
}
