import { accessSync, constants, existsSync, readFileSync, statSync, statfsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { desc, eq, sql } from 'drizzle-orm'
import { conversations, projects, users, type Db, type SqliteHandle } from '@sillage/db'
import { STORAGE_DELETE_DAYS, STORAGE_RETENTION_DAYS, type NotificationSource, type StorageCompactionRequest, type StorageDto, type StoragePlaceDto, type StorageSettings } from '@sillage/protocol'
import type { JournalMediaMaintenance } from '../events/journal-media-maintenance.js'
import { moveFreeFloor } from '../events/journal-media-maintenance.js'
import { workingSessions } from '../conversations/working.js'
import type { Notifications } from '../notifications/dispatcher.js'
import { diskMargin, mountPoint } from '../resources/readings.js'
import { restartService } from '../restart.js'
import { settlesWithin, STOP_WAIT_MS } from '../lifecycle/registry.js'
import { subsystemLogger, type Logger } from '../logging/logger.js'
import { cancelCompaction, compactionState, freeBytes, isVolatile, pageStats, pendingCompaction, requestCompaction, sameDisk, vacuumMode } from './compaction.js'
import { StorageMeasure } from './measure.js'
import { deleteArchived, estimates, lightenArchived } from './retention.js'
import { readJson, readStorageSettings, writeJson, writeStorageSettings } from './settings.js'

type Sqlite = SqliteHandle

/** Pages returned to the disk per step: short write locks between which sessions keep writing. */
const RECLAIM_PAGES = 2048
/** One alert of each kind a day at most: the condition usually lasts. */
const ALERT_EVERY_MS = 24 * 60 * 60 * 1000
const IDLE_CHECK_MS = 30_000
/** After startup, before journals still holding images are moved: the move never competes with reconnecting tabs. */
const MOVE_AFTER_START_MS = 60_000

export interface StorageServiceDeps {
  db: Db
  sqlite: Sqlite
  databasePath: string
  dataDir: string
  mediaDir: string
  media: JournalMediaMaintenance
  notifications: Notifications
  /** The interface's own deletion: files, checkpoints, search index, mailbox. */
  deleteConversation: (id: string) => Promise<void>
  /** False on Desktop: the app restarts the server, so a conversion waits for the next launch. */
  canRestart: boolean
  /** The process logger's `storage` child otherwise. */
  logger?: Logger
}

export class StorageService {
  readonly measure: StorageMeasure
  private reclaiming = false
  private moving: Promise<void> | null = null
  private idleTimer: NodeJS.Timeout | null = null
  private moveTimer: NodeJS.Timeout | null = null
  /** Aborted by `stop`: the image move, the space given back and the nightly pass end between two steps. */
  private readonly stopping = new AbortController()
  /** What runs in the background, for `stop` to wait for before the database closes. */
  private readonly running = new Set<Promise<unknown>>()
  private readonly log: Logger

  constructor(private readonly deps: StorageServiceDeps) {
    this.measure = new StorageMeasure(deps.db, deps.databasePath, deps.mediaDir)
    this.log = deps.logger ?? subsystemLogger('storage')
  }

  start(): void {
    // A conversion planned for a calm moment survives restarts: keep watching for one.
    if (pendingCompaction(this.deps.dataDir)?.when === 'idle') this.watchIdle()
    // Journals written before images moved out still carry them: move them in the background.
    this.moveTimer = setTimeout(() => {
      this.moveTimer = null
      this.moveImages().catch((err: unknown) => this.log.warn({ err }, 'journal image move failed'))
    }, MOVE_AFTER_START_MS)
    this.moveTimer.unref()
  }

  /**
   * Stops watching for a calm moment and the image move planned at start, and ends the background
   * work in progress (image move, space given back, nightly pass) after its current step, waiting
   * for it a moment at most (`STOP_WAIT_MS`): it writes to the database that closes next.
   */
  async stop(): Promise<void> {
    this.stopWatchingIdle()
    if (this.moveTimer) clearTimeout(this.moveTimer)
    this.moveTimer = null
    this.stopping.abort()
    if (this.running.size === 0) return
    if (!await settlesWithin(Promise.allSettled([...this.running]), STOP_WAIT_MS)) {
      this.log.warn('storage work still running at shutdown, not waited for')
    }
  }

  private stopWatchingIdle(): void {
    if (this.idleTimer) clearInterval(this.idleTimer)
    this.idleTimer = null
  }

  /** `work`, tracked until it settles so that `stop` can wait for it. */
  private track<T>(work: Promise<T>): Promise<T> {
    this.running.add(work)
    void work.finally(() => this.running.delete(work)).catch(() => undefined)
    return work
  }

  status(): StorageDto {
    const { db, sqlite, databasePath, dataDir } = this.deps
    const stats = pageStats(sqlite)
    const fileBytes = statSync(databasePath).size + walSize(databasePath)
    const measure = this.measure.stored()
    const settings = readStorageSettings(db)
    const heavy = db.select({
      id: conversations.id, title: conversations.title, agent: conversations.agent, projectId: conversations.projectId,
      projectName: projects.name, bytes: conversations.journalBytes, updatedAt: conversations.updatedAt, archivedAt: conversations.archivedAt,
    }).from(conversations).leftJoin(projects, eq(projects.id, conversations.projectId))
      .orderBy(desc(conversations.journalBytes)).limit(10).all()
    const growth = db.all<{ month: string; bytes: number }>(sql`select strftime('%Y-%m', created_at / 1000, 'unixepoch') as month,
      sum(journal_bytes) as bytes from ${conversations} group by month order by month`).slice(-12)
    const pending = db.get<{ count: number; bytes: number }>(sql`select count(*) as count, coalesce(sum(journal_bytes), 0) as bytes
      from ${conversations} where journal_media_moved = 0`)
    const archived = db.get<{ bytes: number }>(sql`select coalesce(sum(journal_bytes), 0) as bytes from ${conversations} where archived_at is not null`)
    const disk = freeBytes(dataDir)
    const total = (() => { try { const fs = statfsSync(dataDir); return fs.blocks * fs.bsize } catch { return 0 } })()
    return {
      database: { fileBytes, freeBytes: stats.free * stats.pageSize, mode: vacuumMode(sqlite), compactedBytes: (stats.pages - stats.free) * stats.pageSize },
      disk: total ? { mount: mountOf(dataDir), free: disk, total, margin: diskMargin(total) } : null,
      measure: this.measure.dto(),
      growth,
      heaviest: heavy.map((row) => ({
        id: row.id, title: row.title, agent: row.agent, projectId: row.projectId, projectName: row.projectName,
        bytes: row.bytes, updatedAt: row.updatedAt, archived: row.archivedAt !== null,
        imageShare: measure?.conversations[row.id] && row.bytes ? Math.min(1, measure.conversations[row.id]![0] / row.bytes) : measure ? 0 : null,
      })),
      move: { pendingConversations: pending?.count ?? 0, pendingBytes: pending?.bytes ?? 0, running: this.moving !== null, paused: !this.moving && (pending?.count ?? 0) > 0 && disk < moveFreeFloor(total), floor: moveFreeFloor(total) },
      settings,
      retention: estimates(db, STORAGE_RETENTION_DAYS, measure?.conversations ?? null, 'lighten'),
      deletion: estimates(db, STORAGE_DELETE_DAYS, null, 'delete'),
      archivedBytes: archived?.bytes ?? 0,
      compaction: compactionState(dataDir),
      places: this.places(),
      reclaiming: this.reclaiming,
      canRestart: this.deps.canRestart,
    }
  }

  updateSettings(patch: Partial<StorageSettings>): StorageSettings {
    return writeStorageSettings(this.deps.db, patch)
  }

  /** Folders offered for the conversion copy: beside the database, the system's temporary folders, memory. */
  places(extra?: string): StoragePlaceDto[] {
    const home = dirname(this.deps.databasePath)
    const candidates = [home, '/var/tmp', tmpdir(), '/dev/shm', ...(extra ? [extra] : [])]
    const seen = new Set<string>()
    return candidates.flatMap((path) => {
      const absolute = resolve(path)
      if (seen.has(absolute) || !writableDirectory(absolute)) return []
      seen.add(absolute)
      return [{ path: absolute, sameDisk: sameDisk(absolute, home), volatile: isVolatile(absolute), free: freeBytes(absolute) }]
    })
  }

  /** Plans the conversion; `now` restarts at once when the daemon can, `idle` at the next calm moment. */
  scheduleCompaction(request: StorageCompactionRequest): void {
    const place = this.places(request.workDir).find((entry) => entry.path === resolve(request.workDir))
    if (!place) throw new Error('This folder cannot be written.')
    requestCompaction(this.deps.dataDir, { ...request, workDir: place.path })
    if (!this.deps.canRestart) return
    if (request.when === 'now') restartService()
    else this.watchIdle()
  }

  cancelCompaction(): void {
    cancelCompaction(this.deps.dataDir)
    this.stopWatchingIdle()
  }

  /** Gives free pages back to the disk, a few megabytes per step. Incremental mode only. */
  reclaim(): Promise<number> {
    const { sqlite } = this.deps
    if (this.reclaiming || this.stopping.signal.aborted || vacuumMode(sqlite) !== 'incremental') return Promise.resolve(0)
    this.reclaiming = true
    return this.track((async () => {
      const before = pageStats(sqlite).pages
      try {
        // A stopping daemon keeps what it gave back; the next pass gives the rest.
        while (pageStats(sqlite).free > 0 && !this.stopping.signal.aborted) {
          sqlite.pragma(`incremental_vacuum(${RECLAIM_PAGES})`)
          await delay(20)
        }
      } finally {
        this.reclaiming = false
      }
      return (before - pageStats(sqlite).pages) * pageStats(sqlite).pageSize
    })())
  }

  /** Moves inline images in the background; one run at a time, ended between two batches by `stop`. */
  moveImages(): Promise<void> {
    if (this.moving) return Promise.resolve()
    if (this.stopping.signal.aborted) return Promise.resolve()
    const moving = this.track(this.deps.media.moveAll(this.stopping.signal).then(() => undefined))
      .finally(() => { this.moving = null })
    this.moving = moving
    return moving
  }

  async lightenNow(): Promise<{ sessions: number; bytes: number }> {
    const { retentionDays } = readStorageSettings(this.deps.db)
    if (retentionDays === null) return { sessions: 0, bytes: 0 }
    const result = await lightenArchived(this.deps.db, retentionDays)
    this.reclaim().catch((error: unknown) => this.log.warn({ err: error }, 'storage reclaim failed'))
    return result
  }

  /** Nightly pass, with archiving: images, rules, orphans, space back, alerts. A stop ends it between two of them. */
  async nightly(): Promise<void> {
    const { db, media } = this.deps
    const settings = readStorageSettings(db)
    const stopped = () => this.stopping.signal.aborted
    await this.moveImages()
    if (stopped()) return
    if (settings.retentionDays !== null) {
      const lightened = await lightenArchived(db, settings.retentionDays)
      if (lightened.sessions) this.log.info(lightened, 'archived sessions lightened')
    }
    if (stopped()) return
    if (settings.deleteArchivedDays !== null) {
      const deleted = await deleteArchived(db, settings.deleteArchivedDays, this.deps.deleteConversation)
      if (deleted.sessions) this.log.info(deleted, 'archived sessions deleted')
    }
    if (stopped()) return
    const removed = await media.collect()
    if (removed) this.log.info({ removed }, 'unreferenced journal images removed')
    if (stopped()) return
    await this.reclaim()
    if (stopped()) return
    await this.alert(settings)
  }

  private async alert(settings: StorageSettings): Promise<void> {
    const { db, databasePath, notifications } = this.deps
    const last = (readJson(db, 'storageAlertedAt') ?? {}) as Partial<Record<'database' | 'disk', number>>
    const due = (reason: 'database' | 'disk') => Date.now() - (last[reason] ?? 0) > ALERT_EVERY_MS
    const fire: { reason: 'database' | 'disk'; bytes: number }[] = []
    const size = statSync(databasePath).size
    const databaseLarge = settings.alertDatabaseBytes !== null && size > settings.alertDatabaseBytes
    if (databaseLarge && due('database')) fire.push({ reason: 'database', bytes: size })
    const disk = this.status().disk
    const diskFull = Boolean(settings.alertDisk && disk && disk.free < disk.margin)
    if (diskFull && disk && due('disk')) fire.push({ reason: 'disk', bytes: disk.free })
    // A condition that cleared (or whose alert was turned off) settles its notification. An
    // unreadable disk proves nothing, so it leaves the disk one as it is.
    if (!databaseLarge) notifications.resolve(storageSource('database'))
    if (!diskFull && (disk || !settings.alertDisk)) notifications.resolve(storageSource('disk'))
    if (!fire.length) return
    const admins = db.select({ id: users.id }).from(users).where(eq(users.isAdmin, true)).all()
    for (const { reason, bytes } of fire) {
      last[reason] = Date.now()
      for (const admin of admins) {
        await notifications.dispatch(admin.id, {
          kind: 'storage',
          source: storageSource(reason),
          push: { kind: 'storage', title: reason === 'database' ? 'Sillage database is large' : 'Disk almost full', body: 'Review Settings › Storage in Sillage.', url: '/settings/stockage', tag: 'storage-' + reason },
          toast: { kind: 'storage', reason, bytes },
        }).catch(() => undefined)
      }
    }
    writeJson(db, 'storageAlertedAt', last)
  }

  /** Restarts for a planned conversion once no session works (same rule as release activation). */
  private watchIdle(): void {
    if (this.idleTimer || !this.deps.canRestart) return
    let calmSince: number | null = null
    this.idleTimer = setInterval(() => {
      if (!pendingCompaction(this.deps.dataDir)) return this.stopWatchingIdle()
      if (workingSessions(this.deps.db) > 0) { calmSince = null; return }
      calmSince ??= Date.now()
      if (Date.now() - calmSince >= IDLE_CHECK_MS) { this.stopWatchingIdle(); restartService() }
    }, 5_000)
    this.idleTimer.unref()
  }
}

function walSize(database: string): number {
  try { return statSync(`${database}-wal`).size } catch { return 0 }
}

function writableDirectory(path: string): boolean {
  try { return existsSync(path) && statSync(path).isDirectory() && (accessSync(path, constants.W_OK), true) } catch { return false }
}

function mountOf(path: string): string {
  if (process.platform !== 'linux') return path
  try { return mountPoint(readFileSync('/proc/mounts', 'utf8'), path) } catch { return path }
}

/** One history source per storage condition, so each one resolves on its own. */
function storageSource(reason: 'database' | 'disk'): NotificationSource {
  return { type: 'system', id: `storage-${reason}` }
}
