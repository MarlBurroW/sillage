import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { totalmem } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import type { SessionMemoryReason } from '@sillage/protocol'
import { parseLimit, parseMemoryStat } from '../resources/readings.js'
import { detach } from '../detach.js'
import type { Logger } from '../logging/logger.js'

/**
 * A memory budget of its own for each session CLI and each terminal, with everything it starts.
 *
 * They used to share the daemon's cgroup. Past its `MemoryHigh` the kernel kills nothing: it slows
 * every process of the group, the daemon first, so one runaway test froze Sillage for everyone
 * (23 Dec 2026: 20 GB in 9 minutes, requests waiting 143 s, the unit still `active`). Here each
 * launch joins a systemd scope with a `MemoryMax`: the kernel ends the process at fault, the CLI
 * and the rest of the machine go on. All the scopes sit in one slice, whose own limit keeps room
 * for the daemon and the system.
 *
 * Linux with a user systemd only. Elsewhere (Docker, macOS, Windows), or when the trial at startup
 * fails, commands start as they always did.
 */

const GB = 1024 ** 3
const WATCH_MS = 5000
/** A scope appears some 30 ms after its launch; one not there after this never will be. */
const APPEAR_MS = 15_000
/** Held share of its own limit past which a session is announced as close to it. */
const NEAR = 0.85

export interface SessionMemoryLimits {
  /** Bytes one CLI or terminal may hold, with everything it starts. */
  session: number
  /** Bytes they may hold together. */
  total: number
}

/**
 * Without a choice of the administrator. A fifth of the machine each, but 8 GB when that is less
 * (a type check and a test run together need several), never over half of it; 65 % together. In
 * whole GB, as the settings count, except on machines where the rest would be missed.
 */
export function defaultSessionLimits(memory = totalmem()): SessionMemoryLimits {
  const whole = (bytes: number) => bytes < 4 * GB ? Math.round(bytes) : Math.floor(bytes / GB) * GB
  return { session: whole(Math.min(Math.max(memory * 0.2, 8 * GB), memory * 0.5)), total: whole(memory * 0.65) }
}

/** Chosen values in GB, null for the default. One session never gets more than all of them. */
export function sessionLimits(chosen: { sessionMemoryGb: number | null; totalMemoryGb: number | null }, memory = totalmem()): SessionMemoryLimits {
  const defaults = defaultSessionLimits(memory)
  const total = chosen.totalMemoryGb === null ? defaults.total : chosen.totalMemoryGb * GB
  return { total, session: Math.min(chosen.sessionMemoryGb === null ? defaults.session : chosen.sessionMemoryGb * GB, total) }
}

/**
 * Swap a scope may use on top. Enough for an idle CLI to be put aside whole; a runaway process
 * would otherwise fill the machine's swap before it meets its limit.
 */
const swapFor = (limit: number) => Math.max(256 * 1024 ** 2, Math.round(limit / 8))

/**
 * Joins its scope, then becomes the command: same process, same streams. It asks for the scope
 * itself rather than going through `systemd-run --scope`, which fails instead of running the
 * command when the user manager does not answer. Here the command starts either way.
 *
 * Settings come through the environment because the Claude SDK chooses the arguments. They are
 * removed before the command runs. `OOMPolicy=continue` matters: by default systemd answers the
 * end of one process by stopping the whole scope, CLI included (probed on systemd 259).
 */
const LAUNCHER = `#!/bin/sh
# Written by Sillage at startup: starts a session's command in a memory scope of its own.
set -- "$SILLAGE_SCOPE_COMMAND" "$@"
unit=$SILLAGE_SCOPE_UNIT slice=$SILLAGE_SCOPE_SLICE max=$SILLAGE_SCOPE_MAX swap=$SILLAGE_SCOPE_SWAP
unset SILLAGE_SCOPE_COMMAND SILLAGE_SCOPE_UNIT SILLAGE_SCOPE_SLICE SILLAGE_SCOPE_MAX SILLAGE_SCOPE_SWAP
if busctl --user --quiet --timeout=5 call org.freedesktop.systemd1 /org/freedesktop/systemd1 \\
  org.freedesktop.systemd1.Manager StartTransientUnit 'ssa(sv)a(sa(sv))' "$unit" fail 8 \\
  PIDs au 1 $$ Description s 'Sillage session' Slice s "$slice" \\
  MemoryMax t "$max" MemorySwapMax t "$swap" OOMPolicy s continue \\
  CollectMode s inactive-or-failed TimeoutStopUSec t 10000000 0 </dev/null >/dev/null 2>&1
then
  # The move happens just after the answer: nothing may start before it, or it would stay behind.
  n=0
  while [ $n -lt 100 ]; do
    read -r group </proc/$$/cgroup
    case $group in *"/$unit") break ;; esac
    n=$((n + 1))
    sleep 0.01
  done
fi
exec "$@"
`

