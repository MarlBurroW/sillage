import { execFile } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import nodePath from 'node:path'
import { promisify } from 'node:util'
import { PREFERRED_CLI_RELEASES, builtinRow, compareCliVersions, isCompatibleVersion, type AgentAvailabilityDto, type AgentKind, type BuiltinAgent } from '@sillage/protocol'
import { CachedProbe } from './cached-probe.js'
import { DomainError } from '../errors.js'
import { launchOf } from './launch.js'

const run = promisify(execFile)

/** Installed agent CLI resolution and probing. System binaries are not release-guaranteed, so expose presence/version and show missing CLIs before first-turn failures. Search Sillage-managed npm prefixes then `process.env.PATH`, never hardcoded directories: systemd already supplies explicit minimal-service PATH and `spawn` uses the same. Other resolution would advertise CLIs the daemon cannot launch. The managed copy gives way to a newer one on PATH of the same major (`newerSystemCopy`). */

/** `describe` availability data excluding installation state, which belongs to `CliInstaller` rather than binaries, and capabilities, which the adapter derives from the version read here. */
export type CliDescription = Omit<AgentAvailabilityDto, 'preferredVersion' | 'install' | 'capabilities'>

/** Known CLI information after disk resolution. */
export type CliStatus =
  | {
    readonly found: true
    readonly path: string
    readonly version: string | null
    /** Version of Sillage's own copy when a newer system install runs instead; absent otherwise. */
    readonly managedVersion?: string
  }
  | { readonly found: false; readonly reason: 'not_on_path' | 'not_executable' }

/** Probe cache lifetime: installations made while daemons run must eventually appear without spawning processes for every screen. */
const TTL_MS = 60_000

/** Time allowed for version announcements. Afterward report present but silent: slow binaries remain usable. Longer on Windows because Defender scans newly installed binaries; Grok exceeded five seconds immediately after installation. */
const VERSION_TIMEOUT_MS = process.platform === 'win32' ? 20_000 : 5_000

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** Absolute binary path or null. Search bare names through PATH like `spawn`; absolute paths select specific installations and must not be replaced. Windows adds `PATHEXT` extensions (`claude.exe`, `codex.cmd`), while npm places launchers at prefix roots rather than `bin/`. `env` and `platform` support tests only. */
export function resolveBinary(
  binary: string,
  managedDir?: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  exists: (path: string) => boolean = isExecutable,
): string | null {
  const windows = platform === 'win32'
  const paths = windows ? nodePath.win32 : nodePath.posix
  const names = windows ? withExtensions(binary, env) : [binary]
  if (paths.isAbsolute(binary)) return names.find(exists) ?? null

  // Names containing separators are relative paths `spawn` would resolve from daemon
  // cwd, unrelated to conversation workspaces,
  // making these settings meaningless: reject them.
  if (binary.includes('/') || (windows && binary.includes('\\'))) return null

  // Managed installations precede system PATH, reflecting intent: users requested
  // them explicitly through interfaces, while PATH CLIs may be accidental.
  // This is also the only way to honor
  // 'Sillage uses this specific version' when systems
  // already have an older one installed. A newer one is weighed by the probe, which
  // knows versions (`newerSystemCopy`); this resolution only finds files.
  if (managedDir && (binary === 'agy_acp_server.par' || binary === 'agy_acp_server.exe')) {
    const native = paths.join(managedDir, 'antigravity', PREFERRED_CLI_RELEASES.antigravity.version, binary)
    if (exists(native)) return native
  }
  const dirs = managedDir ? [windows ? managedDir : paths.join(managedDir, 'bin')] : []
  dirs.push(...(pathValue(env) ?? '').split(paths.delimiter).filter((dir) => dir.length > 0))
  for (const dir of dirs) {
    const found = names.map((name) => paths.join(dir, name)).find(exists)
    if (found) return found
  }
  return null
}

