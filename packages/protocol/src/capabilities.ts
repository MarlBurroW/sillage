import type { AgentConfig } from './agent-config.js'
import { builtinRow, type AgentKind, type BuiltinAgent } from './events.js'

/**
 * What each CLI can do beyond the shared contract.
 *
 * Shared by server and frontend: the UI does not offer actions the CLI would reject (the button
 * is absent rather than offered then refused), and the server still rejects unsupported actions
 * at runtime as a safety net. Check capabilities rather than `agent === 'codex'`: future CLIs
 * inherit correct behavior by filling in their row, without hunting down name comparisons.
 *
 * `AGENT_CAPABILITIES` holds each CLI's row for the release Sillage targets
 * (`PREFERRED_CLI_RELEASES`). Some behaviours depend on the installed release, which Sillage does
 * not choose: the adapter adjusts its row from the version its probe read
 * (`AgentAdapter.capabilities`), the server serves the result on `/api/agents`
 * (`AgentAvailabilityDto.capabilities`) and screens read it through `useAgentCapabilities`. The
 * static row stays the default: until the list arrives, and from a server older than that field.
 */
export interface AgentCapabilities {
  /** Steer the current turn without interrupting it or opening another. */
  steer: boolean
  /** Manually summarize the current native context. */
  compact: boolean
  /** Reconcile turns performed outside Sillage after an initial import. */
  resyncSessions: boolean
  /** The CLI submits plans for approval before execution (`plan.review_requested`). */
  planReview: boolean
  /**
   * Import local sessions originally started outside Sillage.
   */
  cliSessions: boolean
  /**
   * The CLI can stop a background job (`background.updated`) on request by its listed ID.
   * Completion arrives through the normal stream as `background.updated` without the stopped
   * job.
   */
  stopBackgroundTask: boolean
  /**
   * The CLI can return the tail of a background shell's output (Bash `run_in_background`, Monitor)
   * by its listed ID. Read on demand: nothing streams it into the log.
   */
  readBackgroundOutput: boolean
  /**
   * The CLI can list slash commands for a directory without a running session: conversation
   * drafts offer them before the first turn. Codex's only one is Sillage's `/review`; its `$`
   * skills arrive on the first turn.
   */
  draftCommands: boolean
  /**
   * The CLI can branch a session at a chosen turn. Without it a fork starts a new session of the
   * same CLI that receives the conversation up to that turn as portable context (`portable_fork`).
   */
  nativeFork: boolean
  /**
   * The CLI answers a side question (its `/btw`) from the session's context without adding it to
   * the thread, its native history or the next turn's context, idle or during a turn. OpenCode
   * offers it from 2.x only: its adapter turns it off for a 1.x install, whose server has no route
   * for it.
   */
  sideQuestion: boolean
  /** Manage a native thread objective with an optional token budget. */
  threadGoal: boolean
  /**
   * The CLI publishes its skills among its slash commands: one `/` reaches both, and its command
   * list is the inventory of the skills its session loaded.
   */
  skillsAsCommands: boolean
  /**
   * Additional Sillage accounts, each signed in on its own and chosen per session (`account` in
   * the configuration). OpenCode signs in per model provider for the whole instance instead.
   */
  accounts: boolean
  /**
   * A dollar cap per session (`maxBudgetUsd`), which the CLI enforces by ending the turn; API
   * tokens can impose one on the sessions they start.
   */
  budgetCap: boolean
  /**
   * The runner can retry one failed MCP server during a session (`reconnectMcpServer`), so the MCP
   * panel offers a button per failed server. Without it, servers are launch-time settings and a
   * restart is the only retry; the server answers `mcp_reconnect_unsupported` as a safety net.
   */
  mcpReconnect: boolean
}

