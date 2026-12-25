import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { spawn, type IPty } from 'node-pty'
import { MAX_TERMINALS_PER_PROJECT, type TerminalDto } from '@sillage/protocol'
import type { Config } from '../config.js'
import { commandShell, interactiveShell } from '../platform/shells.js'
import { inSessionScope } from '../platform/session-scopes.js'
import { processOrigins } from '../services/origins.js'
import { isUnder, samePath } from '../agents/paths.js'
import { answerPty } from './pty-answers.js'
import { holdPtyUntilDrained } from './pty-drain.js'
import { DEFAULT_TERMINAL_COLORS, TerminalScreen, normalScreenOf, snapshotText, type TerminalColors } from './screen.js'
import { subsystemLogger, type Logger } from '../logging/logger.js'

/** Project-attached terminals. A pty lives in a directory rather than a conversation; conversation indexing hid servers launched from archived sessions. Sessions only supply default directories (worktrees) at opening. Deliberately outside journals: shell output is large, not conversation content, and database persistence would add unused weight. Each live terminal keeps its screen in a server-side emulator (`screen.ts`), from which viewers resume. Processes intentionally do not survive daemon restarts, which would require external hosts such as tmux. Persist metadata and final screens so entries return as interrupted, readable and restartable. */

/** Persist changed screens at this interval. */
const FLUSH_INTERVAL_MS = 30 * 1000

/** How long a stop waits for the shells it ends. They take milliseconds, or 0.1 s on Windows. */
const SHELL_EXIT_TIMEOUT_MS = 2000

/**
 * Output the emulator has not parsed yet. Past the high mark the pty pauses, so a flood (`cat` of
 * a large log) waits for the parser instead of growing memory; it resumes under the low mark. The
 * emulator parses tens of megabytes a second, so only floods ever reach it. Viewers never pause a
 * shell: one that falls behind is resynchronised from a snapshot (`terminal-hub.ts`).
 */
const PARSE_HIGH_WATER = 1024 * 1024
const PARSE_LOW_WATER = 256 * 1024

/**
 * node-pty can report a process's exit before it has delivered the process's last output. The
 * final screen waits until output has been quiet this long, at most `EXIT_DRAIN_MAX_MS`. Output
 * the kernel would drop at the exit is kept by `holdPtyUntilDrained`.
 */
const EXIT_DRAIN_QUIET_MS = 50
const EXIT_DRAIN_MAX_MS = 1000

/** How long after spawning a shell's directory is the one it was opened in (see `currentCwd`). */
const SPAWN_SETTLE_MS = 1000

/** A bell notifies at most this often per terminal: shells ring on every failed completion. */
const BELL_INTERVAL_MS = 30 * 1000

const DEFAULT_COLS = 80
const DEFAULT_ROWS = 24

export interface TerminalSubscriber {
  onOutput(data: string): void
  onExit(code: number): void
  /** The pty's size changed (any viewer's request, this one's included): show that grid, or lines wrap elsewhere. */
  onResize?(cols: number, rows: number): void
  /** The screen was replaced (a relaunch): redraw from this snapshot. */
  onSnapshot?(snapshot: string, cols: number, rows: number): void
  /** A person is looking at this terminal now: a bell needs no notification. */
  isWatching?(): boolean
  /**
   * A viewer from before the server answered queries: it answers them itself, so the server stays
   * quiet while one is attached, or the program would get two answers (the extra one reaching the
   * shell as `^[[?1;2c`).
   */
  answersQueries?(): boolean
}

export interface TerminalBell {
  projectId: string
  terminal: TerminalDto
  /** Who opened it; null for runs nobody in particular started. */
  openedBy: string | null
}

