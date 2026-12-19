import { spawn, type ChildProcess } from 'node:child_process'
import { chmod, cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Logger } from '../logging/logger.js'
import {
  CHECK_NOTIFY_EXIT_CODE,
  CHECK_SKIP_EXIT_CODE,
  MAX_CHECK_OUTPUT_CHARS,
  type ScheduleCheckResultDto,
  type ScheduleCheckVerdict,
} from '@sillage/protocol'
import { agentProcessEnv } from '../agents/process-env.js'
import { settlesWithin, STOP_WAIT_MS } from '../lifecycle/registry.js'
import { gitBash } from '../platform/shells.js'
import { killTree } from '../platform/process-tree.js'
import { serviceAppsAvailable } from '../services/apps.js'

/** Scheduled-task checks run scripts before LLM turns, using exit codes to decide whether work exists. Executables rather than sandboxes: useful checks run commands, read files and access networks, making permissive sandboxes pointless. Protection comes from stored scripts and mandatory human approval before agent-written scripts execute. */

/** Retained stderr for debugging only. */
const MAX_STDERR_CHARS = 4000

/** Grace period for scripts to exit cleanly after timeout. */
const KILL_GRACE_MS = 3000

/**
 * The same grace when the script's owner stops. Shorter: the shutdown still has the sessions and
 * browsers to stop within its deadline, and `ScriptRuns.stop` waits `STOP_WAIT_MS` at most, which
 * leaves room for the SIGKILL and the pipes closing after it.
 */
const ABORT_GRACE_MS = 1000

/** What an aborted script's result says in its stderr. Its owner, which aborted it, normally drops the result. */
const ABORTED = 'Interrupted: Sillage stopped during the check.'

export interface CheckContext {
  taskId: string
  taskName: string
  projectId: string
  /** Script working directory: project root. */
  cwd: string
  /** Task-specific directory retained between runs. */
  stateDir: string
  firedAt: number
  trigger: 'schedule' | 'manual' | 'test'
  previous: { startedAt: number; status: string } | null
  timeoutMs: number
}

/** Task state directory under Sillage data, never inside repositories. */
export function checkStateDir(dataDir: string, taskId: string): string {
  return join(dataDir, 'schedule-state', taskId)
}

export function verdictOf(exitCode: number | null, timedOut: boolean): ScheduleCheckVerdict {
  if (timedOut || exitCode === null) return 'error'
  if (exitCode === 0) return 'launch'
  if (exitCode === CHECK_NOTIFY_EXIT_CODE) return 'notify'
  return exitCode === CHECK_SKIP_EXIT_CODE ? 'skip' : 'error'
}

/** Runs checks and returns verdicts without throwing: missing scripts, timeouts and absent shells become historical `error` verdicts. Trials (`trigger: 'test'`) use copied state directories so recording latest versions cannot suppress subsequent real runs. `signal` ends the script as `runScript` says. */
export async function runCheck(script: string, context: CheckContext, { signal }: { signal?: AbortSignal } = {}): Promise<ScheduleCheckResultDto> {
  await mkdir(context.stateDir, { recursive: true })
  let trialState: string | null = null
  try {
    let stateDir = context.stateDir
    if (context.trigger === 'test') {
      trialState = await mkdtemp(join(tmpdir(), 'sillage-check-state-'))
      stateDir = join(trialState, 'state')
      await cp(context.stateDir, stateDir, { recursive: true })
    }
    const result = await runScript(script, {
      cwd: context.cwd,
      description: context.taskName,
      timeoutMs: context.timeoutMs,
      env: {
        SILLAGE_TASK_ID: context.taskId,
        SILLAGE_TASK_NAME: context.taskName,
        SILLAGE_PROJECT_ID: context.projectId,
        SILLAGE_PROJECT_DIR: context.cwd,
        SILLAGE_STATE_DIR: stateDir,
        SILLAGE_FIRED_AT: new Date(context.firedAt).toISOString(),
        SILLAGE_TRIGGER: context.trigger,
        SILLAGE_PREVIOUS_RUN_AT: context.previous ? new Date(context.previous.startedAt).toISOString() : '',
        SILLAGE_PREVIOUS_RUN_STATUS: context.previous?.status ?? '',
      },
      signal,
    })
    return { verdict: verdictOf(result.exitCode, result.timedOut), ...result }
  } finally {
    if (trialState) await rm(trialState, { recursive: true, force: true })
  }
}

