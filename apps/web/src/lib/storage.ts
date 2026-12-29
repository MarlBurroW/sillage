import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { StorageCompactionRequest, StorageDto, StoragePlaceDto, StorageSettings } from '@sillage/protocol'
import { useState } from 'react'
import { api } from './api'
import { formatBytes } from './format'
import type { MessageKey, useTranslate } from './i18n'

type Translate = ReturnType<typeof useTranslate>

/** What the database is made of, in the order it is drawn. */
export const STORAGE_PARTS: { key: keyof NonNullable<StorageDto['measure']['parts']>; label: MessageKey; hint: MessageKey }[] = [
  { key: 'images', label: 'storage.part.images', hint: 'storage.part.images.hint' },
  { key: 'raw', label: 'storage.part.raw', hint: 'storage.part.raw.hint' },
  { key: 'tools', label: 'storage.part.tools', hint: 'storage.part.tools.hint' },
  { key: 'events', label: 'storage.part.events', hint: 'storage.part.events.hint' },
]

/** Alert sizes offered, in the binary gigabytes formatBytes prints. */
export const ALERT_SIZES = [20, 50, 100, 200].map((size) => size * 1024 ** 3)

export const delayOption = (t: Translate, days: number | null): string =>
  days === null ? t('storage.never') : days === 0 ? t('storage.atArchive') : days >= 365 ? t('storage.afterYear') : t('storage.afterDays', { count: days })

/** What a delay would take away now, null when nothing is that old. */
export function gainOf(t: Translate, list: StorageDto['retention'], days: number | null): string | null {
  const entry = days === null ? undefined : list.find((item) => item.days === days)
  if (!entry || !entry.sessions) return null
  return entry.bytes === null ? t('storage.sessions', { count: entry.sessions }) : `≈ ${formatBytes(entry.bytes)}`
}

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

/** Where the copy of a compaction is written and when: the best place that has the room, until another is chosen. */
export function useCompactionPlan(data: StorageDto, onDone: () => void) {
  const schedule = useScheduleCompaction()
  const needed = data.database.compactedBytes * 1.02
  const fits = (place: StoragePlaceDto) => place.free >= needed
  const [path, setPath] = useState<string | null>(null)
  const [when, setWhen] = useState<'idle' | 'now'>('idle')
  const [accepted, accept] = useState(false)
  const chosen = data.places.find((place) => place.path === path) ?? data.places.find((place) => fits(place) && !place.volatile) ?? data.places.find(fits) ?? null
  const ready = !!chosen && fits(chosen) && (!chosen.volatile || accepted)
  return {
    schedule, fits, chosen, when, setWhen, accepted, accept, ready,
    choose: (next: string) => { setPath(next); accept(false) },
    start: () => { if (chosen) schedule.mutate({ workDir: chosen.path, when: data.canRestart ? when : 'idle' }, { onSuccess: onDone }) },
  }
}
