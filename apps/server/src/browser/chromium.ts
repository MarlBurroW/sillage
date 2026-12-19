import { execFile, spawn, type ChildProcess, type StdioOptions } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { readdir, readFile, readlink, rm, unlink } from 'node:fs/promises'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { BrowserLaunchCode, BrowserSandboxSetup } from '@sillage/protocol'
import { resolveBinary } from '../agents/cli-binary.js'
import { DomainError } from '../errors.js'
import { stopProcess } from '../platform/process-tree.js'
import { containerSetup } from '../update/channel.js'
import { CdpConnection } from './cdp.js'

/**
 * Starting and ending Chromium's processes (card #253), apart from what `BrowserManager` does with
 * a running one. A user data directory takes a single Chromium, which refuses to start on one
 * already in use: a browser left running by a daemon that died kept its profile closed to everyone
 * for a day (9 Dec 2026). Hence the two ends held here: a browser quits with its daemon, however
 * the daemon ends, and a launch first frees its directory.
 *
 * Probed on Chromium 151, 156 and 159 for Linux.
 */

const run = promisify(execFile)

/** Generous: giving up on a large profile while a busy machine starts it loses the whole action. */
const LAUNCH_TIMEOUT_MS = 40_000
/** Where Chromium writes its DevTools address, in its user data directory. It never removes it. */
const PORT_FILE = 'DevToolsActivePort'
/** What is kept of a process's error output: enough for a crash report's start and its reason. */
const OUTPUT_KEPT = 16_000

/**
 * A launch refused or failed, with a code the interface words in its own language; the English
 * message reaches agents, through Playwright's error. A 502, for the requests that need a browser
 * to answer with it.
 */
export class BrowserLaunchError extends DomainError {
  /** `allowWith`: what allows the sandbox on this server, for the settings to show. */
  constructor(override readonly code: BrowserLaunchCode, message: string, readonly allowWith: BrowserSandboxSetup | null = null) {
    super(code, message, { status: 502 })
  }
}

export interface ChromiumLaunch {
  /** The executable. */
  engine: string
  /** Its user data directory, which no other Chromium may be using (`reclaimProfile`). */
  profile: string
  args?: string[]
  env: NodeJS.ProcessEnv
  /** Name of its systemd scope on Linux, made unique here. */
  unit: string
  /** Gives up, the daemon stopping. */
  signal?: AbortSignal
}

export interface Chromium {
  child: ChildProcess
  /** `ws://127.0.0.1:<port>/devtools/browser/<id>`. */
  endpoint: string
  /** The end of its error output: what it said before stopping by itself. */
  output: () => string
}

export interface ProcessExit {
  code: number | null
  signal: NodeJS.Signals | null
}

/**
 * systemd-run's own failures (no user manager, as in a container), which it reports before running
 * anything: first, then, in the output. Not that it could not find or execute the engine.
 */
const SCOPE_REFUSED = /^Failed to (?!find executable|execute)/
/** An engine behind a launcher that closes inherited descriptors, as a distribution's script may. */
const PIPE_REFUSED = 'Remote debugging pipe file descriptors are not open'
/**
 * A folder Chromium cannot write, its data directory or the system's temporary one: it leaves with
 * the exit code of a directory in use, or, when the disk fills up later, runs on without its port
 * file. Read by number, the words being in the system's language: 17 is a file that exists, the
 * lock of another Chromium.
 */
const UNWRITABLE = /\] (.*(?:Singleton(?:Lock|Cookie|Socket)|DevToolsActivePort): .+ \((?!17\))\w+\))/
/** The same of the temporary folder, said without its path nor a reason. */
const NO_TEMPORARY_FOLDER = 'Failed to create socket directory'

/**
 * Learnt from launches that failed for it, and not tried again by the next ones. The scope is, after
 * a while: a user manager may only have been busy, and browsers would count against the daemon's
 * memory until its next start.
 */
let noScopeUntil = 0
const SCOPE_RETRY_MS = 10 * 60_000
const withoutPipe = new Set<string>()

/**
 * Starts a headless Chromium and waits for its DevTools address.
 *
 * Outside Sillage's cgroup on Linux, like other heavy jobs: Chromium's memory must not count
 * against the daemon's limit and throttle every session. `--scope` execs the command, so the child
 * is Chromium itself. That also puts it out of reach of systemd when the service stops, so it
 * holds a debugging pipe besides its port: never written to, it closes with the daemon, and
 * Chromium then quits by itself, its cookies written. A host that allows neither still gets a
 * browser.
 */
