import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import {
  getSessionInfo,
  query,
  type CanUseTool,
  type ElicitationResult,
  type FastModeDisabledReason,
  type FastModeState,
  type HookCallback,
  type McpServerConfig,
  type OnElicitation,
  type PermissionMode,
  type PermissionResult,
  type SDKPermissionDenial,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
  type SlashCommand,
} from '@anthropic-ai/claude-agent-sdk'
import {
  claudePermissionModeSchema,
  parseElicitationFields,
  type AgentConfig,
  type BackgroundTaskOutput,
  type ClaudeConfig,
  type AdvisorOutcome,
  type ContentBlock,
  type McpServerStatus,
  type PermissionOption,
  type PlanFollowUpOption,
  type TurnOutcome,
} from '@sillage/protocol'
import { failedStatuses } from '../mcp-registry.js'
import { BUILTIN_MCP_SERVER_ID } from '../mcp-builtin.js'
import { sdkExecutable } from '../launch.js'
import { AsyncQueue } from '../async-queue.js'
import { agentProcessEnv } from '../process-env.js'
import { PendingInteractions } from '../interactions.js'
import { describeOutgoingMessage } from '../outgoing.js'
import { journalDeath } from '../session-close.js'
import { toWorkspacePath } from '../paths.js'
import { ToolDurations } from '../tool-durations.js'
import { parseWorkflowProgress } from './workflow-progress.js'
import { advisorIterations } from './advisor.js'
import { assistantPart, compactTrigger, toolResult } from './translate.js'
import { mcpServersDelivery, settingsDelivery, type McpServersDelivery } from './mcp-delivery.js'
import { LiveShellOutput } from './live-output.js'
import type {
  AgentRunner,
  ElicitationAnswer,
  OutgoingAttachment,
  OutgoingMention,
  PermissionDecision,
  PlanReview,
  QuestionAnswer,
  RunnerContext,
  SideQuestionOptions,
  SteerOptions,
} from '../types.js'
import { toDto as toCommandDtos } from './command-catalog.js'
import { editedPath, fileExists } from './file-edits.js'
import { fromSdkMcpStatus, toSdkMcpServers } from './mcp.js'
import { skillLibraryLaunchOptions } from './skill-library.js'
import { claudeMdExcludes } from '../../instructions/store.js'
import { flagSettings, liveFlagSettings } from './flag-settings.js'
import { toPermissionMode } from './permission-mode.js'
import {
  ASK_USER_QUESTION,
  EXIT_PLAN_MODE,
  toPlan,
  toQuestions,
  toSkippedInput,
  toUpdatedInput,
  UNANSWERED_CAPABILITY,
} from './prompts.js'
import { describeConfigDamage, describeFastMode, describePluginErrors, translateSignal } from './signals.js'
import { ConfigDamageWatch } from './config-damage.js'
import { claudeTurnCost, claudeTurnTokens } from '../../consumption/turn-usage.js'
import { sandboxFailureReason } from './sandbox-support.js'
import { detach } from '../../detach.js'
import { claudeCredentialOfEnv } from './credential.js'

/**
 * Native messages intentionally ignored: internal progress (session state changes, a side
 * question's `control_request_progress`) adds nothing to thread. Named list instead of silent
 * `default:` keeps unknown new types visible. Others pass through `translateSignal`.
 */
const IGNORED_SUBTYPES = new Set(['session_state_changed', 'control_request_progress'])

/**
 * Thinking-counter step, in estimated tokens.
 *
 * CLI publishes once per received chunk, several times per second. Journaling each would grow
 * history for visually indistinguishable values. This step keeps sustained thinking animated
 * several times per second while writing only a handful of rows for short thinking.
 */
const THINKING_TOKENS_STEP = 100


/**
 * Plan-approval continuations. IDs are Claude permission modes proposed/revalidated by this
 * adapter; common schema treats them as opaque strings.
 */
const PLAN_FOLLOW_UP_OPTIONS: PlanFollowUpOption[] = [
  {
    id: 'acceptEdits',
    label: 'Valider et laisser écrire',
    hint: 'Les modifications de fichiers passent sans demande',
  },
  {
    id: 'manual',
    label: 'Valider et demander',
    hint: 'Chaque outil reste soumis à ton accord',
  },
]

/**
 * Accepted user-message blocks derived from SDK types, not copied: API image formats change, and
 * manual copies would drift silently.
 */
type PromptBlock = Exclude<SDKUserMessage['message']['content'], string>[number]
type InlineImageSource = Extract<
  Extract<PromptBlock, { type: 'image' }>['source'],
  { type: 'base64' }
>

/**
 * Translate message/attachments to SDK protocol. Journaled blocks come from shared module; images
 * use base64, other files paths, the only way agents can open them with tools.
 */
async function buildUserMessage(
  text: string,
  attachments: OutgoingAttachment[],
  referenceContext?: string | null,
  resources: { mentions?: OutgoingMention[]; skills?: string[] } = {},
): Promise<{ blocks: ContentBlock[]; prompt: PromptBlock[] }> {
  const { blocks, promptText } = describeOutgoingMessage(text, attachments, referenceContext, resources)
  const prompt: PromptBlock[] = []

  if (promptText) {
    prompt.push({ type: 'text', text: promptText })
  }

  for (const attachment of attachments) {
    if (!attachment.inlineImage) continue
    const data = await readFile(attachment.path)
    prompt.push({
      type: 'image',
      source: {
        type: 'base64',
        // Type already restricted to API-supported formats when deciding `inlineImage`, making this
        // cast safe.
        media_type: attachment.mimeType as InlineImageSource['media_type'],
        data: data.toString('base64'),
      },
    })
  }

  return { blocks, prompt }
}

/** `get_task_output` as the SDK answers it (see SDKControlGetTaskOutputResponse). */
interface TaskOutputReader {
  getTaskOutput(taskId: string): Promise<{ output?: unknown; total_bytes?: unknown; truncated?: unknown } | undefined>
}

/**
 * `Query.askSideQuestion` (control request `side_question`) exists at runtime but not in the SDK's
 * public types (0.3.346). `history` takes earlier side exchanges as `{question, response}` pairs:
 * the CLI keeps none from one question to the next (probed on 2.1.346).
 */
interface SideQuestionAsker {
  askSideQuestion(
    question: string,
    options?: { history?: { question: string; response: string }[]; signal?: AbortSignal },
  ): Promise<{ response?: unknown; synthetic?: unknown } | null>
}

/** `terminal_reason` values of a turn cut short by an interrupt. */
function isAbortReason(reason: string | undefined): boolean {
  return reason === 'aborted_streaming' || reason === 'aborted_tools'
}

/**
 * Start-up refusals (2.1.334) whose fix is up to the person, not a retry. They become the error's
 * code so the thread can title them in the reader's language; the CLI's text, which carries the
 * claude.ai URL for the terms, stays below the title.
 */
const TITLED_STARTUP_FAILURES = new Set(['resume_target_not_found', 'consumer_terms_review_in_terminal', 'consumer_terms_accept_on_web'])

export function titledStartupFailure(reason: string | undefined): string | undefined {
  return reason !== undefined && TITLED_STARTUP_FAILURES.has(reason) ? reason : undefined
}

/** The CLI's words for a sign-in it cannot use (2.1.334), for results that come without the assistant's `authentication_failed`. */
const AUTH_FAILURE = /Failed to authenticate|OAuth (?:session expired|token (?:has expired|revoked))|Not logged in|Please run \/login|Invalid API key|Could not resolve authentication method/i

/**
 * A turn refused for its sign-in gets a code of its own, so the thread can offer the fix: sign the
 * host CLI in again (admins, from Sillage) or replace the account's token. Which one depends on
 * what the session ran on, known here and not from the conversation's settings: a deleted account
 * falls back to the host sign-in.
 */
export function authFailureCode(
  assistantError: string | null,
  text: string,
  hostLogin: boolean,
  startupFailureReason?: string,
): string | undefined {
  // `org_signin_ended` (2.1.336): the CLI already removed the ended organization sign-in, and its
  // fix is a new sign-in, worded in text the pattern does not know.
  if (assistantError !== 'authentication_failed' && startupFailureReason !== 'org_signin_ended' && !AUTH_FAILURE.test(text)) return undefined
  return hostLogin ? 'claude_host_auth_failed' : 'claude_account_auth_failed'
}

/**
 * Calls auto mode refused because its safety check gave no verdict or does not run for the session
 * (2.1.337), as opposed to calls it judged unsafe. A missing list (old CLIs) reads as none.
 */
export function uncheckedAutoDenials(denials: readonly SDKPermissionDenial[] | undefined): SDKPermissionDenial[] {
  return (denials ?? []).filter((denial) => denial.auto_mode_unchecked !== undefined)
}

export class ClaudeRunner implements AgentRunner {
  /** Time allowed for CLI to close turns suspected of producing no `result`; tests shorten it. See `armTurnWatchdog`. */
  static turnCloseGraceMs = 15_000
  readonly conversationId: string

