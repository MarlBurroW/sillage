import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { totalmem } from 'node:os'
import { join } from 'node:path'
import { getHeapStatistics } from 'node:v8'
import { eq } from 'drizzle-orm'
import { users, type Db } from '@sillage/db'
import type { NotificationSource, ServerHeapDto, UpdateChannel } from '@sillage/protocol'
import { readEnv } from '../config.js'
import type { Notifications } from '../notifications/dispatcher.js'
import { readJson, writeJson } from '../storage/settings.js'
import { containerSetup } from '../update/channel.js'

/**
 * The server's own JavaScript memory: its limit, and whether the last process died of it. V8
 * aborts when the heap is full, so no handler runs; Node can still write a diagnostic report on
 * the way down, which the next start reads.
 */

const MB = 1024 ** 2
const REPORT = 'fatal.json'
const KEY = 'heapExhausted'
const SOURCE: NotificationSource = { type: 'system', id: 'server-memory' }
/** A server that keeps running out restarts every minute or so: one alert a day is enough. */
const ALERT_EVERY_MS = 24 * 60 * 60 * 1000
/** Past this without another, it no longer says anything about the limit. */
const FORGET_AFTER_MS = 7 * 24 * 60 * 60 * 1000

interface HeapExhausted {
  at: number
  limitMb: number
  /** Times it happened under this limit. */
  count: number
  alertedAt: number | null
}

/** The old-space limit on this command line, or null when Node chose one for the machine. */
export function heapFlagMb(args: readonly string[]): number | null {
  // V8 keeps the last one, and accepts underscores.
  const found = args.map((arg) => /^--max[-_]old[-_]space[-_]size=(\d+)$/.exec(arg)?.[1]).filter(Boolean).at(-1)
  return found ? Number(found) : null
}

/**
 * Asks Node for a report if this process dies of a fatal error. In a private folder, read then
 * deleted at the next start: Node 24 writes the environment into it even when told not to.
 */
export function watchHeap(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!process.report) return
  process.report.directory = dir
  process.report.filename = REPORT
  process.report.compact = true
  // Missing from Node's types. Without the first, the dying process resolves the host name of every open connection.
  Object.assign(process.report, { excludeNetwork: true, excludeEnv: true })
  process.report.reportOnFatalError = true
}

/** What the previous process left if it ran out of memory. The report is gone afterwards, whatever it said. */
export function takeHeapReport(dir: string): { at: number; limitMb: number } | null {
  const file = join(dir, REPORT)
  try {
    const report = JSON.parse(readFileSync(file, 'utf8')) as {
      header?: { trigger?: string; dumpEventTimeStamp?: string; commandLine?: string[] }
      javascriptHeap?: { memoryLimit?: number }
    }
    if (report.header?.trigger !== 'OOMError') return null
    const limitMb = heapFlagMb(report.header.commandLine ?? []) ?? Math.round((report.javascriptHeap?.memoryLimit ?? 0) / MB)
    return { at: Number(report.header.dumpEventTimeStamp) || Date.now(), limitMb }
  } catch {
    // Absent, the usual case, or cut short by the crash itself.
    return null
  } finally {
    rmSync(file, { force: true })
  }
}

export interface HeapProcess {
  channel: UpdateChannel
  execArgv: readonly string[]
  env: NodeJS.ProcessEnv
  platform: NodeJS.Platform
  totalMemory: number
}

const thisProcess = (channel: UpdateChannel): HeapProcess =>
  ({ channel, execArgv: process.execArgv, env: process.env, platform: process.platform, totalMemory: totalmem() })

/** How this installation raises the limit; null where Sillage sets none (Desktop, plain `node`). */
export function heapRaise({ channel, execArgv, env, platform, totalMemory }: HeapProcess): ServerHeapDto['raise'] {
  const limitMb = heapFlagMb(execArgv)
  if (limitMb === null) return null
  const toMb = Math.min(Math.max(1024, limitMb * 2), Math.floor((totalMemory / MB) * 0.75))
  // The machine itself is the limit.
  if (toMb <= limitMb) return null
  const container = containerSetup(channel, env)
  if (container) return { how: container, toMb }
  // `SILLAGE_HEAP_MB`, set by the service templates and the image, is the one thing to change to
  // raise the limit. Units written before the variable existed carry the number in their command:
  // only the installer rewrites it.
  if (channel === 'installer') return { how: platform === 'linux' && readEnv(env).env.heapMb === limitMb ? 'systemd' : 'installer', toMb }
  return { how: 'command', toMb }
}

export class ServerHeap {
  constructor(private readonly db: Db, private readonly channel: UpdateChannel) {}

  private get limitMb(): number {
    return heapFlagMb(process.execArgv) ?? Math.round(getHeapStatistics().heap_size_limit / MB)
  }

  private stored(): HeapExhausted | null {
    return (readJson(this.db, KEY) ?? null) as HeapExhausted | null
  }

  /** `raise` and the past failure concern whoever can change the service: administrators. */
  dto(isAdmin: boolean): ServerHeapDto {
    const last = isAdmin ? this.stored() : null
    return {
      used: process.memoryUsage().heapUsed,
      limit: this.limitMb * MB,
      exhausted: last ? { at: last.at, count: last.count } : null,
      raise: isAdmin ? heapRaise(thisProcess(this.channel)) : null,
    }
  }

  /** At startup: remembers a process that ran out of memory and tells administrators, or settles an earlier one. */
  async started(report: { at: number; limitMb: number } | null, notifications: Pick<Notifications, 'dispatch' | 'resolve'>, now = Date.now()): Promise<void> {
    const last = this.stored()
    if (!report) {
      if (last && (this.limitMb > last.limitMb || now - last.at > FORGET_AFTER_MS)) {
        writeJson(this.db, KEY, null)
        notifications.resolve(SOURCE)
      }
      return
    }
    const same = last?.limitMb === report.limitMb ? last : null
    const alert = !same?.alertedAt || now - same.alertedAt > ALERT_EVERY_MS
    const next: HeapExhausted = { ...report, count: (same?.count ?? 0) + 1, alertedAt: alert ? now : same.alertedAt }
    // Before sending: the next crash may come first.
    writeJson(this.db, KEY, next)
    if (!alert) return
    const admins = this.db.select({ id: users.id }).from(users).where(eq(users.isAdmin, true)).all()
    for (const admin of admins) {
      await notifications.dispatch(admin.id, {
        kind: 'serverMemory',
        source: SOURCE,
        push: {
          kind: 'serverMemory',
          title: 'Sillage ran out of memory',
          body: `The server reached its ${report.limitMb} MB limit and restarted. Resources shows how to raise it.`,
          url: '/resources',
          tag: 'server-memory',
          limitMb: report.limitMb,
        },
        toast: { kind: 'serverMemory', limitMb: report.limitMb },
      })
    }
  }
}
