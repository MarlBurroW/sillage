import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { exitsWithin, groupEmptiesWithin, killTree, STOP_GRACE_MS } from '../platform/process-tree.js'
import { resolveBinary } from './cli-binary.js'
import { launchOf, type Launch } from './launch.js'

/** Timeout after which installation is considered lost rather than slow. */
export const INSTALL_TIMEOUT_MS = 15 * 60 * 1000

/** Failure stderr retained: enough for diagnosis, bounded so verbose npm cannot fill daemon memory. */
export const MAX_ERROR_CHARS = 4_000

/** Far more than a question to npm answers. */
const MAX_OUTPUT_CHARS = 1024 * 1024

/**
 * Registry request as npm http logs it: `npm http fetch GET 200
 * https://registry.npmjs.org/…/claude-code-2.1.301.tgz 1532ms`. Only nonterminal sign of life:
 * progress requires TTY, default logging silent until final report.
 */
const FETCH_LINE = /^npm (?:http|verb http) fetch \w+ \d+ (\S+)/
/** Error lines in npm 10 (npm error) and npm 9 (npm ERR!) formats. */
const ERROR_LINE = /^npm (?:error|ERR!)\b/

/**
 * An installer that runs third-party code, as for an added agent: it gets this environment and no
 * other, and nothing it started is left once it is over. A built-in CLI's runs with the server's own.
 */
export interface OwnedRun {
  cwd: string
  env: NodeJS.ProcessEnv
  /** Ends it. The run then rejects with the reason, once all of it has left. */
  signal: AbortSignal
}

interface ProgramExit {
  code: number | null
  signal: NodeJS.Signals | null
  /** What an owned run printed. */
  output: string
}

/** Runs an installer to its end, whatever that is, and hands over each line of its stderr. */
export async function runInstaller({ command, args }: Launch, onLine: (line: string) => void, owned?: OwnedRun): Promise<ProgramExit> {
  owned?.signal.throwIfAborted()
  const child = owned
    ? spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, cwd: owned.cwd, env: owned.env, detached: process.platform !== 'win32' })
    : spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'], timeout: INSTALL_TIMEOUT_MS, windowsHide: true })
  let output = ''
  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => { if (output.length < MAX_OUTPUT_CHARS) output += chunk })
  let pending = ''
  child.stderr!.setEncoding('utf8').on('data', (chunk: string) => {
    pending += chunk
    const lines = pending.split(/\r?\n/)
    pending = lines.pop() ?? ''
    for (const line of lines) onLine(line)
  })

  const closed = once(child, 'close', { signal: owned?.signal }) as Promise<[number | null, NodeJS.Signals | null]>
  // Awaited last: until then, `exit` rejects for the same reasons.
  closed.catch(() => {})
  try {
    if (owned) await once(child, 'exit', { signal: owned.signal }).finally(() => endGroup(child))
    const [code, signal] = await closed
    if (pending) onLine(pending)
    return { code, signal, output }
  } catch (err) {
    owned?.signal.throwIfAborted()
    throw err
  }
}

/** Ends what an installer left running, itself included. */
async function endGroup(child: ChildProcess): Promise<void> {
  const { pid } = child
  if (pid === undefined) return
  if (process.platform === 'win32') {
    if (child.exitCode !== null || child.signalCode !== null) return
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    killTree(pid, 'SIGKILL')
    await exitsWithin(exited, STOP_GRACE_MS)
    return
  }
  killTree(pid, 'SIGTERM')
  if (await groupEmptiesWithin(pid, STOP_GRACE_MS)) return
  killTree(pid, 'SIGKILL')
  await groupEmptiesWithin(pid, STOP_GRACE_MS)
}

/** Runs npm and gives what it printed, of an owned run. `onFetch` gets the address of each registry request. */
export async function runNpm(args: string[], onFetch: (url: string) => void, owned?: OwnedRun): Promise<string> {
  // Resolve npm like CLI: Windows npm.cmd cannot launch directly through Node without shell.
  // Desktop bundles fallback last on PATH.
  const npm = resolveBinary('npm')
  if (!npm) throw new Error("npm est introuvable sur le serveur : impossible d'installer un CLI.")
  const launch = launchOf(npm)
  // Keep error lines only: request logs matter during installation, and hundreds of package
  // files would exceed retention cap.
  const errors: string[] = []
  let errorChars = 0
  const { code, signal, output } = await runInstaller({ command: launch.command, args: [...launch.args, ...args] }, (line) => {
    const fetch = FETCH_LINE.exec(line)
    if (fetch?.[1]) {
      onFetch(fetch[1])
    } else if (ERROR_LINE.test(line) && errorChars < MAX_ERROR_CHARS) {
      errors.push(line)
      errorChars += line.length + 1
    }
  }, owned).catch((err: NodeJS.ErrnoException) => {
    // Missing npm is likely on minimal servers; “spawn npm ENOENT” does not explain to
    // web-interface users.
    throw err.code === 'ENOENT' ? new Error("npm est introuvable sur le serveur : impossible d'installer un CLI.") : err
  })
  if (code === 0) return output
  // npm stderr explains network/permissions/unknown-version failures; exit code alone says
  // only exited with 1.
  throw new Error(errors.join('\n') || (signal ? `npm interrompu par ${signal}` : `npm a échoué (code ${code ?? '?'})`))
}