interface ManagedTerminal {
  id: string
  projectId: string
  title: string
  /** Null once ended, and for entries restored after restarts because their processes are gone. */
  pty: IPty | null
  /** Live screen; null once ended, when `frozen` holds the last one. */
  screen: TerminalScreen | null
  /** Snapshot of an ended terminal's last screen. */
  frozen: string
  /** Directory it opened in: the workspace or a worktree, which relaunches and cleanups key on. */
  cwd: string
  /** Directory the shell last reported (OSC 7), where `/proc` cannot tell. */
  reportedCwd: string | null
  /** Disk screen lags behind memory. */
  dirty: boolean
  subscribers: Set<TerminalSubscriber>
  idleTimer: NodeJS.Timeout | null
  cols: number
  rows: number
  createdAt: number
  /** Process exited; retain its tab and final screen. */
  exited: boolean
  /** Process ended through daemon restart rather than `exit`. */
  interrupted: boolean
  /** Project action run by this terminal; null for shells. */
  actionId: string | null
  exitCode: number | null
  openedBy: string | null
  /** Parsed output not yet sent to viewers: one message per event-loop turn instead of one per read. */
  batch: string
  flushScheduled: boolean
  /** Output handed to the emulator and not parsed yet. */
  pending: number
  paused: boolean
  lastBellAt: number
  /** Theme colours the latest viewer reported, for colour queries. */
  colors: TerminalColors
  /** The process exited and its last output is draining: no input or resize goes to it any more. */
  ending: boolean
  lastDataAt: number
  /** When the current process started: `/proc` shows the daemon's directory until it has moved. */
  spawnedAt: number
  /** Place among the project's tabs, set by dragging; new terminals go last. */
  position: number
}

interface PersistedTerminal {
  id: string
  projectId: string
  title: string
  cwd: string
  createdAt: number
  actionId?: string | null
  openedBy?: string | null
  cols?: number
  rows?: number
  position?: number
}

/** Command to run instead of an interactive shell. */
export interface TerminalCommand {
  command: string
  title: string
  actionId: string | null
  /** Execution-specific variables overriding daemon environment and origin. */
  env?: Record<string, string>
}

/** Shell exited or never started: distinct rejections for display. */
export class TerminalError extends Error {
  constructor(
    readonly code: 'too_many_terminals' | 'terminal_not_found' | 'terminal_running' | 'terminal_is_action',
    message: string,
  ) {
    super(message)
    this.name = 'TerminalError'
  }
}

export class TerminalManager {
  private readonly terminals = new Map<string, ManagedTerminal>()
  private readonly storeDir: string
  private flushTimer: NodeJS.Timeout | null = null
  private readonly bellListener: ((bell: TerminalBell) => void) | null
  private readonly logger: Logger

  constructor(
    private readonly config: Config,
    options: {
      /** Who hears a bell from a terminal nobody is watching (the notifications); absent in tests. */
      bell?: (bell: TerminalBell) => void
      logger?: Logger
    } = {},
  ) {
    this.bellListener = options.bell ?? null
    this.logger = options.logger ?? subsystemLogger('terminals')
    this.storeDir = join(config.paths.data, 'terminals')
    mkdirSync(this.storeDir, { recursive: true })
    // Restored at once, before any route can list them: reading their files starts no shell.
    this.restore()
  }

  /** Writes changed screens to disk every half minute, so a crash loses that much at most. */
  startFlushing(): void {
    if (this.flushTimer) return
    this.flushTimer = setInterval(() => this.persistDirty(), FLUSH_INTERVAL_MS)
    this.flushTimer.unref()
  }

  private touch(terminalId: string): void {
    const managed = this.terminals.get(terminalId)
    if (!managed) return

    if (managed.idleTimer) clearTimeout(managed.idleTimer)
    managed.idleTimer = setTimeout(
      () => this.reapIfIdle(terminalId),
      this.config.limits.ptyIdleTimeoutMin * 60 * 1000,
    )
    // Idle terminals alone must not keep processes alive.
    managed.idleTimer.unref()
  }

  /** Inactivity deadlines reap only shells at prompts. Shells running dev servers or long builds are working even without user input; that work is why they were opened. Extend deadlines while child processes exist. */
  private reapIfIdle(terminalId: string): void {
    const managed = this.terminals.get(terminalId)
    if (!managed || managed.exited || !managed.pty) return

    // Action processes are commands themselves (`sh -c` often replaces the shell),
    // so no children does not imply inactivity.
    if (managed.actionId || hasChildProcess(managed.pty.pid)) {
      this.touch(terminalId)
      return
    }
    this.close(terminalId)
  }

