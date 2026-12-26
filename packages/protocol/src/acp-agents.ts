import { z } from 'zod'
import type { AgentMark } from './agent-marks.js'
import type { CliInstallStateDto } from './api.js'
import type { SlashCommandDto } from './commands.js'
import type { AcpAgentKey, BuiltinAgent } from './events.js'
import { referencedSecrets, secretNameSchema } from './secrets.js'

/**
 * Agents an administrator adds, driven over the Agent Client Protocol: what they are launched with,
 * what they answered, and the administrator's routes. docs/ACP-AGENTS.md holds the reasons.
 *
 * Type-only imports of `events.ts`: that file takes `acpOptionSchema` from here.
 */

// What is launched

const envNameSchema = z.string().max(256).regex(/^[A-Za-z_][A-Za-z0-9_]*$/)

/** Node refuses to start a program with a null character in its command line or its environment. */
const processText = (text: z.ZodString) => text.refine((value) => !value.includes('\0'), { message: 'Remove the null character.' })

/** Whole or absent: a secret glued to other text could not be recognised when it has to be masked. */
const envValueSchema = processText(z.string().max(8192))
  .refine((value) => referencedSecrets(value).length === 0 || /^\{\{\s*secret\.[A-Za-z0-9_]+\s*\}\}$/.test(value), {
    message: 'Use plain text, or exactly one {{secret.NAME}}.',
  })

export const acpLaunchSchema = z.object({
  /** Name looked up on the PATH, or absolute path. Empty for a registry agent, whose installation knows it. */
  command: processText(z.string().trim().max(4096)),
  /** Registry agent: added after the registry's own arguments. */
  args: z.array(processText(z.string().max(4096))).max(100).default([]),
  /** Plain text, or exactly one `{{secret.NAME}}`. */
  env: z.record(envNameSchema, envValueSchema).default({}),
  /** Names passed through from the server's environment although they look like secrets; also to the installer. */
  passEnv: z.array(envNameSchema).max(50).default([]),
  /** Lets `gh` act with the project's git access. Git itself never needs it. */
  githubToken: z.boolean().default(false),
  /** For an agent whose only sign-in is a command of its own (`goose configure`): replaces `args`. */
  signInArgs: z.array(processText(z.string().max(4096))).max(50).nullable().default(null),
}).strict()
export type AcpLaunch = z.infer<typeof acpLaunchSchema>

export interface AcpInstalledVersion {
  version: string
  distribution: 'binary' | 'npx' | 'uvx'
  /** `<key>/<random ID>`, relative to `paths.acpAgents`. Never contains a string of the registry. */
  directory: string
  command: string
  /** Through this Node, or as it is: read from the installed file, not guessed from the registry. */
  run: 'node' | 'direct'
  /** Options the first line of that file gives Node; empty for a program run as it is. */
  nodeArgs: string[]
  args: string[]
  env: Record<string, string>
  /** Digest computed on the downloaded file; null for npm and uv, which verify their own. */
  sha256: string | null
  /** The registry published that digest and it matched. */
  verified: boolean
  /** Who accepted a program whose digest nobody published. */
  consent: { userId: string; at: number } | null
  /** Packages that have an install script, as `name@version`; empty hides the second try. */
  scripts: { packages: string[]; ran: boolean }
  /** Optional dependencies that are missing, since npm may take nothing from a git repository here. */
  leftOut: string[]
}

export interface AcpInstall {
  registryId: string
  /** Null until a first installation succeeds: the entry it comes from is known all the same. */
  current: AcpInstalledVersion | null
  /** Kept for "Go back". */
  previous: AcpInstalledVersion | null
}

// What it answered

/** What an agent announced it can do. Something it did not announce is absent. */
export interface AcpAgentAbilities {
  load: boolean
  resume: boolean
  list: boolean
  deleteSession: boolean
  systemPrompt: boolean
  image: boolean
  embeddedContext: boolean
  additionalDirectories: boolean
  mcpHttp: boolean
  mcpSse: boolean
  steering: boolean
}