  private readonly input = new AsyncQueue<SDKUserMessage>()
  private readonly interactions: PendingInteractions
  private readonly durations = new ToolDurations()
  /**
   * Pending writes per call: target path and pre-call existence. Tool results contain neither, so
   * retain them.
   */
  private readonly pendingEdits = new Map<string, { path: string; existed: boolean }>()
  private readonly abort = new AbortController()
  private session: Query | null = null
  /** Foreground Bash commands whose output is read while they run; see live-output.ts. */
  private readonly liveOutput = new LiveShellOutput(
    (taskId) => this.readBackgroundTaskOutput(taskId),
    (toolCallId, chunk) => this.ctx.emit({ type: 'tool.output_delta', toolCallId, chunk }),
  )
  /** Incoming message per author: main agent (null) and each subagent. */
  private readonly streamingMessageIds = new Map<string | null, string>()
  /**
   * Spawning call of each sub-agent, by the task id its messages carry as `agent_id`. Recorded on
   * the first run only: a resumed run is launched by the call that resumed it, not the one whose
   * thread it continues.
   */
  private readonly agentSpawns = new Map<string, string>()
  /**
   * Advisor answers waiting for their usage. It only arrives with the `message_delta` closing the
   * API message, after the answer block, so their completion waits for it.
   */
  private pendingAdvice: { messageId: string; toolCallId: string; outcome: AdvisorOutcome; durationMs: number }[] = []
  /** Last forwarded thinking count, limiting events to one per `THINKING_TOKENS_STEP`. */
  private thinkingTokensSent = 0
  /** Native ID required to read session summary. */
  private sessionId: string | null = null
  /** Session/model from last journaled `session.started`, preventing per-turn repetition. */
  private initSignature: string | null = null
  /** Last init `plugin_errors`, reported only on change. */
  private pluginErrorsSignature = '[]'
  /**
   * The CLI swapped the session model after a refusal: init then names the fallback, which says
   * nothing about where the configured alias resolves. Cleared when the user picks a model again.
   */
  private modelSwapped = false
  /**
   * Protocol capabilities from the latest init. The CLI asks hosts to feature-detect rather than
   * sniff versions, and a strict host refuses a whole answer carrying a field it does not know.
   */
  private capabilities: readonly string[] = []
  /** Latest CLI Fast state, journaling changes only. */
  private fastMode: { state: FastModeState; reason: FastModeDisabledReason | null } | null = null
  private stopped = false
  /** True from turn opening until closing `result`. */
  private turnOpen = false
  /** Sillage asked the CLI to interrupt the open turn; cleared when that turn closes. */
  private interruptRequested = false
  /** `error` of the turn's last assistant message, which names an authentication failure; cleared at `result`. */
  private assistantError: string | null = null
  /** What stderr says about a damaged `.claude.json`: the result that follows carries no text. */
  private readonly configDamage = new ConfigDamageWatch()
  /** Last `total_cost_usd` the CLI process reported. */
  private processCostUsd = 0
  /** Forced-closure deadline armed when no `result` is expected. */
  private turnWatchdog: ReturnType<typeof setTimeout> | null = null
  /** Tracks live changes unlike frozen `ctx.config`. */
  private config: ClaudeConfig
  /**
   * Session launched in `bypassPermissions` with prompts disabled. Kept separately because first
   * live change removes it from `this.config`; launch state, not current setting, determines
   * behavior.
   */
  private readonly launchedWithBypass: boolean
  /**
   * What session actually received, so `setMcpServers` runs only on real change. SDK restarts every
   * server per call, making redundant calls disconnect healthy connections.
   */
  private appliedMcpServers: Record<string, McpServerConfig> = {}
  /** Omission from `setMcpServers` does not remove servers supplied at launch (SDK 0.3.325). */
  private launchMcpNames = new Set<string>()
  /** How launch-time MCP servers were handed to the CLI; see `mcpServersDelivery`. */
  private mcpDelivery: McpServersDelivery = 'argv'
  /** Servers that failed to launch, added to CLI-reported inventory. */
  private mcpFailures: McpServerStatus[] = []
  /** Last inventory the CLI reported, so each turn knows which servers to retry. */
  private lastMcpStatus: McpServerStatus[] = []
  /**
   * Skill-library roots received at launch. Plugins are launch-only options: changed lists require
   * restart; see `applyConfig`.
   */
  private skillRoots: string[] = []

  /** See `AgentRunner`. `this.config` advances only after successful application. */
  get appliedConfig(): AgentConfig {
    return this.config
  }

  constructor(
    private readonly ctx: RunnerContext,
    /** Model sent to the CLI for a configured one; the adapter names the model behind "default". */
    private readonly cliModel: (model: string) => string = (model) => model,
    /** Version of `ctx.binary`, which decides how MCP servers reach it; null keeps the command line. */
    private readonly cliVersion: () => Promise<string | null> = async () => null,
  ) {
    this.conversationId = ctx.conversationId
    this.config = ctx.config as ClaudeConfig
    this.launchedWithBypass = this.config.permissionMode === 'bypassPermissions'
    this.interactions = new PendingInteractions(ctx)
  }