export interface ScopedCommand {
  command: string
  args: string[]
  env: NodeJS.ProcessEnv
}

export interface SessionMemoryEvent {
  /** `SILLAGE_PROCESS_ORIGIN` of what runs in the scope. */
  origin: string
  unit: string
  /** `near`: close to its own limit, nothing ended yet. Otherwise why the kernel ended a process. */
  reason: SessionMemoryReason
  /** The limit concerned, in bytes; null when the machine itself ran out. */
  limit: number | null
}

interface Tracked {
  origin: string
  launchedAt: number
  seen: boolean
  kills: number
  /** Times its own limit was the one reached. */
  own: number
  nearTold: boolean
}

const run = promisify(execFile)
const hex = () => randomBytes(4).toString('hex')
const systemctl = (...args: string[]) => run('systemctl', ['--user', '--no-pager', ...args], { timeout: 5000 })
const read = (path: string) => readFile(path, 'utf8').catch(() => '')

/** `oom_kill` and `oom` of a cgroup's `memory.events`. */
export function parseMemoryEvents(contents: string): { kills: number; own: number } {
  const value = (key: string) => Number(new RegExp(`^${key} (\\d+)`, 'm').exec(contents)?.[1] ?? 0)
  return { kills: value('oom_kill'), own: value('oom') }
}

export class SessionScopes {
  /** Slice above this run's own, named after the data directory; stopping it stops everything under it. */
  private readonly instance: string
  private readonly slice: string
  private readonly launcher: string
  /** Path of the slice's cgroup once the trial succeeded; null while commands start unscoped. */
  private group: string | null = null
  private readonly tracked = new Map<string, Tracked>()
  private counted = { kills: 0, own: 0 }
  private timer: NodeJS.Timeout | null = null
  private watching = false
  private listener: ((event: SessionMemoryEvent) => void) | null = null
  private limits: SessionMemoryLimits

  constructor(private readonly options: { dataDir: string; limits: SessionMemoryLimits; logger: Logger }) {
    // Per data directory: a trial server on the same account must neither share the limit nor see
    // its sessions stopped when the other one starts. Then per run, so what a previous daemon left
    // can go on stopping while the new sessions start.
    this.instance = `sillage-${createHash('sha256').update(options.dataDir).digest('hex').slice(0, 8)}`
    this.slice = `${this.instance}-${hex()}.slice`
    this.launcher = join(options.dataDir, 'run', 'session-scope')
    this.limits = options.limits
  }

  get active(): boolean {
    return this.group !== null
  }

  /** The cgroup holding every session, and its limits. Null when sessions share the daemon's. */
  get envelope(): { group: string; limits: SessionMemoryLimits } | null {
    return this.group ? { group: this.group, limits: this.limits } : null
  }

  /** Whether a cgroup is one of this daemon's scopes, or inside one. */
  owns(cgroup: string | null): boolean {
    return this.group !== null && cgroup !== null && cgroup.startsWith(`${this.group}/`)
  }

  onEvent(listener: (event: SessionMemoryEvent) => void): void {
    this.listener = listener
  }