  /** The project's terminals in tab order. */
  private of(projectId: string): ManagedTerminal[] {
    return [...this.terminals.values()]
      .filter((managed) => managed.projectId === projectId)
      .sort((a, b) => a.position - b.position || a.createdAt - b.createdAt)
  }

  list(projectId: string): TerminalDto[] {
    return this.of(projectId).map(toDto)
  }

  /** Latest terminal opened for this action, alive or not. */
  latestForAction(projectId: string, actionId: string): TerminalDto | null {
    // By opening time: the tab order is the user's, not the runs'.
    const found = this.of(projectId)
      .filter((managed) => managed.actionId === actionId)
      .sort((a, b) => a.createdAt - b.createdAt)
      .at(-1)
    return found ? toDto(found) : null
  }

  /** Puts the project's tabs in this order; terminals left out keep theirs, after the named ones. */
  reorder(projectId: string, ids: readonly string[]): TerminalDto[] {
    const current = this.of(projectId)
    const named = ids.map((id) => current.find((managed) => managed.id === id)).filter((managed) => managed !== undefined)
    const ordered = [...new Set([...named, ...current])]
    ordered.forEach((managed, index) => {
      if (managed.position === index) return
      managed.position = index
      this.persistMeta(managed)
    })
    return ordered.map(toDto)
  }

  /** Theme colours a viewer reported; colour queries are answered with the latest. */
  setColors(projectId: string, terminalId: string, colors: TerminalColors): void {
    const managed = this.terminals.get(terminalId)
    if (managed && managed.projectId === projectId) managed.colors = colors
  }

  /** One terminal, for readers that name it (agents). */
  find(projectId: string, terminalId: string): TerminalDto | null {
    const managed = this.terminals.get(terminalId)
    return managed && managed.projectId === projectId ? toDto(managed) : null
  }

  /** Process behind a live terminal, whose descendants an action's ports belong to. */
  pidOf(terminalId: string): number | null {
    const managed = this.terminals.get(terminalId)
    return managed && !managed.exited ? (managed.pty?.pid ?? null) : null
  }

  /** Live project shells for project-list activity indicators. */
  aliveCount(projectId: string): number {
    return [...this.terminals.values()].filter(
      (managed) => managed.projectId === projectId && !managed.exited,
    ).length
  }

  /** Opens shells or executes commands when `run` is supplied. Commands use `shell -lc` rather than typing into interactive shells: terminals exit with commands and expose exit codes; login shells load the same PATH as manual shells. */
  open(projectId: string, cwd: string, run?: TerminalCommand, openedBy: string | null = null): TerminalDto {
    const existing = this.of(projectId)
    if (run?.actionId) {
      // Completed runs of the same action yield their slot: repeated launches must not
      // exhaust terminal limits with stale screens.
      for (const previous of existing) {
        if (previous.actionId === run.actionId && previous.exited) this.close(previous.id)
      }
    }
    const remaining = this.of(projectId)
    if (remaining.length >= MAX_TERMINALS_PER_PROJECT) {
      throw new TerminalError(
        'too_many_terminals',
        `Maximum ${MAX_TERMINALS_PER_PROJECT} terminals per project.`,
      )
    }

    const managed: ManagedTerminal = {
      id: randomUUID(),
      projectId,
      // Number by open entries rather than counters: closing the first and reopening
      // must not produce duplicate 'shell 2' labels.
      title: run?.title ?? nextTitle(remaining),
      pty: null,
      screen: null,
      frozen: '',
      cwd,
      reportedCwd: null,
      dirty: false,
      subscribers: new Set(),
      idleTimer: null,
      cols: DEFAULT_COLS,
      rows: DEFAULT_ROWS,
      createdAt: Date.now(),
      exited: false,
      interrupted: false,
      actionId: run?.actionId ?? null,
      exitCode: null,
      openedBy,
      batch: '',
      flushScheduled: false,
      pending: 0,
      paused: false,
      lastBellAt: 0,
      colors: DEFAULT_TERMINAL_COLORS,
      position: Math.max(-1, ...existing.map((other) => other.position)) + 1,
      ending: false,
      lastDataAt: 0,
      spawnedAt: 0,
    }
    // Show commands first in gray so screens retain launch information after output scrolls away.
    this.start(managed, run, run ? `\x1b[2m$ ${run.command.replace(/\n/g, '\r\n  ')}\x1b[0m\r\n` : '')
    this.terminals.set(managed.id, managed)
    this.persistMeta(managed)
    this.touch(managed.id)
    return toDto(managed)
  }

