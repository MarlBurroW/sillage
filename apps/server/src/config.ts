import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { parse as parseToml } from 'smol-toml'
import { z } from 'zod'
import { cronScheduleSchema, type InstanceProfile } from '@sillage/protocol'

/** The levels `SILLAGE_LOG_LEVEL` accepts: pino's, which refuses any other when the logger is built. */
export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const
export type LogLevel = (typeof LOG_LEVELS)[number]

const configSchema = z.object({
  server: z
    .object({
      host: z.string().default('127.0.0.1'),
      port: z.number().int().min(1).max(65535).default(7317),
      /** Public instance root for API response links. Empty infers from request `Host`, working with domains and local addresses. Setting it prevents forged Host values from generating links to another site that callers could forward to humans. */
      publicUrl: z.string().default(''),
    })
    .default({}),
  previews: z
    .object({
      /** Provisioning default for the preview domain; the settings screen overrides it. */
      domain: z.string().default(''),
      /** Loopback port of the preview listener. 0 picks the main port plus one. */
      port: z.number().int().min(0).max(65535).default(0),
    })
    .default({}),
  limits: z
    .object({
      /** Claude sessions cost 400–500 MB: this is the meaningful concurrency limit. Provisioning default only; interface values stored in the database override it (see `readAppSettings`). */
      maxConcurrentSessions: z.number().int().min(1).default(10),
      sessionIdleTimeoutMin: z.number().int().min(1).default(30),
      ptyIdleTimeoutMin: z.number().int().min(1).default(60),
    })
    .default({}),
  retention: z
    .object({
      /** Inactivity days before read, idle conversations are archived. Zero disables automatic archiving while retaining the manual action. */
      autoArchiveDays: z.number().int().min(0).default(14),
      /** Archival cron expression. Defaults to early morning, offset from other housekeeping to avoid four jobs competing for SQLite's sole writer. */
      autoArchiveSchedule: cronScheduleSchema.default('45 4 * * *'),
    })
    .default({}),
  mcp: z
    .object({
      /** Mounts Sillage MCP in conversations to expose project history. Enabled by default and globally disableable: some users want only a Claude Code/Codex interface without platform capabilities. When false, hide the interface entry too, since visible inoperative settings are worse than none. */
      sillageServer: z.boolean().default(true),
    })
    .default({}),
  skills: z
    .object({
      /** Delivers the Sillage skill library to sessions. Globally disableable for the same reason as `mcp.sillageServer`. */
      library: z.boolean().default(true),
    })
    .default({}),
  agents: z
    .object({
      claude: z
        .object({ binary: z.string().default('claude'), enabled: z.boolean().default(true) })
        .default({}),
      codex: z
        .object({ binary: z.string().default('codex'), enabled: z.boolean().default(true) })
        .default({}),
      opencode: z
        .object({ binary: z.string().default('opencode'), enabled: z.boolean().default(true) })
        .default({}),
      antigravity: z.object({ binary: z.string().default(process.platform === 'win32' ? 'agy_acp_server.exe' : 'agy_acp_server.par'), enabled: z.boolean().default(true) }).default({}),
      grok: z
        .object({ binary: z.string().default('grok'), enabled: z.boolean().default(true) })
        .default({}),
      copilot: z
        .object({ binary: z.string().default('copilot'), enabled: z.boolean().default(true) })
        .default({}),
    })
    .default({}),
})

export type Config = z.infer<typeof configSchema> & {
  paths: Paths
  /** The environment's operational settings as they were when the configuration was read, before Desktop scrubs the launcher's. */
  env: OperationalEnv
  /** What `env` refused or found doubtful, logged once at startup. */
  envIssues: EnvIssue[]
}