export const acpOptionSchema = z.object({
  id: z.string(),
  /** What `config` field it maps to; `other` goes in `config.options`. */
  role: z.enum(['model', 'effort', 'mode', 'other']),
  /** Where it was read, which decides the call that sets it and whether its answer can be read back. */
  source: z.enum(['config', 'legacy-mode', 'legacy-model']),
  name: z.string(),
  description: z.string().nullable(),
  type: z.enum(['select', 'boolean']),
  current: z.union([z.string(), z.boolean()]),
  choices: z.array(z.object({
    value: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    group: z.string().nullable(),
  })),
})
/** A setting the agent lets a session choose, in its own words. */
export type AcpOption = z.infer<typeof acpOptionSchema>

/** A way to sign in the agent offers. The command of a `terminal` one stays on the server. */
export interface AcpAuthMethod {
  id: string
  name: string
  description: string | null
  kind: 'agent' | 'terminal' | 'env'
  /** `env` only: the variables to fill, and where to get them (`https:` only). */
  variables: { name: string; label: string | null; secret: boolean; optional: boolean }[]
  link: string | null
}

/** What the agent answered last: stored, so that listing agents starts none of them. */
export interface AcpHandshake {
  /** Definition (`acp_agents.revision`) that answered. */
  revision: number
  at: number
  outcome: 'ready' | 'sign_in' | 'protocol' | 'failed'
  /** The last answer that worked, kept through a later failure. */
  agent: { name: string; title: string | null; version: string } | null
  capabilities: AcpAgentAbilities | null
  authMethods: AcpAuthMethod[]
  /** Written by a check only: the empty folder, nothing set. A session never adds to them. */
  options: AcpOption[]
  commands: SlashCommandDto[]
}

export type AcpCheckStage = 'command' | 'start' | 'initialize' | 'session'

/** The last failure before a session opened, redacted; erased by the next success. Administrators only. */
export interface AcpFailure {
  at: number
  code: string
  stage: AcpCheckStage
  message: string
  stderr: string
}

/** `unchecked` and `check_failed` can still be used: the session itself gives the real answer. */
export type AcpAgentState =
  | 'ready'
  | 'unchecked'
  | 'installing'
  | 'not_installed'
  | 'not_found'
  | 'sign_in_required'
  | 'check_failed'
  | 'disabled'

// Codes and notices

/** Why an added agent cannot be used. A member reads these, so they name no command, path or variable. */
export type AcpUseErrorCode =
  | 'agent_not_found'
  | 'agent_removed'
  | 'agent_disabled'
  | 'agent_not_installed'
  | 'agent_secret_missing'
  | 'agent_builtin_only'
  | 'agent_sessions_unsupported'
  | 'acp_sign_in_required'
  | 'acp_protocol_unsupported'
  | 'acp_start_failed'
  | 'acp_turn_failed'

/** Why the administrator's change to an agent is refused. */
export type AcpSettingsErrorCode =
  | 'agent_busy'
  | 'agent_already_added'
  | 'agent_restorable'
  | 'agent_secret_exists'
  | 'agent_command_unsupported'
  | 'agent_secret_in_clear'
  | 'agent_secret_in_args'

/** Why the registry, or an installation from it, does not go through. */
export type AcpRegistryErrorCode =
  | 'agent_registry_unavailable'
  | 'agent_registry_entry_unknown'
  | 'agent_registry_entry_changed'
  | 'agent_consent_required'
  | 'agent_digest_mismatch'
  | 'agent_digest_changed'
  | 'agent_archive_refused'
  | 'agent_package_refused'
  | 'agent_build_required'
  | 'agent_disk_full'
  | 'agent_install_interrupted'
  | 'agent_update_refused'
  | 'agent_no_previous_version'

/** Why a sign-in does not start or go on. */
export type AcpSignInErrorCode = 'agent_sign_in_running' | 'sign_in_callback_invalid'

