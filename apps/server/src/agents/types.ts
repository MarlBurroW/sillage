import type {
  AgentConfig,
  BackgroundTaskOutput,
  CliOptions,
  ConversationStatus,
  ElicitationAction,
  ElicitationValue,
  SideExchange,
  ThreadGoalBody,
  ThreadGoalDto,
  SillageEvent,
} from '@sillage/protocol'
import type { ResolvedMcpServers } from './mcp-registry.js'

export interface PermissionDecision {
  decision: 'allowed' | 'denied'
  scope: 'once' | 'session' | 'always'
  /** The suggestion that was chosen, for a request whose suggestions are the agent's own (`PermissionDetails.exact`). */
  option?: string
  decidedBy: string | null
}

/** User response to agent questions. */
export interface QuestionAnswer {
  status: 'answered' | 'cancelled'
  /** Selected values by question ID. */
  answers: Record<string, string[]>
  decidedBy: string | null
}

/** User response to MCP elicitations. */
export interface ElicitationAnswer {
  action: ElicitationAction
  /** Entered values, empty on rejection or cancellation. */
  content: Record<string, ElicitationValue>
  decidedBy: string | null
}

/** User verdict on agent-proposed plans. */
export interface PlanReview {
  decision: 'approved' | 'rejected'
  /** Accepted-plan follow-up option `id` offered in `plan.review_requested`. Opaque here and adapter-validated. */
  followUpMode: string | null
  decidedBy: string | null
}

/** Where steered text comes from. */
export interface SteerOptions {
  /**
   * Written by someone the user does not control, such as a GitHub issue comment. Messages from the
   * user's other sessions are not: they are orchestration the user set up and must be followed.
   */
  untrusted?: boolean
}

/** See `AgentRunner.askSideQuestion`. */
export interface SideQuestionOptions {
  /** The panel's earlier exchanges, oldest first: no CLI keeps them from one question to the next. */
  history: SideExchange[]
  /** Aborted when the asker gives up: the CLI stops the request where it can. */
  signal: AbortSignal
}

/** What Sillage tells an agent of its conversation, in the order an agent reads it; null where there is nothing to say. */
export interface OverviewParts {
  /** The conversation this one continues. */
  handoff: string | null
  /** SILLAGE.md, and what a personal discussion or a benchmark run has to know. */
  instructions: string | null
  /** Index of the memory, for the CLIs that do not load it themselves. */
  memory: string | null
  /** The project and Sillage's tools. */
  platform: string | null
}

/** Digest of each of these texts that an agent received. */
export type PartDigests = Partial<Record<keyof OverviewParts, string>>

