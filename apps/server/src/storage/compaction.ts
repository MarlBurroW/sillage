import { closeSync, copyFileSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { SqliteHandle } from '@sillage/db'
import type { StorageCompactionDto, StorageCompactionRequest, StorageVacuumMode } from '@sillage/protocol'

/**
 * Converting an existing database to `auto_vacuum = incremental`. SQLite only applies the mode
 * through a full copy, so the copy happens at daemon start, before anything opens the database:
 * no session can write meanwhile, and nothing has to be reopened afterwards.
 *
 * The original is replaced only once the copy checks out. Written beside it, the copy takes its
 * place with a rename. Written on another disk, the original is removed to make room and the copy
 * brought back; a `swapping` status survives a crash in between so the next start finishes it.
 */

const REQUEST = 'storage-compaction.json'
const STATUS = 'storage-compaction-status.json'
/** statfs type of tmpfs: memory, gone at the next boot. */
const TMPFS_MAGIC = 0x01021994

type Sqlite = SqliteHandle
type SqliteConstructor = new (file: string, options?: { readonly?: boolean; fileMustExist?: boolean }) => Sqlite

interface StoredRequest extends StorageCompactionRequest { requestedAt: number }
interface StoredStatus {
  state: 'running' | 'swapping' | 'done' | 'failed'
  at: number
  target?: string
  before?: number
  after?: number
  error?: string
}

export function vacuumMode(sqlite: Pick<Sqlite, 'pragma'>): StorageVacuumMode {
  const value = Number(sqlite.pragma('auto_vacuum', { simple: true }))
  return value === 2 ? 'incremental' : value === 1 ? 'full' : 'none'
}

export function pageStats(sqlite: Pick<Sqlite, 'pragma'>): { pageSize: number; pages: number; free: number } {
  return {
    pageSize: Number(sqlite.pragma('page_size', { simple: true })),
    pages: Number(sqlite.pragma('page_count', { simple: true })),
    free: Number(sqlite.pragma('freelist_count', { simple: true })),
  }
}

export function isVolatile(path: string): boolean {
  try { return statfsSync(path).type === TMPFS_MAGIC } catch { return false }
}

export function sameDisk(a: string, b: string): boolean {
  try { return statSync(a).dev === statSync(b).dev } catch { return false }
}

export function freeBytes(path: string): number {
  try { const fs = statfsSync(path); return fs.bavail * fs.bsize } catch { return 0 }
}

export function requestCompaction(dataDir: string, request: StorageCompactionRequest): void {
  writeFileSync(join(dataDir, REQUEST), JSON.stringify({ ...request, requestedAt: Date.now() } satisfies StoredRequest), { mode: 0o600 })
}

export function cancelCompaction(dataDir: string): void {
  rmSync(join(dataDir, REQUEST), { force: true })
}

export function pendingCompaction(dataDir: string): StoredRequest | null {
  return readJson<StoredRequest>(join(dataDir, REQUEST))
}

export function compactionState(dataDir: string): StorageCompactionDto {
  const request = pendingCompaction(dataDir)
  const status = readJson<StoredStatus>(join(dataDir, STATUS))
  const result = status?.state === 'done' && status.before !== undefined && status.after !== undefined
    ? { at: status.at, before: status.before, after: status.after } : null
  return {
    state: request ? 'scheduled' : status?.state === 'failed' ? 'failed' : status?.state === 'done' ? 'done' : status ? 'running' : 'none',
    workDir: request?.workDir ?? null,
    when: request?.when ?? null,
    requestedAt: request?.requestedAt ?? null,
    result,
    error: status?.state === 'failed' ? status.error ?? null : null,
  }
}

/**
 * Runs a requested conversion, or finishes one a crash interrupted. Call at startup after taking
 * the instance lock and before opening the database. Never throws for a failed conversion: the
 * original stays in place and the status says why. Throws only when the database file is gone
 * and cannot be brought back, so the daemon does not start on an empty database.
 */
export function runPendingCompaction(database: string, dataDir: string, log: (message: string, details?: object) => void): void {
  const statusFile = join(dataDir, STATUS)
  const status = readJson<StoredStatus>(statusFile)
  if (status?.state === 'swapping' && status.target) {
    finishSwap(database, status.target, statusFile, status)
    log('storage conversion finished after an interruption')
    return
  }
  const request = pendingCompaction(dataDir)
  if (!request) return
  // Removed first: a conversion that crashes the daemon must not run again at every start.
  cancelCompaction(dataDir)
  const Database = createRequire(import.meta.url)('better-sqlite3') as SqliteConstructor
  const target = join(request.workDir, `sillage.db.compact-${Date.now()}`)
  const write = (next: StoredStatus) => writeFileSync(statusFile, JSON.stringify(next), { mode: 0o600 })
  write({ state: 'running', at: Date.now() })
  let before = 0
  try {
    const source = new Database(database, { fileMustExist: true })
    try {
      source.pragma('wal_checkpoint(TRUNCATE)')
      const stats = pageStats(source)
      before = statSync(database).size
      const needed = (stats.pages - stats.free) * stats.pageSize
      if (freeBytes(request.workDir) < needed * 1.02) throw new Error(`Not enough free space in ${request.workDir}: ${needed} bytes needed.`)
      const counts = rowCounts(source)
      log('storage conversion: copying the database', { target, bytes: needed })
      source.pragma('auto_vacuum = INCREMENTAL')
      source.prepare('VACUUM INTO ?').run(target)
      const copy = new Database(target, { readonly: true, fileMustExist: true })
      try {
        const check = String(copy.pragma('quick_check', { simple: true }))
        if (check !== 'ok') throw new Error(`The copy failed its integrity check: ${check}`)
        if (vacuumMode(copy) !== 'incremental') throw new Error('The copy is not in incremental mode.')
        const copied = rowCounts(copy)
        if (copied.conversations !== counts.conversations || copied.events !== counts.events) throw new Error('The copy does not hold the same rows.')
      } finally { copy.close() }
    } finally { source.close() }
  } catch (error) {
    rmSync(target, { force: true })
    write({ state: 'failed', at: Date.now(), error: error instanceof Error ? error.message : String(error) })
    log('storage conversion failed; the database is unchanged', { error: String(error) })
    return
  }
  const swapping: StoredStatus = { state: 'swapping', at: Date.now(), target, before }
  write(swapping)
  finishSwap(database, target, statusFile, swapping)
  log('storage conversion done', { before, after: statSync(database).size })
}

/** Puts the checked copy in place of the database, whichever disk it was written on. */
function finishSwap(database: string, target: string, statusFile: string, status: StoredStatus): void {
  if (!existsSync(target)) {
    if (existsSync(database)) {
      // The swap completed before the crash; only the status was left behind.
      writeFileSync(statusFile, JSON.stringify({ ...status, state: 'done', after: statSync(database).size }))
      return
    }
    throw new Error(`The database ${database} was replaced by a copy at ${target} that no longer exists (memory folder emptied by a restart?). Restore the latest backup before starting Sillage.`)
  }
  for (const suffix of ['-wal', '-shm']) rmSync(database + suffix, { force: true })
  if (sameDisk(target, dirname(database))) {
    renameSync(target, database)
  } else {
    // Room first: on a full disk the copy only fits once the original is gone.
    rmSync(database, { force: true })
    const incoming = `${database}.incoming`
    copyFileSync(target, incoming)
    const handle = openSync(incoming, 'r+')
    try { fsyncSync(handle) } finally { closeSync(handle) }
    renameSync(incoming, database)
    rmSync(target, { force: true })
  }
  writeFileSync(statusFile, JSON.stringify({ ...status, state: 'done', at: Date.now(), after: statSync(database).size, target: undefined }))
}

function rowCounts(sqlite: Sqlite): { conversations: number; events: number } {
  const count = (table: string) => Number((sqlite.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n)
  return { conversations: count('conversations'), events: count('events') }
}

function readJson<T>(file: string): T | null {
  try { return JSON.parse(readFileSync(file, 'utf8')) as T } catch { return null }
}