export async function startChromium(launch: ChromiumLaunch): Promise<Chromium> {
  for (;;) {
    if (launch.signal?.aborted) throw shuttingDown()
    const systemdRun = Date.now() >= noScopeUntil && process.platform === 'linux' && process.env.XDG_RUNTIME_DIR ? resolveBinary('systemd-run') : null
    const pipe = !withoutPipe.has(launch.engine)
    const attempt = await attemptLaunch(launch, systemdRun, pipe)
    if ('endpoint' in attempt) return attempt
    if (systemdRun && SCOPE_REFUSED.test(attempt.output)) noScopeUntil = Date.now() + SCOPE_RETRY_MS
    else if (pipe && attempt.output.includes(PIPE_REFUSED)) withoutPipe.add(launch.engine)
    else throw launchFailure(launch.engine, attempt.exit, attempt.output)
  }
}

async function attemptLaunch({ engine, profile, args = [], env, unit, signal }: ChromiumLaunch, systemdRun: string | null, pipe: boolean): Promise<Chromium | { exit: ProcessExit | null; output: string }> {
  const flags = [
    '--headless=new',
    '--remote-debugging-port=0',
    ...(pipe ? ['--remote-debugging-pipe'] : []),
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate,MediaRouter,OptimizationHints',
    '--window-size=1280,800',
    '--password-store=basic',
    '--use-mock-keychain',
    ...args,
    'about:blank',
  ]
  // A previous run leaves its address behind: never read a stale one.
  await rm(join(profile, PORT_FILE), { force: true })
  const stdio: StdioOptions = ['ignore', 'ignore', 'pipe', ...(pipe ? ['pipe' as const, 'pipe' as const] : [])]
  const child = systemdRun
    ? spawn(systemdRun, ['--user', '--scope', '--quiet', '--collect', `--unit=${unit}-${randomBytes(3).toString('hex')}`, '--', engine, ...flags], { env, stdio })
    : spawn(engine, flags, { env, stdio, windowsHide: true })
  const state: { exit: ProcessExit | null; output: string } = { exit: null, output: '' }
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()))
  child.once('exit', (code, exitSignal) => { state.exit = { code, signal: exitSignal } })
  // Nobody listening, either error would stop the daemon: that of a process that could not start,
  // which has no streams at all for want of file descriptors, and those of the pipes of one that dies.
  child.once('error', (err) => {
    state.exit ??= { code: null, signal: null }
    state.output += err.message
  })
  for (const stream of child.stdio ?? []) stream?.on('error', () => {})
  child.stderr?.on('data', (chunk: Buffer) => { state.output = (state.output + chunk.toString()).slice(-OUTPUT_KEPT) })

  for (const started = Date.now(); !state.exit && !signal?.aborted && !UNWRITABLE.test(state.output) && Date.now() - started < LAUNCH_TIMEOUT_MS; await delay(50)) {
    const endpoint = await readEndpoint(profile)
    if (endpoint) return { child, endpoint, output: () => state.output }
  }
  const exit = state.exit
  // Its last words may come after its exit.
  if (exit) await within(closed, 500)
  else await stopChromium(child)
  if (signal?.aborted) throw shuttingDown()
  return { exit, output: state.output }
}

export function shuttingDown(): BrowserLaunchError {
  return new BrowserLaunchError('shutting_down', 'Sillage is stopping: the browser was not opened. Try again once it has restarted.')
}

function profileBusy(): BrowserLaunchError {
  return new BrowserLaunchError('profile_busy', 'Another browser process is using this browser\'s data directory, and Sillage could not close it. An administrator can end that process on the server.')
}

function dataUnwritable(reason: string): BrowserLaunchError {
  return new BrowserLaunchError('data_unwritable', `The server could not write this browser's data: ${reason}. An administrator can check the free space of that folder, and that this browser may write in it.`)
}

/** The same met by the daemon: on a full disk, the directory made for a launch is often the first to fail. */
export function preparationFailure(err: unknown): unknown {
  const { code, message } = err as NodeJS.ErrnoException
  return code && ['ENOSPC', 'EDQUOT', 'EROFS', 'EACCES', 'EPERM'].includes(code) ? dataUnwritable(message) : err
}

async function readEndpoint(profile: string): Promise<string | null> {
  const [port, path] = (await readFile(join(profile, PORT_FILE), 'utf8').catch(() => '')).trim().split('\n')
  return port && path ? `ws://127.0.0.1:${port}${path}` : null
}

/**
 * Why a Chromium did not start, from how it ended (null: still silent after the delay) and what it
 * wrote. Worded for whoever can act on it: the bare "exited at launch" of 9 Dec 2026 sent an agent
 * looking into its own scripts for a profile another process was holding.
 */