  /** Spawns the process and its screen into an entry, new or ended. `prelude` is shown first. */
  private start(managed: ManagedTerminal, run: TerminalCommand | undefined, prelude: string): void {
    // Commands use POSIX-compatible shells; empty terminals use the user's shell
    // (see `platform/shells.ts`).
    const shell = run ? commandShell() : interactiveShell()
    const scoped = inSessionScope(shell.command, run ? [...shell.args, run.command] : shell.args, {
      ...process.env,
      ...processOrigins(this.config.paths.data).environment(managed.projectId, null),
      ...run?.env,
      TERM: 'xterm-256color',
    })
    const pty = spawn(scoped.command, scoped.args, {
      name: 'xterm-256color',
      cols: managed.cols,
      rows: managed.rows,
      cwd: managed.cwd,
      env: scoped.env,
    })
    const screen = new TerminalScreen(managed.cols, managed.rows, {
      onBell: () => this.bell(managed),
      onCwd: (path) => {
        managed.reportedCwd = path
      },
      onAnswer: (data) => this.answer(managed, pty, data),
      colors: () => managed.colors,
    })
    managed.pty = pty
    managed.screen = screen
    managed.frozen = ''
    managed.exited = false
    managed.interrupted = false
    managed.exitCode = null
    managed.reportedCwd = null
    managed.pending = 0
    managed.paused = false
    managed.ending = false
    managed.spawnedAt = Date.now()
    managed.dirty = true

    // Through the same path as output: a viewer attached before it is parsed receives it too.
    if (prelude) {
      screen.write(prelude, () => {
        managed.batch += prelude
        this.scheduleFlush(managed)
      })
    }
    // Linux would drop what the process wrote and nobody read yet when it exits (see `pty-drain.ts`).
    holdPtyUntilDrained(pty, () => managed.paused && managed.pty === pty)
    pty.onData((data) => this.received(managed, pty, screen, data))
    pty.onExit(({ exitCode }) => this.ended(managed, pty, screen, exitCode, run !== undefined))
  }

  /** Output goes through the emulator before viewers: what they receive is always already in the screen a snapshot would give, so a snapshot and the stream after it never overlap or miss. */
  private received(managed: ManagedTerminal, pty: IPty, screen: TerminalScreen, data: string): void {
    if (managed.pty !== pty) return
    managed.lastDataAt = Date.now()
    managed.pending += data.length
    if (!managed.paused && managed.pending > PARSE_HIGH_WATER) {
      managed.paused = true
      pty.pause()
    }
    screen.write(data, () => {
      managed.pending -= data.length
      if (managed.paused && managed.pending < PARSE_LOW_WATER && managed.pty === pty) {
        managed.paused = false
        pty.resume()
      }
      managed.batch += data
      managed.dirty = true
      this.scheduleFlush(managed)
    })
  }

  /** The emulator's answer to the program's query: written once, here, unless an older viewer answers. */
  private answer(managed: ManagedTerminal, pty: IPty, data: string): void {
    if (managed.pty !== pty || managed.exited || managed.ending) return
    if ([...managed.subscribers].some((subscriber) => subscriber.answersQueries?.())) return
    answerPty(pty, data)
  }

  private scheduleFlush(managed: ManagedTerminal): void {
    if (managed.flushScheduled) return
    managed.flushScheduled = true
    setImmediate(() => {
      managed.flushScheduled = false
      this.flush(managed)
    })
  }

  /** Sends parsed output to viewers. Called before any snapshot, so the snapshot starts where the stream stops. */
  private flush(managed: ManagedTerminal): void {
    if (!managed.batch) return
    const data = managed.batch
    managed.batch = ''
    for (const subscriber of managed.subscribers) subscriber.onOutput(data)
  }