/** Session-manager inputs enabling runner output. */
export interface RunnerContext {
  conversationId: string
  cwd: string
  config: AgentConfig
  /** CLI executable resolved to absolute paths when possible. Never resolve again or hardcode names: systemd PATH is minimal, and resolution includes managed prefixes unknown to `spawn`. Retain configured names on failure so errors identify requested binaries. */
  binary: string
  /** Attachment storage root requiring agent read access. */
  attachmentsRoot: string
  /**
   * This conversation's outputs folder (`conversations/outputs.ts`), existing before launch: where
   * the agent puts the files it makes for the user, so each CLI must be let in to write there.
   * Absent in probes.
   */
  outputsDir?: string
  /** Origin inherited by services launched from this conversation. */
  processEnv?: Record<string, string>
  /**
   * What any CLI's session adds to `env`, for an agent that does not get the server's environment
   * whole: `processEnv` has the same over that one. Absent in probes and test runners.
   */
  sessionEnv?(env: NodeJS.ProcessEnv): Record<string, string>
  /**
   * The conversation owner's options for each CLI (Settings › <CLI> › General), read at launch.
   * Absent in probes and test runners, which keep every CLI default.
   */
  cliOptions?: CliOptions
  /** `cliOptions.claude.neverAskInBypass` as the owner has it now, not at launch: turning it off must stop the very next request. Absent in test runners, which always ask. */
  neverAskInBypass?(): boolean
  /** Resolves whole conversation configurations into active known registry servers plus Sillage's built-in server. Whole configurations are necessary because built-ins have no registry ID and depend on live `sillageMcp`/`strictMcp`. Functions rather than frozen lists support Codex thread resumes and Claude live replacement. */
  resolveMcpServers(config: AgentConfig): ResolvedMcpServers
  /** Project activity injected at startup, null when empty or platform additions disabled. The only context arriving without agent initiative; MCP queries require remembering to ask. */
  projectOverview(config: AgentConfig): string | null
  /** The texts `projectOverview` joins, for an agent that receives them in its messages. Optional because test runners have none. */
  overviewParts?(config: AgentConfig): OverviewParts
  /** Those the native session last received in its messages (`conversations.instructions_sent`), and what changes them. */
  receivedParts?(): PartDigests
  setReceivedParts?(digests: PartDigests): void
  /**
   * The agent cannot reopen its native session: `overviewParts` and `projectOverview` give the new
   * one the conversation so far, without the message on its way. False when nothing precedes that
   * message. Optional because test runners have none.
   */
  carryConversation?(): boolean
  /** Small, project-scoped metadata for references in this message; transcript text stays on demand. */
  sessionReferenceContext?(text: string, config: AgentConfig): string | null
  /** Directories whose CLAUDE.md/AGENTS.md must be hidden because Sillage-held SILLAGE.md already arrives through `projectOverview`. Empty for repository-held instructions. Startup-only; mode changes apply to subsequent sessions. */
  maskedInstructionRoots(): string[]
  /** Project memory directory replacing Claude's native directory through `autoMemoryDirectory`. Created before return; null for probes preserving host memory. Codex receives it via `projectOverview`. */
  memoryDir(): string | null
  /** Global then project skill plugin roots, empty when libraries are disabled globally or per conversation. Directories exist even empty so plugins see later-added skills. Function like `resolveMcpServers` because switches change live. */
  skillRoots(config: AgentConfig): string[]
  /** Writable worktrees used outside cwd (see `worktrees/linked.ts`). Optional because test runners have none. */
  workTrees?(): string[]
  /** A scheduled task runs this conversation: nobody is there to open a link. */
  scheduled?: boolean
  /** Native session ID to resume, null for new sessions. */
  resumeSessionId: string | null
  /**
   * Persists then broadcasts; `raw` retains native CLI messages. `rawFormat` overrides the
   * adapter's for runners whose native protocol depends on the installed CLI (OpenCode 1 and 2).
   */
  emit(event: SillageEvent, raw?: unknown, rawFormat?: string): void
  setStatus(status: ConversationStatus): void
  /** Stores native IDs immediately upon announcement for resume. */
  setAgentSessionId(sessionId: string): void
  /** Persists session-initiated configuration changes, such as plan-approved permission modes. Otherwise settings and resume would revert to old values. */
  updateConfig(config: AgentConfig): void
  /** The conversation's configuration as it is stored now, null once it is gone: a change made during a turn or a start waits there. Optional because test runners have none. */
  storedConfig?(): AgentConfig | null
  /** Reflect successful native /logout commands in the selected managed account. */
  accountSignedOut?(): Promise<void>
  /**
   * A decision Sillage takes for this conversation without asking anyone, or null to ask the
   * person. Used for the welcome conversation, guided reviews and external API/MCP launches.
   */
  autoPermission?(toolName: string): PermissionDecision | null
}

/** Attachment as transmitted by runners. */
export interface OutgoingAttachment {
  id: string
  filename: string
  mimeType: string
  sizeBytes: number
  /** Absolute server-disk path. */
  path: string
  /** Model-compatible inline image; otherwise transmit only paths. */
  inlineImage: boolean
}

/** Server-resolved `@` mention. Claude expands text `@path` itself; Codex requires separate `mention` inputs. Carry mentions alongside text to support both native protocols. */
export interface OutgoingMention {
  /** Working-directory-relative path as written in messages. */
  relativePath: string
  /** Absolute server-disk path. */
  path: string
  name: string
}