export interface Paths {
  /** The TOML file read, `SILLAGE_CONFIG` or the XDG default; absent is normal. */
  config: string
  data: string
  database: string
  attachments: string
  /** Managed CLI npm prefix under the data directory. Docker already mounts this volume, so CLIs survive container replacement without a second mount, and the directory already belongs to the service user. */
  agents: string
  /** Agents installed from the ACP registry, one folder per installation; see docs/ACP-AGENTS.md. */
  acpAgents: string
  worktrees: string
  /** Skill library; see `skill-library/layout.ts`. */
  skillLibrary: string
  /** Agent memory, one directory per project; see `memory/store.ts`. */
  memory: string
  /** Skill source clones live in cache rather than data: refresh rebuilds them, so backups need not carry them. */
  skillSourcesCache: string
  /** One `CODEX_HOME` per additional Codex account; see `codex-accounts/homes.ts`. */
  codexAccounts: string
  /** Isolated Google credentials and owner-scoped native histories. */
  antigravityAccounts: string
  /** One `GROK_HOME` per additional Grok account; see `grok-accounts/homes.ts`. */
  grokAccounts: string
  /** One `COPILOT_HOME` per additional Copilot account; see `copilot-accounts/homes.ts`. */
  copilotAccounts: string
  /**
   * What Sillage writes for Copilot to read: one instruction folder per conversation, and the
   * empty folder its catalog probe runs in. Under the data directory because the system
   * temporary one is shared with other local accounts.
   */
  copilot: string
  /** Former per-account gauge logins, deleted at startup; account tokens read usage now. */
  claudeAccounts: string
  webRoot: string
}

/** Keys once documented that nothing ever read: named as such rather than as typos when an old config still carries them. */
const RETIRED_KEYS: Record<string, string> = {
  'retention.archivedEventsDays': 'archived events are kept until their conversation is deleted',
  'limits.maxAttachmentBytes': 'the attachment limit is fixed (20 MB) and shared with the interface',
}

/** Keys present in the file that the schema dropped. `z.object` strips unknown keys, so a typo or a misplaced section silently did nothing while the user believed it applied. */
function droppedKeys(input: unknown, output: unknown, prefix = ''): string[] {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return []
  const kept = output !== null && typeof output === 'object' ? (output as Record<string, unknown>) : {}
  return Object.entries(input as Record<string, unknown>).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return key in kept ? droppedKeys(value, kept[key], path) : [path]
  })
}

/** Example files and conventional TOML use `max_concurrent_sessions`, but schemas use camelCase. Without normalization, snake_case keys were silently ignored while users assumed their settings applied. Accept both spellings. */
function camelizeKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(camelizeKeys)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, val]) => [
      key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()),
      camelizeKeys(val),
    ]),
  )
}

function xdg(envVar: string, fallback: string): string {
  const fromEnv = process.env[envVar]
  return fromEnv && fromEnv.length > 0 ? fromEnv : join(homedir(), fallback)
}

function resolvePaths(config: string): Paths {
  const data = process.env.SILLAGE_DATA_DIR ?? join(xdg('XDG_DATA_HOME', '.local/share'), 'sillage')
  return {
    config,
    data,
    database: join(data, 'sillage.db'),
    attachments: join(data, 'attachments'),
    agents: join(data, 'agents'),
    acpAgents: join(data, 'acp-agents'),
    worktrees: join(data, 'worktrees'),
    skillLibrary: join(data, 'skill-library'),
    memory: join(data, 'memory'),
    codexAccounts: join(data, 'codex-accounts'),
    antigravityAccounts: join(data, 'antigravity-accounts'),
    grokAccounts: join(data, 'grok-accounts'),
    copilotAccounts: join(data, 'copilot-accounts'),
    copilot: join(data, 'copilot'),
    claudeAccounts: join(data, 'claude-accounts'),
    // Per data directory: test servers beside daemons share preconfigured source IDs
    // but must not refresh
    // the same clone concurrently.
    skillSourcesCache: join(
      xdg('XDG_CACHE_HOME', '.cache'),
      'sillage',
      createHash('sha256').update(data).digest('hex').slice(0, 12),
      'skill-sources',
    ),
    webRoot: process.env.SILLAGE_WEB_ROOT ?? join(import.meta.dirname, '../../web/dist'),
  }
}