  async start(): Promise<void> {
    const config = this.config
    const resolved = this.ctx.resolveMcpServers(config)
    this.appliedMcpServers = toSdkMcpServers(resolved.servers)
    this.launchMcpNames = new Set(Object.keys(this.appliedMcpServers))
    this.mcpFailures = failedStatuses(resolved.failures)

    // Use system prompt, not initially tried `SessionStart` hook: hooks register in initialization
    // request while SessionStart is first event. Callback had no effect, verified on new session
    // receiving nothing. `preset` retains Claude default prompt and adds only this appendix.
    const overview = this.ctx.projectOverview(config)
    this.skillRoots = this.ctx.skillRoots(config)
    const library = skillLibraryLaunchOptions(this.skillRoots)
    const cliVersion = await this.cliVersion().catch(() => null)
    this.mcpDelivery = mcpServersDelivery(cliVersion)

    this.session = query({
      prompt: this.input,
      options: {
        ...(overview
          ? { systemPrompt: { type: 'preset' as const, preset: 'claude_code' as const, append: overview } }
          : {}),
        cwd: this.ctx.cwd,
        // Changing a conversation's account is a Sillage setting, but since 2.1.341 the CLI can stop
        // before resuming a session another account or API key started (rolling out). The variable
        // rather than `--allow-account-switch`, which older CLIs reject as an unknown option.
        env: {
          CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: '1',
          ...agentProcessEnv(this.ctx.processEnv),
          // After the host environment, so the conversation's choice wins over a variable the daemon
          // inherited. Read once at launch (2.1.349): a change restarts the session, see `applyConfig`.
          ...(config.webSearchModel ? { CLAUDE_CODE_WEB_SEARCH_MODEL: config.webSearchModel } : {}),
        },
        model: this.cliModel(config.model),
        effort: config.effort,
        permissionMode: toPermissionMode(config.permissionMode),
        // SDK requires this opt-in besides mode; do not depend on installed binary tolerance that
        // may change after updates.
        allowDangerouslySkipPermissions: config.permissionMode === 'bypassPermissions',
        // Attachments live outside workspace: without this allowed directory agents cannot read
        // attached files. Same for library skill supporting files. Session-created worktrees
        // outside cwd are read at launch; later trees count only after CLI restart.
        additionalDirectories: [
          ...config.additionalDirectories,
          this.ctx.attachmentsRoot,
          // Writable like a workspace, Bash sandbox included: Claude Code counts additional
          // directories as sandbox write roots (2.1.332).
          ...(this.ctx.outputsDir ? [this.ctx.outputsDir] : []),
          ...library.additionalDirectories,
          ...(this.ctx.workTrees?.() ?? []),
        ],
        plugins: library.plugins,
        // Passed in memory at every launch, never written to `~/.claude.json`: native-CLI resume
        // therefore lacks these servers, the cost of leaving user files untouched. Established by
        // probe, not inferable from documentation.
        mcpServers: this.appliedMcpServers,
        // Over stdin when the CLI accepts it, so server secrets stay out of `ps`; see mcp-delivery.ts.
        mcpServersDelivery: this.mcpDelivery,
        // Only the built-in tools can name and file this session; they never override a human title.
        allowedTools: resolved.servers.filter((server) => server.id === BUILTIN_MCP_SERVER_ID)
          .flatMap((server) => [`mcp__${server.name}__rename_session`, `mcp__${server.name}__set_topic`]),
        strictMcpConfig: config.strictMcp,
        settings: flagSettings(
          config,
          library.deny,
          claudeMdExcludes(this.ctx.maskedInstructionRoots()),
          this.ctx.memoryDir(),
        ),
        // Over stdin when the CLI reads it there (2.1.327), with the `sandbox` option merged in; see
        // mcp-delivery.ts. Every later request waits for the CLI to confirm them.
        settingsDelivery: settingsDelivery(cliVersion),
        // Caps for unattended sessions. Launch-only options: changes restart runner; see
        // `applyConfig`.
        ...(config.maxBudgetUsd === null ? {} : { maxBudgetUsd: config.maxBudgetUsd }),
        ...(config.maxTurns === null ? {} : { maxTurns: config.maxTurns }),
        // One next-message suggestion per turn after `result`, only when the conversation asks
        // for it: each is an extra request rereading the context. Without the option the CLI
        // emits none in SDK mode; with it, machine `promptSuggestionEnabled: false` still wins.
        promptSuggestions: config.promptSuggestions,
        includePartialMessages: true,
        // Otherwise SDK forwards only subagent tools, enough for counters but not threads: no
        // reasoning or intermediate messages. Sillage displays full conversations and needs
        // everything.
        forwardSubagentText: true,
        // A model-written status line per running subagent, about every 30 s. The CLI forks the
        // subagent on its own model and prompt cache, so each summary costs little; probed on
        // 2.1.318, where it arrives as `task_progress.summary`.
        agentProgressSummaries: true,
        // SDK sessions default to `omitted`: thinking blocks arrive with empty text, so the thread
        // showed no reasoning at all. The flag asks the API for a prose summary, on every model
        // (Haiku 4.5 included), for sub-agents too, and the transcript keeps it for import and
        // resync; probed on 2.1.332. Billing covers the full reasoning either way. Not
        // `thinking: { type: 'adaptive', display }`, which would also force the thinking type on
        // models without adaptive thinking.
        extraArgs: { 'thinking-display': 'summarized' },
        // The Agents pane stops each background task through `stopTask`. Without this declaration
        // the CLI fails closed: interrupting a turn to redirect it also killed every background
        // sub-agent and workflow, 6 ms later. Probed on 2.1.332: declared, they survive the
        // interrupt and `stopTask` still stops them. `terminate` ends the process and all of it.
        perTaskStopAffordance: true,
        // Where auto mode's safety check does not run (a gateway that drops it), ask here instead of
        // refusing every call: the card reaches a person, and the CLI marks the request so it
        // offers no lasting approval. Scheduled runs keep the refusal, since the CLI reads
        // `CLAUDE_CODE_HOST_SCHEDULED_RUN` as nobody to ask. Both probed on 2.1.341.
        askWhenAutoModeCannotCheck: true,
        // Required once asked for: a host without it refuses the session (reported below) rather
        // than running Bash unconfined. Confined commands skip the permission prompt, which is
        // what the sandbox is for. Launch-only, like the options around it.
        ...(config.bashSandbox ? { sandbox: { enabled: true, autoAllowBashIfSandboxed: true, failIfUnavailable: true } } : {}),
        abortController: this.abort,
        ...(this.ctx.resumeSessionId ? { resume: this.ctx.resumeSessionId } : {}),
        // Always supplied, never left to SDK. Internal resolution searches platform package
        // `@anthropic-ai/claude-agent-sdk-<os>-<arch>`, no longer shipped: omission causes “Native
        // CLI binary not found” instead of using system CLI.
        pathToClaudeCodeExecutable: sdkExecutable(this.ctx.binary),
        canUseTool: this.handleToolRequest,
        onElicitation: this.handleElicitation,
        // Only channel delivering session scheduled tasks. Neither stream nor control channel
        // carries state: `CronList` is model-only, no loop message parallels
        // `background_tasks_changed`.
        hooks: { Stop: [{ hooks: [this.handleStop] }] },
        stderr: (data) => {
          // CLI stderr is not conversation content, but losing it makes diagnosis impossible.
          process.stderr.write(`[claude ${this.conversationId}] ${data}`)
          this.configDamage.feed(data)
        },
      },
    })

    // Background state belongs to process: CLI emits changes, nothing at startup. Sillage sets zero
    // so journal replay cannot retain dead previous-process jobs.
    this.ctx.emit({ type: 'background.updated', tasks: [] })
    // Same for loops, which die with process. Hook restores them after first turn if CLI restored
    // any on resume.
    this.ctx.emit({ type: 'loops.updated', loops: [] })
    detach(this.publishMcpStatus(), 'MCP status publication')

    // Consumed in background: runner outlives creating HTTP request.
    detach(this.consume(), 'reading the CLI stream')
  }

  private async consume(): Promise<void> {
    if (!this.session) return

    try {
      for await (const message of this.session) {
        // An interrupt also ends empty, and must not be delayed.
        if (message.type === 'result' && message.subtype !== 'success' && !message.errors.join('').trim()
          && !this.interruptRequested && !isAbortReason(message.terminal_reason)) await this.configDamage.settle()
        this.translate(message)
      }
      this.ctx.emit({ type: 'session.ended', reason: this.stopped ? 'interrupted' : 'completed' })
      this.ctx.setStatus('idle')
    } catch (err) {
      // Read once, before `setStatus`: `error` makes the manager stop this runner synchronously,
      // which sets `stopped`, and the failure was then journaled as a plain stop.
      const stopped = this.stopped
      // A process that exits on a damaged config surfaces here too, with only its exit code.
      if (!stopped) this.reportConfigDamage()
      // Status before journal unlike normal path: journal writes may have killed runner; `running`
      // without runner would display in progress forever.
      this.ctx.setStatus(stopped ? 'idle' : 'error')
      journalDeath(
        this.ctx,
        stopped
          ? null
          : {
              type: 'error',
              code: 'runner_failed',
              message: err instanceof Error ? err.message : String(err),
              recoverable: false,
            },
      )
    } finally {
      this.clearTurnWatchdog()
      this.liveOutput.forgetAll()
      this.turnOpen = false
      this.interactions.expireAll()
    }
  }

  /**
   * Record upcoming tool write.
   *
   * Check existence synchronously now: only moment distinguishing creation/rewrite. Deferred reads
   * may resolve after write and observe changed disk.
   */
  private trackEdit(toolCallId: string, name: string, input: unknown): void {
    const path = editedPath(name, input)
    if (path === null) return

    this.pendingEdits.set(toolCallId, { path, existed: fileExists(path) })
  }

  /**
   * Open turn if none exists.
   *
   * Unlike Codex, Claude announces `result` at end but no start. Sillage-uninitiated turns (resume,
   * restart after live settings) skipped `setStatus('running')`, leaving database idle throughout
   * work. Open thread recovered by folding journal; conversation list has no journal and showed
   * nothing.
   */
  private openTurn(): void {
    if (this.turnOpen) return

    this.turnOpen = true
    this.ctx.emit({ type: 'turn.started' })
    this.ctx.setStatus('running')
  }

  /**
   * Force-close turn if CLI stops responding.
   *
   * `openTurn` establishes opening, but closing requires `result`, sometimes absent. Local slash
   * commands (`/model`) emit output without model turns; interruption with no real turn also emits
   * nothing. Conversation stayed busy: `isBusy` queued all following messages, idle reaper rearmed,
   * web indicator stayed because `turnRunning` resets only on `turn.completed`.
   *
   * Any CLI message disarms deadline: speaking implies active turn whose result will follow. Codex
   * has same interruption fallback for same reason.
   */
  private armTurnWatchdog(stopReason: 'local_command' | 'interrupted'): void {
    this.clearTurnWatchdog()
    this.turnWatchdog = setTimeout(() => {
      this.turnWatchdog = null
      if (!this.turnOpen) return

      this.turnOpen = false
      this.interruptRequested = false
      this.ctx.emit({
        type: 'turn.completed',
        stopReason,
        // A slash command the CLI answered itself did what was asked.
        outcome: stopReason === 'interrupted' ? 'interrupted' : 'completed',
        costUsd: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheCreationTokens: 0,
        cacheReadTokens: 0,
      })
      this.ctx.setStatus('idle')
    }, ClaudeRunner.turnCloseGraceMs)
    this.turnWatchdog.unref()
  }

  private clearTurnWatchdog(): void {
    if (this.turnWatchdog) clearTimeout(this.turnWatchdog)
    this.turnWatchdog = null
  }

  /**
   * Sub-agent thread a message belongs to: its spawning call, null on the main thread. The CLI
   * names it with `parent_tool_use_id`, kept across resumes on 2.1.332; `agent_id` (the sub-agent's
   * task id) recovers it on a message that carries only that.
   */
  private threadOf(message: SDKMessage): string | null {
    const parent = 'parent_tool_use_id' in message ? message.parent_tool_use_id : null
    if (parent != null) return parent
    const agentId = 'agent_id' in message && typeof message.agent_id === 'string' ? message.agent_id : null
    return agentId ? this.agentSpawns.get(agentId) ?? null : null
  }

