import { z } from 'zod'
import type { ModeKind } from '@sillage/codex-bindings'
import type { AskForApproval, SandboxMode } from '@sillage/codex-bindings/v2'
import { ChosenSchema } from './chosen-schema.js'
import { acpAgentKeySchema, isAcpAgent, type AcpAgentKey, type AgentKind, type BuiltinAgent } from './events.js'

/**
 * Conversation settings, per CLI.
 *
 * Deliberately not unified: Claude's permission mode and Codex's approval/sandbox pair are
 * different concepts. The UI uses each CLI's native vocabulary instead of inventing a
 * misleading abstraction.
 */

export const claudePermissionModeSchema = z.enum([
  'manual',
  'auto',
  'acceptEdits',
  'plan',
  'dontAsk',
  'bypassPermissions',
])
export type ClaudePermissionMode = z.infer<typeof claudePermissionModeSchema>

export const claudeEffortSchema = z.enum(['low', 'medium', 'high', 'xhigh', 'max'])

/**
 * Mounts Sillage's MCP server, giving the agent access to project history.
 *
 * Enabled by default: this is what the platform adds over launching the CLI directly. Can be
 * disabled per conversation when this memory is unhelpful, or instance-wide in `config.toml`.
 * Shared by both CLIs, as the server depends on neither.
 */
const sillageMcpSchema = z.boolean().default(true)

/**
 * Delivers Sillage's global and project skill library to the session.
 *
 * One switch, not one per skill: an uninvoked skill costs only its description in context. Can
 * be disabled instance-wide in `config.toml`. Changing it restarts Claude sessions because
 * plugins are launch-time options; Codex applies it live.
 */
const skillLibrarySchema = z.boolean().default(true)

export const claudeConfigSchema = z.object({
  agent: z.literal('claude'),
  model: z.string(),
  effort: claudeEffortSchema,
  permissionMode: claudePermissionModeSchema,
  additionalDirectories: z.array(z.string()).default([]),
  /** MCP registry server IDs enabled for this conversation. */
  mcpServers: z.array(z.string()).default([]),
  sillageMcp: sillageMcpSchema,
  skillLibrary: skillLibrarySchema,
  /**
   * Ignores servers declared in CLI files (`~/.claude.json`, `.mcp.json`, claude.ai
   * connectors), keeping only Sillage's servers.
   *
   * Disabled by default: automatic isolation would silently hide servers the user configured.
   * Claude-specific; Codex has no equivalent, and its `config.toml` and built-in `codex_apps`
   * remain anyway.
   */
  strictMcp: z.boolean().default(false),
  /**
   * Claude Code fast mode: the same model with faster replies, billed separately.
   *
   * On a subscription, usage draws on usage credits outside plan quotas. The first fast-mode
   * turn repays the entire context at that rate, once per conversation, so this is best chosen
   * at the start rather than toggled. Only some models support it (`supportsFastMode` in the
   * catalog); enabling it on another switches the CLI to Opus. The SDK must opt in: probing
   * showed that `/fast` in a headless session replies “unavailable”.
   */
  fastMode: z.boolean().default(false),
  /**
   * Claude Code Ultracode: multi-agent workflow orchestration for every background task,
   * treating token cost as unconstrained. The “ultracode” keyword enables it for one turn; this
   * setting holds for the entire session. Session-local, never written to CLI files. Since
   * Claude Code 2.1.284 it no longer forces `xhigh` effort and works at any level, but the CLI
   * still limits it to models supporting `xhigh` (probed on 2.1.296: available to Haiku 5.5,
   * rejected for Haiku 4.5 and Sonnet 4.6).
   */
  ultracode: z.boolean().default(false),
  /**
   * Claude Code's next-message suggestion after each turn. Each one is an extra model request
   * that rereads the whole context from cache, so its cost grows with the conversation (measured
   * 27 Nov 2026: one ~33k-token cache read per turn on a small session). The interactive CLI shows
   * none by default, hence off. Launch-only: the SDK takes it as a query option.
   */
  promptSuggestions: z.boolean().default(false),
  /**
   * Claude Code's OS sandbox for Bash (bubblewrap and socat on Linux, Seatbelt on macOS): commands
   * write only inside the workspace and reach the network through a filtering proxy, and confined
   * commands run without a permission prompt. Required once asked for: a host that cannot run it
   * refuses the session rather than running Bash unconfined (`ClaudeSandboxSupportDto` says so
   * beforehand). Launch-only, like the other query options.
   */
  bashSandbox: z.boolean().default(false),
  /**
   * CLI output style (`Concise`, `Explanatory`, etc.) from the catalog. Empty leaves the
   * default style.
   */
  outputStyle: z.string().default(''),
  /**
   * Advisor model (`/advisor`) the primary model can consult during work. Empty disables it:
   * each consultation is an additional call.
   */
  advisorModel: z.string().default(''),
  /**
   * Model that runs WebSearch and summarizes its results (`CLAUDE_CODE_WEB_SEARCH_MODEL`, CLI 2.1.349
   * and later; earlier CLIs ignore it silently): an alias, a full model ID, or `inherit` for the
   * model that asked for the search. Empty leaves the CLI default. An environment variable, read
   * once at launch: changing it restarts the session, like `account`.
   */
  webSearchModel: z.string().default(''),
  /**
   * Safeguards for unattended sessions, designed for the task API: cumulative dollar cost and
   * model-call count beyond which the CLI closes the turn with an error
   * (`error_max_budget_usd`, `error_max_turns`). Counted per process: restarting a session for
   * a setting change resets them. `null` imposes no limit, the default for human conversations;
   * the composer does not expose them.
   */
  maxBudgetUsd: z.number().positive().nullable().default(null),
  maxTurns: z.number().int().positive().nullable().default(null),
  /**
   * Sillage Claude account whose token is passed to the session; `null` uses CLI login
   * (`/login`). An ID rather than the token: configuration reaches the browser while the token
   * stays encrypted in the database. Changing it restarts the session because the CLI reads its
   * token only at launch.
   */
  account: z.string().nullable().default(null),
})
export type ClaudeConfig = z.infer<typeof claudeConfigSchema>