/** Notice journaled when the agent kept another value than the one asked for. */
export const ACP_OPTION_NOTICE = 'acp_option_not_applied'
/** Notice journaled when a session could only open without some MCP servers. */
export const ACP_MCP_NOTICE = 'acp_mcp_not_started'
/** Notice journaled when a first turn ends and Sillage's own MCP server was never started. */
export const ACP_TOOLS_NOTICE = 'acp_tools_not_seen'
/** Notice journaled when a new native session took over the conversation. */
export const ACP_SESSION_NOTICE = 'acp_session_not_reopened'

/** `details` of these notices, `agent` being the name it had then. */
export interface AcpNoticeDetails {
  [ACP_OPTION_NOTICE]: { agent: string; requested: string; kept: string; reason: string | null }
  [ACP_MCP_NOTICE]: { agent: string; servers: string[] }
  [ACP_TOOLS_NOTICE]: { agent: string }
  [ACP_SESSION_NOTICE]: { agent: string; formerSessionId: string }
}

// The administrator's routes

const agentNameSchema = z.string().trim().min(1).max(60)
/** Values to store with the definition, by secret name. They go in and never come out. */
const secretValuesSchema = z.record(secretNameSchema, processText(z.string().min(1))).default({})
/** Stored secrets this request may overwrite: any other name already taken refuses it. */
const secretNamesSchema = z.array(secretNameSchema).default([])
/** That of the plan an administrator read: nothing else is installed, whatever the registry says by then. */
const fingerprintSchema = z.string()
/** Accepts a program whose digest the registry does not publish. */
const unverifiedSchema = z.boolean().default(false)

export const createAcpAgentBodySchema = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('command'),
    name: agentNameSchema,
    launch: acpLaunchSchema,
    secrets: secretValuesSchema,
    replaceSecrets: secretNamesSchema,
    /** Refuses the removed agent of that name offered for restoration. */
    asNew: z.boolean().default(false),
  }).strict(),
  z.object({
    source: z.literal('registry'),
    registryId: z.string(),
    version: z.string(),
    fingerprint: fingerprintSchema,
    name: agentNameSchema.optional(),
    launch: acpLaunchSchema.partial().default({}),
    secrets: secretValuesSchema,
    replaceSecrets: secretNamesSchema,
    unverified: unverifiedSchema,
    /** Also refuses an entry one of the agents comes from. */
    asNew: z.boolean().default(false),
  }).strict(),
])
export type CreateAcpAgentBody = z.infer<typeof createAcpAgentBodySchema>

/** `launch` is replaced as a whole. */
export const updateAcpAgentBodySchema = z.object({
  name: agentNameSchema.optional(),
  enabled: z.boolean().optional(),
  launch: acpLaunchSchema.optional(),
  secrets: secretValuesSchema,
  replaceSecrets: secretNamesSchema,
}).strict()
export type UpdateAcpAgentBody = z.infer<typeof updateAcpAgentBodySchema>

/** Nothing of it is stored, secrets included. */
export const testAcpAgentBodySchema = z.object({ launch: acpLaunchSchema, secrets: secretValuesSchema }).strict()
export type TestAcpAgentBody = z.infer<typeof testAcpAgentBodySchema>

export const installAcpAgentBodySchema = z.object({
  version: z.string(),
  fingerprint: fingerprintSchema,
  unverified: unverifiedSchema,
  /** The new digest of a version whose file changed since it was accepted. */
  acceptDigest: z.string().optional(),
  /** Packages whose code may run during the installation, as a former try named them. */
  scripts: z.array(z.string()).default([]),
}).strict()
export type InstallAcpAgentBody = z.infer<typeof installAcpAgentBodySchema>