export const AGENT_CAPABILITIES: Record<BuiltinAgent, AgentCapabilities> = {
  // The only CLI with a dollar cap per session (`maxBudgetUsd`, Agent SDK). Its command list mixes
  // skills with commands. The SDK reconnects one MCP server, or takes a new server list, mid-session.
  claude: {
    steer: true,
    compact: true,
    resyncSessions: true,
    planReview: true,
    cliSessions: true,
    stopBackgroundTask: true,
    readBackgroundOutput: true,
    draftCommands: true,
    nativeFork: true,
    sideQuestion: true,
    threadGoal: false,
    skillsAsCommands: true,
    accounts: true,
    budgetCap: true,
    mcpReconnect: true,
  },
  codex: {
    steer: true,
    compact: true,
    resyncSessions: false,
    planReview: false,
    cliSessions: false,
    stopBackgroundTask: false,
    readBackgroundOutput: false,
    draftCommands: true,
    nativeFork: true,
    sideQuestion: true,
    threadGoal: true,
    skillsAsCommands: false,
    accounts: true,
    budgetCap: false,
    // `config/mcpServer/reload` rereads config files, not the thread overrides Sillage passes.
    mcpReconnect: false,
  },
  // The 2.x row; the adapter adjusts it for a 1.x install (`OpencodeAdapter.capabilities`).
  // `steer` is true, probed on opencode 1.18.25 and 2.4.1: a prompt sent during a turn is consumed
  // at the next step of that turn. opencode's plan mode is a selectable agent; it submits nothing
  // for approval. Background tasks exist from 2.x (subagents, background shells), which can cancel
  // them and page a shell's output; 1.x never reports any. Native sessions are adoptable from 2.x,
  // whose stored history the runner replays; 1.x lists none. Side questions go through 2.x's
  // `generate`. No Sillage accounts: OpenCode signs in per model provider, for the whole instance.
  // Both generations' servers connect one MCP server on request, so `mcpReconnect` holds for 1.x too.
  opencode: {
    steer: true,
    compact: true,
    resyncSessions: false,
    planReview: false,
    cliSessions: true,
    stopBackgroundTask: true,
    readBackgroundOutput: true,
    draftCommands: true,
    nativeFork: true,
    sideQuestion: true,
    threadGoal: false,
    skillsAsCommands: false,
    accounts: false,
    budgetCap: false,
    mcpReconnect: true,
  },
  // Google ACP supports native import, but neither live steering, manual compaction nor side
  // questions (the 1.5.2 Python server; the Go CLI's `/btw` waits for card 268).
  antigravity: {
    steer: false,
    compact: false,
    resyncSessions: false,
    planReview: false,
    cliSessions: true,
    stopBackgroundTask: false,
    readBackgroundOutput: false,
    draftCommands: true,
    nativeFork: false,
    sideQuestion: false,
    threadGoal: false,
    skillsAsCommands: false,
    accounts: true,
    budgetCap: false,
    mcpReconnect: false,
  },
  // Grok Build speaks ACP plus `_x.ai/…` extensions: `interject` inserts a message
  // into the current turn; `exit_plan_mode` submits the plan (probed on 1.0.62). Its
  // slash commands arrive with `initialize`, without opening a session. Background work
  // writes to a file the runner reads; only the model stops it (`kill_command_or_subagent`).
  // `_x.ai/btw` answers a side question, idle or mid-turn (probed on 1.0.106). Library skills
  // are listed among the slash commands, as Claude's are.
  grok: {
    steer: true,
    compact: true,
    resyncSessions: false,
    planReview: true,
    cliSessions: false,
    stopBackgroundTask: false,
    readBackgroundOutput: true,
    draftCommands: true,
    nativeFork: true,
    sideQuestion: true,
    threadGoal: false,
    skillsAsCommands: true,
    accounts: true,
    budgetCap: false,
    mcpReconnect: false,
  },
  // GitHub Copilot CLI 1.0.116 over ACP. A prompt sent during a turn cancels it; 1.0.125 steers
  // through `_session/steering` instead, and the adapter turns `steer` off for an older install,
  // where the message could only wait in the queue (`CopilotAdapter.capabilities`).
  // `/compact` is a slash command the runner sends as a prompt. Plan mode offers no review
  // request to an ACP client (no `exit_plan_mode` tool). Sessions started in a terminal
  // are listed by `session/list` and adopted from the history `session/load` replays; later
  // turns made outside Sillage are not resynced. Background shells can only be stopped by the
  // model (`stop_bash`). Slash commands need a session, which a probe opens without a turn.
  // No fork RPC (`session/fork`: Method not found). Its `/btw` is terminal-only: no ACP method
  // answers a side question (probed on 1.0.125), and the command sent as a prompt would be a turn.
  // Each library skill is also a slash command (`--plugin-dir`), and so are the skills Copilot finds
  // by itself: its command list carries them all, as Claude's and Grok's do.
  copilot: {
    steer: true,
    compact: true,
    resyncSessions: false,
    planReview: false,
    cliSessions: true,
    stopBackgroundTask: false,
    readBackgroundOutput: false,
    draftCommands: true,
    nativeFork: false,
    sideQuestion: false,
    threadGoal: false,
    skillsAsCommands: true,
    accounts: true,
    budgetCap: false,
    mcpReconnect: false,
  },
}

/**
 * Nothing beyond the shared contract: an agent an administrator added, until its adapter turns on
 * what it announced, and an agent this build does not know.
 */
export const NO_CAPABILITIES: AgentCapabilities = {
  steer: false,
  compact: false,
  resyncSessions: false,
  planReview: false,
  cliSessions: false,
  stopBackgroundTask: false,
  readBackgroundOutput: false,
  draftCommands: false,
  nativeFork: false,
  sideQuestion: false,
  threadGoal: false,
  skillsAsCommands: false,
  accounts: false,
  budgetCap: false,
  mcpReconnect: false,
}

/** What an agent can do before its adapter adjusts it to the installed release. */
export function staticCapabilities(agent: AgentKind): AgentCapabilities {
  return builtinRow(AGENT_CAPABILITIES, agent) ?? NO_CAPABILITIES
}

/** Configurations of the CLIs with a dollar cap per session. */
export type BudgetCappedConfig = Extract<AgentConfig, { maxBudgetUsd: number | null }>

/**
 * Whether this configuration's CLI takes a dollar cap (`budgetCap`), narrowed to the configurations
 * carrying `maxBudgetUsd`. A protocol test keeps the capability and the field in agreement.
 */
export function hasBudgetCap(config: AgentConfig): config is BudgetCappedConfig {
  return staticCapabilities(config.agent).budgetCap
}