/** Common CLI contract (invariant I3). Other server code knows only this interface: adding CLIs requires implementations without changing routes, journals or frontends. */
export interface AgentRunner {
  /** Native history must be closed before another runner can use it. */
  readonly requiresConfirmedExit?: boolean
  readonly conversationId: string
  /** Actual running configuration, potentially differing from stored requests until unsupported live changes trigger restart. Enables users to see which settings govern current turns. */
  readonly appliedConfig: AgentConfig
  /** Starts processes and normalizes streams into journals. */
  start(): Promise<void>
  /** Replay an adopted native session into a new journal, without a model request. */
  importHistory?(): Promise<void>
  /** Skills arrive by name while mentions arrive resolved. Deliberate: servers know disk paths, but only CLIs know published skill inventories. Unknown names are ignored. */
  send(
    text: string,
    attachments: OutgoingAttachment[],
    mentions: OutgoingMention[],
    skills: string[],
  ): Promise<void>
  /** Applies configurations without restarts. False means unsupported live changes requiring callers to stop runners and resume with new values. */
  applyConfig(config: AgentConfig): Promise<boolean>
  /** Reloads libraries after writes without restarting. Claude reloads on demand; Codex requires resending roots. Encapsulate CLI-specific differences here. */
  reloadSkillLibrary(): Promise<void>
  /**
   * Retries one MCP server the CLI reported as failed, by the name `mcp.updated` carries. CLIs
   * connect servers once at launch and never again, so a dependency started after the session
   * stays unreachable until restart without this. False when the CLI offers no such call; errors
   * from the attempt itself propagate. Must work mid-turn: agents start those dependencies
   * themselves.
   */
  reconnectMcpServer(name: string): Promise<boolean>
  /** Back to the configured model after a refusal swapped it (`model.fallback`). Optional: only Claude keeps the swap beyond the turn. */
  leaveModelFallback?(): Promise<void>
  /** Sillage's own MCP server started, by its own word (`SILLAGE_MCP_ANNOUNCE`). Optional: the built-in CLIs report their servers. */
  sillageToolsStarted?(): void
  /** CLI-derived title or null, replacing unhelpful 'New conversation' defaults. */
  suggestedTitle(): Promise<string | null>
  interrupt(): Promise<void>
  /** Answers pending permissions; false when no longer pending. */
  resolvePermission(requestId: string, decision: PermissionDecision): boolean
  /** Answers agent questions; false when no longer pending. */
  answerQuestion(requestId: string, answer: QuestionAnswer): boolean | Promise<boolean>
  /** Answers MCP elicitations; false when no longer pending. */
  resolveElicitation(requestId: string, answer: ElicitationAnswer): boolean
  /**
   * Steers current turns immediately without interrupting or starting another. False when unsupported or no turn is active.
   * `untrusted` marks text written by someone outside the user's control (a GitHub issue comment).
   */
  steer(
    text: string,
    attachments: OutgoingAttachment[],
    mentions: OutgoingMention[],
    skills: string[],
    options?: SteerOptions,
  ): Promise<boolean>
  /** Compacts context by requesting agent summaries. False when unsupported. Both CLIs support different paths, requiring this abstraction. */
  compact(): Promise<boolean>
  /** Reviews agent plans; false for expired requests or unsupported CLIs. */
  reviewPlan(requestId: string, review: PlanReview): boolean
  /** Stops background IDs announced by `background.updated`. False when unsupported (`stopBackgroundTask`) or sessions are unloaded. Completion arrives through later `background.updated`, not this response. */
  stopBackgroundTask(taskId: string): Promise<boolean>
  /**
   * Tail of a background shell's output (`readBackgroundOutput`). Optional: only Claude exposes it.
   * Null when the session is gone or the CLI refuses the ID (not a shell, or redacted lane).
   */
  readBackgroundTaskOutput?(taskId: string): Promise<BackgroundTaskOutput | null>
  /**
   * Answers a side question (`sideQuestion` capability, the CLIs' `/btw`) from the session's
   * context, idle or during a turn, without adding anything to the thread, the native history or
   * the next turn's context: it emits no thread event, only `usage.consumed` where the CLI reports
   * the tokens apart from a turn. Null when the CLI has no such call or the session has no
   * context to answer from yet.
   */
  askSideQuestion?(question: string, options: SideQuestionOptions): Promise<string | null>

  /** User-authorized goal actions on the current thread. */
  threadGoal?(body: ThreadGoalBody): Promise<ThreadGoalDto | null>
  /**
   * Allows once an action the CLI's automatic review denied, from the denial notice's journaled
   * details. Optional: only Codex has the call (`thread/approveGuardianDeniedAction`). False when
   * the details are unreadable or belong to another thread than the session's. Starts no turn.
   */
  allowDeniedAction?(details: unknown): Promise<boolean>
  stop(): Promise<void>
}
