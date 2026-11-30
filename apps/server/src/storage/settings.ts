import { eq } from 'drizzle-orm'
import { appSettings, type Db } from '@sillage/db'
import { DEFAULT_STORAGE_SETTINGS, storageSettingsSchema, type StorageSettings } from '@sillage/protocol'

/**
 * Storage rules, stored as instance settings beside archiving: one set for the whole database,
 * decided by administrators (scope rule: global = admin).
 */
const KEY = 'storage'

export function readStorageSettings(db: Db): StorageSettings {
  const value = readJson(db, KEY)
  // An unreadable or older value falls back field by field rather than resetting every rule.
  const parsed = storageSettingsSchema.partial().safeParse(value)
  return { ...DEFAULT_STORAGE_SETTINGS, ...(parsed.success ? parsed.data : {}) }
}

export function writeStorageSettings(db: Db, patch: Partial<StorageSettings>): StorageSettings {
  const next = storageSettingsSchema.parse({ ...readStorageSettings(db), ...patch })
  writeJson(db, KEY, next)
  return next
}

export function readJson(db: Db, key: string): unknown {
  const row = db.select().from(appSettings).where(eq(appSettings.key, key)).get()
  if (!row) return undefined
  try { return JSON.parse(row.value) } catch { return undefined }
}

export function writeJson(db: Db, key: string, value: unknown): void {
  const now = Date.now()
  const serialized = JSON.stringify(value)
  db.insert(appSettings).values({ key, value: serialized, updatedAt: now })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: serialized, updatedAt: now } }).run()
}