/** Windows candidate names for `binary` in `PATHEXT` order. Names already carrying known extensions are searched unchanged. */
function withExtensions(binary: string, env: NodeJS.ProcessEnv): string[] {
  const extensions = (pathExt(env) ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
  if (extensions.some((ext) => binary.toLowerCase().endsWith(ext.toLowerCase()))) return [binary]
  return extensions.map((ext) => `${binary}${ext.toLowerCase()}`)
}

/** Case-insensitive PATH key lookup: Windows uses `Path`, and copying `process.env` into ordinary objects loses case insensitivity. */
function pathValue(env: NodeJS.ProcessEnv): string | undefined {
  return env.PATH ?? Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1]
}

function pathExt(env: NodeJS.ProcessEnv): string | undefined {
  return env.PATHEXT ?? Object.entries(env).find(([key]) => key.toUpperCase() === 'PATHEXT')?.[1]
}

/** Version number from `--version`. CLI wrappers differ ('2.1.0 (Claude Code)', 'codex-cli 0.5.1'); retain the first version-like group, otherwise the line. Null for unusable responses: present without version is better than missing. `env` replaces the daemon's environment for CLIs whose answer depends on it: it must be the one their sessions get, or the version shown is not the one that runs. */
export async function probeVersion(binary: string, env?: NodeJS.ProcessEnv): Promise<string | null> {
  try {
    const launch = launchOf(binary)
    const { stdout } = await run(launch.command, [...launch.args, '--version'], {
      timeout: VERSION_TIMEOUT_MS,
      windowsHide: true,
      ...(env ? { env } : {}),
    })
    const line = stdout.trim().split('\n')[0]?.trim()
    if (!line) return null
    return /\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?/.exec(line)?.[0] ?? line
  } catch {
    return null
  }
}

/**
 * Whether a system copy should run instead of Sillage's own. The managed copy stays on the version
 * its release targets, while a CLI that updates itself (Claude Code's native installer) moves on,
 * and new models come with CLI releases: Opus 5.6 needed Claude Code 2.1.354 while Sillage
 * 0.63.0 still installed 2.1.353. Only a strictly newer release on the managed copy's own line
 * wins (same major, same minor for 0.x, as npm's caret): a new major can break what Sillage relies
 * on, or migrate data behind the warning an update from Settings shows (OpenCode 2). An older or
 * unreadable one keeps the copy Sillage installed on purpose.
 */
export function newerSystemCopy(managedVersion: string | null, systemVersion: string | null): boolean {
  if (!managedVersion || !systemVersion) return false
  if ((compareCliVersions(systemVersion, managedVersion) ?? 0) <= 0) return false
  return isCompatibleVersion(systemVersion, managedVersion) === true
}

async function probe(binary: string, managedDir: string, versionReader = probeVersion): Promise<CliStatus> {
  const path = resolveBinary(binary, managedDir)
  if (!path) {
    // Distinguish missing files from nonexecutable binaries:
    // one needs installation, the other `chmod`.
    return { found: false, reason: nodePath.isAbsolute(binary) ? 'not_executable' : 'not_on_path' }
  }
  // An absolute setting or a system-only install has nothing to weigh against.
  const system = path.startsWith(managedDir) ? resolveBinary(binary) : null
  if (!system || system === path) return { found: true, path, version: await versionReader(path) }
  const [version, systemVersion] = await Promise.all([versionReader(path), versionReader(system)])
  if (version && newerSystemCopy(version, systemVersion)) {
    return { found: true, path: system, version: systemVersion, managedVersion: version }
  }
  return { found: true, path, version }
}

/** What a change of launched binary is told by: path and version, not the probe's date. */
const fingerprint = (status: CliStatus): string => status.found ? `${status.path}\n${status.version ?? ''}` : ''

/** Agent CLI location, version and usability. One instance per adapter because caches and shared in-flight probes belong to CLIs, not callers. Includes API formatting otherwise duplicated across adapters. */
export class CliBinary {
  private readonly cache: CachedProbe<{ status: CliStatus }>
  /** Latest probe, for `launchPath` and to tell a change of binary. */
  private last: CliStatus | null = null
  private readonly listeners: (() => void)[] = []