/**
 * The Codex values below are not chosen by Sillage: they must match `@sillage/codex-bindings`,
 * generated by the installed binary. Type assertions at the end of this file fail compilation
 * if they diverge, preventing the approximate copies previously kept here.
 */

/** Object variant of `AskForApproval`, configuring each safeguard separately. */
export const codexGranularApprovalSchema = z.object({
  granular: z.object({
    sandbox_approval: z.boolean(),
    rules: z.boolean(),
    skill_approval: z.boolean(),
    request_permissions: z.boolean(),
    mcp_elicitations: z.boolean(),
  }),
})

export const codexApprovalNameSchema = z.enum(['untrusted', 'on-request', 'never'])

export type CodexApprovalName = z.infer<typeof codexApprovalNameSchema>

/**
 * Faithful to the protocol: the drift assertion compares this schema with generated
 * `AskForApproval`. It must accept only what Codex accepts.
 */
export const codexApprovalSchema = z.union([
  codexApprovalNameSchema,
  codexGranularApprovalSchema,
])

/**
 * What Sillage accepts in conversation configuration: the protocol plus the `CLI_DEFAULT`
 * sentinel.
 *
 * `thread/start` and `turn/start` declare nullable `approvalPolicy`; null means “use the
 * CLI-configured policy”. The sentinel expresses exactly that, as it does for model and effort.
 *
 * Long-deprecated `on-failure` disappeared from the protocol in Codex 0.146. Older
 * conversations still store it: read it as the closest option, `on-request`, rather than making
 * them unreadable.
 */
export const codexApprovalConfigSchema = z.preprocess(
  (value) => (value === 'on-failure' ? 'on-request' : value),
  z.union([z.literal(''), codexApprovalNameSchema, codexGranularApprovalSchema]),
)

export const codexSandboxSchema = z.enum([
  'read-only',
  'workspace-write',
  'danger-full-access',
])