/** Missing configuration files are normal because every field has a default. Existing invalid files must fail startup rather than silently ignore settings users believe applied. */
export function loadConfig(): Config {
  const configPath =
    process.env.SILLAGE_CONFIG ?? join(xdg('XDG_CONFIG_HOME', '.config'), 'sillage/config.toml')

  let raw: unknown = {}
  try {
    raw = parseToml(readFileSync(configPath, 'utf8'))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error(`Configuration illisible (${configPath}): ${(err as Error).message}`)
    }
  }

  const input = camelizeKeys(raw)
  const parsed = configSchema.safeParse(input)
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')
    throw new Error(`Configuration invalide (${configPath}):\n${issues}`)
  }

  const config = parsed.data
  // Warned, not fatal: daemons restart unattended after an update, and a newly fatal typo would
  // stop a working install.
  for (const key of droppedKeys(input, config)) {
    const retired = RETIRED_KEYS[key]
    console.warn(retired
      ? `sillage: ${configPath}: ${key} has no effect and can be removed (${retired}).`
      : `sillage: ${configPath}: unknown setting ${key} is ignored.`)
  }

  // Containers should not need TOML files just to change bind addresses:
  // the Docker image sets SILLAGE_HOST=0.0.0.0 and users
  // adjust the port through environment variables.
  if (process.env.SILLAGE_HOST) config.server.host = process.env.SILLAGE_HOST
  if (process.env.SILLAGE_PORT) {
    const port = Number(process.env.SILLAGE_PORT)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(`SILLAGE_PORT invalide: ${process.env.SILLAGE_PORT}`)
    }
    config.server.port = port
  }
  if (process.env.SILLAGE_PREVIEW_PORT) {
    const port = Number(process.env.SILLAGE_PREVIEW_PORT)
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new Error(`SILLAGE_PREVIEW_PORT invalide: ${process.env.SILLAGE_PREVIEW_PORT}`)
    }
    config.previews.port = port
  }

  const { env, issues } = readEnv()
  return { ...config, paths: resolvePaths(configPath), env, envIssues: issues }
}

/**
 * Operational settings: how this process runs rather than what the instance does, set by the
 * service templates, the image, the Desktop launcher or by hand, and read outside this file. Each
 * keeps the variable and the default it always had. The modules that read theirs when they need
 * it (the browser engine at each launch, the update channel at each look) call `operationalEnv()`,
 * as they read `process.env` before, so a variable set by a test or a script still applies; the
 * startup log shows what they were when the daemon started (`Config.env`).
 *
 * A value that does not validate keeps what it did before this section existed: ignored for most,
 * used as given where ignoring it would send a request elsewhere (the GitHub API address), and
 * fatal only for the log level, which stopped the daemon before too.
 */
export interface OperationalEnv {
  /** `SILLAGE_LOG_LEVEL`, `info` by default; pino's levels, in any case. */
  logLevel: LogLevel
  /** `NODE_ENV=production`: JSON log lines; anything else gives pino-pretty's (a devDependency). */
  production: boolean
  /** `SILLAGE_PROFILE=desktop`, set by the Desktop launcher; anything else is Server. */
  profile: InstanceProfile
  /** `SILLAGE_HANDSHAKE_FD`: the Desktop launcher's inherited descriptor, 3 or above. */
  handshakeFd: number | null
  /** `SILLAGE_HEAP_MB`: the JavaScript memory the unit or the image gives `node`; the flag on the command line is what applies. */
  heapMb: number | null
  /** `SILLAGE_INSTALL_DIR`: the installer's layout, which enables built-in updates when this code runs from it. */
  installDir: string | null
  /** `SILLAGE_UPDATE_CHANNEL=docker`, set by the image: updates come from `docker pull`. */
  updateChannel: 'docker' | null
  /** `SILLAGE_BROWSER_EXECUTABLE`: the only Chromium the agents' browsers use, when the file exists. */
  browserExecutable: string | null
  /** `SILLAGE_GITHUB_API_URL`, `https://api.github.com` by default: UI checks point the board at a fake GitHub. */
  githubApiUrl: string
  /** `SILLAGE_MIGRATIONS`: the migrations folder, found next to the code otherwise. */
  migrations: string | null
}

export interface EnvIssue {
  variable: string
  value: string
  problem: string
  /** Stops the daemon, as it already did before this check (an unknown log level). */
  fatal?: boolean
}

const GITHUB_API = 'https://api.github.com'