  private translate(message: SDKMessage): void {
    // A sub-agent speaking says nothing about the main turn: a background agent keeps streaming
    // after the main `result`, and once interrupted a sub-agent can still flush. Opening a turn for
    // it left one that no `result` would close; disarming the watchdog for it kept an interrupted
    // turn open as long as the sub-agent talked.
    const subAgent = this.threadOf(message) !== null
    if (!subAgent) {
      this.clearTurnWatchdog()
      // Any CLI work message opens a turn: these three types carry agent text, tools, results.
      if (message.type === 'stream_event' || message.type === 'assistant' || message.type === 'user') {
        this.openTurn()
      }
    }

    switch (message.type) {
      case 'system': {
        if (message.subtype === 'thinking_tokens') {
          // Counter resets each thinking block: lower values signal a new block, not regression.
          const estimated = message.estimated_tokens
          if (estimated < this.thinkingTokensSent) this.thinkingTokensSent = 0
          if (estimated - this.thinkingTokensSent < THINKING_TOKENS_STEP) return
          this.thinkingTokensSent = estimated
          this.ctx.emit({ type: 'thinking.progress', estimatedTokens: estimated })
          return
        }
        if (message.subtype === 'compact_boundary') {
          const meta = message.compact_metadata
          this.ctx.emit(
            {
              type: 'context.compacted',
              trigger: compactTrigger(meta.trigger),
              preTokens: meta.pre_tokens,
              postTokens: meta.post_tokens ?? null,
            },
            message,
          )
          return
        }
        if (message.subtype === 'status') {
          // CLI announces compaction whether requested through Sillage or automatic threshold.
          if (message.status === 'compacting') {
            this.ctx.emit({ type: 'context.compaction_started' }, message)
          }
          // Failure produces no compaction boundary: without forwarding, context stays full
          // silently.
          if (message.compact_result === 'failed') {
            this.ctx.emit(
              {
                type: 'error',
                code: 'compact_failed',
                message: message.compact_error ?? 'Context compaction failed.',
                recoverable: true,
              },
              message,
            )
          }
          return
        }
        // Only signal for work outside turn: workflows, background commands, backgrounded
        // subagents. Absent from message stream and `parentToolCallId`: workflow orchestration sits
        // above SDK subagent exposure.
        if (message.subtype === 'background_tasks_changed') {
          this.ctx.emit(
            {
              type: 'background.updated',
              tasks: message.tasks.map((task) => ({
                id: task.task_id,
                kind: task.task_type,
                description: task.description,
                parentTaskId: task.parent_task_id,
                subagentType: task.subagent_type,
                runId: task.run_id,
              })),
            },
            message,
          )
          return
        }
        if (message.subtype === 'task_started') {
          if (message.tool_use_id && (message.task_type ?? 'local_agent') === 'local_agent' && !this.agentSpawns.has(message.task_id)) {
            this.agentSpawns.set(message.task_id, message.tool_use_id)
          }
          // A command the call waits on: its output fills the call's card while it runs. A
          // background one returns at once, and the Agents pane reads its output on request.
          if (message.task_type === 'local_bash' && message.is_backgrounded === false && message.tool_use_id) {
            this.liveOutput.follow(message.task_id, message.tool_use_id)
          }
          this.ctx.emit(
            {
              type: 'task.started',
              taskId: message.task_id,
              toolCallId: message.tool_use_id ?? null,
              // `task_type` absent for Task-launched subagents described by agent type. Fallback
              // keeps same family as top-level list.
              kind: message.task_type ?? 'local_agent',
              description: message.description,
              workflowName: message.workflow_name ?? null,
              parentTaskId: message.parent_task_id,
              subagentType: message.subagent_type,
              runId: message.run_id,
            },
            message,
          )
          return
        }
        if (message.subtype === 'task_progress') {
          this.ctx.emit(
            {
              type: 'task.progress',
              taskId: message.task_id,
              activity: message.description,
              lastTool: message.last_tool_name ?? null,
              toolUses: message.usage.tool_uses,
              totalTokens: message.usage.total_tokens,
              durationMs: message.usage.duration_ms,
              summary: message.summary ?? null,
              // Undocumented in the SDK types: read through `unknown`, see parseWorkflowProgress.
              workflow: parseWorkflowProgress((message as { workflow_progress?: unknown }).workflow_progress),
              runId: message.run_id,
            },
            message,
          )
          return
        }
        if (message.subtype === 'task_notification') {
          // The output file reads empty from here on.
          this.liveOutput.forgetTask(message.task_id)
          this.ctx.emit(
            {
              type: 'task.completed',
              taskId: message.task_id,
              status: message.status,
              summary: message.summary,
              // `usage` belongs to agent tasks; a background shell reports its run time as
              // `duration_ms` (2.1.334), so its card can show how long the command ran.
              durationMs: message.usage?.duration_ms ?? message.duration_ms ?? null,
              ambient: message.skip_transcript ?? false,
              runId: message.run_id,
            },
            message,
          )
          return
        }
        if (message.subtype === 'commands_changed') {
          this.publishCommands(message.commands)
          return
        }
        if (message.subtype === 'init') {
          this.reportPermissionMode(toPermissionMode(this.config.permissionMode), message.permissionMode, message.claude_code_version)
          this.capabilities = message.capabilities ?? []
          const first = this.sessionId === null
          this.sessionId = message.session_id
          this.ctx.setAgentSessionId(message.session_id)
          // Init `slash_commands` has names only. Completion needs descriptions/argument shapes,
          // supplied only by this request.
          if (first) detach(this.publishSupportedCommands(), 'slash command publication')
          if (first) detach(this.checkMcpDelivery(), 'MCP delivery check')
          // CLI emits init every turn, not just launch: database counted equal `session.started`
          // and turns. Only first is startup; later journaled only on session/model changes,
          // revealing typed `/model`, fallback, `/clear` opening another session.
          const signature = `${message.session_id}\n${message.model}`
          if (signature !== this.initSignature) {
            this.initSignature = signature
            this.ctx.emit(
              {
                type: 'session.started',
                agent: 'claude',
                agentSessionId: message.session_id,
                model: message.model,
                cwd: message.cwd,
                tools: message.tools,
                // Init repeats per turn, but the version cannot change within one process: the
                // first init of each process (a new runner) is enough to carry it.
                cliVersion: message.claude_code_version ?? null,
                // What `model` was resolved from ('' is the CLI default, which the catalog calls
                // `default`), so the thread can tell an alias that moved from a chosen switch.
                requestedModel: this.modelSwapped ? null : this.config.model || 'default',
              },
              message,
            )
          }
          this.publishFastMode(message.fast_mode_state, message.fast_mode_disabled_reason)
          // Like `session.started`: init repeats per turn, notice only when failure list changes.
          const pluginErrors = JSON.stringify(message.plugin_errors ?? [])
          if (pluginErrors !== this.pluginErrorsSignature) {
            this.pluginErrorsSignature = pluginErrors
            const notice = describePluginErrors(message.plugin_errors)
            if (notice) this.ctx.emit(notice, message)
          }
          return
        }
        // A session-wide swap persists until the model is set again; 'local' (a subagent, a side
        // question) leaves the session model alone. Older CLIs omit the scope: session.
        if (message.subtype === 'model_refusal_fallback' && message.scope !== 'local') this.modelSwapped = true
        // A command moved to the background or ended has returned from its call: its card is final.
        if (message.subtype === 'task_updated' && (message.patch.is_backgrounded === true || message.patch.end_time !== undefined)) {
          this.liveOutput.forgetTask(message.task_id)
        }
        // Other system messages are signals or noise; `signals.ts` decides.
        this.emitSignal(message)
        return
      }

      case 'stream_event': {
        const event = message.event

        // `message.uuid` identifies stream event, not message: messageId would differ per token.
        // Only stable API ID arrives in message_start and final assistant message.
        //
        // Main/subagent streams interleave on same channel, so retain current ID per author. One ID
        // sufficed for one speaker, but subagent `message_start` overwrote it and subsequent main
        // text appended to subagent.
        const parentToolCallId = message.parent_tool_use_id
        if (event.type === 'message_start') {
          this.streamingMessageIds.set(parentToolCallId, event.message.id)
          return
        }
        if (event.type === 'message_delta') {
          const messageId = this.streamingMessageIds.get(parentToolCallId)
          if (messageId) this.settleAdvice(messageId, advisorIterations(event.usage))
          return
        }
        if (event.type !== 'content_block_delta') return

        const messageId = this.streamingMessageIds.get(parentToolCallId)
        if (!messageId) return

        const delta = event.delta
        if (delta.type === 'text_delta') {
          this.ctx.emit({ type: 'message.delta', messageId, text: delta.text, parentToolCallId })
        } else if (delta.type === 'thinking_delta') {
          this.ctx.emit({ type: 'thinking.delta', messageId, text: delta.thinking, parentToolCallId })
        }
        return
      }

      case 'assistant': {
        if (message.error) this.assistantError = message.error
        const blocks: ContentBlock[] = []
        const parentToolCallId = this.threadOf(message)

        // Sent by the CLI but missing from the SDK's types.
        const narration = (message as { narration_block_indexes?: number[] }).narration_block_indexes

        for (const [index, block] of message.message.content.entries()) {
          // Advisor blocks are missing from the SDK's content types.
          const part = assistantPart(block as unknown as Record<string, unknown>, narration?.includes(index))
          if (!part) continue
          if (part.kind === 'content') {
            blocks.push(part.block)
          } else if (part.kind === 'advice') {
            this.pendingAdvice.push({ messageId: message.message.id, toolCallId: part.toolCallId, outcome: part.outcome, durationMs: this.durations.stop(part.toolCallId) })
          } else {
            this.durations.start(part.toolCallId)
            if (part.kind === 'tool') this.trackEdit(part.toolCallId, part.name, part.input)
            blocks.push({ type: 'tool_use', toolCallId: part.toolCallId, name: part.name, input: part.input })
            this.ctx.emit({ type: 'tool.started', toolCallId: part.toolCallId, name: part.name, input: part.input, parentToolCallId }, block)
          }
        }

        if (blocks.length > 0) {
          this.ctx.emit(
            {
              type: 'message.completed',
              messageId: message.message.id,
              role: 'assistant',
              blocks,
              parentToolCallId,
            },
            message,
          )
        }
        return
      }

      case 'user': {
        // CLI user messages carry tool results; actual user input is journaled by send().
        const content = message.message.content
        if (typeof content === 'string') {
          // Remaining plain text comes from neither: CLI-reinjected instructions, typically due
          // loops or locally handled slash-command output.
          this.ctx.emit({ type: 'prompt.injected', text: content }, message)
          this.armTurnWatchdog('local_command')
          return
        }

        for (const block of content) {
          const result = toolResult(block as unknown as Record<string, unknown>)
          if (!result) continue

          // Before the result, so a read still in flight cannot append to the final output.
          this.liveOutput.forgetCall(result.toolCallId)
          this.ctx.emit({ type: 'tool.completed', ...result, durationMs: this.durations.stop(result.toolCallId) }, block)

          const edit = this.pendingEdits.get(result.toolCallId)
          this.pendingEdits.delete(result.toolCallId)
          // Failed calls wrote nothing: journaling edits would show nonexistent disk changes.
          if (edit && !result.isError) {
            this.ctx.emit({
              type: 'file.edited',
              toolCallId: result.toolCallId,
              path: toWorkspacePath(this.ctx.cwd, edit.path),
              action: edit.existed ? 'modified' : 'created',
            })
          }
        }
        return
      }

      case 'result': {
        // An interrupt closes the turn as an execution error whose only cause is an internal
        // `[ede_diagnostic] …` line (2.1.332): shown as a red error after a plain Stop, and counted
        // in error filters. `terminal_reason` names the abort; Sillage's own request covers CLIs
        // that do not send it.
        const interrupted = message.subtype === 'error_during_execution'
          && (isAbortReason(message.terminal_reason) || this.interruptRequested)
        this.interruptRequested = false
        const assistantError = this.assistantError
        this.assistantError = null
        const authFailure = (text: string, startupFailureReason?: string) =>
          authFailureCode(assistantError, text, claudeCredentialOfEnv(this.ctx.processEnv) === undefined, startupFailureReason)
        const unchecked = uncheckedAutoDenials(message.permission_denials)
        // An `is_error` success did not finish either (exhausted quota, an API error, calls auto
        // mode could not check): only a clean success completed the turn.
        const outcome: TurnOutcome = interrupted ? 'interrupted' : message.subtype === 'success' && !message.is_error ? 'completed' : 'failed'
        // Failed turns explain before closing. CLI emits either error subtype with causes or
        // `is_error` “success” containing error text, such as exhausted quota. Without forwarding
        // both ended silently.
        if (interrupted) {
          // Nothing to explain: the user stopped it.
        } else if (message.subtype !== 'success' && message.startup_failure_reason === 'sandbox_required_unavailable') {
          // A code the thread can title in the reader's language, and the CLI's cause without
          // its advice to run unconfined.
          this.ctx.emit(
            {
              type: 'error',
              code: 'sandbox_required_unavailable',
              message: sandboxFailureReason(message.errors) ?? message.errors.join('\n'),
              recoverable: true,
            },
            message,
          )
        } else if (message.subtype !== 'success' && !message.errors.join('').trim() && this.reportConfigDamage(message)) {
          // Said in a notice with the files named: the result itself has nothing to show.
        } else if (message.subtype !== 'success') {
          const text = message.errors.join('\n')
          this.ctx.emit(
            {
              type: 'error',
              code: titledStartupFailure(message.startup_failure_reason) ?? authFailure(text, message.startup_failure_reason) ?? message.subtype,
              message: text || `The turn stopped: ${message.subtype}.`,
              recoverable: true,
            },
            message,
          )
        } else if (message.is_error && unchecked.length > 0 && !message.api_error_status) {
          // Since 2.1.337 a turn whose auto mode could not check some calls ends `is_error`, but
          // `result` is then Claude's final reply, already shown: titled by a code and naming the
          // refused tools, it does not repeat the reply as a failure.
          const tools = [...new Set(unchecked.map((denial) => denial.tool_name))]
          // `nobody_to_ask` (2.1.346): the call needed a person in place of the check, and the run
          // had nobody to ask (a scheduled task). Titled apart: choosing another mode for an
          // unattended run, not retrying, is what lets such calls through.
          const nobodyToAsk = unchecked.every((denial) => denial.auto_mode_unchecked === 'nobody_to_ask')
          this.ctx.emit(
            {
              type: 'error',
              code: nobodyToAsk ? 'approval_nobody_to_ask' : 'auto_mode_unchecked',
              message: nobodyToAsk
                ? `Refused with nobody to approve: ${tools.join(', ')}.`
                : `Refused without a safety check: ${tools.join(', ')}.`,
              recoverable: true,
            },
            message,
          )
        } else if (message.is_error) {
          this.ctx.emit(
            {
              type: 'error',
              code: authFailure(message.result ?? '') ?? 'turn_failed',
              message: message.result || 'The turn failed without an explanation from the CLI.',
              recoverable: true,
            },
            message,
          )
        }
        // A stream that never closed its message still owes the advisor calls their outcome.
        this.settleAdvice(null, [])
        // The CLI's total covers its whole process: the journal wants this turn's share.
        const turnCost = claudeTurnCost(message, this.processCostUsd)
        this.processCostUsd = message.total_cost_usd
        this.ctx.emit(
          {
            type: 'turn.completed',
            stopReason: interrupted ? 'interrupted' : message.subtype,
            outcome,
            costUsd: turnCost,
            // Sub-agents and advisor included, like the cost. Cache fields too: CLI context mostly
            // uses cache, and totals without them do not reflect usage.
            ...claudeTurnTokens(message),
          },
          message,
        )
        this.turnOpen = false
        this.ctx.setStatus('idle')
        // Each `result` carries Fast state including rate-limit cooldown, revealing mid-turn
        // changes.
        this.publishFastMode(message.fast_mode_state, message.fast_mode_disabled_reason)
        // Context requires CLI query; `result` omits it. Query afterward to avoid delaying turn
        // completion.
        detach(this.emitContextUsage(), 'context usage publication')
        return
      }

      case 'rate_limit_event': {
        const info = message.rate_limit_info
        this.ctx.emit(
          {
            type: 'usage.updated',
            costUsd: 0,
            inputTokens: 0,
            outputTokens: 0,
            rateLimit: {
              type: info.rateLimitType ?? 'unknown',
              status: info.status,
              // CLI `resetsAt` uses seconds, Sillage milliseconds: conversion prevents UI dates in
              // 1970.
              utilization: info.utilization ?? null,
              // Says whether reaching the limit will cut the session or bill extra usage.
              overageEnabled: info.overageEnabled ?? null,
              resetsAt: info.resetsAt === undefined ? null : info.resetsAt * 1000,
            },
          },
          message,
        )
        return
      }

      default: {
        const subtype = 'subtype' in message ? String(message.subtype) : message.type
        if (IGNORED_SUBTYPES.has(subtype)) return
        // Untranslated types are not journaled: journal drives display (I2), so unrenderable events
        // only add unread volume. Missing visible content belongs in translated `signals.ts`, not
        // another raw row.
        this.emitSignal(message)
        return
      }
    }
  }