  /**
   * Before the first launch: ends what a daemon that died without its shutdown left behind, which
   * its own cgroup used to take with it, then tries one scope for real.
   */
  async start(): Promise<void> {
    if (process.platform !== 'linux' || this.group) return
    try {
      await mkdir(dirname(this.launcher), { recursive: true })
      await writeFile(this.launcher, LAUNCHER, { mode: 0o700 })
      await chmod(this.launcher, 0o700)
      // Matched against the units there now, so before this run's own exists.
      await systemctl('stop', '--no-block', `${this.instance}-*.slice`).catch(() => undefined)
      await run('busctl', ['--user', '--quiet', '--timeout=5', 'call', 'org.freedesktop.systemd1', '/org/freedesktop/systemd1',
        'org.freedesktop.systemd1.Manager', 'StartTransientUnit', 'ssa(sv)a(sa(sv))', this.slice, 'fail', '3',
        'Description', 's', 'Sillage sessions', 'MemoryMax', 't', String(this.limits.total), 'MemorySwapMax', 't', String(swapFor(this.limits.total)), '0'])
      const unit = this.unitName()
      const trial = this.scoped(unit, '/bin/sh', ['-c', 'read -r group </proc/self/cgroup; echo "$group"; cat "/sys/fs/cgroup${group#0::}/memory.max"'], process.env)
      const { stdout } = await run(trial.command, trial.args, { env: trial.env, timeout: 5000 })
      const [line = '', max = ''] = stdout.trim().split('\n')
      const group = /^0::(.+)$/.exec(line)?.[1]
      // Moved, and by a manager that may limit memory: some hosts do not delegate the controller.
      if (!group?.endsWith(`/${unit}`) || parseLimit(max) === null) throw new Error(`the trial ran in ${line || 'an unknown group'}, limit ${max || 'unreadable'}`)
      this.group = dirname(group)
      this.options.logger.info({ slice: this.slice, sessionMb: Math.round(this.limits.session / 1024 ** 2), totalMb: Math.round(this.limits.total / 1024 ** 2) }, 'sessions run in memory scopes of their own')
    } catch (err) {
      await systemctl('stop', '--no-block', this.slice).catch(() => undefined)
      this.options.logger.info({ reason: err instanceof Error ? err.message : String(err) }, 'sessions share the memory of the server: no usable systemd scopes')
    }
  }

  /**
   * The command to spawn instead of this one. Only for what belongs to a conversation or a project
   * (`SILLAGE_PROCESS_ORIGIN`): probes and sign-ins run nobody's commands. A command that is not
   * there keeps failing by itself, with the error that names it.
   */
  wrap(command: string, args: string[], env: NodeJS.ProcessEnv): ScopedCommand {
    const origin = env.SILLAGE_PROCESS_ORIGIN
    if (!this.group || !origin || !isAbsolute(command) || !existsSync(command)) return { command, args, env }
    const unit = this.unitName()
    this.tracked.set(unit, { origin, launchedAt: Date.now(), seen: false, kills: 0, own: 0, nearTold: false })
    this.watch()
    return this.scoped(unit, command, args, env)
  }

  /** New limits, applied to running sessions too. */
  async setLimits(limits: SessionMemoryLimits): Promise<void> {
    if (limits.session === this.limits.session && limits.total === this.limits.total) return
    this.limits = limits
    if (!this.group) return
    await this.setLimit(this.slice, limits.total)
    // One at a time: a session may end meanwhile, which must not keep the others from the change.
    for (const unit of this.tracked.keys()) {
      await this.setLimit(unit, limits.session).catch(() => undefined)
    }
  }