/**
 * `ReasoningEffort` is a free-form string in the protocol: supported levels depend on the model
 * and are reported by `model/list` (`supportedReasoningEfforts`). Any fixed enumeration here
 * would be invented.
 */
export const codexEffortSchema = z.string()

/**
 * Codex collaboration mode, equivalent to Claude's Plan mode.
 *
 * Not a Sillage invention: `turn/start` carries it behind the `experimentalApi` capability, and
 * it determines model-accessible tools. In `default`, the CLI router rejects
 * `request_user_input`, so the agent cannot ask a multiple-choice question and falls back to a
 * written list in its reply.
 */
export const codexModeSchema = z.enum(['plan', 'default'])
export type CodexMode = z.infer<typeof codexModeSchema>

/**
 * Network access inside the Codex sandbox (`read-only` and `workspace-write`; full access has no
 * sandbox). Sillage must send an explicit `sandboxPolicy` on every turn to pass worktree roots,
 * which overrides `[sandbox_workspace_write] network_access` from `config.toml`. The empty string
 * (`CLI_DEFAULT`) reads that setting through `config/read` instead, so the user's file wins and
 * Codex's own default (off) applies without one. `read-only` has no such key in `config.toml`:
 * the sentinel means off there.
 *
 * Replaces `webSearch`, which drove this flag under a misleading name and had no control in the
 * interface: every stored value is the `false` default, read as the sentinel by dropping the key.
 */
export const codexNetworkAccessSchema = z.enum(['', 'on', 'off'])
export type CodexNetworkAccess = z.infer<typeof codexNetworkAccessSchema>

/**
 * Who reviews the approval requests Codex raises (sandbox escapes, network access, MCP calls):
 * `user` brings them to Sillage's permission cards, `auto_review` hands them to a reviewer
 * sub-agent that allows or denies by risk, using quota of its own. The empty string
 * (`CLI_DEFAULT`) follows `approvals_reviewer` in config.toml or a managed requirement, else means
 * `user`: the runner names it, since Codex's own pick when told nothing changes between releases
 * (`auto_review` in 0.175 and since 0.180). The protocol's third value, `guardian_subagent`, is the legacy name of `auto_review` and is not
 * offered.
 */
export const codexApprovalsReviewerSchema = z.enum(['', 'user', 'auto_review'])
export type CodexApprovalsReviewer = z.infer<typeof codexApprovalsReviewerSchema>

export const codexConfigSchema = z.object({
  agent: z.literal('codex'),
  /** Empty means “CLI default model”, resolved at creation. */
  model: z.string(),
  reasoningEffort: codexEffortSchema,
  collaborationMode: codexModeSchema.default('default'),
  askForApproval: codexApprovalConfigSchema,
  approvalsReviewer: codexApprovalsReviewerSchema.default(''),
  sandbox: codexSandboxSchema,
  networkAccess: codexNetworkAccessSchema.default(''),
  /**
   * Speed tier id from the model's catalog entry (`priority`, `ultrafast`), `default` for standard
   * speed, or `CLI_DEFAULT` for config.toml's `service_tier` (standard without one). Faster tiers
   * use more quota. Sent on every turn, so a change applies to the next one.
   */
  serviceTier: z.string().default(''),
  additionalDirectories: z.array(z.string()).default([]),
  /** MCP registry server IDs enabled for this conversation. */
  mcpServers: z.array(z.string()).default([]),
  sillageMcp: sillageMcpSchema,
  skillLibrary: skillLibrarySchema,
  /**
   * Sillage Codex account whose home is passed to the session (`CODEX_HOME`); `null` uses CLI
   * login. Same purpose as `ClaudeConfig.account`; changing it restarts the app-server, which
   * reads its home only at launch.
   */
  account: z.string().nullable().default(null),
})
export type CodexConfig = z.infer<typeof codexConfigSchema>

/**
 * opencode rule for a tool family: ask, allow or deny.
 *
 * The empty string is the `CLI_DEFAULT` sentinel: Sillage sets no rule and the user's
 * `opencode.json` rule applies (otherwise opencode allows it). Values come from OpenAPI
 * `PermissionActionConfig`.
 */