export type ScriptResult = Omit<ScheduleCheckResultDto, 'verdict'>

/**
 * Runs a stored script with a timeout, outside the daemon's cgroup when possible. Shared by
 * scheduled checks and benchmark checks, which differ only in their environment and in how they
 * read the exit code. Never throws: a missing shell becomes a result without exit code.
 *
 * `signal` ends the script's process group like a timeout does, with a shorter grace, and the
 * promise resolves once the processes have closed their output. Its result has no exit code and
 * is not a timeout; one aborted before the script started never starts it.
 */
export async function runScript(
  script: string,
  options: { cwd: string; env: Record<string, string>; timeoutMs: number; description: string; signal?: AbortSignal },
): Promise<ScriptResult> {
  const started = Date.now()
  const workdir = await mkdtemp(join(tmpdir(), 'sillage-check-'))
  try {
    const file = join(workdir, 'check')
    await writeFile(file, script, { mode: 0o700 })
    await chmod(file, 0o700)
    // Without shebangs, interpret as shell, the usual script format here.
    let command: string[]
    try {
      command = checkCommand(script, file)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      return { exitCode: null, timedOut: false, stdout: '', stderr: reason, durationMs: Date.now() - started }
    }

    // Run outside daemon cgroups when systemd supports it: runaway script memory
    // must not freeze Sillage, which shares limits with sessions.
    const argv = (await serviceAppsAvailable())
      ? ['systemd-run', '--user', '--scope', '--quiet', '--collect', `--description=Sillage check: ${options.description}`, '--', ...command]
      : command

    // Aborted while the script was being written: nothing to end.
    if (options.signal?.aborted) return { exitCode: null, timedOut: false, stdout: '', stderr: ABORTED, durationMs: Date.now() - started }
    return await execute(argv, options.cwd, agentProcessEnv(options.env), options.timeoutMs, started, options.signal)
  } finally {
    await rm(workdir, { recursive: true, force: true })
  }
}

/**
 * The scripts one service has running, so that its stop ends them. A script runs in a process
 * group of its own, and under a user systemd in a scope of its own, outside the daemon's cgroup:
 * nothing else ends it with the daemon, on any platform, and one running at shutdown used to
 * finish (or run on) alone, its run left `checking` until the next start called it interrupted.
 */
export class ScriptRuns {
  private readonly aborts = new AbortController()
  private readonly running = new Set<Promise<unknown>>()

  /** The owner's: scripts the stop gave up waiting for are logged there. */
  constructor(private readonly logger: Logger) {}

  /** Whether the owner has stopped: a script still being awaited was ended for it, not by itself. */
  get stopped(): boolean {
    return this.aborts.signal.aborted
  }

  /**
   * Calls `start` with the signal `stop` aborts and returns what it returns; the caller handles
   * its outcome. Once stopped, `start` gets an aborted signal, which `runScript` starts nothing with.
   */
  run<T>(start: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const running = start(this.aborts.signal)
    // Only waited for: the caller has the result and the rejection.
    const tracked: Promise<void> = running.then(() => undefined, () => undefined).finally(() => { this.running.delete(tracked) })
    this.running.add(tracked)
    return running
  }

  /**
   * Ends every script (SIGTERM to its group, SIGKILL `ABORT_GRACE_MS` later) and waits until each
   * has closed its output, `STOP_WAIT_MS` at most: a process that left the group keeps the pipes
   * open, and the shutdown does not wait for it. Final.
   */
  async stop(): Promise<void> {
    this.aborts.abort()
    if (this.running.size === 0) return
    if (!await settlesWithin(Promise.allSettled([...this.running]), STOP_WAIT_MS)) {
      this.logger.warn({ scripts: this.running.size }, 'check scripts still running at shutdown, not waited for')
    }
  }
}

