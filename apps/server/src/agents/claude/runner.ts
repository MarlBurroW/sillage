import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import {
  getSessionInfo,
  query,
  type CanUseTool,
  type ElicitationResult,
  type HookCallback,
  type McpServerConfig,
  type OnElicitation,
  type PermissionMode,
  type PermissionResult,
  type Query,
  type SDKUserMessage,
  type SlashCommand,
} from '@anthropic-ai/claude-agent-sdk'
import {
  PERMISSION_AUTO_ACCEPTED_NOTICE,
  claudePermissionModeSchema,
  parseElicitationFields,
  type AgentConfig,
  type BackgroundTaskOutput,
  type ClaudeConfig,
  type ContentBlock,
  type McpServerStatus,
  type PermissionOption,
  type PermissionAutoAcceptedDetails,
  type PlanFollowUpOption,
} from '@sillage/protocol'
import { failedStatuses } from '../mcp-registry.js'
import { BUILTIN_MCP_SERVER_ID } from '../mcp-builtin.js'
import { sdkExecutable } from '../launch.js'
import { AsyncQueue } from '../async-queue.js'
import { agentProcessEnv } from '../process-env.js'
import { PendingInteractions } from '../interactions.js'
import { describeOutgoingMessage } from '../outgoing.js'
import { journalDeath } from '../session-close.js'
import { mcpServersDelivery, settingsDelivery, type McpServersDelivery } from './mcp-delivery.js'
import { LiveShellOutput } from './live-output.js'
import { ClaudeStreamTranslator, isAbortReason } from './stream-translate.js'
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
import { describeConfigDamage } from './signals.js'
import { ConfigDamageWatch } from './config-damage.js'
import { detach } from '../../detach.js'
import { claudeCredentialOfEnv } from './credential.js'
import { subsystemLogger, type Logger } from '../../logging/logger.js'
import { screenText } from '../../terminals/screen-text.js'
import { inSessionScope } from '../../platform/session-scopes.js'

/**
 * Plan-approval continuations. IDs are Claude permission modes proposed/revalidated by this
 * adapter; common schema treats them as opaque strings.
 */
/**
 * What the SDK passes to `canUseTool` without declaring it (probed on SDK 0.3.358 with 2.1.355;
 * the declared wire request, `SDKControlPermissionRequest`, documents each).
 */
interface UndeclaredAskFields {
  decisionReasonType?: string
  matchedAskRule?: unknown
  requiresUserInteraction?: boolean
}
/** Reasons that are someone's explicit wish to be asked, never Claude Code's own check. */
const PERSON_ONLY_REASONS = new Set(['rule', 'hook', 'classifier'])

function mayAutoApprove(options: Parameters<CanUseTool>[2] & UndeclaredAskFields): boolean {
  return !options.signal.aborted && !options.matchedAskRule && !options.requiresUserInteraction
    && !PERSON_ONLY_REASONS.has(options.decisionReasonType ?? '')
}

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

export class ClaudeRunner implements AgentRunner {

  /** This conversation's CLI diagnostics, under its agent's subsystem. */
  private get logger(): Logger {
    return subsystemLogger('claude', { conversationId: this.conversationId })
  }
  /** Time allowed for CLI to close turns suspected of producing no `result`; tests shorten it. See `ClaudeStreamTranslator.armTurnWatchdog`. */
  static turnCloseGraceMs = 15_000
  readonly conversationId: string