  private ended(managed: ManagedTerminal, pty: IPty, screen: TerminalScreen, exitCode: number, isCommand: boolean): void {
    if (managed.pty !== pty) return
    managed.ending = true
    const exitedAt = Date.now()
    const settle = () => {
      if (managed.pty !== pty) return
      const now = Date.now()
      if (now - managed.lastDataAt < EXIT_DRAIN_QUIET_MS && now - exitedAt < EXIT_DRAIN_MAX_MS) {
        setTimeout(settle, EXIT_DRAIN_QUIET_MS)
        return
      }
      this.finishEnded(managed, pty, screen, exitCode, isCommand)
    }
    setTimeout(settle, EXIT_DRAIN_QUIET_MS)
  }

  private finishEnded(managed: ManagedTerminal, pty: IPty, screen: TerminalScreen, exitCode: number, isCommand: boolean): void {
    if (isCommand) {
      const footer = `\r\n\x1b[2m[exit ${exitCode}]\x1b[0m\r\n`
      screen.write(footer, () => {
        managed.batch += footer
      })
    }
    // Writes parse in order: this runs once the last output is in the screen, which the final
    // snapshot then holds.
    screen.write('', () => {
      if (managed.pty !== pty) return
      this.flush(managed)
      // Entries outlive processes with their final screen: accidental `exit` or failed
      // commands must not erase output users wanted to read.
      managed.exited = true
      managed.exitCode = isCommand ? exitCode : null
      managed.frozen = screen.snapshot()
      managed.screen = null
      managed.pty = null
      managed.dirty = true
      screen.dispose()
      if (managed.idleTimer) clearTimeout(managed.idleTimer)
      managed.idleTimer = null
      // The size goes with the screen: a crash before the next pass would restore it at the old one.
      this.persistMeta(managed)
      this.persistScreen(managed)
      for (const subscriber of managed.subscribers) subscriber.onExit(exitCode)
    })
  }

  /**
   * A new shell in an ended shell's entry and directory, below its last screen: the tab, its name
   * and its place stay, and an interrupted entry no longer counts against the limit twice. Commands
   * are relaunched as their action instead, which carries their command and environment.
   */
  async relaunch(projectId: string, terminalId: string): Promise<TerminalDto> {
    const managed = this.require(projectId, terminalId)
    if (!managed.exited) throw new TerminalError('terminal_running', 'This terminal is still running.')
    if (managed.actionId) {
      throw new TerminalError('terminal_is_action', 'This terminal runs a project action: run the action again instead.')
    }
    const previous = managed.frozen ? await normalScreenOf(managed.frozen, managed.cols, managed.rows) : ''
    // Another relaunch, or a close, may have happened during the wait.
    if (this.terminals.get(terminalId) !== managed || !managed.exited) {
      throw new TerminalError('terminal_running', 'This terminal is still running.')
    }
    this.start(managed, undefined, previous ? `${previous}\r\n\x1b[2m── ↻ ──\x1b[0m\r\n` : '')
    this.persistMeta(managed)
    this.touch(terminalId)
    const screen = managed.screen
    if (screen) {
      await screen.drain()
      if (managed.screen === screen) {
        // The snapshot holds everything parsed so far: what is still batched would be drawn twice.
        managed.batch = ''
        const snapshot = screen.snapshot()
        for (const subscriber of managed.subscribers) subscriber.onSnapshot?.(snapshot, managed.cols, managed.rows)
      }
    }
    return toDto(managed)
  }

  rename(projectId: string, terminalId: string, title: string): TerminalDto {
    const managed = this.require(projectId, terminalId)
    managed.title = title
    this.persistMeta(managed)
    return toDto(managed)
  }

