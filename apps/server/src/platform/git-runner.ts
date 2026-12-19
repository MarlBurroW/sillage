import { execFile, spawn, spawnSync, type ChildProcess, type StdioOptions } from 'node:child_process'

/**
 * The one place the server starts git, so every run gets the same environment rules
 * (`git-runner-guard.test.ts` fails on any other launch).
 *
 * - `read`: a run on our behalf that only looks. `GIT_OPTIONAL_LOCKS=0` stops `status`, `diff`
 *   and friends from refreshing the index stat cache, which takes `index.lock` and makes an
 *   agent's concurrent `git add` or `git commit` fail ("Unable to create …/index.lock: File
 *   exists"); some agents then delete the lock, which is worse. The explorer, the Git panel and the
 *   worktree list read precisely while agents write.
 * - `write`: a run that changes the repository (commit, worktree add, fetch): it needs its locks.
 *
 * Both set `GIT_TERMINAL_PROMPT=0`: the daemon has no terminal, and a password prompt would wait
 * until the timeout instead of failing. The caller's `env` comes last and may override either.
 */
export type GitMode = 'read' | 'write'

export interface GitRunOptions {
  mode: GitMode
  /** Milliseconds before git is stopped. Required: a status read and a clone have nothing in common. */
  timeout: number
  /** Written to stdin, then closed. */
  input?: string
  env?: NodeJS.ProcessEnv
  /** Bytes of stdout or stderr kept before git is stopped. */
  maxBuffer?: number
}

export interface GitRunResult {
  /** Git's exit code: nonzero is often state, not failure (`merge-tree` conflicts, `diff --no-index`). */
  code: number
  stdout: string
  stderr: string
}

/**
 * Why git produced no exit code. Callers turn it into their own error: a timeout, too much output
 * and a missing binary call for different messages. `killed` is a signal from outside (the OOM
 * killer, a stop): not our clock, so not a timeout a retry with more time would cure.
 */
export type GitRunFailure = 'timeout' | 'too_large' | 'killed' | 'unavailable'

export class GitRunError extends Error {
  constructor(readonly reason: GitRunFailure, readonly args: readonly string[], message: string) {
    super(message)
    this.name = 'GitRunError'
  }
}

const DEFAULT_MAX_BUFFER = 16 * 1024 * 1024

/** The environment every git run gets; exported for runs that must hand it to another process. */
export function gitEnv(mode: GitMode, env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    ...(mode === 'read' ? { GIT_OPTIONAL_LOCKS: '0' } : {}),
    ...env,
  }
}

/**
 * Runs git to completion. Resolves with the exit code whatever it is; rejects only when git gives
 * none (`GitRunError`): stopped at the timeout, output over `maxBuffer`, or not startable.
 */
export function runGit(cwd: string | undefined, args: readonly string[], options: GitRunOptions): Promise<GitRunResult> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      args,
      { cwd, timeout: options.timeout, maxBuffer: options.maxBuffer ?? DEFAULT_MAX_BUFFER, env: gitEnv(options.mode, options.env) },
      (error, stdout, stderr) => {
        if (!error) return resolve({ code: 0, stdout, stderr })
        const failure = error as NodeJS.ErrnoException & { killed?: boolean; signal?: NodeJS.Signals | null; code?: unknown }
        if (typeof failure.code === 'number') return resolve({ code: failure.code, stdout, stderr })
        // Node kills git past `maxBuffer` too: tell that apart from the clock.
        if (failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          return reject(new GitRunError('too_large', args, `git ${args[0] ?? ''} produced too much output and was stopped.`))
        }
        // Node sets `killed` only when it stopped git itself, which here means the timeout.
        if (failure.killed) {
          return reject(new GitRunError('timeout', args, `git ${args[0] ?? ''} took too long and was stopped.`))
        }
        if (failure.signal) {
          return reject(new GitRunError('killed', args, `git ${args[0] ?? ''} was stopped by ${failure.signal}.`))
        }
        reject(new GitRunError('unavailable', args, `git could not be started: ${failure.message}`))
      },
    )
    // A git that exits before reading its input must not crash the daemon with EPIPE.
    child.stdin?.on('error', () => {})
    child.stdin?.end(options.input)
  })
}

/**
 * Starts git for a caller that reads its output as it comes (clone progress, grep matches) and
 * owns its timeout. Spawn failures arrive as the child's `error` event.
 */
export function spawnGit(
  cwd: string | undefined,
  args: readonly string[],
  options: { mode: GitMode; env?: NodeJS.ProcessEnv; stdio?: StdioOptions },
): ChildProcess {
  return spawn('git', args, { cwd, env: gitEnv(options.mode, options.env), ...(options.stdio ? { stdio: options.stdio } : {}) })
}

/**
 * Synchronous run, for the few callers that cannot await (cleanup on exit, seeding scripts). A
 * missing git or a timeout gives `code: null`.
 */
export function runGitSync(
  cwd: string | undefined,
  args: readonly string[],
  options: { mode: GitMode; timeout: number; env?: NodeJS.ProcessEnv; maxBuffer?: number },
): { code: number | null; stdout: string; stderr: string } {
  const result = spawnSync('git', args, {
    cwd,
    env: gitEnv(options.mode, options.env),
    timeout: options.timeout,
    maxBuffer: options.maxBuffer ?? DEFAULT_MAX_BUFFER,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return { code: result.error ? null : result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}