  /** Forward CLI signals (see `signals.ts`); ignore nonsignals. */
  /**
   * Completes the advisor calls of a finished API message, giving each the usage of its run.
   * `messageId` null settles every call still waiting, without usage when none was reported.
   */
  private settleAdvice(messageId: string | null, runs: Pick<AdvisorOutcome, 'model' | 'usage'>[]): void {
    const settled = this.pendingAdvice.filter((advice) => messageId === null || advice.messageId === messageId)
    if (settled.length === 0) return
    this.pendingAdvice = this.pendingAdvice.filter((advice) => !settled.includes(advice))
    settled.forEach((advice, index) => {
      this.ctx.emit({
        type: 'tool.completed',
        toolCallId: advice.toolCallId,
        output: { ...advice.outcome, ...runs[index] },
        isError: advice.outcome.status === 'unavailable',
        durationMs: advice.durationMs,
      })
    })
  }

  private emitSignal(message: SDKMessage): void {
    const event = translateSignal(message)
    if (event) this.ctx.emit(event, message)
  }

  /**
   * Journal Fast state only on change.
   *
   * CLI repeats on every init/result; one notice per turn says same thing twenty times. `undefined`
   * means CLI does not know feature.
   */
  private publishFastMode(
    state: FastModeState | undefined,
    reason: FastModeDisabledReason | undefined,
  ): void {
    if (state === undefined) return
    const current = { state, reason: reason ?? null }
    if (this.fastMode?.state === current.state && this.fastMode.reason === current.reason) return

    const previous = this.fastMode?.state ?? null
    this.fastMode = current
    const event = describeFastMode(state, current.reason, this.config.fastMode, previous)
    if (event) this.ctx.emit(event)
  }

