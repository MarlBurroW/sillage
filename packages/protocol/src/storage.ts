import { z } from 'zod'
import type { AgentKind } from './events.js'

/**
 * Settings › Storage: what Sillage keeps on disk, how to lighten it and how to give the space
 * back. Administrators only: the database is the whole instance's.
 */

/** Delays offered for rules: days after archiving; 0 = as soon as archived. */
export const STORAGE_RETENTION_DAYS = [0, 30, 90] as const
export const STORAGE_DELETE_DAYS = [90, 180, 365] as const

export const storageSettingsSchema = z.object({
  /** Lighten archived sessions this many days after archiving; null = never. */
  retentionDays: z.number().int().min(0).max(3650).nullable(),
  /** Delete archived sessions this many days after archiving; null = never. */
  deleteArchivedDays: z.number().int().min(1).max(3650).nullable(),
  /** Warn administrators when the database file grows past this size; null = never. */
  alertDatabaseBytes: z.number().int().positive().nullable(),
  /** Warn administrators when the data disk falls below its margin. */
  alertDisk: z.boolean(),
})
export type StorageSettings = z.infer<typeof storageSettingsSchema>

export const DEFAULT_STORAGE_SETTINGS: StorageSettings = {
  retentionDays: null,
  deleteArchivedDays: null,
  alertDatabaseBytes: null,
  alertDisk: true,
}

/** `PRAGMA auto_vacuum`: only incremental gives space back without a full copy. */
export type StorageVacuumMode = 'none' | 'full' | 'incremental'

export interface StorageHeavyDto {
  id: string
  title: string
  agent: AgentKind
  projectId: string | null
  projectName: string | null
  bytes: number
  /** Share of the journal still made of inline images, from the last measurement; null when unmeasured. */
  imageShare: number | null
  updatedAt: number
  archived: boolean
}

/** One rule's effect if applied now. */
export interface StorageEstimateDto {
  days: number
  sessions: number
  /** Null until a measurement says how much of these journals retention would remove. */
  bytes: number | null
}

export interface StorageMeasureDto {
  state: 'idle' | 'measuring' | 'ready' | 'failed'
  measuredAt: number | null
  /** Journal content by kind, in bytes as stored. */
  parts: { images: number; raw: number; tools: number; events: number } | null
  /** Image files referenced from journals. */
  mediaBytes: number | null
  error: string | null
}

/** Copy of the database into incremental mode, done at the next daemon start. */
export interface StorageCompactionDto {
  state: 'none' | 'scheduled' | 'running' | 'done' | 'failed'
  workDir: string | null
  when: 'idle' | 'now' | null
  requestedAt: number | null
  /** Last finished conversion: sizes before and after, or why it failed. */
  result: { at: number; before: number; after: number } | null
  error: string | null
}

/** Where the compacted copy can be written. */
export interface StoragePlaceDto {
  path: string
  /** Same filesystem as the database: the copy replaces it with a rename. */
  sameDisk: boolean
  /** Memory-backed (tmpfs): lost if the machine stops during the copy-back. */
  volatile: boolean
  free: number
}

export interface StorageDto {
  database: {
    fileBytes: number
    /** Pages SQLite keeps free inside its file. */
    freeBytes: number
    mode: StorageVacuumMode
    /** File size once compacted: the copy a conversion writes. */
    compactedBytes: number
  }
  disk: { mount: string; free: number; total: number; margin: number } | null
  measure: StorageMeasureDto
  /** Bytes journaled per month of conversation creation, oldest first. */
  growth: { month: string; bytes: number }[]
  heaviest: StorageHeavyDto[]
  /** Images still inline in journals, moved out in the background. */
  move: { pendingConversations: number; pendingBytes: number; running: boolean; paused: boolean; floor: number }
  settings: StorageSettings
  retention: StorageEstimateDto[]
  deletion: StorageEstimateDto[]
  archivedBytes: number
  compaction: StorageCompactionDto
  places: StoragePlaceDto[]
  /** Reclaiming free pages runs now (incremental mode). */
  reclaiming: boolean
  /** The daemon can restart itself (systemd, launchd, container); Desktop compacts at its next launch. */
  canRestart: boolean
}

export const storageCompactionRequestSchema = z.object({
  workDir: z.string().min(1).max(4096),
  when: z.enum(['idle', 'now']),
})
export type StorageCompactionRequest = z.infer<typeof storageCompactionRequestSchema>
