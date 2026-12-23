import { Cron } from 'croner'
import { z } from 'zod'
import { agentToolSettingsSchema, type AgentToolSettings } from './agent-tools.js'
import type { VoiceSettings } from './voice.js'

/**
 * Five-field cron expression, validated by the library that will execute it.
 *
 * Croner rather than a regex: `31 2 * * *` and `0 0 30 2 *` look similar, but the second never
 * occurs. Only something capable of calculating the next occurrence can distinguish them.
 */
export const cronScheduleSchema = z.string().refine(
  (value) => {
    try {
      return new Cron(value, { paused: true }).nextRun() !== null
    } catch {
      return false
    }
  },
  { message: 'Invalid cron expression.' },
)

/**
 * Instance-wide settings.
 *
 * Readable by any signed-in account, writable only by administrators: nothing here is
 * sensitive, and the UI needs these values to tell users when their threads will be archived.
 */
export interface AppSettingsDto {
  autoArchiveDays: number
  autoArchiveSchedule: string
  /**
   * Who listens and speaks: dictation and voice mode. Written through `/api/voice/*`, which tries a
   * key before keeping it; names stored secrets, never their values.
   */
  voice: VoiceSettings
  /**
   * Simultaneously live CLI runners across all accounts.
   *
   * Limits machine memory, not open conversation count: beyond this, the server stops the
   * oldest idle runner, which resumes on the next message.
   */
  maxConcurrentSessions: number
  /**
   * Memory one CLI or terminal may hold with everything it starts, and all of them together, in
   * GB. Null follows the machine (`sessionMemoryDefaults`).
   */
  sessionMemoryGb: number | null
  totalMemoryGb: number | null
  /**
   * Instance public root used in Sillage-generated links: webhooks, API responses, scheduled
   * tasks. Empty derives it from each request's `Host` header.
   */
  publicUrl: string
  /**
   * Instance defaults for the optional agent tool families (`agent-tools.ts`). Only explicit
   * choices are stored; projects can override each family.
   */
  agentTools: AgentToolSettings
  /**
   * Domain dev-server previews are served under, as `pv-<id>.<domain>`. Empty disables previews on
   * Server; a wildcard DNS entry and reverse proxy must send those hosts to the preview listener.
   */
  previewDomain: string
  /**
   * Files anywhere on the machine open from thread links and as free explorer folders. Off, only
   * project folders and conversation outputs folders do. Not a security boundary: every agent runs
   * as the same system user.
   */
  outsideFiles: boolean
  /** What the two memory limits are when unset. Null where sessions cannot have limits of their own (no user systemd): the settings are then not offered. Read only. */
  sessionMemoryDefaults: { sessionGb: number; totalGb: number } | null
}

/** Result of a manually triggered archive pass. */
export interface ArchiveRunDto {
  archived: number
}

export const updateAppSettingsBodySchema = z.object({
  /**
   * Zero disables automatic archiving. The upper bound has no special significance; it excludes
   * meaningless values for a setting expressed in days.
   */
  autoArchiveDays: z.number().int().min(0).max(3650).optional(),
  autoArchiveSchedule: cronScheduleSchema.optional(),
  /** Empty restores per-request inference; otherwise an http(s) origin without a path. */
  publicUrl: z
    .string()
    .trim()
    .max(300)
    .refine((value) => value === '' || /^https?:\/\/[^\s/?#]+$/.test(value.replace(/\/+$/, '')), {
      message: 'Public URL must be an http(s) origin such as https://sillage.example.com.',
    })
    .transform((value) => value.replace(/\/+$/, ''))
    .optional(),
  /**
   * At least one session, otherwise nothing can start. The upper bound excludes values that
   * would exhaust the machine first: at 400–500 MB per session, a hundred runners would need 50
   * GB.
   */
  maxConcurrentSessions: z.number().int().min(1).max(100).optional(),
  /** At least what an idle CLI and its tools take; null follows the machine. */
  sessionMemoryGb: z.number().int().min(1).max(4096).nullable().optional(),
  totalMemoryGb: z.number().int().min(1).max(4096).nullable().optional(),
  /** Replaces the stored choices as a whole; omit a family to fall back to its default. */
  agentTools: agentToolSettingsSchema.optional(),
  /** Bare domain without scheme or wildcard; empty disables previews. */
  previewDomain: z
    .string()
    .trim()
    .toLowerCase()
    .max(200)
    .refine((value) => value === '' || /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(value), {
      message: 'Enter a domain such as example.com, without scheme or wildcard.',
    })
    .optional(),
  outsideFiles: z.boolean().optional(),
})

/** Transcribed dictation result. */
export interface TranscriptionDto {
  text: string
}