  /** Context occupancy through control request. Errors must break nothing: indicator, not turn step. */
  private async emitContextUsage(): Promise<void> {
    if (!this.session) return
    try {
      // Totals only: the per-category count costs extra work, and the CLI made messages and
      // interrupts wait behind it until 2.1.304. Probed on 2.1.312: same totals as `full`.
      const usage = await this.session.getContextUsage({ detail: 'summary' })
      this.ctx.emit({
        type: 'usage.updated',
        costUsd: 0,
        inputTokens: 0,
        outputTokens: 0,
        context: {
          usedTokens: usage.totalTokens,
          maxTokens: usage.maxTokens,
          // CLI provides percentage; schema stores 0–1 ratio. Probed on 2.1.341 and 2.1.351: it is
          // `totalTokens / maxTokens`, not relative to the threshold. Under the ~400K rollout
          // `maxTokens` is already that auto window (400000 for a 1M model, raised when a resumed
          // conversation is larger), and the threshold sits 33K below it.
          ratio: usage.percentage / 100,
          // Without a threshold the CLI returns none and `isAutoCompactEnabled` is false; a known
          // threshold with compaction off would point at a compaction that never comes.
          ...(usage.isAutoCompactEnabled && usage.autoCompactThreshold ? { autoCompactTokens: usage.autoCompactThreshold } : {}),
        },
      })
    } catch {
      // Session already closed or CLI too old for control request.
    }
  }

  /**
   * All CLI user prompts pass here, including nonpermissions: two tools ask questions/approve
   * plans. Treating them as permissions would put Allow/Deny on multiple-choice questions.
   *
   * Field instead of method: SDK calls reference without binding instance.
   */
  private readonly handleToolRequest: CanUseTool = (toolName, input, options) => {
    if (toolName === ASK_USER_QUESTION) return this.requestQuestion(input, options.signal)
    if (toolName === EXIT_PLAN_MODE) return this.requestPlanReview(input, options.signal)
    return this.requestPermission(toolName, input, options)
  }

  /**
   * The CLI withdraws a request it stopped waiting for (interrupt, or since 2.1.310 an MCP tool
   * timing out on an unanswered elicitation, after which the model is told not to retry). Without
   * this the card stayed open, and an answer given later reached nobody.
   */
  private expireOnAbort(signal: AbortSignal, requestId: string): void {
    if (signal.aborted) this.interactions.expire(requestId)
    else signal.addEventListener('abort', () => this.interactions.expire(requestId), { once: true })
  }

  private requestPermission(
    toolName: string,
    input: Record<string, unknown>,
    options: Parameters<CanUseTool>[2],
  ): Promise<PermissionResult> {
    // Omit tool arguments: diagnostic logs must not copy commands potentially containing secrets.
    if (this.config.permissionMode === 'bypassPermissions') {
      process.stderr.write(
        `[claude ${this.conversationId}] unexpected permission request: tool=${toolName} mode=bypassPermissions\n`,
      )
    }
    // Some calls cannot acquire rules at all, or would change the whole permission mode. A tool
    // approval must neither switch modes nor persist in .claude/settings.local.json.
    const nativeUpdates = options.suggestions ?? []
    const updates = options.suppressAlwaysAllowRule || nativeUpdates.some((update) => update.type === 'setMode') ? [] : nativeUpdates.map(
      (update) => ({ ...update, destination: 'session' as const }),
    )
    const suggestions: PermissionOption[] = [
      { id: 'allow-once', label: 'Allow', scope: 'once', behavior: 'allow' },
      ...(updates.length ? [{ id: 'allow-session', label: 'Allow for this session', scope: 'session' as const, behavior: 'allow' as const }] : []),
      { id: 'deny', label: 'Deny', scope: 'once', behavior: 'deny' },
    ]

    return new Promise<PermissionResult>((resolve) => {
      const requestId = this.interactions.requestPermission(
        {
          toolName,
          input,
          // CLI supplies labels explaining out-of-directory paths, triggered rules, requested
          // scope. Rebuilding phrases from tool names loses this.
          title: options.title ?? null,
          description: options.description ?? null,
          displayName: options.displayName ?? null,
          suggestions,
        },
        (decision) => {
          if (decision === null) {
            resolve({ behavior: 'deny', message: 'Session ended before the reply.' })
          } else if (decision.decision === 'allowed') {
            // One-time approval changes no rules; broader approval returns CLI-proposed updates,
            // only way to stop repeat prompts.
            resolve({
              behavior: 'allow',
              ...(decision.scope === 'session' && updates.length ? { updatedPermissions: updates } : {}),
            })
          } else {
            resolve({ behavior: 'deny', message: 'Denied from Sillage.' })
          }
        },
      )
      this.expireOnAbort(options.signal, requestId)
    })
  }

  private requestQuestion(input: Record<string, unknown>, signal: AbortSignal): Promise<PermissionResult> {
    return new Promise<PermissionResult>((resolve) => {
      const requestId = this.interactions.requestQuestion(toQuestions(input), (answer) => {
        if (answer === null || answer.status === 'cancelled') {
          // Allow without answers: CLI emits “The user did not answer the questions” and model
          // continues. Denial would turn legitimate cancellation into tool error. A deliberate
          // skip is also recorded in the tool result, for CLIs that accept it.
          const skipped = answer !== null && this.capabilities.includes(UNANSWERED_CAPABILITY)
          resolve(skipped ? { behavior: 'allow', updatedInput: toSkippedInput(input) } : { behavior: 'allow' })
        } else {
          resolve({
            behavior: 'allow',
            // Augment original input with answer rather than replacing it.
            updatedInput: toUpdatedInput(input, answer.answers),
          })
        }
      })
      this.expireOnAbort(signal, requestId)
    })
  }

  private requestPlanReview(input: Record<string, unknown>, signal: AbortSignal): Promise<PermissionResult> {
    return new Promise<PermissionResult>((resolve) => {
      const requestId = this.interactions.requestPlanReview(
        { plan: toPlan(input), followUpOptions: PLAN_FOLLOW_UP_OPTIONS },
        (review) => {
          if (review === null) {
            resolve({ behavior: 'deny', message: 'Session ended before the reply.' })
            return
          }
          if (review.decision === 'rejected') {
            resolve({
              behavior: 'deny',
              message: "Plan rejected: continue planning without executing anything.",
            })
            return
          }

          // Leaving plan mode does not choose continuation: without changing mode, agent returns to
          // planning. Revalidate client value: unknown IDs mean no mode change, not invented modes.
          const parsed = claudePermissionModeSchema.safeParse(review.followUpMode)
          const mode = parsed.success ? parsed.data : null
          resolve({
            behavior: 'allow',
            ...(mode
              ? {
                  updatedPermissions: [
                    { type: 'setMode', mode: toPermissionMode(mode), destination: 'session' },
                  ],
                }
              : {}),
          })
          if (mode) {
            this.config = { ...this.config, permissionMode: mode }
            // Persist immediately: mode must outlive runner, otherwise settings show old mode and
            // resume plans again.
            this.ctx.updateConfig(this.config)
          }
        },
      )
      this.expireOnAbort(signal, requestId)
    })
  }

  answerQuestion(requestId: string, answer: QuestionAnswer): boolean {
    return this.interactions.resolveQuestion(requestId, answer)
  }

  /**
   * Pure observer records armed loops and returns without deciding.
   *
   * Turn-end cadence suffices: scheduled tasks fire only between turns, never during. Each end sees
   * all possible changes when they happen.
   *
   * Field rather than method: SDK calls reference directly.
   */
  private readonly handleStop: HookCallback = async (input) => {
    if (input.hook_event_name === 'Stop') {
      this.ctx.emit({
        type: 'loops.updated',
        loops: (input.session_crons ?? []).map((cron) => ({
          id: cron.id,
          schedule: cron.schedule,
          recurring: cron.recurring,
          prompt: cron.prompt,
        })),
      })
      // Servers may fail or finish authentication mid-session; otherwise inventory would remain
      // startup snapshot.
      detach(this.publishMcpStatus(), 'MCP status publication')
    }
    return { continue: true }
  }