  /**
   * Ends what the sessions left running, once their CLIs have stopped: the unit used to do it by
   * ending its whole cgroup. systemd goes on by itself (SIGTERM, then SIGKILL after 10 s).
   */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    if (!this.group) return
    this.group = null
    await systemctl('stop', '--no-block', `${this.instance}.slice`).catch((err: unknown) => this.options.logger.warn({ err }, 'session scopes not stopped'))
  }

  private unitName(): string {
    return `${this.instance}-${hex()}.scope`
  }

  private scoped(unit: string, command: string, args: string[], env: NodeJS.ProcessEnv): ScopedCommand {
    return {
      command: this.launcher,
      args,
      env: {
        ...env,
        SILLAGE_SCOPE_COMMAND: command,
        SILLAGE_SCOPE_UNIT: unit,
        SILLAGE_SCOPE_SLICE: this.slice,
        SILLAGE_SCOPE_MAX: String(this.limits.session),
        SILLAGE_SCOPE_SWAP: String(swapFor(this.limits.session)),
      },
    }
  }

  private async setLimit(unit: string, bytes: number): Promise<void> {
    await systemctl('set-property', '--runtime', unit, `MemoryMax=${bytes}`, `MemorySwapMax=${swapFor(bytes)}`)
  }

  private watch(): void {
    if (this.timer) return
    this.timer = setInterval(() => detach(this.check(), 'session memory check'), WATCH_MS)
    this.timer.unref()
  }

  /** Reads the kernel's counters of each scope. Never throws: a scope may vanish between two reads. */
  async check(now = Date.now()): Promise<void> {
    if (!this.group || this.watching) return
    this.watching = true
    try {
      const root = `/sys/fs/cgroup${this.group}`
      // The slice counts its scopes' events with its own, and still does once they are gone;
      // `.local` is its own limit alone.
      const [all, local] = await Promise.all([read(`${root}/memory.events`), read(`${root}/memory.events.local`)])
      const slice = { kills: parseMemoryEvents(all).kills, own: parseMemoryEvents(local).own }
      const totalReached = slice.own > this.counted.own
      let unexplained = slice.kills - this.counted.kills
      this.counted = slice

      const gone: { unit: string; origin: string }[] = []
      for (const [unit, entry] of [...this.tracked]) {
        const contents = await read(`${root}/${unit}/memory.events`)
        if (!contents) {
          if (!entry.seen && now - entry.launchedAt < APPEAR_MS) continue
          this.tracked.delete(unit)
          gone.push({ unit, origin: entry.origin })
          continue
        }
        entry.seen = true
        const events = parseMemoryEvents(contents)
        const killed = events.kills - entry.kills
        const reached = events.own > entry.own
        entry.kills = events.kills
        entry.own = events.own
        if (killed > 0) {
          unexplained -= killed
          this.tellKilled(entry.origin, unit, reached ? 'session' : totalReached ? 'total' : 'machine')
          // It just made room: close again later is news again.
          entry.nearTold = false
        } else if (!entry.nearTold) {
          const { anon, shmem } = parseMemoryStat(await read(`${root}/${unit}/memory.stat`))
          if (anon + shmem < this.limits.session * NEAR) continue
          entry.nearTold = true
          this.tell({ origin: entry.origin, unit, reason: 'near', limit: this.limits.session })
        }
      }
      // The process ended was a scope's last: its counters left with it, and only the slice knows.
      // Said when a single scope left meanwhile; with several, whose it was would be a guess.
      if (unexplained > 0 && gone.length === 1) this.tellKilled(gone[0]!.origin, gone[0]!.unit, totalReached ? 'total' : 'session')
      if (this.tracked.size === 0 && this.timer) {
        clearInterval(this.timer)
        this.timer = null
      }
    } finally {
      this.watching = false
    }
  }

  private tellKilled(origin: string, unit: string, reason: 'session' | 'total' | 'machine'): void {
    this.tell({ origin, unit, reason, limit: reason === 'machine' ? null : this.limits[reason] })
  }

  private tell(event: SessionMemoryEvent): void {
    this.options.logger.warn({ unit: event.unit, reason: event.reason, limitMb: event.limit && Math.round(event.limit / 1024 ** 2) }, event.reason === 'near' ? 'a session is close to its memory limit' : 'the kernel ended a process of a session for memory')
    try {
      this.listener?.(event)
    } catch (err) {
      this.options.logger.warn({ err }, 'session memory notice failed')
    }
  }
}

/** The daemon's, set at startup. Absent in tests and one-off commands, which spawn as they are. */
let current: SessionScopes | null = null

export function useSessionScopes(scopes: SessionScopes | null): void {
  current = scopes
}

export function sessionScopes(): SessionScopes | null {
  return current
}

/** What to spawn for a session's CLI or a terminal: see `SessionScopes.wrap`. */
export function inSessionScope(command: string, args: string[], env: NodeJS.ProcessEnv | undefined): ScopedCommand {
  const given = env ?? process.env
  return current && env ? current.wrap(command, args, env) : { command, args, env: given }
}