  /** Attaches a viewer, returning the snapshot that redraws the screen and a detach function. Everything sent to the viewer afterwards continues that snapshot. */
  attach(
    projectId: string,
    terminalId: string,
    subscriber: TerminalSubscriber,
  ): { replay: string; cols: number; rows: number; exited: boolean; detach: () => void } {
    const managed = this.require(projectId, terminalId)
    const replay = this.snapshotOf(managed)
    managed.subscribers.add(subscriber)
    if (!managed.exited) this.touch(terminalId)

    return {
      replay,
      cols: managed.cols,
      rows: managed.rows,
      exited: managed.exited,
      // Terminals survive the last client leaving: closing tabs must not kill running
      // commands. Inactivity eventually releases them.
      detach: () => managed.subscribers.delete(subscriber),
    }
  }

  /** A fresh snapshot for a viewer that fell behind and dropped output: it redraws from here. */
  resync(projectId: string, terminalId: string): { replay: string; cols: number; rows: number; exited: boolean } {
    const managed = this.require(projectId, terminalId)
    return { replay: this.snapshotOf(managed), cols: managed.cols, rows: managed.rows, exited: managed.exited }
  }

  private snapshotOf(managed: ManagedTerminal): string {
    // Parsed output still on its way goes to current viewers first: the snapshot includes it, and
    // the new viewer must not receive it a second time.
    this.flush(managed)
    return managed.screen ? managed.screen.snapshot() : managed.frozen
  }

  /** History and screen as plain text, for readers that are not terminals. `truncated` says the history dropped earlier output. */
  async output(projectId: string, terminalId: string): Promise<{ text: string; truncated: boolean }> {
    const managed = this.require(projectId, terminalId)
    const screen = managed.screen
    if (screen) {
      await screen.drain()
      if (managed.screen === screen) return screen.text()
    }
    return snapshotText(managed.frozen, managed.cols, managed.rows)
  }

  /** Resolves true once the process has exited, false if `ms` passes first. */
  waitForExit(projectId: string, terminalId: string, ms: number): Promise<boolean> {
    const managed = this.require(projectId, terminalId)
    if (managed.exited) return Promise.resolve(true)
    return new Promise((resolve) => {
      const subscriber: TerminalSubscriber = {
        onOutput: () => undefined,
        onExit: () => finish(true),
      }
      const timer = setTimeout(() => finish(false), ms)
      const finish = (exited: boolean) => {
        clearTimeout(timer)
        managed.subscribers.delete(subscriber)
        resolve(exited)
      }
      managed.subscribers.add(subscriber)
    })
  }

  write(projectId: string, terminalId: string, data: string): void {
    const managed = this.terminals.get(terminalId)
    if (!managed || managed.projectId !== projectId || managed.exited || managed.ending || !managed.pty) return
    managed.pty.write(data)
    this.touch(terminalId)
  }

  /** Resizes ptys. Multiple clients may view one terminal at different sizes, but a pty has one size: the viewer that resized it last sets it (the one a person is using), and the others show the same grid. Every viewer hears the final size, the one that asked included: when two ask at once, the one whose request lost must learn it. */
  resize(projectId: string, terminalId: string, cols: number, rows: number): void {
    const managed = this.terminals.get(terminalId)
    if (!managed || managed.projectId !== projectId || managed.exited || managed.ending || !managed.pty) return
    if (cols < 1 || rows < 1) return
    if (managed.cols === cols && managed.rows === rows) return

    // Output produced at the old size reaches viewers before they change grid.
    this.flush(managed)
    managed.cols = cols
    managed.rows = rows
    managed.pty.resize(cols, rows)
    managed.screen?.resize(cols, rows)
    for (const subscriber of managed.subscribers) subscriber.onResize?.(cols, rows)
  }

  private bell(managed: ManagedTerminal): void {
    if ([...managed.subscribers].some((subscriber) => subscriber.isWatching?.())) return
    const now = Date.now()
    if (now - managed.lastBellAt < BELL_INTERVAL_MS) return
    managed.lastBellAt = now
    // This runs inside the emulator's parser: an exception here would surface later as an
    // uncaught one and stop the daemon. Notifications are not worth that.
    try {
      this.bellListener?.({ projectId: managed.projectId, terminal: toDto(managed), openedBy: managed.openedBy })
    } catch (err) {
      this.logger.warn({ err, terminalId: managed.id }, 'terminal bell listener failed')
    }
  }