  private readonly input = new AsyncQueue<SDKUserMessage>()
  private readonly interactions: PendingInteractions
  private readonly abort = new AbortController()
  private session: Query | null = null
  /** Foreground Bash commands whose output is read while they run; see live-output.ts. */
  private readonly liveOutput = new LiveShellOutput(
    (taskId) => this.readBackgroundTaskOutput(taskId),
    (toolCallId, chunk) => this.ctx.emit({ type: 'tool.output_delta', toolCallId, chunk }),
  )
  /** The CLI stream read as journal events; public so tests feed it SDK messages as `consume` does. */
  readonly stream: ClaudeStreamTranslator
  /** Native ID required to read session summary. */
  private sessionId: string | null = null
  /**
   * Protocol capabilities from the latest init. The CLI asks hosts to feature-detect rather than
   * sniff versions, and a strict host refuses a whole answer carrying a field it does not know.
   */
  private capabilities: readonly string[] = []
  private stopped = false
  /** What stderr says about a damaged `.claude.json`: the result that follows carries no text. */
  private readonly configDamage = new ConfigDamageWatch()
  /** Tracks live changes unlike frozen `ctx.config`. */
  private config: ClaudeConfig
  /**
   * Session launched in `bypassPermissions` with prompts disabled. Kept separately because first
   * live change removes it from `this.config`; launch state, not current setting, determines
   * behavior.
   */
  private readonly launchedWithBypass: boolean
  /**
   * The mode the CLI says it is in. `config` keeps the one chosen in Sillage, and the two part when
   * the agent enters plan mode by itself: no `init` follows, only a status (probed on 2.1.355).
   */
  private nativeMode: PermissionMode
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
    this.interactions = new PendingInteractions(ctx, () => this.stream.turnOpen)
    this.stream = new ClaudeStreamTranslator({
      get cwd() { return ctx.cwd },
      // Through `this.ctx` at call time: tests swap the context's callbacks after construction.
      emit: (...args) => this.ctx.emit(...args),
      setStatus: (status) => this.ctx.setStatus(status),
      interactions: this.interactions,
      config: () => this.config,
      hostLogin: () => claudeCredentialOfEnv(this.ctx.processEnv) === undefined,
      turnCloseGraceMs: () => ClaudeRunner.turnCloseGraceMs,
      liveOutput: this.liveOutput,
      sessionInit: (init, first) => {
        this.nativeMode = init.permissionMode
        this.reportPermissionMode(toPermissionMode(this.config.permissionMode), init.permissionMode, init.claude_code_version)
        this.capabilities = init.capabilities ?? []
        this.sessionId = init.session_id
        this.ctx.setAgentSessionId(init.session_id)
        // Init `slash_commands` has names only. Completion needs descriptions/argument shapes,
        // supplied only by this request.
        if (first) detach(this.publishSupportedCommands(), 'slash command publication')
        if (first) detach(this.checkMcpDelivery(), 'MCP delivery check')
      },
      permissionModeChanged: (mode) => { this.nativeMode = mode },
      publishCommands: (commands) => this.publishCommands(commands),
      reportConfigDamage: (raw) => this.reportConfigDamage(raw),
      publishContextUsage: () => this.emitContextUsage(),
    })
    this.config = ctx.config as ClaudeConfig
    this.launchedWithBypass = this.config.permissionMode === 'bypassPermissions'
    this.nativeMode = toPermissionMode(this.config.permissionMode)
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

    const executable = sdkExecutable(this.ctx.binary)
    const env = {
      // Changing a conversation's account is a Sillage setting, but since 2.1.341 the CLI can stop
      // before resuming a session another account or API key started (rolling out). The variable
      // rather than `--allow-account-switch`, which older CLIs reject as an unknown option.
      CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: '1',
      ...agentProcessEnv(this.ctx.processEnv),
      // After the host environment, so the conversation's choice wins over a variable the daemon
      // inherited. Read once at launch (2.1.349): a change restarts the session, see `applyConfig`.
      ...(config.webSearchModel ? { CLAUDE_CODE_WEB_SEARCH_MODEL: config.webSearchModel } : {}),
    }
    // The SDK builds the arguments and runs a `.js` through Node itself: only the executable can be
    // replaced. Not its `spawnClaudeCodeProcess`, which would lose the stderr it adds to an exit error.
    const scoped = /\.[cm]?js$/.test(executable) ? { command: executable, env } : inSessionScope(executable, [], env)