export const opencodePermissionSchema = z.enum(['', 'ask', 'allow', 'deny'])
export type OpencodePermission = z.infer<typeof opencodePermissionSchema>

/**
 * Tool families configured by Sillage. opencode knows others (`read`, `task`, `skill`, etc.);
 * they retain CLI rules, since exposing everything would create a settings screen nobody reads.
 */
export const opencodePermissionsSchema = z.object({
  edit: opencodePermissionSchema.default('ask'),
  bash: opencodePermissionSchema.default('ask'),
  webfetch: opencodePermissionSchema.default(''),
})
export type OpencodePermissions = z.infer<typeof opencodePermissionsSchema>

export const opencodeConfigSchema = z.object({
  agent: z.literal('opencode'),
  /** `provider/model`, as written by opencode. Empty uses the CLI default. */
  model: z.string(),
  /**
   * Model variant (`low`, `high`, `max`, etc.), equivalent to effort in the other two CLIs.
   * Free-form string: each model lists its variants in the catalog.
   */
  variant: z.string().default(''),
  /**
   * Primary opencode agent leading the turn: `build`, `plan`, or a user-defined agent.
   * Equivalent to Codex's `collaborationMode`, but with an open-ended list. Named this way
   * because `agent` is already the discriminant.
   */
  primaryAgent: z.string().default('build'),
  permissions: opencodePermissionsSchema.default({}),
  additionalDirectories: z.array(z.string()).default([]),
  /** MCP registry server IDs enabled for this conversation. */
  mcpServers: z.array(z.string()).default([]),
  sillageMcp: sillageMcpSchema,
  skillLibrary: skillLibrarySchema,
})
export type OpencodeConfig = z.infer<typeof opencodeConfigSchema>

/**
 * Grok Build modes exposed by ACP (probed on 1.0.62): `default` asks before writing or
 * executing, `auto` lets a classifier decide, `bypassPermissions` is its `yoloMode`, and `plan`
 * forbids writes until plan approval. The TUI's `--permission-mode` supports others
 * (`acceptEdits`, `dontAsk`) not relayed by ACP.
 */
export const grokPermissionModeSchema = z.enum(['default', 'auto', 'plan', 'bypassPermissions'])
export type GrokPermissionMode = z.infer<typeof grokPermissionModeSchema>

export const grokConfigSchema = z.object({
  agent: z.literal('grok'),
  /** Grok catalog ID (`grok-4.6`, etc.). Empty uses the CLI default. */
  model: z.string(),
  /**
   * Reasoning effort from the model's supported levels (`low` → `xhigh` on grok-4.6, no `xhigh`
   * on grok-4.5). Free-form for the same reason as Codex: the list depends on the model.
   */
  reasoningEffort: z.string().default(''),
  permissionMode: grokPermissionModeSchema.default('default'),
  /** Web search and page reading, enabled by Grok by default (`--disable-web-search`). */
  webSearch: z.boolean().default(true),
  additionalDirectories: z.array(z.string()).default([]),
  /** MCP registry server IDs enabled for this conversation. */
  mcpServers: z.array(z.string()).default([]),
  sillageMcp: sillageMcpSchema,
  skillLibrary: skillLibrarySchema,
  /**
   * Sillage Grok account whose home is passed to the session (`GROK_HOME`); `null` uses CLI
   * login. Changing it restarts the process, which reads its home only at launch.
   */
  account: z.string().nullable().default(null),
})
export type GrokConfig = z.infer<typeof grokConfigSchema>

/** Native ACP options advertised by Google Antigravity. */
export const antigravityPermissionModeSchema = z.enum(['default', 'auto_edit', 'yolo'])
export type AntigravityPermissionMode = z.infer<typeof antigravityPermissionModeSchema>
export const antigravityConfigSchema = z.object({
  agent: z.literal('antigravity'),
  model: z.string(),
  reasoningEffort: z.string().default(''),
  permissionMode: antigravityPermissionModeSchema.default('default'),
  additionalDirectories: z.array(z.string()).default([]),
  mcpServers: z.array(z.string()).default([]),
  sillageMcp: sillageMcpSchema,
  skillLibrary: skillLibrarySchema,
  account: z.string().nullable().default(null),
})
export type AntigravityConfig = z.infer<typeof antigravityConfigSchema>

