import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { DiskUsageDto, ResourceConsumerDto, ResourcesDto, ServerHeapDto, SillageDiskPlace } from '@sillage/protocol'
import { api } from './api'
import { formatDateTime } from './dates'
import { formatBytes } from './format'
import { locale, type MessageKey, type useTranslate } from './i18n'

type Translate = ReturnType<typeof useTranslate>

/** One decimal below 10, where it still tells two things apart, unless told how many. */
export function percent(value: number, digits = value < 10 ? 1 : 0): string {
  return `${new Intl.NumberFormat(locale(), { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value)} %`
}
export const decimal = (value: number) => new Intl.NumberFormat(locale(), { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(value)
export const rate = (bytes: number) => `${formatBytes(Math.round(bytes))}/s`
/** A live figure in half a tile: kilobytes from the first one, where `rate` spells bytes out (« 0 octet/s »). */
export const steadyRate = (bytes: number) => bytes >= 1024 ? rate(bytes)
  : `${new Intl.NumberFormat(locale(), { style: 'unit', unit: 'kilobyte', maximumFractionDigits: 1 }).format(bytes / 1024)}/s`

/**
 * Memory in a few figures: whole megabytes, one decimal for gigabytes, kept at zero so that a live
 * figure does not change width. `even` drops it, for a limit: « 40 Go ».
 */
export function memorySize(bytes: number, even = false): string {
  const megabytes = bytes / 1024 ** 2
  const unit = megabytes < 999.5 ? 'megabyte' : 'gigabyte'
  const digits = unit === 'gigabyte' ? 1 : 0
  return new Intl.NumberFormat(locale(), { style: 'unit', unit, maximumFractionDigits: digits, minimumFractionDigits: even ? 0 : digits }).format(unit === 'gigabyte' ? megabytes / 1024 : megabytes)
}

export function uptime(t: Translate, seconds: number): string {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  return days ? t('resources.host.days', { days, hours }) : t('resources.host.hours', { hours, minutes: Math.floor((seconds % 3600) / 60) })
}

export function exhaustedText(t: Translate, { at, count }: NonNullable<ServerHeapDto['exhausted']>): string {
  const date = formatDateTime(at, { dateStyle: 'medium', timeStyle: 'short' })
  return count > 1 ? t('resources.heap.exhaustedCount', { count, date }) : t('resources.heap.exhausted', { date })
}

export type KindFilter = 'all' | 'session' | 'app' | 'other'

export const inFilter = (entry: ResourceConsumerDto, filter: KindFilter) =>
  filter === 'all' || (filter === 'session' ? entry.kind === 'session' || entry.kind === 'terminal' : filter === 'app' ? entry.kind === 'app' : entry.kind === 'other' || entry.kind === 'sillage')

/** More than 4 GB, or a fifth of the processor: it is what to look at when the machine struggles. */
export const isHeavy = (entry: Pick<ResourceConsumerDto, 'memory' | 'cpuPercent'>) => entry.memory > 4 * 1024 ** 3 || entry.cpuPercent > 20

export const KIND_LABELS: Record<ResourceConsumerDto['kind'], MessageKey> = {
  session: 'resources.kind.session', terminal: 'resources.kind.terminal', app: 'resources.kind.app',
  sillage: 'resources.kind.sillage', other: 'resources.kind.outside',
}

export const PLACE_LABELS: Record<SillageDiskPlace, MessageKey> = {
  database: 'resources.place.database', worktrees: 'resources.place.worktrees', releases: 'resources.place.releases',
  attachments: 'resources.place.attachments', agents: 'resources.place.agents', accounts: 'resources.place.accounts',
  skills: 'resources.place.skills', other: 'resources.place.other',
}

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

/** How full the memory allowed to the sessions is: amber from 70 %, red from 85. */
export function envelopeTone(envelope: ResourcesDto['envelope']): 'caution' | 'critical' | undefined {
  const share = envelope?.ceiling ? envelope.held / envelope.ceiling : 0
  return share > 0.85 ? 'critical' : share > 0.7 ? 'caution' : undefined
}

export const isDiskLow = (disk: ResourcesDto['disk']) => disk !== null && disk.free < disk.margin

/** How many of the machine's figures need a look. */
export function resourceAlerts({ disk, heap, envelope }: Pick<ResourcesDto, 'disk' | 'heap' | 'envelope'>): number {
  return Number(isDiskLow(disk)) + Number(heap.exhausted !== null && heap.exhausted !== undefined) + Number(envelopeTone(envelope) !== undefined)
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