export function launchFailure(engine: string, exit: ProcessExit | null, output: string): BrowserLaunchError {
  const refused = UNWRITABLE.exec(output)?.[1]
  if (refused) return dataUnwritable(`${refused} (${engine})`)
  if (output.includes(NO_TEMPORARY_FOLDER)) return dataUnwritable(`${NO_TEMPORARY_FOLDER} in the server's temporary folder, ${tmpdir()} (${engine})`)
  if (!exit) return new BrowserLaunchError('start_timeout', `The browser did not start within ${LAUNCH_TIMEOUT_MS / 1000} seconds (${engine}).`)
  // 21 is Chromium's own code for it; the text tells apart a lock from another host and a live one.
  if (exit.code === 21 || /ProcessSingleton|profile appears to be in use/.test(output)) return profileBusy()
  if (output.includes('Running as root without --no-sandbox')) {
    return new BrowserLaunchError('no_sandbox', `The browser engine does not run as root, as Sillage does here (${engine}). An administrator can run Sillage as another user.`)
  }
  if (output.includes('No usable sandbox')) return sandboxRefused(engine)
  const library = /error while loading shared libraries: ([^:\s]+)/.exec(output)?.[1]
  if (library) {
    return new BrowserLaunchError('missing_libraries', `The browser engine misses system libraries on this server, starting with ${library} (${engine}). An administrator can install them: on Debian or Ubuntu with \`npx playwright install-deps chromium\`.`)
  }
  const words = lastWords(output)
  return new BrowserLaunchError('engine_exited', `The browser engine stopped at launch, ${describeExit(exit)} (${engine}).${words ? ` It said: ${words}` : ''}`)
}

/** What may refuse user namespaces here, which Chromium's sandbox is made of. */
export interface SandboxHost {
  /** Off for everyone, in the kernel's settings. */
  off: boolean
  /** Ubuntu since 23.10: only programs under an AppArmor profile may create them, and this server has none. */
  unconfined: boolean
  container: 'docker' | 'helm' | null
  /** Whether a seccomp profile filters the calls of this server, and of its browsers. */
  filtered: boolean
}

function sandboxHost(): SandboxHost {
  const read = (path: string) => {
    try {
      return readFileSync(join('/proc', path), 'utf8').trim()
    } catch {
      return ''
    }
  }
  return {
    off: read('sys/user/max_user_namespaces') === '0' || read('sys/kernel/unprivileged_userns_clone') === '0',
    unconfined: read('sys/kernel/apparmor_restrict_unprivileged_userns') === '1' && read('self/attr/current') === 'unconfined',
    container: containerSetup(),
    filtered: /^Seccomp:\s*[12]$/m.test(read('self/status')),
  }
}

/**
 * Chromium found no sandbox to hold pages in, and refuses to do without it, as does Sillage: it is
 * what stands between a hostile page and the server. What to change depends on what refuses it.
 * Docker's seccomp profile does; its AppArmor profile does not, and a container without it meets
 * Ubuntu's own refusal instead (card #254, probed with Docker 29 and containerd 2.3 on 26.04).
 */
export function sandboxRefused(engine: string, host = sandboxHost()): BrowserLaunchError {
  const refused = (where: string, cure: string, allowWith: BrowserSandboxSetup | null = null) =>
    new BrowserLaunchError('no_sandbox', `The browser engine cannot create its sandbox ${where} (${engine}). An administrator can allow it: ${cure}.`, allowWith)
  if (host.off) return refused('on this server, whose kernel settings forbid user namespaces', 'with user.max_user_namespaces and kernel.unprivileged_userns_clone')
  if (host.unconfined && host.container) return refused('in this container, where Ubuntu allows user namespaces only under an AppArmor profile', 'by leaving the container Docker\'s own, which --privileged and apparmor=unconfined take away')
  if (host.unconfined) return refused('on this server, where AppArmor allows user namespaces only to programs it knows', 'Settings › Agent tools shows the command', 'apparmor')
  if (host.container && host.filtered) return refused('in this container, whose seccomp profile forbids user namespaces', 'Settings › Agent tools shows what to add to its options', host.container)
  return refused(`${host.container ? 'in this container' : 'on this server'}, where something forbids user namespaces`, 'by letting the user Sillage runs as create them')
}

/** `exit code 1` or `signal SIGKILL`; a process that never ran has neither. */
export function describeExit(exit: ProcessExit): string {
  return exit.signal ? `signal ${exit.signal}` : exit.code === null ? 'never run' : `exit code ${exit.code}`
}