/**
 * GitHub Copilot CLI agent modes, the suffixes of its ACP `mode` option values
 * (`https://agentclientprotocol.com/protocol/session-modes#agent`…), probed on 1.0.116.
 * `autopilot` runs until done and turns `allow_all` on by itself.
 */
export const copilotModeSchema = z.enum(['agent', 'plan', 'autopilot'])
export type CopilotMode = z.infer<typeof copilotModeSchema>
/**
 * Copilot's ACP `allow_all` option: `off` asks for every tool, path and URL, `auto` lets its
 * assisted-approval judge approve what it deems safe, `on` approves everything.
 */
export const copilotAllowAllSchema = z.enum(['off', 'auto', 'on'])
export type CopilotAllowAll = z.infer<typeof copilotAllowAllSchema>

export const copilotConfigSchema = z.object({
  agent: z.literal('copilot'),
  /** Copilot catalog ID; `auto` lets Copilot route each request. Empty uses the CLI default. */
  model: z.string(),
  reasoningEffort: z.string().default(''),
  /**
   * Routing profile used when the model is `auto` (`balance`, `intelligence`, or one the server
   * advertises). Empty keeps the CLI's own setting. Launch-only (`--auto-tier`): ACP has no option
   * for it, so a change restarts the process.
   *
   * Copilot 1.0.124 retired `efficiency` and exits at launch when given it. Configurations saved
   * earlier still hold it: read it as the CLI's own setting, as Copilot does with its own.
   */
  autoTier: z.string().default('').transform((tier) => (tier === 'efficiency' ? '' : tier)),
  mode: copilotModeSchema.default('agent'),
  allowAll: copilotAllowAllSchema.default('off'),
  additionalDirectories: z.array(z.string()).default([]),
  mcpServers: z.array(z.string()).default([]),
  sillageMcp: sillageMcpSchema,
  skillLibrary: skillLibrarySchema,
  /**
   * Sillage Copilot account whose home is passed to the session (`COPILOT_HOME`); `null` uses the
   * machine's own sign-in. Changing it restarts the process, which reads its home only at launch.
   */
  account: z.string().nullable().default(null),
})
export type CopilotConfig = z.infer<typeof copilotConfigSchema>

/**
 * An agent an administrator added. Its vocabulary is its own and only known once it answered
 * (`AcpOption`), so values are free strings, and `''` (`CLI_DEFAULT`) lets the agent decide.
 */
export const acpConfigSchema = z.object({
  agent: acpAgentKeySchema,
  model: z.string().default(''),
  effort: z.string().default(''),
  mode: z.string().default(''),
  /** The agent's other options, by option ID. */
  options: z.record(z.union([z.string(), z.boolean()])).default({}),
  additionalDirectories: z.array(z.string()).default([]),
  mcpServers: z.array(z.string()).default([]),
  sillageMcp: sillageMcpSchema,
  skillLibrary: skillLibrarySchema,
})
export type AcpAgentConfig = z.infer<typeof acpConfigSchema>

const builtinConfigSchema = z.discriminatedUnion('agent', [
  claudeConfigSchema,
  codexConfigSchema,
  opencodeConfigSchema,
  grokConfigSchema,
  antigravityConfigSchema,
  copilotConfigSchema,
])
/** Configuration of a CLI Sillage ships an adapter for: what vouches for its permission modes. */
export type BuiltinAgentConfig = z.infer<typeof builtinConfigSchema>

/** Any agent's configuration. What the six are refused for keeps the discriminated union's words. */
export const agentConfigSchema = new ChosenSchema<
  BuiltinAgentConfig | AcpAgentConfig,
  z.input<typeof builtinConfigSchema> | z.input<typeof acpConfigSchema>