  /** Terminal only if it belongs to this project. Check here rather than in callers: IDs alone must not expose inaccessible projects' shells. */
  private require(projectId: string, terminalId: string): ManagedTerminal {
    const managed = this.terminals.get(terminalId)
    if (!managed || managed.projectId !== projectId) {
      throw new TerminalError('terminal_not_found', 'Terminal not found.')
    }
    return managed
  }

  close(terminalId: string): void {
    const managed = this.terminals.get(terminalId)
    if (!managed) return

    if (managed.idleTimer) clearTimeout(managed.idleTimer)
    this.terminals.delete(terminalId)
    this.forget(terminalId)
    const pty = managed.pty
    managed.pty = null
    managed.screen?.dispose()
    managed.screen = null
    if (!managed.exited) pty?.kill()
  }

  closeIn(projectId: string, terminalId: string): void {
    this.require(projectId, terminalId)
    this.close(terminalId)
  }

  /** Project deletion: nothing may keep running on its behalf. */
  closeForProject(projectId: string): void {
    for (const managed of this.of(projectId)) this.close(managed.id)
  }

  /** Worktree deletion: shells in vanished directories have no purpose. */
  closeForCwd(cwd: string): void {
    for (const managed of [...this.terminals.values()]) {
      if (samePath(managed.cwd, cwd)) this.close(managed.id)
    }
  }

  /** Shells in or below a directory, to close before removing it. */
  underCwd(cwd: string): string[] {
    return [...this.terminals.values()]
      .filter((managed) => isUnder(cwd, managed.cwd))
      .map((managed) => managed.id)
  }

  /** Daemon shutdown writes screens then kills processes while retaining files, which restore entries as interrupted after restart. Resolves once the shells are gone. */
  async shutdown(): Promise<void> {
    if (this.flushTimer) clearInterval(this.flushTimer)
    this.flushTimer = null
    const gone: Promise<void>[] = []
    for (const managed of this.terminals.values()) {
      if (managed.idleTimer) clearTimeout(managed.idleTimer)
      this.persistMeta(managed)
      // What the emulator has not parsed yet is lost: a fraction of a second of output.
      if (managed.screen) {
        managed.frozen = managed.screen.snapshot()
        managed.dirty = true
        managed.screen.dispose()
        managed.screen = null
      }
      this.persistScreen(managed)
      const pty = managed.pty
      managed.pty = null
      if (managed.exited || !pty) continue
      gone.push(new Promise((resolve) => pty.onExit(() => resolve())))
      pty.kill()
    }
    this.terminals.clear()
    // Wait for the shells, a tenth of a second on Windows: a process that exits while a
    // console it has just closed is still ending its shell never finishes exiting, and
    // stays until whoever asked for the stop kills it. Bounded, for a shell that will not go.
    await Promise.race([Promise.all(gone), delay(SHELL_EXIT_TIMEOUT_MS, undefined, { ref: false })])
  }

  private restore(): void {
    for (const entry of readdirSync(this.storeDir)) {
      if (!entry.endsWith('.json')) continue
      let meta: PersistedTerminal
      try {
        meta = JSON.parse(readFileSync(join(this.storeDir, entry), 'utf8')) as PersistedTerminal
      } catch {
        // Files truncated by abrupt shutdown must neither block startup
        // nor remain to fail again on every restart.
        rmSync(join(this.storeDir, entry), { force: true })
        continue
      }

      this.terminals.set(meta.id, {
        id: meta.id,
        projectId: meta.projectId,
        title: meta.title,
        pty: null,
        screen: null,
        frozen: this.readScreen(meta.id),
        cwd: meta.cwd,
        reportedCwd: null,
        dirty: false,
        subscribers: new Set(),
        idleTimer: null,
        cols: validSize(meta.cols, DEFAULT_COLS),
        rows: validSize(meta.rows, DEFAULT_ROWS),
        createdAt: meta.createdAt,
        exited: true,
        interrupted: true,
        actionId: meta.actionId ?? null,
        exitCode: null,
        openedBy: meta.openedBy ?? null,
        batch: '',
        flushScheduled: false,
        pending: 0,
        paused: false,
        lastBellAt: 0,
        colors: DEFAULT_TERMINAL_COLORS,
        // Entries from before tab order sort by opening time, as they did.
        position: typeof meta.position === 'number' ? meta.position : meta.createdAt,
        ending: false,
        lastDataAt: 0,
        spawnedAt: 0,
      })
    }
  }