export interface AcpAgentDto {
  key: AcpAgentKey
  name: string
  source: 'command' | 'registry'
  enabled: boolean
  state: AcpAgentState
  /** `env` holds references, never what they resolve to. */
  launch: AcpLaunch
  /** Names of the server's variables that look like secrets and are not passed. */
  withheldEnv: string[]
  resolvedPath: string | null
  missingSecrets: string[]
  /** An installation whose files are gone, as after a restoration of the database alone, is told as absent. */
  install: AcpInstall | null
  installState: CliInstallStateDto
  update: { version: string } | null
  handshake: AcpHandshake | null
  failure: AcpFailure | null
  vendor: string | null
  description: string | null
  website: string | null
  mark: AgentMark | null
  runningTurns: number
  createdAt: number
  updatedAt: number
}

export interface AcpRemovedAgentDto {
  key: AcpAgentKey
  name: string
  source: 'command' | 'registry'
  /** The entry it came from, which restores it. */
  registryId: string | null
  removedAt: number
  /** What restoring would make live again. Counts only: tokens belong to other people too. */
  conversations: number
  tokens: number
  schedules: number
}

export interface AcpAgentListDto {
  agents: AcpAgentDto[]
  removed: AcpRemovedAgentDto[]
}

/** "Ready" means that a session opens; only a first message proves the rest. */
export type AcpCheckDto =
  | { outcome: 'ready' | 'sign_in'; ms: number; handshake: AcpHandshake }
  | { outcome: 'protocol'; ms: number; offered: number | null }
  | { outcome: 'failed'; ms: number; failure: AcpFailure }

// Sign-in

const terminalSizeSchema = z.object({
  columns: z.number().int().min(20).max(500),
  rows: z.number().int().min(5).max(200),
})

export const startAcpSignInBodySchema = terminalSizeSchema.partial().extend({
  /** One of `authMethods`, or empty for the command the administrator gave (`signInArgs`). */
  methodId: z.string(),
  /** `env` method: what was typed, by variable. */
  values: z.record(envNameSchema, processText(z.string())).optional(),
  /** Stored secrets these values may overwrite, beside those only this agent uses. */
  replaceSecrets: z.array(secretNameSchema).optional(),
}).strict()
export type StartAcpSignInBody = z.infer<typeof startAcpSignInBodySchema>

/** What was typed, or the new size of the screen. */
export const acpSignInInputBodySchema = z.union([
  z.object({ data: z.string().max(65_536) }).strict(),
  terminalSizeSchema.strict(),
])
export type AcpSignInInputBody = z.infer<typeof acpSignInInputBodySchema>

/** The address the browser ended on, pasted back from another device. */
export const acpSignInCallbackBodySchema = z.object({ url: z.string().max(8192) }).strict()

/** The attempt to end, by its `startedAt`: whoever saw an older one ends nothing. */
export const endAcpSignInQuerySchema = z.object({ startedAt: z.coerce.number().int() })

export interface AcpSignInDto {
  methodId: string
  phase: 'running' | 'checking' | 'done' | 'failed'
  /** `done` only. False when the agent already opened sessions before, or changed meanwhile: nothing proves the key yet. */
  proven: boolean
  /** `terminal` only: the current screen as text, never journaled nor logged. */
  screen: { rows: string[]; columns: number } | null
  /** Found in the output, the address to open. */
  url: string | null
  /** A code to copy, when the output shows one. */
  code: string | null
  /** The address returns to this machine's loopback: from another device, paste it back. */
  callback: boolean
  error: string | null
  startedAt: number
  expiresAt: number
}

// Registry

export interface AcpRegistryDto {
  fetchedAt: number
  /** The network failed and this is the stored copy. */
  stale: boolean
  entries: {
    id: string
    name: string
    version: string
    description: string
    authors: string[]
    license: string | null
    website: string | null
    repository: string | null
    mark: AgentMark | null
    /** This entry is one of the six: shown last, linked to that agent's page, not addable. */
    builtin: BuiltinAgent | null
    installed: AcpAgentKey | null
    /** What would be installed here, or why nothing can be. */
    distribution: { kind: 'binary' | 'npx' | 'uvx'; verified: boolean } | null
    unavailable: 'platform' | 'uv_missing' | 'bzip2_missing' | 'command_unsupported' | null
  }[]
}