>((value) => {
  const agent = (value as { agent?: unknown } | null | undefined)?.agent
  return typeof agent === 'string' && isAcpAgent(agent) ? acpConfigSchema : builtinConfigSchema
})
export type AgentConfig = z.infer<typeof agentConfigSchema>

/** `agent` alone does not narrow the union: the key of an added agent is a pattern, not a literal. */
export const isAcpConfig = (config: AgentConfig): config is AcpAgentConfig => isAcpAgent(config.agent)

/**
 * Empty string = “let the CLI decide”. At conversation creation, the server replaces it with
 * the model and effort actually reported by the CLI.
 *
 * Guessing an ID here (`gpt-5-codex`, which does not exist) produces a conversation that fails
 * at launch months after the mistake.
 */
export const CLI_DEFAULT = ''

export const DEFAULT_CLAUDE_CONFIG: ClaudeConfig = {
  agent: 'claude',
  model: CLI_DEFAULT,
  effort: 'medium',
  permissionMode: 'manual',
  additionalDirectories: [],
  mcpServers: [],
  sillageMcp: true,
  skillLibrary: true,
  strictMcp: false,
  fastMode: false,
  ultracode: false,
  promptSuggestions: false,
  bashSandbox: false,
  outputStyle: CLI_DEFAULT,
  advisorModel: CLI_DEFAULT,
  webSearchModel: CLI_DEFAULT,
  maxBudgetUsd: null,
  maxTurns: null,
  account: null,
}

export const DEFAULT_CODEX_CONFIG: CodexConfig = {
  agent: 'codex',
  model: CLI_DEFAULT,
  reasoningEffort: CLI_DEFAULT,
  askForApproval: 'on-request',
  approvalsReviewer: CLI_DEFAULT,
  collaborationMode: 'default',
  sandbox: 'workspace-write',
  networkAccess: CLI_DEFAULT,
  serviceTier: CLI_DEFAULT,
  additionalDirectories: [],
  mcpServers: [],
  sillageMcp: true,
  skillLibrary: true,
  account: null,
}

export const DEFAULT_OPENCODE_CONFIG: OpencodeConfig = {
  agent: 'opencode',
  model: CLI_DEFAULT,
  variant: CLI_DEFAULT,
  primaryAgent: 'build',
  // opencode allows everything by default. Sillage starts with “ask” for tools that
  // write or execute, like Claude's manual mode and Codex's `on-request`.
  permissions: { edit: 'ask', bash: 'ask', webfetch: CLI_DEFAULT },
  additionalDirectories: [],
  mcpServers: [],
  sillageMcp: true,
  skillLibrary: true,
}

export const DEFAULT_GROK_CONFIG: GrokConfig = {
  agent: 'grok',
  model: CLI_DEFAULT,
  reasoningEffort: CLI_DEFAULT,
  // The mode that asks before writing or executing, matching the other three defaults.
  permissionMode: 'default',
  webSearch: true,
  additionalDirectories: [],
  mcpServers: [],
  sillageMcp: true,
  skillLibrary: true,
  account: null,
}

/**
 * Compile-time safeguard: if `pnpm codex:types` introduces a new approval or sandbox variant,
 * these aliases become `never` and typechecking fails. This prevents the Zod schemas above from
 * misrepresenting the protocol.
 */
type Exactly<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

/**
 * `false`, not `never`: `never extends true` is true, so an assertion based on `never` would
 * always pass and be useless.
 */
type AssertTrue<T extends true> = T

export type ApprovalMatchesProtocol = AssertTrue<
  Exactly<z.infer<typeof codexApprovalSchema>, AskForApproval>
>
export type SandboxMatchesProtocol = AssertTrue<
  Exactly<z.infer<typeof codexSandboxSchema>, SandboxMode>
>
export type ModeMatchesProtocol = AssertTrue<Exactly<z.infer<typeof codexModeSchema>, ModeKind>>