/**
 * The line that most likely says why Chromium stopped, without its log prefix: the fatal one, else
 * the last error. Not those that explain nothing: a headless Chromium always complains about
 * D-Bus, and its helpers about the parent that has just left them.
 */
export function lastWords(output: string): string {
  const lines = output.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('DevTools listening'))
  const line = lines.find((entry) => /:FATAL:/.test(entry))
    ?? lines.findLast((entry) => /:ERROR:/.test(entry) && !/:ERROR:(?:dbus|content\/zygote)\//.test(entry))
    ?? lines.findLast((entry) => !entry.startsWith('['))
    ?? ''
  return line.replace(/^\[[^\]]*\]\s*/, '').slice(0, 300)
}

/**
 * Ends a Chromium: first given time to quit by itself, asked over DevTools by the caller or by its
 * pipe closing here, then SIGTERM, then SIGKILL. Waited for, since it writes its directory until
 * the end. `graceMs` is how long each step may take: short for a browser known to hang.
 */
export async function stopChromium(child: ChildProcess, graceMs = 5000): Promise<void> {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  // It quits on this alone, even when its DevTools port no longer answers.
  for (const stream of child.stdio.slice(3)) stream?.destroy()
  if (await within(exited, graceMs)) return
  await stopProcess(child, { graceMs: Math.max(graceMs, 2000), killWaitMs: 2000 })
}

/**
 * Frees a user data directory before a launch: closes the Chromium an earlier daemon left running
 * on it, then removes the lock of one that is gone. Chromium sorts a dead lock out by itself,
 * except one naming another host, which it trusts for ever: a recreated container, or a Mac whose
 * name follows its network, could never open its profiles again.
 *
 * A browser someone opened by hand on the directory is left alone, and the launch refused; so is
 * one this cannot recognise, as long as it lives: two Chromiums on one directory would ruin it.
 * Returns whether a browser was closed. Nobody else may be launching on the directory meanwhile.
 */
export async function reclaimProfile(dir: string): Promise<boolean> {
  const held = async () => (process.platform === 'win32'
    // Nobody can remove it while a Chromium uses the directory. Windows does after that, unless the
    // machine lost its power: there, and only there, it goes now.
    ? unlink(join(dir, 'lockfile')).then(() => false, (err: NodeJS.ErrnoException) => err.code !== 'ENOENT')
    : (await drivenOn(dir)).length > 0)
  // Where processes cannot be listed, the check below decides.
  const left = await held().catch(() => false)
  if (left) {
    const gone = () => held().then((still) => !still, () => false)
    const endpoint = await readEndpoint(dir)
    const asked = endpoint !== null && await askToQuit(endpoint)
    let free = asked && await until(gone, 10_000)
    for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
      if (free) break
      // Listed again each time: nothing but a Chromium of ours on this directory may be signalled.
      for (const pid of await drivenOn(dir).catch(() => [])) {
        try { process.kill(pid, signal) } catch { /* Gone since, or another user's. */ }
      }
      free = await until(gone, 5000)
    }
    if (!free) throw profileBusy()
  }
  if (process.platform !== 'win32') {
    // Not at its first answer: a browser just killed still listens while the system takes it apart.
    if (await holdsLock(dir) || !await until(async () => !await listens(dir), 3000)) throw profileBusy()
    for (const name of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) await rm(join(dir, name), { force: true })
  }
  return left
}

/**
 * Whether a live Chromium listens on a directory, as Chromium asks before starting on one: it
 * answers even when it hangs, and refuses once it is gone.
 */
async function listens(dir: string): Promise<boolean> {
  // What the link points to: a socket's path holds a hundred characters, which a directory's may pass.
  const path = await readlink(join(dir, 'SingletonSocket')).catch(() => null)
  if (!path) return false
  return new Promise((resolve) => {
    const socket = connect(path)
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    // Too busy to take one more connection is alive too.
    socket.once('error', (err: NodeJS.ErrnoException) => resolve(err.code === 'EAGAIN'))
  })
}

/** Whether the process a directory's lock names is a browser on it: one whose socket is out of reach, as a snap's. */
async function holdsLock(dir: string): Promise<boolean> {
  const holder = Number(/-(\d+)$/.exec(await readlink(join(dir, 'SingletonLock')).catch(() => ''))?.[1])
  return (await chromiumsOn(dir).catch(() => [])).some((entry) => entry.pid === holder)
}

/**
 * Asks the browser behind an address to quit. Its path names one run of one browser: whatever else
 * took the port since refuses it.
 */