/** What the confirmation shows before an installation. */
export interface AcpInstallPlanDto {
  version: string
  /** Of what would be installed, how it would start and who publishes it. */
  fingerprint: string
  kind: 'binary' | 'npx' | 'uvx'
  verified: boolean
  /** Exact download address, or package name and its index. */
  from: string
  authors: string[]
  /** Read from the package's own manifest. A warning, not a refusal: npm itself only warns. */
  node: { required: string; present: string } | null
}

// What looks like a secret

const SENSITIVE_PART = /TOKEN|SECRET|PASSW|CREDENTIAL|APIKEY|AUTHORIZATION|PRIVATE_KEY/
const SENSITIVE_WORD = /(?:^|_)(?:KEY|PAT|PASS|DSN|AUTH|JWT|COOKIE)(?:_|$)/
/** Limits, not credentials: `GOOSE_MAX_TOKENS`. */
const LIMIT = /_TOKENS$/
/** What git or the network stops working without, an address with a password included. */
const PLUMBING = /_(?:SOCK|PROXY)$|^GIT_CONFIG_/

/**
 * A variable whose name says credential: it is not passed to an added agent unasked, which could
 * spend on it, and its value is not stored in clear. Apart from the rule of MCP servers (`mcp.ts`),
 * which judges what an agent proposes and must not move with this one.
 */
export function isSensitiveName(name: string): boolean {
  const upper = name.toUpperCase()
  return (SENSITIVE_PART.test(upper) || SENSITIVE_WORD.test(upper)) && !LIMIT.test(upper) && !PLUMBING.test(upper)
}

/** How the credentials of common providers start. Long enough not to take `sk_SK.UTF-8` for one. */
const KNOWN_CREDENTIAL = new RegExp(`^(?:${[
  'sk-[\\w-]{12}', 'sk_(?:live|test)_', 'gh[opsur]_\\w{20}', 'github_pat_\\w{20}', 'glpat-[\\w-]{20}', 'xox[a-z]-[\\w-]{10}',
  'xai-\\w{20}', 'gsk_\\w{20}', 'hf_\\w{20}', 'npm_\\w{30}', 'pplx-\\w{20}', 'nvapi-[\\w-]{20}', 'A[KS]IA[A-Z0-9]{16}',
  'AIza[\\w-]{30}', 'ya29\\.', 'eyJ[\\w-]+\\.', 'Bearer\\s', '-----BEGIN [A-Z ]*PRIVATE KEY',
].join('|')})`)
const URL_WITH_PASSWORD = /^[a-z][a-z0-9+.-]*:\/\/[^\s/?#:@]*:[^\s/?#@]+@/i

/** A value recognised as a credential whatever holds it, which is how `DATABASE_URL` is caught. */
export function isSensitiveValue(value: string): boolean {
  return KNOWN_CREDENTIAL.test(value) || URL_WITH_PASSWORD.test(value)
}

/** An environment variable that looks like a secret, by its name or its value. */
export function isSensitiveVariable(name: string, value: string): boolean {
  return isSensitiveName(name) || (isSensitiveValue(value) && !PLUMBING.test(name.toUpperCase()))
}

/** What `secretNameSchema` accepts. */
const MAX_SECRET_NAME_CHARS = 64

/**
 * The secret made for a variable of an agent: `ACP_GOOSE_OPENAI_API_KEY`. It starts with the agent's
 * key, which tells the ones its removal deletes. A name too long ends with a digest of the whole, since
 * two of them may start alike.
 */
export function acpSecretName(key: AcpAgentKey, variable: string): string {
  const name = `${key.toUpperCase().replaceAll('-', '_')}_${variable}`
  if (name.length <= MAX_SECRET_NAME_CHARS) return name
  let digest = 0
  for (let index = 0; index < name.length; index++) digest = (Math.imul(digest, 31) + name.charCodeAt(index)) >>> 0
  const end = `_${digest.toString(16).toUpperCase().padStart(8, '0')}`
  return name.slice(0, MAX_SECRET_NAME_CHARS - end.length) + end
}
