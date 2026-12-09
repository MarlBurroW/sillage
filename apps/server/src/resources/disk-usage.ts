import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, relative } from 'node:path'
import { promisify } from 'node:util'
import type { DiskUsageDto, SillageDiskPlace } from '@sillage/protocol'

/** A measurement reads every file of the home: keep one for an hour. */
const FRESH_MS = 60 * 60 * 1000
const HOME_ENTRIES = 12

/** `du -b` lines: size, tab, path. */
export function parseDu(output: string): { path: string; bytes: number }[] {
  return output.split('\n').flatMap((line) => {
    const match = /^(\d+)\t(.+)$/.exec(line)
    return match ? [{ bytes: Number(match[1]), path: match[2]! }] : []
  })
}

/** Names the data directory's known places; the interface translates them. */
export function sillagePlace(name: string): SillageDiskPlace {
  if (/^sillage\.db(-wal|-shm)?$/.test(name)) return 'database'
  if (name === 'worktrees') return 'worktrees'
  if (name === 'app') return 'releases'
  if (name === 'attachments' || name === 'conversation-outputs' || name === 'conversation-media' || name === 'conversation-mockups') return 'attachments'
  if (name === 'agents') return 'agents'
  if (name.endsWith('-accounts')) return 'accounts'
  if (name === 'skill-library') return 'skills'
  return 'other'
}

/**
 * Lowest processor and disk priority: the measurement must not slow agents down. `-x` stays on
 * one filesystem, so mounted volumes and network shares are skipped.
 */
async function du(path: string): Promise<{ path: string; bytes: number }[]> {
  const { stdout } = await promisify(execFile)('nice', ['-n', '19', 'ionice', '-c', '3', 'du', '-x', '-b', '-d', '1', path], {
    timeout: 10 * 60 * 1000, maxBuffer: 16 * 1024 * 1024,
  }).catch((error: { stdout?: string; code?: number }) => {
    // du exits 1 when a folder is unreadable but still prints the rest.
    if (error.stdout) return { stdout: error.stdout }
    throw error
  })
  return parseDu(stdout).filter((entry) => entry.path !== path)
}

export class DiskUsage {
  private result: DiskUsageDto = { state: 'idle', measuredAt: null, home: [], sillage: [], error: null }

  constructor(private readonly dataDir: string) {}

  current(): DiskUsageDto {
    return this.result
  }

  /** Starts a measurement unless one runs or a recent one stands; `force` measures again. */
  measure(force = false): DiskUsageDto {
    if (this.result.state === 'measuring') return this.result
    if (!force && this.result.state === 'ready' && Date.now() - (this.result.measuredAt ?? 0) < FRESH_MS) return this.result
    this.result = { ...this.result, state: 'measuring', error: null }
    void this.run().then((done) => { this.result = done }, (error: unknown) => {
      this.result = { ...this.result, state: 'failed', error: error instanceof Error ? error.message : String(error) }
    })
    return this.result
  }

  private async run(): Promise<DiskUsageDto> {
    const home = homedir()
    const [homeEntries, dataEntries] = await Promise.all([du(home), du(this.dataDir)])
    // The database is a file next to the folders: du -d 1 lists folders only.
    const database = await Promise.all(['sillage.db', 'sillage.db-wal'].map((name) =>
      stat(join(this.dataDir, name)).then((info) => ({ path: join(this.dataDir, name), bytes: info.size }), () => null)))
    const sillage = [...dataEntries, ...database.filter((entry) => entry !== null)]
      .map((entry) => ({ ...entry, place: sillagePlace(basename(entry.path)) }))
    // Places of the same kind add up (accounts of every CLI, both media folders).
    const merged = new Map<string, DiskUsageDto['sillage'][number]>()
    for (const entry of sillage) {
      const key = entry.place === 'other' ? entry.path : entry.place
      const existing = merged.get(key)
      merged.set(key, existing ? { ...existing, bytes: existing.bytes + entry.bytes } : entry)
    }
    const tilde = (path: string) => (path.startsWith(home) ? `~/${relative(home, path)}` : path)
    return {
      state: 'ready',
      measuredAt: Date.now(),
      home: homeEntries.sort((a, b) => b.bytes - a.bytes).slice(0, HOME_ENTRIES).map((entry) => ({ ...entry, path: tilde(entry.path) })),
      // Below a megabyte a place is not where the disk went.
      sillage: [...merged.values()].sort((a, b) => b.bytes - a.bytes).filter((entry) => entry.bytes >= 1024 ** 2)
        .slice(0, 10).map((entry) => ({ ...entry, path: tilde(entry.path) })),
      error: null,
    }
  }
}