  /**
   * Publish MCP inventory as CLI sees it.
   *
   * Query rather than infer from supplied config: only way to discover startup failures and servers
   * loaded from CLI disk that user receives without declaring here.
   */
  private async publishMcpStatus(): Promise<void> {
    const session = this.session
    if (!session) return

    try {
      // Servers skipped for missing secrets never reached CLI and cannot be reported; add them so
      // failures remain visible instead of vanishing.
      const servers = fromSdkMcpStatus(await session.mcpServerStatus())
      this.lastMcpStatus = servers
      this.ctx.emit({ type: 'mcp.updated', servers: [...this.mcpFailures, ...servers] })
    } catch (err) {
      // Missing inventory must not kill session: conversation works, only status screen lags.
      process.stderr.write(
        `[claude ${this.conversationId}] inventaire MCP indisponible : ${err instanceof Error ? err.message : String(err)}\n`,
      )
    }
  }

  /**
   * Publish session-recognized slash commands.
   *
   * CLI pushes list changes itself; explicitly request only at startup before any push.
   */
  /** Explains an empty failure by the damaged config stderr named; true when it did. */
  private reportConfigDamage(raw?: unknown): boolean {
    const damage = this.configDamage.current()
    if (!damage) return false
    this.configDamage.reset()
    this.ctx.emit(describeConfigDamage(damage), raw)
    return true
  }

  /** Warns, in the log and the conversation, when the CLI runs another permission mode than asked. */
  private reportPermissionMode(requested: PermissionMode, actual: PermissionMode, version?: string): void {
    if (actual === requested) return
    process.stderr.write(
      `[claude ${this.conversationId}] permission mode mismatch: requested=${requested} actual=${actual}${version ? ` version=${version}` : ''}\n`,
    )
    this.ctx.emit({
      type: 'agent.notice', id: 'claude-permission-mode', code: 'claude_permission_mode_adjusted',
      level: 'warning',
      message: `Claude Code is using permission mode ${actual} instead of ${requested}.`,
      details: { requested, actual },
    })
  }

  /**
   * Servers sent over the initialize request are only known to be read when the CLI says so. An
   * absent `mcp_servers_applied` (a CLI too old for this delivery) already ends the session in the
   * SDK with an explicit error (0.3.332+); an explicit `false` lets it run without the tools Sillage
   * shows, so say it in the conversation instead of failing quietly.
   */
  private async checkMcpDelivery(): Promise<void> {
    if (this.mcpDelivery !== 'initialize' || this.launchMcpNames.size === 0 || !this.session) return
    const result = await this.session.initializationResult()
    if (result.mcp_servers_applied === true) return
    process.stderr.write(`[claude ${this.conversationId}] MCP servers sent at initialize were not applied\n`)
    this.ctx.emit({
      type: 'agent.notice', id: 'claude-mcp-delivery', code: 'claude_mcp_servers_not_applied',
      level: 'warning',
      message: 'Claude Code did not load the MCP servers sent at launch: their tools are unavailable in this session. Restarting the session usually restores them.',
      details: { servers: [...this.launchMcpNames] },
    })
  }

  private async publishSupportedCommands(): Promise<void> {
    const session = this.session
    if (!session) return

    try {
      this.publishCommands(await session.supportedCommands())
    } catch (err) {
      // Missing list only costs completion: fully typed commands still send. No reason to fail
      // session.
      process.stderr.write(
        `[claude ${this.conversationId}] commandes indisponibles : ${err instanceof Error ? err.message : String(err)}\n`,
      )
    }
  }

  private publishCommands(commands: SlashCommand[]): void {
    this.ctx.emit({ type: 'commands.updated', commands: toCommandDtos(commands) })
  }

  /**
   * MCP elicitation: server requests user input.
   *
   * Separate from `canUseTool`: neither tool permission nor agent question, but third-party MCP
   * request. Without callback CLI declines automatically, rejecting without user decision.
   *
   * Field rather than method: SDK calls reference directly.
   */
  private readonly handleElicitation: OnElicitation = (request, { signal }) => {
    return new Promise<ElicitationResult>((resolve) => {
      const requestId = this.interactions.requestElicitation(
        {
          serverName: request.serverName,
          // SDK `mode` optional; form is historical default.
          mode: request.mode === 'url' ? 'url' : 'form',
          message: request.message,
          url: request.url ?? null,
          fields: parseElicitationFields(request.requestedSchema),
          title: request.title ?? null,
        },
        (answer) => {
          if (answer === null) {
            // `cancel`, not `decline`: MCP distinguishes explicit refusal from requests reaching
            // nobody.
            resolve({ action: 'cancel' })
            return
          }
          // Only acceptance carries content: MCP defines none for denial/cancellation.
          resolve(
            answer.action === 'accept'
              ? { action: 'accept', content: answer.content }
              : { action: answer.action },
          )
        },
      )
      this.expireOnAbort(signal, requestId)
    })
  }

  resolveElicitation(requestId: string, answer: ElicitationAnswer): boolean {
    return this.interactions.resolveElicitation(requestId, answer)
  }

  reviewPlan(requestId: string, review: PlanReview): boolean {
    // Normalize before journaling: client value is opaque to shared schema. Unknown IDs mean no
    // mode change; journal must record that interpretation, not invented string.
    const parsed = claudePermissionModeSchema.safeParse(review.followUpMode)
    return this.interactions.resolvePlanReview(requestId, {
      ...review,
      followUpMode: parsed.success ? parsed.data : null,
    })
  }

  resolvePermission(requestId: string, decision: PermissionDecision): boolean {
    return this.interactions.resolvePermission(requestId, decision)
  }

  /**
   * No mention handling here: Claude expands `@path` relative to cwd itself. Probed installed CLI
   * with mentioned-file question and all tools denied: answer arrived without tools, so context
   * already contained content.
   *
   * No skills either: Claude exposes slash commands sent in text. Nothing publishes them here, so
   * list arrives empty.
   */
  async send(
    text: string,
    attachments: OutgoingAttachment[],
    _mentions: OutgoingMention[],
    _skills: string[],
  ): Promise<void> {
    // The manager journaled the message before starting this runner; only steering echoes here.
    const { prompt } = await buildUserMessage(text, attachments, this.ctx.sessionReferenceContext?.(text, this.appliedConfig))
    // A stopped session has no process left to close the turn `openTurn` would open.
    if (this.stopped) throw new Error('The Claude session stopped before receiving the message.')
    this.openTurn()
    this.retryFailedMcpServers()

    this.input.push({
      type: 'user',
      message: { role: 'user', content: prompt },
      parent_tool_use_id: null,
      session_id: '',
    } as SDKUserMessage)
  }

  /**
   * Steer active turn.
   *
   * No dedicated request like Codex `turn/steer`: ordinary stream carries message; `priority`
   * controls placement. `next` folds into current turn at next tool-batch boundary, prefixed “The
   * user sent a new message while you were working”. `later` waits for next turn, already handled
   * by queue.
   *
   * Write explicit `next`, though default: only difference from send, and readers must see it.
   *
   * Two installed-CLI probe limits absent from docs: only tool-batch boundaries fold messages, so
   * final answers without further calls finish before message starts next turn. Stream never
   * reports which happened: `true` means sent during open turn, not guaranteed redirection.
   *
   * Since 2.1.332, where feature flags are not fetched (telemetry off, cloud providers) a mid-turn
   * message counts as the user's unless marked `isSynthetic`. The CLI then presents it as untrusted
   * content: probed on 2.1.332 (Haiku), the model read such a note but ignored it 2 times in 6,
   * against 0 in 5 unmarked. So only text from outside the user's control is marked; messages from
   * the user's own sessions stay instructions, as they are wherever flags are fetched.
   */
  async steer(
    text: string,
    attachments: OutgoingAttachment[],
    mentions: OutgoingMention[],
    skills: string[],
    options: SteerOptions = {},
  ): Promise<boolean> {
    if (!this.session || !this.turnOpen) return false

    // Claude reads `@path` in the text itself; the mentions only mark the journaled message.
    const { blocks, prompt } = await buildUserMessage(text, attachments, this.ctx.sessionReferenceContext?.(text, this.appliedConfig), { mentions, skills })

    this.ctx.emit({
      type: 'message.completed',
      messageId: randomUUID(),
      role: 'user',
      blocks,
      parentToolCallId: null,
    })

    // Unlike send, no `openTurn()`: existing turn is precondition; opening another miscounts.
    this.input.push({
      type: 'user',
      message: { role: 'user', content: prompt },
      parent_tool_use_id: null,
      session_id: '',
      priority: 'next',
      ...(options.untrusted ? { isSynthetic: true } : {}),
    } as SDKUserMessage)

    return true
  }