  constructor(
    private readonly kind: AgentKind,
    private readonly label: string,
    readonly configured: string,
    private readonly enabled: boolean,
    /** Managed CLI npm prefix. */
    readonly managedDir: string,
    versionReader?: (binary: string) => Promise<string | null>,
  ) {
    this.cache = new CachedProbe(TTL_MS, async () => {
      const status = await probe(configured, managedDir, versionReader)
      const previous = this.last
      this.last = status
      if (previous && fingerprint(previous) !== fingerprint(status)) for (const listener of this.listeners) listener()
      return { status }
    })
  }

  /**
   * Called when a probe finds another binary or version than the previous one: an update outside
   * Sillage (the CLI's own updater, a package manager) or a newer system copy taking over. Not on
   * the first probe, which has nothing to compare with.
   */
  onChange(listener: () => void): void {
    this.listeners.push(listener)
  }

  /**
   * Binary a launch spawns, for contexts built synchronously: the latest probe's choice while
   * that file is still there, otherwise plain resolution (the managed copy first). Launches
   * refresh the probe just before (`RunnerPool.start`), so this is at most a minute old.
   */
  launchPath(): string {
    const last = this.last
    if (last?.found && isExecutable(last.path)) return last.path
    return resolveBinary(this.configured, this.managedDir) ?? this.configured
  }

  async status(force = false): Promise<CliStatus> {
    return (await this.cache.read(force)).status
  }

  /** Invalidates probes after known disk changes. Successful installations must not remain absent until TTL expiry or interfaces would offer installation again. */
  invalidate(): void {
    this.cache.invalidate()
  }

  /** Configuration state without probing: callers deciding whether a probe is worth launching. */
  get isEnabled(): boolean {
    return this.enabled
  }

  /** Only default executable names resolve to the package Sillage installs. */
  get installable(): boolean {
    const names: Record<BuiltinAgent, string> = {
      claude: 'claude', codex: 'codex', opencode: 'opencode', grok: 'grok', copilot: 'copilot',
      antigravity: process.platform === 'win32' ? 'agy_acp_server.exe' : 'agy_acp_server.par',
    }
    return this.enabled && builtinRow(names, this.kind) === this.configured
  }

  /** Screen-visible state. Do not probe configuration-disabled agents: launching explicitly excluded CLIs wastes work, and 'missing' misstates why they are unavailable. */
  async describe(force = false): Promise<CliDescription> {
    const base = { agent: this.kind, binary: this.configured, enabled: this.enabled, installable: this.installable }
    if (!this.enabled) {
      return {
        ...base,
        installed: false,
        managed: false,
        path: null,
        version: null,
        reason: 'disabled',
      }
    }

    const status = await this.status(force)
    if (!status.found) {
      return {
        ...base,
        installed: false,
        managed: false,
        path: null,
        version: null,
        reason: status.reason,
      }
    }
    return {
      ...base,
      installed: true,
      // Binary provenance lets users distinguish system CLIs
      // from Sillage-managed installations.
      managed: status.path.startsWith(this.managedDir),
      path: status.path,
      version: status.version,
      ...(status.managedVersion ? { managedVersion: status.managedVersion } : {}),
      reason: null,
    }
  }

  /** Throws a 503 `cli_disabled` for configuration-disabled CLIs. Sessions check before journaling anything; `executable` checks for every other launch. */
  assertEnabled(): void {
    if (!this.enabled) {
      throw new DomainError('cli_disabled', '{label} is disabled in this server\'s configuration.', { status: 503, params: { label: this.label } })
    }
  }

  /** Absolute executable path or configured name when resolution fails. Let `spawn` produce its precise `ENOENT` rather than invent errors, and avoid blocking launches that may succeed despite failed cold resolution. Every launch (sessions, model and command catalogs, usage gauges) resolves through here, so a disabled CLI is refused before anything spawns. */
  async executable(): Promise<string> {
    this.assertEnabled()
    const status = await this.status()
    return status.found ? status.path : this.configured
  }
}