/**
 * Reads a configuration stored in the database.
 *
 * Use the schema rather than a cast: its defaults cover conversations saved before a setting
 * was added. Otherwise the missing field reached the CLI as `undefined`, which rejected the
 * turn long after the update introducing it.
 */
export function parseAgentConfig(stored: string): AgentConfig {
  return agentConfigSchema.parse(JSON.parse(stored))
}

/**
 * Same reading, or null when this version cannot make sense of it: a database opened by a newer
 * Sillage may hold a CLI or a setting this one does not know. For loops and lists, which skip that
 * row rather than fail for all the others.
 */
export function tryParseAgentConfig(stored: string): AgentConfig | null {
  try {
    return parseAgentConfig(stored)
  } catch {
    return null
  }
}

/** Response header of a list: how many rows it left out because a newer version saved them. Absent when none. */
export const UNREADABLE_HEADER = 'x-sillage-unreadable'

/**
 * A table instead of a ternary: adding a CLI to the enum without a row here fails compilation,
 * whereas a binary ternary would silently give it Codex defaults.
 */
export const DEFAULT_ANTIGRAVITY_CONFIG: AntigravityConfig = {
  agent: 'antigravity', model: CLI_DEFAULT, reasoningEffort: CLI_DEFAULT,
  permissionMode: 'default', additionalDirectories: [], mcpServers: [],
  sillageMcp: true, skillLibrary: true, account: null,
}

export const DEFAULT_COPILOT_CONFIG: CopilotConfig = {
  agent: 'copilot', model: CLI_DEFAULT, reasoningEffort: CLI_DEFAULT, autoTier: CLI_DEFAULT,
  // Asks before tools, matching the other CLIs' defaults.
  mode: 'agent', allowAll: 'off', additionalDirectories: [], mcpServers: [],
  sillageMcp: true, skillLibrary: true, account: null,
}

export const DEFAULT_CONFIGS: Record<BuiltinAgent, BuiltinAgentConfig> = {
  claude: DEFAULT_CLAUDE_CONFIG,
  codex: DEFAULT_CODEX_CONFIG,
  opencode: DEFAULT_OPENCODE_CONFIG,
  grok: DEFAULT_GROK_CONFIG,
  antigravity: DEFAULT_ANTIGRAVITY_CONFIG,
  copilot: DEFAULT_COPILOT_CONFIG,
}

/** Sillage account chosen for the conversation; null for the CLI login and for CLIs without extra accounts (opencode). */
export function configAccount(config: AgentConfig): string | null {
  return 'account' in config ? config.account : null
}

/** Where a configuration starts. An added agent decides everything until someone chooses for it. */
export function defaultConfigFor(agent: AgentKind): AgentConfig {
  return isAcpAgent(agent) ? acpConfigSchema.parse({ agent }) : DEFAULT_CONFIGS[agent]
}

/**
 * Settings kept per agent: the built-in CLIs' fields as `builtin` reads them, then an entry per
 * added agent. A broken entry of an added agent is dropped alone, and without any the result is
 * what `z.object(builtin)` gives.
 */
export function agentRecord<Shape extends z.ZodRawShape, Value>(
  builtin: Shape,
  added: (agent: AcpAgentKey) => z.ZodType<Value, z.ZodTypeDef, unknown>,
): z.ZodType<z.output<z.ZodObject<Shape>> & Record<AcpAgentKey, Value>, z.ZodTypeDef, unknown> {
  return z.object(builtin).passthrough().transform((stored) => {
    const entries = Object.entries(stored).flatMap(([key, value]): [string, unknown][] => {
      if (Object.hasOwn(builtin, key)) return [[key, value]]
      const entry = isAcpAgent(key) ? added(key).safeParse(value) : null
      return entry?.success ? [[key, entry.data]] : []
    })
    return Object.fromEntries(entries) as z.output<z.ZodObject<Shape>> & Record<AcpAgentKey, Value>
  })
}

/** An added agent's entry in such settings. Filed under another agent's key, it would start that other one. */
export const acpConfigOf = (agent: AcpAgentKey) => acpConfigSchema.extend({ agent: z.literal(agent) })

