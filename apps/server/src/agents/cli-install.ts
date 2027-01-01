import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  PREFERRED_CLI_RELEASES,
  type AgentKind,
  type BuiltinAgent,
  type CliInstallStateDto,
} from '@sillage/protocol'
import { DomainError } from '../errors.js'
import { detach } from '../detach.js'
import { installAntigravity } from './antigravity/install.js'
import { INSTALL_TIMEOUT_MS, MAX_ERROR_CHARS, runNpm } from './npm-run.js'

/**
 * Sillage-managed agent CLI installation.
 *
 * Binaries no longer ship in releases, so fresh servers may have none. Rather than require
 * terminals unavailable in Docker/remote use, install target versions into owned npm prefix.
 *
 * Background job, not HTTP request: packages weigh hundreds of MB and finishing within request
 * lifetime would be luck. State is queryable, not returned synchronously.
 */

interface Deployment {
  current: () => Promise<boolean>
  settle: (attempted: boolean) => void
}

interface InstallHooks {
  /** Hold off new turns and release idle processes before touching executable files (Windows locks them). */
  acquire?: (kind: BuiltinAgent, source: 'manual' | 'deployment') => Promise<(() => void) | null | 'skip'>
  onFailure?: (kind: BuiltinAgent, error: unknown) => void
  /** Verify the new binary and invalidate all account catalogs before reporting completion. */
  onInstalled?: (kind: BuiltinAgent) => Promise<void>
}

export type FailedInstall = Extract<CliInstallStateDto, { status: 'failed' }>

/** Why an installation stopped, as its screen reads it. */
export function failedInstall(version: string, err: unknown): FailedInstall {
  return {
    status: 'failed', version,
    error: (err instanceof Error ? err.message : String(err)).slice(0, MAX_ERROR_CHARS),
    ...(err instanceof DomainError ? { code: err.code, params: err.params } : {}),
  }
}

export class CliInstaller {
  private readonly states = new Map<BuiltinAgent, CliInstallStateDto>()
  private readonly deployments = new Map<BuiltinAgent, Deployment>()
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
    return this.enqueue(kind)
  }

  /** Don't mark the deployment checked if shutdown interrupts the queue. An explicit cancel counts. */
  deploy(kind: BuiltinAgent, current: () => Promise<boolean> = async () => true): Promise<boolean> {
    return new Promise((resolve) => {
      if (!this.enqueue(kind, { current, settle: resolve })) resolve(false)
    })
  }

  private settle(kind: BuiltinAgent, attempted: boolean): void {
    this.deployments.get(kind)?.settle(attempted)
    this.deployments.delete(kind)
  }

  private enqueue(kind: BuiltinAgent, deployment?: Deployment): boolean {
    const status = this.state(kind).status
    if (this.closed || status === 'running' || status === 'queued') return false
    if (deployment) this.deployments.set(kind, deployment)
    this.states.set(kind, { status: 'queued', version: PREFERRED_CLI_RELEASES[kind].version, reason: 'installation' })
    detach(this.drain(), 'CLI installation queue')
    return true
  }

  cancel(kind: BuiltinAgent): boolean {
    if (this.state(kind).status !== 'queued') return false
    this.states.set(kind, { status: 'idle' })
    this.settle(kind, true)
    return true
  }

  close(): void {
    this.closed = true
    for (const kind of this.deployments.keys()) this.settle(kind, false)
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
          const deployment = this.deployments.get(kind)
          const source = deployment ? 'deployment' : 'manual'
          const acquired = this.hooks.acquire ? await this.hooks.acquire(kind, source) : () => {}
          release = acquired === 'skip' ? null : acquired
          // An idle check can take longer than a release switch or an explicit cancellation.
          const stale = release && deployment && !await deployment.current()
          if (this.state(kind) !== state || this.closed) continue
          if (acquired === 'skip' || stale) {
            this.states.set(kind, { status: 'idle' })
            if (stale) this.settle(kind, false)
            continue
          }
          if (!release) {
            this.states.set(kind, { ...state, reason: 'sessions' })
            continue
          }
          this.states.set(kind, { status: 'running', version: state.version, startedAt: Date.now(), fetched: 0, current: null })
          await this.install(kind, state.version, source)
          await this.hooks.onInstalled?.(kind)
          this.states.set(kind, { status: 'idle' })
        } catch (err) {
          const current = this.state(kind)
          if (current !== state && current.status !== 'running') continue
          this.states.set(kind, failedInstall(state.version, err))
          this.hooks.onFailure?.(kind, err)
        } finally {
          release?.()
          if (this.state(kind).status !== 'queued') this.settle(kind, true)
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

  protected async install(kind: BuiltinAgent, version: string, source: 'manual' | 'deployment'): Promise<void> {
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
    const args = ['install', '-g', '--prefix', this.prefix, '--no-fund', '--no-audit', '--no-progress', '--loglevel=http', `--allow-scripts=${release.package}`, `${release.package}@${version}`]
    // Grok 1.0.122's global postinstall rewrites the user's launchers and config. On Unix npm
    // also extracts an independent grok-native in our prefix. Windows still needs the home copy.
    if (kind === 'grok' && source === 'deployment' && process.platform !== 'win32') {
      const home = await mkdtemp(join(this.prefix, '.grok-'))
      try {
        await runNpm(args, (url) => this.progress(kind, url), {
          cwd: this.prefix, env: { ...process.env, GROK_HOME: home }, signal: AbortSignal.timeout(INSTALL_TIMEOUT_MS),
        })
      } finally {
        await rm(home, { recursive: true, force: true })
      }
    } else await this.npm(kind, args)
  }

  /** Record another registry request so interface shows progress. */
  private progress(kind: BuiltinAgent, url: string): void {
    const state = this.states.get(kind)
    if (state?.status !== 'running') return
    // Filename suffices: full registry URL adds nothing and does not fit interface line.
    const current = url.slice(url.lastIndexOf('/') + 1) || null
    this.states.set(kind, { ...state, fetched: state.fetched + 1, current })
  }

  /**
   * Use --prefix instead of user npm config: install in Sillage storage without moving system
   * packages. --no-fund/--no-audit suppress unread output. --loglevel=http reports downloads
   * during installation minutes.
   */
  private async npm(kind: BuiltinAgent, args: string[]): Promise<void> {
    await runNpm(args, (url) => this.progress(kind, url))
  }
}
