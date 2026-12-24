import { installAntigravity } from './antigravity/install.js'
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import {
  PREFERRED_CLI_RELEASES,
  type AgentKind,
  type BuiltinAgent,
  type CliInstallStateDto,
} from '@sillage/protocol'
import { DomainError } from '../errors.js'
import { resolveBinary } from './cli-binary.js'
import { launchOf } from './launch.js'
import { detach } from '../detach.js'

/**
 * Sillage-managed agent CLI installation.
 *
 * Binaries no longer ship in releases, so fresh servers may have none. Rather than require
 * terminals unavailable in Docker/remote use, install target versions into owned npm prefix.
 *
 * Background job, not HTTP request: packages weigh hundreds of MB and finishing within request
 * lifetime would be luck. State is queryable, not returned synchronously.
 */

/** Timeout after which installation is considered lost rather than slow. */
const INSTALL_TIMEOUT_MS = 15 * 60 * 1000

/** Failure stderr retained: enough for diagnosis, bounded so verbose npm cannot fill daemon memory. */
const MAX_ERROR_CHARS = 4_000

/**
 * Registry request as npm http logs it: `npm http fetch GET 200
 * https://registry.npmjs.org/…/claude-code-2.1.301.tgz 1532ms`. Only nonterminal sign of life:
 * progress requires TTY, default logging silent until final report.
 */
const FETCH_LINE = /^npm (?:http|verb http) fetch \w+ \d+ (\S+)/
/** Error lines in npm 10 (npm error) and npm 9 (npm ERR!) formats. */
const ERROR_LINE = /^npm (?:error|ERR!)\b/

interface InstallHooks {
  /** Hold off new turns and release idle processes before touching executable files (Windows locks them). */
  acquire?: (kind: BuiltinAgent) => Promise<(() => void) | null>
  /** Verify the new binary and invalidate all account catalogs before reporting completion. */
  onInstalled?: (kind: BuiltinAgent) => Promise<void>
}

export class CliInstaller {
  private readonly states = new Map<BuiltinAgent, CliInstallStateDto>()
  private draining = false
  private timer: NodeJS.Timeout | null = null
  private closed = false

  constructor(private readonly prefix: string, private readonly hooks: InstallHooks = {}) {}

  /** Of any agent: one Sillage does not install this way is idle. */
  state(kind: AgentKind): CliInstallStateDto {
    const states: ReadonlyMap<AgentKind, CliInstallStateDto> = this.states
    return states.get(kind) ?? { status: 'idle' }
  }

  /** All agents share an npm prefix: serialize installs, including requests from different users. */
  start(kind: BuiltinAgent): boolean {
    const status = this.state(kind).status
    if (this.closed || status === 'running' || status === 'queued') return false
    this.states.set(kind, { status: 'queued', version: PREFERRED_CLI_RELEASES[kind].version, reason: 'installation' })
    detach(this.drain(), 'CLI installation queue')
    return true
  }

  cancel(kind: BuiltinAgent): boolean {
    if (this.state(kind).status !== 'queued') return false
    this.states.set(kind, { status: 'idle' })
    return true
  }

  close(): void {
    this.closed = true
    if (this.timer) clearTimeout(this.timer)
  }

  private async drain(): Promise<void> {
    if (this.draining || this.closed) return
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    this.draining = true
    try {
      for (const [kind, state] of this.states) {
        if (this.closed || state.status !== 'queued') continue
        let release: (() => void) | null = null
        try {
          release = this.hooks.acquire ? await this.hooks.acquire(kind) : () => {}
          // Cancellation can arrive while idle processes are being released.
          if (this.state(kind) !== state || this.closed) continue
          if (!release) {
            this.states.set(kind, { ...state, reason: 'sessions' })
            continue
          }
          this.states.set(kind, { status: 'running', version: state.version, startedAt: Date.now(), fetched: 0, current: null })
          await this.install(kind, state.version)
          await this.hooks.onInstalled?.(kind)
          this.states.set(kind, { status: 'idle' })
        } catch (err) {
          this.states.set(kind, { status: 'failed', version: state.version,
            error: (err instanceof Error ? err.message : String(err)).slice(0, MAX_ERROR_CHARS),
            ...(err instanceof DomainError ? { code: err.code, params: err.params } : {}),
          })
        } finally {
          release?.()
        }
      }
    } finally {
      this.draining = false
      if (!this.closed && [...this.states.values()].some((state) => state.status === 'queued')) {
        this.timer = setTimeout(() => { this.timer = null; detach(this.drain(), 'CLI installation queue') }, 1000)
        this.timer.unref()
      }
    }
  }