  /** The saved screen, or the raw output tail earlier versions kept (`.replay`), which a terminal redraws the same way. */
  private readScreen(id: string): string {
    for (const name of [`${id}.screen`, `${id}.replay`]) {
      try {
        return readFileSync(join(this.storeDir, name), 'utf8')
      } catch {
        // Next candidate; no saved screen at all leaves the entry empty.
      }
    }
    return ''
  }

  private persistMeta(managed: ManagedTerminal): void {
    const meta: PersistedTerminal = {
      id: managed.id,
      projectId: managed.projectId,
      title: managed.title,
      cwd: managed.cwd,
      createdAt: managed.createdAt,
      actionId: managed.actionId,
      openedBy: managed.openedBy,
      cols: managed.cols,
      rows: managed.rows,
      position: managed.position,
    }
    try {
      writeFileSync(join(this.storeDir, `${managed.id}.json`), JSON.stringify(meta))
    } catch {
      // Full disk or removed directory: the terminal still works; only
      // restoration after restart is lost.
    }
  }

  private persistScreen(managed: ManagedTerminal): void {
    if (!managed.dirty) return
    try {
      writeFileSync(join(this.storeDir, `${managed.id}.screen`), managed.screen ? managed.screen.snapshot() : managed.frozen)
      rmSync(join(this.storeDir, `${managed.id}.replay`), { force: true })
      managed.dirty = false
    } catch {
      // Same contract as persistMeta: retry on the next pass.
    }
  }

  private persistDirty(): void {
    for (const managed of this.terminals.values()) {
      // Sizes change without other events; the snapshot is only valid at its own size.
      if (managed.dirty) this.persistMeta(managed)
      this.persistScreen(managed)
    }
  }

  private forget(terminalId: string): void {
    for (const suffix of ['json', 'screen', 'replay']) {
      rmSync(join(this.storeDir, `${terminalId}.${suffix}`), { force: true })
    }
  }
}

/** Whether shells have running children. Read `/proc` on Linux, use `pgrep` on macOS where `/proc` is absent and no matches exit 1. Elsewhere return false, retaining original inactivity behavior. Query only once per deadline, making synchronous calls negligible. */
function hasChildProcess(pid: number): boolean {
  try {
    if (process.platform === 'darwin') {
      return execFileSync('pgrep', ['-P', String(pid)], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().length > 0
    }
    return readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().length > 0
  } catch {
    return false
  }
}

/** Where a live shell is now: `/proc` on Linux, otherwise what the shell reported (OSC 7). Commands stay where they started. */
function currentCwd(managed: ManagedTerminal): string | null {
  if (managed.exited || managed.actionId || !managed.pty) return null
  // Just spawned, the child may not have moved to its directory yet, and nobody has typed a `cd`.
  if (Date.now() - managed.spawnedAt < SPAWN_SETTLE_MS) return managed.cwd
  if (process.platform === 'linux') {
    try {
      return readlinkSync(`/proc/${managed.pty.pid}/cwd`)
    } catch {
      // The shell is exiting: fall back to what it reported.
    }
  }
  return managed.reportedCwd
}

function validSize(value: number | undefined, fallback: number): number {
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 1000 ? (value as number) : fallback
}

function toDto(managed: ManagedTerminal): TerminalDto {
  return {
    id: managed.id,
    title: managed.title,
    alive: !managed.exited,
    interrupted: managed.interrupted,
    cwd: managed.cwd,
    currentCwd: currentCwd(managed),
    createdAt: managed.createdAt,
    actionId: managed.actionId,
    exitCode: managed.exitCode,
  }
}

/** First free number keeps labels readable after closures. */
function nextTitle(existing: ManagedTerminal[]): string {
  const taken = new Set(existing.map((managed) => managed.title))
  for (let index = 1; ; index += 1) {
    const candidate = `shell ${index}`
    if (!taken.has(candidate)) return candidate
  }
}