    this.session = query({
      prompt: this.input,
      options: {
        ...(overview
          ? { systemPrompt: { type: 'preset' as const, preset: 'claude_code' as const, append: overview } }
          : {}),
        cwd: this.ctx.cwd,
        env: scoped.env,
        model: this.cliModel(config.model),
        effort: config.effort,
        permissionMode: toPermissionMode(config.permissionMode),
        // Where Sillage answers in the person's place, a rule must not answer before it: an `allow` in
        // the account's or the repository's settings ran its command without asking (probed on
        // 2.1.355), so a branch could authorize the very session reviewing it. Nor may the
        // repository's hooks, which can approve too; its CLAUDE.md goes with them.
        ...(this.ctx.autoPermission ? { managedSettings: { allowManagedPermissionRulesOnly: true }, settingSources: ['user' as const] } : {}),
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
          this.ctx.cliOptions?.claude,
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
        pathToClaudeCodeExecutable: scoped.command,
        canUseTool: this.handleToolRequest,
        onElicitation: this.handleElicitation,
        // Only channel delivering session scheduled tasks. Neither stream nor control channel
        // carries state: `CronList` is model-only, no loop message parallels
        // `background_tasks_changed`.
        hooks: { Stop: [{ hooks: [this.handleStop] }] },
        stderr: (data) => {
          // CLI stderr is not conversation content, but losing it makes diagnosis impossible.
          this.logger.info({ stderr: data.trimEnd() }, 'CLI stderr')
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
          && !this.stream.interruptRequested && !isAbortReason(message.terminal_reason)) await this.configDamage.settle()
        this.stream.translate(message)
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
      this.stream.streamEnded()
      this.liveOutput.forgetAll()
      this.interactions.expireAll()
    }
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
    // A stopping runner expires what is left itself (`stop`), and has no status to give.
    const withdraw = () => { if (!this.stopped) this.interactions.withdraw(requestId) }
    if (signal.aborted) withdraw()
    else signal.addEventListener('abort', withdraw, { once: true })
  }

  /**
   * Whether « Never ask » covers this request, turned on or not: the session is really in
   * `bypassPermissions`, as chosen here, as the CLI reports, and as stored, since leaving the mode
   * mid-turn waits for a restart. Requests the person set up (an `ask` rule, a hook) or that only a
   * person may answer still show, as the SDK requires of automatic approvals.
   */
  private neverAskCovers(options: Parameters<CanUseTool>[2] & UndeclaredAskFields): boolean {
    if (this.ctx.autoPermission || !this.ctx.neverAskInBypass) return false
    if (this.config.permissionMode !== 'bypassPermissions' || this.nativeMode !== 'bypassPermissions') return false
    const stored = this.ctx.storedConfig?.()
    if (stored && (stored.agent !== 'claude' || stored.permissionMode !== 'bypassPermissions')) return false
    return mayAutoApprove(options)
  }

  private requestPermission(
    toolName: string,
    input: Record<string, unknown>,
    options: Parameters<CanUseTool>[2],
  ): Promise<PermissionResult> {
    // Its own escalation text, which the SDK says may carry terminal colours.
    const reason = options.decisionReason ? screenText(options.decisionReason).trim() || null : null
    const covered = this.neverAskCovers(options)
    const accepted = covered && this.ctx.neverAskInBypass?.() === true
    // Omit tool arguments, and the reason, which quotes them: diagnostic logs must not copy
    // commands potentially containing secrets.
    if (this.config.permissionMode === 'bypassPermissions') {
      this.logger.warn({ tool: toolName, mode: 'bypassPermissions', accepted }, 'unexpected permission request')
    }
    if (accepted) {
      this.ctx.emit({
        type: 'agent.notice', code: PERMISSION_AUTO_ACCEPTED_NOTICE, level: 'info',
        message: `Accepted automatically${reason ? `: ${reason}` : ''}`,
        details: { tool: toolName, reason } satisfies PermissionAutoAcceptedDetails,
      })
      // This call only: no rule, no mode change.
      return Promise.resolve({ behavior: 'allow' })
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
          reason,
          ...(covered ? { neverAskOffer: true as const } : {}),
          suggestions,
        },
        (decision) => {
          if (decision === null) {
            resolve({ behavior: 'deny', message: 'Session ended before the reply.' })
          } else if (decision.decidedBy === 'external' && !mayAutoApprove(options)) {
            resolve({ behavior: 'deny', message: 'This request requires a person and cannot be approved automatically.' })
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
      this.logger.warn({ err }, 'MCP inventory unavailable')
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
    this.logger.warn({ requested, actual, ...(version ? { version } : {}) }, 'permission mode mismatch')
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
    this.logger.warn({ servers: [...this.launchMcpNames] }, 'MCP servers sent at initialize were not applied')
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
      this.logger.warn({ err }, 'slash commands unavailable')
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
    // The manager journaled the message before starting this runner, and the `turn.started` it
    // opens: only steering echoes here, and the runner opens its own side of the turn.
    const { prompt } = await buildUserMessage(text, attachments, this.ctx.sessionReferenceContext?.(text, this.appliedConfig))
    // A stopped session has no process left to close the turn `openTurn` would open.
    if (this.stopped) throw new Error('The Claude session stopped before receiving the message.')
    this.stream.openTurn({ announced: true })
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
    if (!this.session || !this.stream.turnOpen) return false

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

    // Unlike `send`, nothing announced this turn: the manager journals no message for it.
    this.stream.openTurn()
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
    // Setting even the same model lifts a refusal fallback (probed on 2.1.355), while the other
    // settings leave it alone: a new effort must not send the session back to the model that refused.
    if (!this.stream.modelSwapped || config.model !== this.config.model) {
      await this.session.setModel(this.cliModel(config.model) || undefined)
      this.stream.modelChosen()
    }
    await this.session.applyFlagSettings(liveFlagSettings(this.config, config))
    // Since 2.1.332 the answer names the mode now in effect, which the CLI may adjust (an auto mode
    // the model refuses, for instance); older CLIs answer with no payload.
    const requestedMode = toPermissionMode(config.permissionMode)
    const effective = await this.session.setPermissionMode(requestedMode)
    this.nativeMode = effective?.mode ?? requestedMode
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

  /** Setting the configured model again is what lifts the CLI's swap (probed on 2.1.355). */
  async leaveModelFallback(): Promise<void> {
    if (!this.session || !this.stream.modelSwapped) return
    await this.session.setModel(this.cliModel(this.config.model) || undefined)
    this.stream.modelChosen()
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
    const turn = this.stream.requestInterrupt()
    await this.session?.interrupt()
    // Do not close turn here: CLI interruption of live turn returns result, carrying turn.completed
    // to reset web indicator. Closing early changes status without thread knowing, leaving
    // activity/Stop visible and action apparently ineffective. Nor idle: see `interruptAnswered`.
    this.stream.interruptAnswered(turn)
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.stream.dispose()
    this.liveOutput.forgetAll()
    this.input.close()
    this.abort.abort()
    this.interactions.expireAll()
    // Aborting only starts shutdown. The SDK's iterator waits for its subprocess to drain
    // (bounded by the SDK) before the next session or an installer can replace it.
    await this.session?.return()
  }
}