async function askToQuit(endpoint: string): Promise<boolean> {
  const cdp = await CdpConnection.open(endpoint, 3000).catch(() => null)
  if (!cdp) return false
  // Quitting may cut the answer.
  await cdp.send('Browser.close', {}, null, 3000).catch(() => {})
  cdp.close()
  return true
}

/** A browser's main process, as its command line shows it. */
export interface ChromiumCommand {
  /** Its user data directory. */
  dir: string
  /** Started for DevTools, as Sillage does, rather than opened by hand. */
  driven: boolean
}

/**
 * Reads a browser's command line; null for its helper processes, and for anything that names no
 * user data directory. `/proc` separates arguments with NUL until Chromium, once started, rewrites
 * its own as one line; `ps` and Windows give one line too, where a path may hold spaces and be
 * quoted.
 */
export function chromiumCommand(command: string): ChromiumCommand | null {
  const args = command.split('\0').filter(Boolean)
  if (args.length > 1) {
    const dir = args.find((arg) => arg.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length)
    if (!dir || args.some((arg) => arg.startsWith('--type='))) return null
    return { dir, driven: args.some((arg) => arg.startsWith('--remote-debugging-port=')) }
  }
  const line = args[0] ?? ''
  const dir = / "?--user-data-dir=(.+?)"?(?= "?--|\s*$)/.exec(line)?.[1]
  if (!dir || / --type=/.test(line)) return null
  return { dir, driven: / --remote-debugging-port=/.test(line) }
}

/** Every process of this machine that names a user data directory, a browser's helpers apart. */
async function runningChromiums(): Promise<Array<ChromiumCommand & { pid: number }>> {
  return (await commandLines()).flatMap(([pid, line]) => {
    const command = chromiumCommand(line)
    return command ? [{ pid, ...command }] : []
  })
}

async function chromiumsOn(dir: string): Promise<Array<ChromiumCommand & { pid: number }>> {
  const wanted = realPath(dir)
  return (await runningChromiums()).filter((entry) => realPath(entry.dir) === wanted)
}

/** The processes Sillage may have started on a directory: the only ones it ends. */
async function drivenOn(dir: string): Promise<number[]> {
  return (await chromiumsOn(dir)).filter((entry) => entry.driven).map((entry) => entry.pid)
}

/**
 * The directories under `root` that a Chromium of Sillage is using, removed ones included. Not on
 * Windows, where listing processes takes a second and each directory says it (`reclaimProfile`).
 */
export async function directoriesInUse(root: string): Promise<string[]> {
  const inside = join(realPath(root), '/')
  return [...new Set((await runningChromiums()).filter((entry) => entry.driven && realPath(entry.dir).startsWith(inside)).map((entry) => entry.dir))]
}

function realPath(path: string): string {
  let resolved = path
  try {
    resolved = realpathSync.native(path)
  } catch {
    // A directory removed under its browser: compared as written.
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

async function commandLines(): Promise<[number, string][]> {
  if (process.platform === 'linux') {
    const pids = (await readdir('/proc').catch(() => [] as string[])).filter((entry) => /^\d+$/.test(entry))
    const lines: [number, string][] = []
    let cursor = 0
    // A few readers at a time, like the Services scan: a busy machine has thousands of processes.
    await Promise.all(Array.from({ length: 12 }, async () => {
      while (cursor < pids.length) {
        const pid = pids[cursor++]!
        const command = await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')
        if (command) lines.push([Number(pid), command])
      }
    }))
    return lines
  }
  // Both write in their console's or their locale's encoding by default, which loses the accents of
  // a home directory, and with them every browser running there.
  const { stdout } = process.platform === 'win32'
    ? await run('powershell', ['-NoProfile', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }'], { timeout: 10_000, windowsHide: true, maxBuffer: 32_000_000 })
    : await run('ps', ['-A', '-ww', '-o', 'pid=,command='], { timeout: 10_000, maxBuffer: 32_000_000, env: { ...process.env, LC_ALL: 'en_US.UTF-8' } })
  return stdout.split(/\r?\n/).flatMap((line): [number, string][] => {
    const match = /^\s*(\d+)\s+(.+)$/.exec(line)
    return match ? [[Number(match[1]), match[2]!]] : []
  })
}

async function until(check: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  for (const started = Date.now(); Date.now() - started < timeoutMs; await delay(100)) {
    if (await check()) return true
  }
  return false
}

/** Whether a promise settles in time. Its timer does not outlive it. */
export async function within(promise: Promise<unknown>, timeoutMs: number): Promise<boolean> {
  const timer = new AbortController()
  try {
    return await Promise.race([promise.then(() => true), delay(timeoutMs, false, { signal: timer.signal })])
  } finally {
    timer.abort()
  }
}