/**
 * Sends `signal` to a check's processes. Elsewhere than Windows they are the script's process
 * group, which outlives its leader while what it started runs: the group gets the signal whatever
 * the leader did. Windows has no groups: `taskkill /T` walks the tree from the root's ID, which the
 * system may give another process once the root has exited. Past that point a call would end a
 * stranger's tree and could no longer reach this one (an orphan has no parent left to be found
 * through), so none is made: the second of a timeout's or a stop's two signals, or a timeout after
 * the script exited with something still holding its output.
 */
export function signalCheckTree(
  child: Pick<ChildProcess, 'pid' | 'exitCode' | 'signalCode'>,
  signal: NodeJS.Signals,
  { platform = process.platform, kill = killTree }: { platform?: NodeJS.Platform; kill?: typeof killTree } = {},
): void {
  if (child.pid === undefined) return
  if (platform === 'win32' && (child.exitCode !== null || child.signalCode !== null)) return
  kill(child.pid, signal, platform)
}

function execute(
  argv: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  started: number,
  abortSignal: AbortSignal | undefined,
): Promise<ScriptResult> {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let aborted = false
    let settled = false
    const finish = (exitCode: number | null, extraError = '') => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      clearTimeout(killer)
      abortSignal?.removeEventListener('abort', abort)
      const errorText = `${stderr}${extraError}${aborted ? `${stderr || extraError ? '\n' : ''}${ABORTED}` : ''}`
      resolve({
        exitCode: timedOut || aborted ? null : exitCode,
        timedOut,
        stdout: clip(stdout, MAX_CHECK_OUTPUT_CHARS),
        stderr: clip(errorText, MAX_STDERR_CHARS),
        durationMs: Date.now() - started,
      })
    }

    // Use dedicated process groups: timeouts must terminate spawned commands as well
    // as shells (see `killTree`, which uses another approach on Windows).
    const child = spawn(argv[0]!, argv.slice(1), {
      cwd,
      env,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    const kill = (signal: NodeJS.Signals) => signalCheckTree(child, signal)
    let killer: NodeJS.Timeout | undefined
    const terminate = (graceMs: number) => {
      kill('SIGTERM')
      clearTimeout(killer)
      killer = setTimeout(() => kill('SIGKILL'), graceMs)
    }
    const timer = setTimeout(() => {
      timedOut = true
      terminate(KILL_GRACE_MS)
    }, timeoutMs)
    // Its owner stopping ends it like a timeout, with a shorter grace, even one already ending
    // for its timeout.
    const abort = () => {
      aborted = true
      clearTimeout(timer)
      terminate(ABORT_GRACE_MS)
    }
    abortSignal?.addEventListener('abort', abort, { once: true })

    // Retain slightly beyond the cap to detect overflow.
    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length <= MAX_CHECK_OUTPUT_CHARS) stdout += chunk.toString()
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length <= MAX_STDERR_CHARS) stderr += chunk.toString()
    })
    child.on('error', (err) => finish(null, `Could not start: ${err.message}`))
    child.on('close', (code) => finish(code))
  })
}

/** Script execution command. On Windows, Git for Windows bash replaces `/bin/sh` and honors shebangs when present; without it scripts cannot run, deserving clear errors rather than obscure failures. */
function checkCommand(script: string, file: string): string[] {
  const shebang = script.startsWith('#!')
  if (process.platform !== 'win32') return shebang ? [file] : ['/bin/sh', file]
  const bash = gitBash()
  if (!bash) throw new Error('Git for Windows was not found: its Bash runs check scripts.')
  return shebang ? [bash, '-c', 'exec "$0"', file] : [bash, file]
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n[… truncated]`
}

/** First nonempty line, used as the reason displayed in history. */
export function firstLine(text: string): string | null {
  const line = text.split('\n').map((entry) => entry.trim()).find(Boolean)
  return line ? line.slice(0, 300) : null
}