/** Every operational setting from `source`, with what was refused or doubtful. No I/O: called at each use by some modules. */
export function readEnv(source: NodeJS.ProcessEnv = process.env): { env: OperationalEnv; issues: EnvIssue[] } {
  const issues: EnvIssue[] = []
  /** Unset and empty alike: every one of these treated an empty value as unset. */
  const read = (variable: string) => {
    const value = source[variable]
    return value === undefined || value === '' ? null : value
  }
  const refuse = (variable: string, value: string, problem: string, fatal = false) => {
    issues.push({ variable, value, problem, ...(fatal ? { fatal } : {}) })
  }

  let logLevel: LogLevel = 'info'
  const level = read('SILLAGE_LOG_LEVEL')
  if (level !== null) {
    // pino lowercases the level itself; anything else it refused when the server started.
    const lower = level.toLowerCase()
    if ((LOG_LEVELS as readonly string[]).includes(lower)) logLevel = lower as LogLevel
    else refuse('SILLAGE_LOG_LEVEL', level, `not a log level (${LOG_LEVELS.join(', ')})`, true)
  }

  const profileValue = read('SILLAGE_PROFILE')
  if (profileValue !== null && profileValue !== 'desktop' && profileValue !== 'server') {
    refuse('SILLAGE_PROFILE', profileValue, 'neither desktop nor server: running as Server')
  }

  const fd = read('SILLAGE_HANDSHAKE_FD')
  const fdNumber = fd === null ? Number.NaN : Number(fd)
  // Descriptors 0 to 2 are the process's own: the launcher's channel is the one after them.
  const handshakeFd = Number.isInteger(fdNumber) && fdNumber >= 3 ? fdNumber : null
  if (fd !== null && handshakeFd === null) refuse('SILLAGE_HANDSHAKE_FD', fd, 'not a descriptor of 3 or above')

  const heap = read('SILLAGE_HEAP_MB')
  // Written as the unit writes it: the update notice compares it with the `--max-old-space-size` flag.
  const heapMb = heap !== null && /^[1-9]\d*$/.test(heap) ? Number(heap) : null
  if (heap !== null && heapMb === null) refuse('SILLAGE_HEAP_MB', heap, 'not a whole number of megabytes')

  const installDir = read('SILLAGE_INSTALL_DIR')
  if (installDir !== null && !isAbsolute(installDir)) refuse('SILLAGE_INSTALL_DIR', installDir, 'not an absolute path: read from the working directory')

  const channel = read('SILLAGE_UPDATE_CHANNEL')
  if (channel !== null && channel !== 'docker') refuse('SILLAGE_UPDATE_CHANNEL', channel, 'only docker means anything: ignored')

  const github = read('SILLAGE_GITHUB_API_URL')?.replace(/\/+$/, '') || null
  // Used as given all the same: falling back to github.com would send a token meant for another forge there.
  if (github !== null && !/^https?:\/\/[^/]/.test(github)) refuse('SILLAGE_GITHUB_API_URL', maskCredentials(github), 'not an http(s) address: GitHub requests will fail')

  return {
    env: {
      logLevel,
      production: source.NODE_ENV === 'production',
      profile: profileValue === 'desktop' ? 'desktop' : 'server',
      handshakeFd,
      heapMb,
      installDir,
      updateChannel: channel === 'docker' ? 'docker' : null,
      browserExecutable: read('SILLAGE_BROWSER_EXECUTABLE'),
      githubApiUrl: github ?? GITHUB_API,
      migrations: read('SILLAGE_MIGRATIONS'),
    },
    issues,
  }
}

/** The operational settings now, for the modules that read their variable at each use. */
export function operationalEnv(source: NodeJS.ProcessEnv = process.env): OperationalEnv {
  return readEnv(source).env
}

/**
 * The effective settings the startup log shows once: where the daemon listens and keeps its data,
 * and every operational setting. None of them is a secret; an address could carry credentials
 * (`https://user:token@forge/api`), so those are masked.
 */
export function effectiveSettings(config: Config): Record<string, unknown> {
  const { env, server, previews, paths } = config
  return {
    profile: env.profile,
    host: server.host,
    port: server.port,
    // As `PreviewService` resolves it; Desktop opens no preview listener.
    previewPort: previews.port || server.port + 1,
    configFile: paths.config,
    dataDir: paths.data,
    webRoot: paths.webRoot,
    logLevel: env.logLevel,
    production: env.production,
    heapMb: env.heapMb,
    installDir: env.installDir,
    updateChannel: env.updateChannel,
    browserExecutable: env.browserExecutable,
    githubApiUrl: maskCredentials(env.githubApiUrl),
    migrations: env.migrations,
  }
}

/** `https://user:token@host/…` → `https://[redacted]@host/…`; anything else unchanged. */
export function maskCredentials(address: string): string {
  return address.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1[redacted]@')
}
