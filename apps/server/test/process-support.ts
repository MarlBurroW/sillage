import { readFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TestContext } from 'node:test'

/**
 * Whether `pid` still runs. A zombie does not: it has exited and only waits for its parent to
 * collect it, which for an orphan is the system's (sub)reaper, a moment later.
 */
export function running(pid: number): boolean {
  try {
    process.kill(pid, 0)
  } catch {
    return false
  }
  if (process.platform !== 'linux') return true
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    // The state follows the command, which is in parentheses and may hold any character.
    return stat.slice(stat.lastIndexOf(')') + 2)[0] !== 'Z'
  } catch {
    return false
  }
}

/**
 * Whether `pid` is gone within `ms`. A process its stop ended may still be on its way out when the
 * stop resolves: the stop waits for the pipes to close, and an exiting process closes them before
 * the kernel shows it as a zombie, a moment a loaded machine can stretch. One that outlived the
 * stop is still running at the deadline.
 */
export async function goneWithin(pid: number, ms = 2000): Promise<boolean> {
  const deadline = Date.now() + ms
  while (running(pid)) {
    if (Date.now() > deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  return true
}

/** The process IDs a script wrote to these files in `dir`, once all are there. */
export async function writtenPids(dir: string, files: string[]): Promise<number[]> {
  const deadline = Date.now() + 10_000
  for (;;) {
    const pids = await Promise.all(files.map((file) => readFile(join(dir, file), 'utf8').then((text) => Number(text.trim()), () => 0)))
    if (pids.every((pid) => pid > 0)) return pids
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${files.join(', ')}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

/**
 * SIGKILLs these processes once the test ends. A regression then fails the test instead of hanging
 * the file: a process that outlived its stop keeps the test's pipes, hence its event loop, open.
 */
export function killAfter(t: TestContext, ...pids: number[]): void {
  t.after(() => {
    for (const pid of pids) {
      try { process.kill(pid, 'SIGKILL') } catch { /* Gone, as it should be. */ }
    }
  })
}
