import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { StorageCompactionRequest, StorageDto, StorageSettings } from '@sillage/protocol'
import { api } from './api'

const KEY = ['storage']

/** Settings › Storage, administrators only. Polls faster while something runs on the server. */
export function useStorage(enabled = true) {
  return useQuery({
    queryKey: KEY,
    queryFn: () => api.get<StorageDto>('/api/storage'),
    enabled,
    refetchInterval: (query) => {
      const data = query.state.data
      return data && (data.measure.state === 'measuring' || data.reclaiming || data.move.running) ? 2000 : 15_000
    },
  })
}

export function useUpdateStorageSettings() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (patch: Partial<StorageSettings>) => api.patch<StorageSettings>('/api/storage/settings', patch),
    onSuccess: () => client.invalidateQueries({ queryKey: KEY }),
  })
}

/** Starts a server-side task; the page follows it through the status. */
export function useStorageTask(task: 'measure' | 'lighten' | 'reclaim') {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.post(`/api/storage/${task}`),
    onSuccess: () => client.invalidateQueries({ queryKey: KEY }),
  })
}

export function useScheduleCompaction() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (request: StorageCompactionRequest) => api.post('/api/storage/compaction', request),
    onSuccess: () => client.invalidateQueries({ queryKey: KEY }),
  })
}

export function useCancelCompaction() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.delete('/api/storage/compaction'),
    onSuccess: () => client.invalidateQueries({ queryKey: KEY }),
  })
}
