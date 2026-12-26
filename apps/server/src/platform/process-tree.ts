import { spawnSync, type ChildProcess } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

/** Stops processes and their descendants. Linux/macOS target groups, requiring `detached` group leaders. Windows has no such groups and detached launching would open separate consoles; `taskkill /T` walks trees and supports only definitive termination. */
export function killTree(pid: number, signal: NodeJS.Signals, platform: NodeJS.Platform = process.platform): void {
  try {
    if (platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    } else {
      process.kill(-pid, signal)
    }
  } catch {
    // Already terminated.
  }
}

/**
 * How long a CLI server gets between SIGTERM and SIGKILL. Generous: `opencode serve` leaves about
 * 50 ms after SIGTERM and `codex app-server` under 15 ms (measured on OpenCode 2.5.1, Codex 0.172
 * native and 0.177 through its npm launcher), so only a process that ignores the signal, or hangs,
 * waits this long.
 */
export const STOP_GRACE_MS = 2_000

/** How long a process may take to go once SIGKILLed before its stop gives up waiting: one stuck in the kernel never answers. */
const KILL_WAIT_MS = 2_000

export interface StopProcessOptions {
  /** Between SIGTERM and SIGKILL. */
  graceMs?: number
  /** After SIGKILL, before giving up on the exit. */
  killWaitMs?: number
}

/**
 * Ends `child` and resolves once it has exited: SIGTERM, then SIGKILL if it is still there after
 * `graceMs`. Bounded whatever the process does, and never rejects: it resolves false if even
 * SIGKILL did not end it within `killWaitMs`. A bare `child.kill()` sent the first signal and
 * forgot it, so a process that ignored it stayed for good, and on launchd or Desktop outlived the
 * daemon, which no cgroup collects there.
 *
 * Signals the process alone, not what it started (`killTree` does, for group leaders). On Windows
 * both signals are TerminateProcess, so the first one ends it.
 */
export async function stopProcess(child: ChildProcess, { graceMs = STOP_GRACE_MS, killWaitMs = KILL_WAIT_MS }: StopProcessOptions = {}): Promise<boolean> {
  // Never started (its `error` said why), or gone already.
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return true
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  child.kill('SIGTERM')
  if (await exitsWithin(exited, graceMs)) return true
  child.kill('SIGKILL')
  return exitsWithin(exited, killWaitMs)
}

/**
 * Whether the exit comes within `ms`; the timer does not outlive it. On `node:timers/promises`,
 * as `stopChromium` waited before it shared `stopProcess`: a test clock that mocks the global
 * `setTimeout` leaves these waits real, so its browsers still end.
 */
export async function exitsWithin(exited: Promise<void>, ms: number): Promise<boolean> {
  const timer = new AbortController()
  try {
    return await Promise.race([exited.then(() => true), delay(ms, false, { signal: timer.signal })])
  } finally {
    timer.abort()
  }
}

/** Between two looks at a group: the system tells a parent when its child exits, but nobody when a group empties. */
const GROUP_POLL_MS = 25

/**
 * Whether the group `pid` leads (Linux, macOS) is empty within `ms`. The leader's own exit does not
 * say so: a child that ignored the signal stays in the group after it.
 */
export async function groupEmptiesWithin(pid: number, ms: number): Promise<boolean> {
  const deadline = performance.now() + ms
  while (groupExists(pid)) {
    if (performance.now() >= deadline) return false
    await delay(GROUP_POLL_MS)
  }
  return true
}

/** Signal 0 only asks. Any refusal but ESRCH means that someone is there, whom this account may not signal. */
function groupExists(pid: number): boolean {
  try {
    process.kill(-pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}