  protected async install(kind: BuiltinAgent, version: string): Promise<void> {
    await mkdir(this.prefix, { recursive: true })
    if (kind === 'antigravity') {
      await installAntigravity(this.prefix, version, (message) => this.progress(kind, message))
      return
    }
    const release = PREFERRED_CLI_RELEASES[kind]
    // Removing a package that is not there succeeds (npm 10), so this needs no prior check.
    for (const previous of release.replaces ?? []) await this.npm(kind, ['uninstall', '-g', '--prefix', this.prefix, '--no-fund', '--no-audit', previous])
    // npm 12 only runs install scripts for packages listed in allow-scripts (empty by
    // default). Claude Code's postinstall copies its native binary over a stub
    // bin/claude.exe; without it, every launch fails with
    // "claude native binary not installed". npm 10 accepts the flag silently.
    await this.npm(kind, ['install', '-g', '--prefix', this.prefix, '--no-fund', '--no-audit', '--no-progress', '--loglevel=http', `--allow-scripts=${release.package}`, `${release.package}@${version}`])
  }

  /** Record another registry request so interface shows progress. */
  private progress(kind: BuiltinAgent, url: string): void {
    const state = this.states.get(kind)
    if (state?.status !== 'running') return
    // Filename suffices: full registry URL adds nothing and does not fit interface line.
    const current = url.slice(url.lastIndexOf('/') + 1) || null
    this.states.set(kind, { ...state, fetched: state.fetched + 1, current })
  }

  private npm(kind: BuiltinAgent, args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      // Use --prefix instead of user npm config: install in Sillage storage without moving system
      // packages. --no-fund/--no-audit suppress unread output. --loglevel=http reports downloads
      // during installation minutes. Resolve npm like CLI: Windows npm.cmd cannot launch directly
      // through Node without shell. Desktop bundles fallback last on PATH.
      const npm = resolveBinary('npm')
      if (!npm) {
        reject(new Error("npm est introuvable sur le serveur : impossible d'installer un CLI."))
        return
      }
      const launch = launchOf(npm)
      const child = spawn(
        launch.command,
        [...launch.args, ...args],
        { stdio: ['ignore', 'ignore', 'pipe'], timeout: INSTALL_TIMEOUT_MS, windowsHide: true },
      )

      // Keep error lines only: request logs matter during installation, and hundreds of package
      // files would exceed retention cap.
      const errors: string[] = []
      let pending = ''
      let errorChars = 0
      const onLine = (line: string) => {
        const fetch = FETCH_LINE.exec(line)
        if (fetch?.[1]) {
          this.progress(kind, fetch[1])
        } else if (ERROR_LINE.test(line) && errorChars < MAX_ERROR_CHARS) {
          errors.push(line)
          errorChars += line.length + 1
        }
      }
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk: string) => {
        pending += chunk
        const lines = pending.split(/\r?\n/)
        pending = lines.pop() ?? ''
        for (const line of lines) onLine(line)
      })

      child.on('error', (err) =>
        reject(
          // Missing npm is likely on minimal servers; “spawn npm ENOENT” does not explain to
          // web-interface users.
          (err as NodeJS.ErrnoException).code === 'ENOENT'
            ? new Error("npm est introuvable sur le serveur : impossible d'installer un CLI.")
            : err,
        ),
      )
      child.on('close', (code, signal) => {
        if (pending) onLine(pending)
        if (code === 0) return resolve()
        // npm stderr explains network/permissions/unknown-version failures; exit code alone says
        // only exited with 1.
        reject(
          new Error(
            errors.join('\n') ||
              (signal ? `npm interrompu par ${signal}` : `npm a échoué (code ${code ?? '?'})`),
          ),
        )
      })
    })
  }
}
