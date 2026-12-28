// Instance versioning and updates.

/**
 * How this installation updates:
 * - `installer`: installer layout (releases/ + `current` link); built-in updates available to
 * administrators.
 * - `docker`: immutable image; only show the new version and command to run.
 * - `desktop`: desktop app replaced by its new version; the server does nothing itself.
 * - `none`: development checkout or unknown layout; no update offered.
 */
export type UpdateChannel = 'installer' | 'docker' | 'desktop' | 'none'

/**
 * Local version comparison rather than a semver dependency, because only our `vX.Y.Z` tags
 * matter. Unparseable versions (`dev`, suffixed git describe) sort before parseable ones: update
 * checkers must never offer an update when the installed version cannot be read.
 */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  if (!pa && !pb) return 0
  if (!pa) return -1
  if (!pb) return 1
  if (pa[0] !== pb[0]) return pa[0] - pb[0]
  if (pa[1] !== pb[1]) return pa[1] - pb[1]
  return pa[2] - pb[2]
}

export function parseVersion(version: string): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version.trim())
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/**
 * The release a build is made of, as `X.Y.Z`: the tag itself, or the tag a `git describe` build
 * (`v0.51.0-21-gabc1234-dirty`) sits on, since such a build carries that release's notes and
 * nothing newer has been published. Null for `dev` and anything else.
 */
export function releaseVersion(version: string): string | null {
  const match = /^v?(\d+\.\d+\.\d+)(?:-\d+-g[0-9a-f]+)?(?:-dirty)?$/.exec(version.trim())
  return match?.[1] ?? null
}

export interface ReleaseNote {
  tag: string
  name: string
  publishedAt: string
  /** GitHub release notes in Markdown (written in English). */
  body: string
  htmlUrl: string
}

/** Where a published release stands against the installed version. */
export type ReleaseRelation = 'newer' | 'installed' | 'older'

export interface ReleaseHistoryEntry extends ReleaseNote {
  /** Null when the installed version is a development build, which no release can be compared with. */
  relation: ReleaseRelation | null
}

/**
 * The release notes page: every release GitHub returned, not only the newer ones. Kept off
 * `VersionInfo`, which the sidebar fetches at every opening to place its update dot.
 */
export interface ReleaseHistory {
  version: string
  updateAvailable: boolean
  /** The most recent published releases, newest first; older ones stay on GitHub. */
  releases: ReleaseHistoryEntry[]
  checkedAt: string | null
  checkError: 'rate_limited' | 'network' | null
}

export interface VersionInfo {
  /** Installed version (`X.Y.Z`, or git ID in development). */
  version: string
  channel: UpdateChannel
  latest: string | null
  updateAvailable: boolean
  /** Releases strictly newer than the installed version, newest first. */
  releases: ReleaseNote[]
  checkedAt: string | null
  checkError: 'rate_limited' | 'network' | null
}

export type UpdatePhase =
  | 'idle'
  | 'downloading'
  | 'extracting'
  | 'switching'
  | 'restarting'
  | 'failed'

export interface UpdateStatus {
  phase: UpdatePhase
  targetVersion: string | null
  startedAt: string | null
  /** Progress lines, displayed verbatim. */
  log: string[]
  error: string | null
  /**
   * Sessions at work across the instance (a turn running or waiting, background jobs, loops):
   * what a restart would interrupt. Absent from servers predating it.
   */
  workingSessions?: number
}

/** The main process updates the entire desktop app, including Electron and Node. */
export type DesktopUpdateState =
  | { status: 'unsupported'; reason: DesktopUpdateUnsupportedReason }
  | { status: 'idle'; checkedAt: string | null }
  | { status: 'checking' }
  | { status: 'downloading'; version: string; percent: number }
  /**
   * Neither the .deb, which needs administrator permission, nor the Windows installer, which
   * must stay visible, installs on quit.
   */
  | { status: 'ready'; version: string; installOnQuit: boolean }
  | { status: 'installing'; version: string }
  /** macPermission indicates a macOS App Management permission failure. */
  | { status: 'error'; message: string; version: string | null; macPermission: boolean }

/** Unsupported development build, package format, or read-only/translocated macOS bundle. */
export type DesktopUpdateUnsupportedReason = 'development' | 'package' | 'location'

/** The theme's colours for Sillage Desktop's startup page, as `#rrggbb`. */
export interface DesktopStartupColors {
  /** `--sg-ink`: the name under the mark. */
  ink: string
  /** `--sg-accent`: the mark, its halo and the water. */
  accent: string
  dark: boolean
  /** No theme chosen yet: the interface follows the system's appearance. */
  followsSystem: boolean
}

/** The preload exposes this narrow API as window.sillageDesktop. */
export interface DesktopBridge {
  files?: {
    chooseDirectory(initialPath: string): Promise<string | null>
    perform(request: import('./desktop-files.js').DesktopFileRequest): Promise<boolean>
  }
  window?: {
    platform: 'darwin' | 'win32' | 'linux'
    /** Opens the application menu, at this point of the page (CSS pixels) or else at the pointer. */
    menu(at?: { x: number; y: number }): Promise<void>
    /**
     * Title bar colours (`#rrggbb`), sent whenever the theme changes. `startup` carries what the
     * startup page needs to open in the same theme next launch; older apps ignore it.
     */
    colors(background: string, foreground: string, startup?: DesktopStartupColors): Promise<void>
    /** Height of the interface's title bar in CSS pixels: the native controls take the same. */
    layout(height: number): Promise<void>
  }
  diagnostics?: {
    export(): Promise<void>
    record(stage: string, metrics: Record<string, number>): void
  }
  remoteAccess?: {
    /** Remote access toggled in settings: the main process keeps the machine awake while it is on. */
    changed(enabled: boolean): void
  }
  updates: {
    state(): Promise<DesktopUpdateState>
    /** Returns an unsubscribe function. */
    subscribe(listener: (state: DesktopUpdateState) => void): () => void
    check(): Promise<void>
    /** Quit, install the downloaded version and relaunch. */
    install(): Promise<void>
  }
}

export interface ProjectContributors {
  logins: string[]
  unavailable: boolean
}
