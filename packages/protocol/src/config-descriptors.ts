import type {
  AgentConfig,
  AntigravityPermissionMode,
  ClaudePermissionMode,
  GrokPermissionMode,
} from './agent-config.js'
import { builtinRow, isAcpAgent, type AgentKind, type BuiltinAgent } from './events.js'

/**
 * Notions every CLI's configuration carries under its own vocabulary: the effort, and how far a
 * session goes without asking a person.
 *
 * Configurations keep each CLI's native terms (`agent-config.ts`). These tables say where a
 * shared notion lives in each vocabulary, so readers ask the table instead of branching on the
 * CLI's name. They are exhaustive: a new CLI fails compilation until it has a row, rather than
 * falling silently into another CLI's case.
 */

/** One CLI's configuration. */
export type AgentConfigOf<K extends AgentKind> = Extract<AgentConfig, { agent: K }>

/** Fields of a CLI's configuration that hold a string. */
type StringFieldOf<K extends AgentKind> = {
  [F in keyof AgentConfigOf<K>]-?: AgentConfigOf<K>[F] extends string ? F : never
}[keyof AgentConfigOf<K>]

/**
 * Effort field name in each CLI's configuration.
 *
 * Named, not translated: Claude's `effort` is an enum, OpenCode's `variant` and the others'
 * `reasoningEffort` are catalog strings where `CLI_DEFAULT` lets the CLI choose. The `satisfies`
 * clause checks that each name is a string field of that CLI's configuration, which
 * `effortOf` and `withEffort` rely on.
 */
export const EFFORT_FIELD = {
  claude: 'effort',
  codex: 'reasoningEffort',
  opencode: 'variant',
  grok: 'reasoningEffort',
  antigravity: 'reasoningEffort',
  copilot: 'reasoningEffort',
} as const satisfies { [K in BuiltinAgent]: StringFieldOf<K> }

/** Name of the field holding the effort in an agent's configuration, for callers that write it by name. */
export function effortFieldOf(agent: AgentKind): string {
  return builtinRow<string>(EFFORT_FIELD, agent) ?? 'effort'
}

/** The effort a configuration asks for, in its CLI's words; empty when the CLI chooses (`CLI_DEFAULT`). */
export function effortOf(config: AgentConfig): string {
  return (config as Record<string, unknown>)[effortFieldOf(config.agent)] as string
}

/**
 * The configuration with another effort. A level Claude's enum does not know passes through:
 * validation (`agentConfigSchema`) refuses it where the configuration is checked, which is where
 * the caller can say why.
 */
export function withEffort<C extends AgentConfig>(config: C, effort: string): C {
  return { ...config, [effortFieldOf(config.agent)]: effort }
}

/**
 * Who stands between a session and its actions, read from its configuration:
 * - `asks`: the session pauses for a person before writing or running what its CLI guards;
 * - `unsandboxed`: it still pauses for a person on what its policy guards, but the configuration
 *   lifts the sandbox its CLI otherwise runs in, so nothing confines what the policy lets through
 *   (Codex's `untrusted` in `danger-full-access` still asks before any command it does not know
 *   to be safe);
 * - `autonomous`: nothing waits for a person. The mode allows everything, a model judges in a
 *   person's place, or there is no sandbox and the policy is the CLI's own, unknown here;
 * - `mixed`: neither. Some actions go through while others still ask or are refused, or the
 *   CLI's own settings decide and Sillage cannot read them;
 * - `unknown`: an agent an administrator added, whose modes are words nobody checked (`auto`,
 *   `yolo`, `code`). Reading a guarantee into them would make Sillage vouch for it.
 *
 * The task API requires the `tasks:autonomous` scope for `autonomous`, `unsandboxed` and `unknown`
 * (`isPermissiveConfig`): what runs unasked is, or may be, unconfined. An agent that launches a
 * session is told it will ask for `asks` and `unsandboxed` (`describePermissions` on the server),
 * so it does not take a pending approval for progress. Both read this one table, so they cannot
 * drift apart.
 */
export type PermissionPosture = 'asks' | 'unsandboxed' | 'autonomous' | 'mixed' | 'unknown'

/**
 * Tables over the permission modes, rather than comparisons: a mode a CLI adds fails compilation
 * here until someone decides its posture.
 */
const CLAUDE_POSTURE: Record<ClaudePermissionMode, PermissionPosture> = {
  manual: 'asks',
  // Claude decides and asks when unsure.
  auto: 'mixed',
  acceptEdits: 'mixed',
  // Analysis only, then a plan the user approves.
  plan: 'mixed',
  // Refuses, without asking, whatever no rule allows.
  dontAsk: 'mixed',
  bypassPermissions: 'autonomous',
}

const GROK_POSTURE: Record<GrokPermissionMode, PermissionPosture> = {
  default: 'asks',
  plan: 'asks',
  // A classifier decides without asking, which an unattended caller cannot tell from no guard.
  auto: 'autonomous',
  bypassPermissions: 'autonomous',
}

const ANTIGRAVITY_POSTURE: Record<AntigravityPermissionMode, PermissionPosture> = {
  default: 'asks',
  // Writes go through without asking; commands still ask.
  auto_edit: 'mixed',
  yolo: 'autonomous',
}

export const PERMISSION_POSTURE: { [K in BuiltinAgent]: (config: AgentConfigOf<K>) => PermissionPosture } = {
  claude: (config) => CLAUDE_POSTURE[config.permissionMode],
  codex: ({ askForApproval, sandbox }) => {
    if (askForApproval === 'never') return 'autonomous'
    const unconfined = sandbox === 'danger-full-access'
    // `CLI_DEFAULT` sends no policy: config.toml's applies, which Sillage does not read here.
    // Without a sandbox either, nothing says anything will ask.
    if (askForApproval === '') return unconfined ? 'autonomous' : 'mixed'
    // Asking policies keep asking without the sandbox, but what they let through runs on the
    // whole machine (`on-request` leaves that to the model): the task API counts it as shell access.
    return unconfined ? 'unsandboxed' : 'asks'
  },
  opencode: ({ permissions: { edit, bash } }) => {
    if (edit === 'ask' || bash === 'ask') return 'asks'
    // No Sillage rule (`CLI_DEFAULT`) counts as allowing: opencode allows unless machine
    // settings, which cannot be known here, say otherwise.
    return edit !== 'deny' && bash !== 'deny' ? 'autonomous' : 'mixed'
  },
  grok: (config) => GROK_POSTURE[config.permissionMode],
  antigravity: (config) => ANTIGRAVITY_POSTURE[config.permissionMode],
  // Autopilot turns `allow_all` on by itself; its `auto` is a model judge, not a person.
  copilot: ({ mode, allowAll }) => (allowAll === 'off' && mode !== 'autopilot' ? 'asks' : 'autonomous'),
}

export function permissionPosture(config: AgentConfig): PermissionPosture {
  if (isAcpAgent(config.agent)) return 'unknown'
  // TypeScript cannot tie the row to the configuration's own CLI; the mapped type above does.
  return (PERMISSION_POSTURE[config.agent] as (config: AgentConfig) => PermissionPosture)(config)
}