  /**
   * Compaction.
   *
   * Claude exposes no control request: `/compact` is slash command in ordinary user message, using
   * same channel and producing a turn.
   *
   * Do not journal as user content: command addresses CLI, not something user told agent.
   */
  async compact(): Promise<boolean> {
    if (!this.session) return false

    this.openTurn()
    this.input.push({
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: '/compact' }] },
      parent_tool_use_id: null,
      session_id: '',
    } as SDKUserMessage)

    return true
  }

  /**
   * SDK `stopTask` control request. CLI closes task and publishes remaining
   * `background_tasks_changed`; nothing to emit here, journal learns stopping through same path as
   * starting.
   */
  async stopBackgroundTask(taskId: string): Promise<boolean> {
    if (!this.session) return false
    try {
      await this.session.stopTask(taskId)
    } catch {
      // Normal race: task finished between click/request, CLI no longer knows it. Same as absent
      // session, not error.
      return false
    }
    return true
  }

  /**
   * SDK `get_task_output` control request: the same 8 KiB tail as the terminal's /tasks detail.
   * `Query` implements it but does not declare it (SDK 0.3.301 through 0.3.332), hence the
   * structural check; a refusal (ended task whose file is gone, not a shell) reads as no output.
   */
  async readBackgroundTaskOutput(taskId: string): Promise<BackgroundTaskOutput | null> {
    const session = this.session as (Query & Partial<TaskOutputReader>) | null
    if (typeof session?.getTaskOutput !== 'function') return null
    try {
      const raw = await session.getTaskOutput(taskId)
      return {
        output: typeof raw?.output === 'string' ? raw.output : '',
        totalBytes: typeof raw?.total_bytes === 'number' ? Math.max(0, Math.trunc(raw.total_bytes)) : 0,
        truncated: raw?.truncated === true,
      }
    } catch {
      return null
    }
  }

  /**
   * Probed on 2.1.346 against a fake API: the CLI sends the session's context, the question in a
   * reminder of its own (single reply, no tools) and the tool list, idle or mid-turn; it streams
   * nothing (only `control_request_progress`), writes nothing to the transcript, and the next
   * turn's context holds none of it. The tokens are not reported apart: they reach the next
   * `result`'s counters, so they count with the next turn.
   */
  async askSideQuestion(question: string, options: SideQuestionOptions): Promise<string | null> {
    const session = this.session as (Query & Partial<SideQuestionAsker>) | null
    if (typeof session?.askSideQuestion !== 'function') return null
    const answer = await session.askSideQuestion(question, {
      history: options.history.map((entry) => ({ question: entry.question, response: entry.answer })),
      signal: options.signal,
    })
    return typeof answer?.response === 'string' ? answer.response : null
  }

  /** SDK control requests apply these settings without restarting CLI, preserving loaded context. */
  async applyConfig(config: AgentConfig): Promise<boolean> {
    if (config.agent !== 'claude' || !this.session) return false

    // `strictMcpConfig` is launch-only; no control request toggles it. Rejection triggers runner
    // restart/resume with correct value.
    if (config.strictMcp !== this.config.strictMcp) return false

    // Leaving `bypassPermissions` requires restart like entering. Launch grants bypass;
    // `set_permission_mode` accepts new mode but changes nothing: canUseTool never called,
    // conversation still allows everything under opposite displayed setting. Unlike reverse
    // direction failing clearly, this looked applied and never restarted.
    if (this.launchedWithBypass !== (config.permissionMode === 'bypassPermissions')) return false

    // Budget caps are launch-only without control updates, same as strictMcp.
    if (config.maxBudgetUsd !== this.config.maxBudgetUsd || config.maxTurns !== this.config.maxTurns) {
      return false
    }

    // Suggestions are a query option too, read only at launch.
    if (config.promptSuggestions !== this.config.promptSuggestions) return false
    // The sandbox too.
    if (config.bashSandbox !== this.config.bashSandbox) return false

    // Account too: token comes through process environment read at launch.
    if (config.account !== this.config.account) return false
    // Web search model is an environment variable as well.
    if (config.webSearchModel !== this.config.webSearchModel) return false

    // Library plugins too. Compare actual received roots, not just toggle.
    if (JSON.stringify(this.ctx.skillRoots(config)) !== JSON.stringify(this.skillRoots)) return false

    const resolved = this.ctx.resolveMcpServers(config)
    const desired = toSdkMcpServers(resolved.servers)
    // Keep launch-time MCP initialization, which also protects resumes with deferred calls.
    // A removal needs a fresh process: otherwise the CLI retains the tools while Sillage claims
    // they disappeared. The manager already defers restart/resume until an active turn ends.
    if ([...this.launchMcpNames].some((name) => !(name in desired))) return false

    // The CLI default is stored as '': 2.1.312 rejects it as an unknown model id, which made every
    // live change fail and fall back to a restart. Undefined is the SDK's way to ask for the default.
    await this.session.setModel(this.cliModel(config.model) || undefined)
    this.modelSwapped = false
    await this.session.applyFlagSettings(liveFlagSettings(this.config, config))
    // Since 2.1.332 the answer names the mode now in effect, which the CLI may adjust (an auto mode
    // the model refuses, for instance); older CLIs answer with no payload.
    const requestedMode = toPermissionMode(config.permissionMode)
    const effective = await this.session.setPermissionMode(requestedMode)
    if (effective?.mode) this.reportPermissionMode(requestedMode, effective.mode)

    // Compare resolved servers, not IDs: registry entries corrected meanwhile must restart even
    // with identical ID list.
    if (JSON.stringify(desired) !== JSON.stringify(this.appliedMcpServers)) {
      await this.session.setMcpServers(desired)
      this.appliedMcpServers = desired
      this.mcpFailures = failedStatuses(resolved.failures)
      await this.publishMcpStatus()
    }

    this.config = config
    return true
  }

  /**
   * See `AgentRunner`. Servers skipped for a missing secret never reached the CLI: for those, the
   * registry is re-resolved and the live list reapplied, the same path as a settings change.
   */
  async reconnectMcpServer(name: string): Promise<boolean> {
    if (!this.session) return false
    try {
      if (this.mcpFailures.some((server) => server.name === name)) {
        const resolved = this.ctx.resolveMcpServers(this.config)
        this.appliedMcpServers = toSdkMcpServers(resolved.servers)
        this.mcpFailures = failedStatuses(resolved.failures)
        await this.session.setMcpServers(this.appliedMcpServers)
      } else {
        // Throws with the CLI's reason when the attempt fails (probed on 2.1.312: `ECONNREFUSED…`).
        await this.session.reconnectMcpServer(name)
      }
    } finally {
      // A failed attempt still changes what the CLI reports.
      await this.publishMcpStatus()
    }
    return true
  }

  /**
   * Retry servers still failed from launch, without waiting for the attempts. Probed on 2.1.312: the
   * CLI never retries on its own, so a dependency the user or the agent started afterwards would
   * stay down for the whole session. Attempts are cheap (a refused connection returns at once) and
   * run while the model reads the prompt; tools appear for the turn's later calls.
   */
  private retryFailedMcpServers(): void {
    const session = this.session
    if (!session) return
    const failed = this.lastMcpStatus.filter((server) => server.state === 'failed')
    if (failed.length === 0) return
    detach(Promise.allSettled(failed.map((server) => session.reconnectMcpServer(server.name))).then(() =>
      this.publishMcpStatus(),
    ), 'retrying failed MCP servers')
  }

  /**
   * Probed: skills added to running plugins remain unseen until requested; `reloadSkills()`
   * suffices without invalidating prompt cache. CLI then pushes `commands_changed`, refreshing
   * composer.
   */
  async reloadSkillLibrary(): Promise<void> {
    if (!this.session || this.skillRoots.length === 0) return
    await this.session.reloadSkills()
  }

  /**
   * Claude summarizes from first turn and saves beside transcript. Read via `getSessionInfo`, not
   * SessionStart hook: hooks fork processes per event, excluded by memory budget.
   */
  async suggestedTitle(): Promise<string | null> {
    const sessionId = this.sessionId
    if (!sessionId) return null

    try {
      const info = await getSessionInfo(sessionId, { dir: this.ctx.cwd })
      const title = info?.customTitle ?? info?.summary ?? null
      return title && title.trim().length > 0 ? title.trim() : null
    } catch {
      // Missing titles are not failures: conversation retains its own.
      return null
    }
  }

  async interrupt(): Promise<void> {
    // Before the request: the closing `result` can arrive before `interrupt()` resolves.
    if (this.turnOpen) this.interruptRequested = true
    await this.session?.interrupt()
    this.ctx.setStatus('idle')

    // Do not close turn here: CLI interruption of live turn returns result, carrying turn.completed
    // to reset web indicator. Closing early changes status without thread knowing, leaving
    // activity/Stop visible and action apparently ineffective. Without real active turn no result
    // arrives; fallback closes it.
    this.armTurnWatchdog('interrupted')
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.clearTurnWatchdog()
    this.liveOutput.forgetAll()
    this.input.close()
    this.abort.abort()
    this.interactions.expireAll()
  }
}
