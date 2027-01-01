import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { agentProcessEnv } from '../process-env.js'
import { denialOf, guardianAssessmentEvent, readDenial } from './guardian-denial.js'
import {
  AUTO_REVIEW_DENIED_NOTICE,
  CLI_DEFAULT,
  type AgentConfig,
  type AgentSkillDto,
  type CodexConfig,
  type ContentBlock,
  type McpServer,
  type McpServerStatus,
  type SlashCommandDto,
  type ThreadGoalBody,
  type TurnOutcome,
} from '@sillage/protocol'
import { autoReviewNoticeId } from '@sillage/protocol/chat-state'
import type { CollaborationMode } from '@sillage/codex-bindings'
import type {
  AccountRateLimitsUpdatedNotification,
  ApprovalsReviewer,
  AskForApproval,
  AgentMessageDeltaNotification,
  AccountUpdatedNotification,
  ConfigReadResponse,
  ConfigRequirementsReadResponse,
  DeprecationNoticeNotification,
  ReviewStartResponse,
  ReviewTarget,
  ThreadGoal,
  ThreadGoalClearedNotification,
  ThreadGoalClearResponse,
  ThreadGoalGetResponse,
  ThreadGoalSetResponse,
  ThreadGoalUpdatedNotification,
  CommandExecutionOutputDeltaNotification,
  ErrorNotification,
  ListMcpServerStatusResponse,
  McpServerStatusUpdatedNotification,
  ReasoningTextDeltaNotification,
  SandboxPolicy,
  SkillsExtraRootsSetResponse,
  SkillsListResponse,
  ThreadItem,
  ThreadNameUpdatedNotification,
  ThreadResumeResponse,
  ThreadStartResponse,
  ThreadTokenUsageUpdatedNotification,
  ThreadTurnsListResponse,
  TurnCompletedNotification,
  TurnPlanUpdatedNotification,
  ThreadStartedNotification,
  ThreadStatusChangedNotification,
  ThreadSettingsUpdatedNotification,
  TurnDiffUpdatedNotification,
  TerminalInteractionNotification,
  FileChangePatchUpdatedNotification,
  ServerRequestResolvedNotification,
  HookStartedNotification,
  HookCompletedNotification,
  ItemGuardianApprovalReviewStartedNotification,
  ItemGuardianApprovalReviewCompletedNotification,
  ModelReroutedNotification,
  ModelSafetyBufferingUpdatedNotification,
  ConfigWarningNotification,
  McpToolCallProgressNotification,
  WarningNotification,
  TurnStartedNotification,
  TurnStartParams,
  TurnStartResponse,
  TurnStatus,
  UserInput,
} from '@sillage/codex-bindings/v2'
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
} from '../types.js'
import { PendingInteractions } from '../interactions.js'
import { describeOutgoingMessage } from '../outgoing.js'
import { journalDeath } from '../session-close.js'
import { TurnLifecycle } from '../turn-lifecycle.js'
import { failedStatuses } from '../mcp-registry.js'
import { badRequest, conflict } from '../../errors.js'
import { CodexAppServerClient, CodexRpcError } from './app-server-client.js'
import { CodexAsyncQuestions } from './async-questions.js'
import { CodexItemStream } from './item-stream.js'
import { notificationShapeError, NOTIFICATION_POLICY } from './notification-policy.js'
import { CodexServerRequests } from './server-requests.js'
import { CodexSubAgents } from './sub-agents.js'
import { CodexTurnUsage } from './turn-usage.js'
import { CLIENT_INFO } from './client-info.js'
import { describeTurnError } from './errors.js'
import { fromCodexMcpStatus, toCodexThreadConfig, type CodexMcpStartup } from './mcp.js'
import { describeWindow } from './quota.js'
import { detach } from '../../detach.js'
import { sideQuestionPrompt } from '../side-question.js'
import { subsystemLogger, type Logger } from '../../logging/logger.js'

/**
 * Codex adapter (invariant I3) translates app-server to shared events so frontend need not
 * distinguish Claude. Structurally, Codex accepts model, effort, approval, and sandbox on every
 * turn, allowing setting changes without process restart.
 */

/**
 * turn/start supports collaboration mode behind experimentalApi but generate-ts omits it. Add the
 * field by intersection rather than manually rewriting parameters; future generated support makes
 * the intersection harmlessly redundant.
 */
type ExperimentalTurnStartParams = TurnStartParams & {
  collaborationMode?: CollaborationMode | null
}

/** config.toml values Sillage applies for settings left to the CLI. */
interface CliDefaults {
  networkAccess: boolean
  serviceTier: string | null
  /**
   * config.toml's `approvals_reviewer`, else the user; null when a managed requirement forbids that
   * reviewer, which leaves the choice to Codex.
   */
  approvalsReviewer: ApprovalsReviewer | null
}

const NO_CLI_DEFAULTS: CliDefaults = { networkAccess: false, serviceTier: null, approvalsReviewer: 'user' }

/** The experimental API returns the allowed reviewers (probed on 0.180.0), but generate-ts omits them. */
type ExperimentalRequirements = ConfigRequirementsReadResponse['requirements'] & {
  allowedApprovalsReviewers?: ApprovalsReviewer[] | null
}

/**
 * Codex's native code review (`/review` in its TUI), offered as a slash command: the message goes
 * through the ordinary send path (journal, queue, status) and the runner calls `review/start`
 * instead of `turn/start`. The review prompt is OpenAI's, maintained with the CLI.
 */
export const REVIEW_COMMAND: SlashCommandDto = {
  name: 'review',
  description: 'Codex code review: uncommitted changes, or `branch <name>`, `commit <sha>`, or your own review instructions',
  argumentHint: '[branch <name> | commit <sha> | instructions]',
  aliases: [],
}

/** The review a `/review` message asks for; null for any other message. */
export function codexReviewTarget(text: string): ReviewTarget | null {
  const match = /^\/review(?:\s+([\s\S]*))?$/.exec(text.trim())
  if (!match) return null
  const argument = match[1]?.trim() ?? ''
  if (!argument) return { type: 'uncommittedChanges' }
  const branch = /^branch\s+(\S+)$/.exec(argument)
  if (branch) return { type: 'baseBranch', branch: branch[1]! }
  const commit = /^commit\s+([0-9a-f]{7,40})$/i.exec(argument)
  if (commit) return { type: 'commit', sha: commit[1]!, title: null }
  return { type: 'custom', instructions: argument }
}

/** Background-task id of the thread's goal: one per thread, never a thread id. */
const GOAL_TASK_ID = 'codex-goal'

/**
 * Deliberately ignored internal or redundant notifications already covered by item/completed. Keep
 * a named list rather than silent default branches so unknown notifications remain visible.
 */

/**
 * Translate messages and attachments for app-server; shared modules produce journal blocks. Codex
 * accepts localImage paths while Claude requires base64: protocols determine representation, not
 * Sillage preference.
 */
function buildUserInput(
  text: string,
  attachments: OutgoingAttachment[],
  mentions: OutgoingMention[],
  skills: Map<string, string>,
  referenceContext?: string | null,
): { blocks: ContentBlock[]; input: UserInput[] } {
  const { blocks, promptText } = describeOutgoingMessage(text, attachments, referenceContext, { mentions, skills: [...skills.keys()] })
  const input: UserInput[] = []

  // Place skills before text like the TUI: skills frame interpretation of the
  // instruction rather than adding detail afterward.
  for (const [name, path] of skills) {
    input.push({ type: 'skill', name, path })
  }

  if (promptText) {
    input.push({ type: 'text', text: promptText, text_elements: [] })
  }

  // Unlike Claude, app-server does not expand textual @path references:
  // mentions are separate inputs explicitly defined by the protocol.
  for (const mention of mentions) {
    input.push({ type: 'mention', name: mention.name, path: mention.path })
  }

  for (const attachment of attachments) {
    if (attachment.inlineImage) {
      input.push({ type: 'localImage', path: attachment.path })
    }
  }

  return { blocks, input }
}

/** `thread/sample`'s response (experimental: generate-ts leaves it out without `--experimental`). */
interface CodexSample {
  text: string | null
  inputTokens: number | bigint | null
  cachedInputTokens: number | bigint | null
  outputTokens: number | bigint | null
}

/** A side question waits on the model with the whole context as input: far beyond a control call's 30 s. */
const SIDE_QUESTION_TIMEOUT_MS = 5 * 60_000

export class CodexRunner implements AgentRunner {

  /** This conversation's CLI diagnostics, under its agent's subsystem. */
  private get logger(): Logger {
    return subsystemLogger('codex', { conversationId: this.conversationId })
  }
  /** Time allowed for an interrupted turn to close before it is closed for the CLI; tests shorten it. */
  static interruptGraceMs = 15_000
  readonly conversationId: string

  private client: CodexAppServerClient | null = null
  private threadId: string | null = null
  /** Servers supplied to this thread, distinguishing ours from CLI-configured ones. */
  private mcpServers: McpServer[] = []
  /** Servers that could not launch, added to CLI-reported inventory. */
  private mcpFailures: McpServerStatus[] = []
  /** Latest per-server startup report because inventory carries neither state nor errors. */
  private readonly mcpStartup = new Map<string, CodexMcpStartup>()
  /** Latest published inventory, journaling changes only. */
  private lastMcpPayload: string | null = null
  /** Published skill paths, the only way to resolve selected names on send. */
  private skillPaths = new Map<string, string>()
  /** Skill-library roots accepted by app-server. */
  private skillRoots: string[] = []
  private config: CodexConfig
  private readonly interactions: PendingInteractions
  private readonly asyncQuestions: CodexAsyncQuestions
  /** Approvals, questions and elicitations app-server waits on; see server-requests.ts. */
  private readonly requests: CodexServerRequests
  /** Sub-agents, their threads and their tokens; see sub-agents.ts. */
  private readonly subAgents: CodexSubAgents
  private readonly turnUsage = new CodexTurnUsage()
  private readonly warnedNotificationShapes = new Set<string>()
  /** Items started and completed once each; see item-stream.ts. */
  private readonly items: CodexItemStream
  /**
   * Steered message awaiting journaling. Write on CLI echo or otherwise turn/steer response:
   * notifications arriving in the same stdout chunk precede await continuation, which would
   * otherwise place user instructions after their generated reply.
   */
  private pendingSteer: { blocks: ContentBlock[] } | null = null
  /** Codex thread name reported by thread/name/updated. */
  private suggested: string | null = null
  /**
   * The main thread's turn, kept as every runner keeps it. What Codex does apart, on purpose:
   * - prompts outlive the turn: its end expires only its own (`CodexServerRequests.expireTurn`),
   *   and a background sub-agent's prompt still waiting keeps the conversation awaiting input;
   * - a sent message's turn was journaled by the session manager at Enter, so it opens without a
   *   second `turn.started` (`handOver`);
   * - a reply cut mid-stream closes with the text already shown, inside the turn, and when the
   *   process dies mid-turn that text and the turn's tokens are journaled all the same
   *   (`onProcessExit`; see card:202 for the daemon stopping);
   * - Codex names its turns: that id is what turn/steer and turn/interrupt require, and a
   *   completion repeated under an id already closed is ignored (`completedTurns`).
   */
  private readonly turn: TurnLifecycle
  /** Codex's id for the turn in progress, required by turn/interrupt unlike Claude SDK; null between turns. */
  private turnId: string | null = null
  /** A sent message is being handed over: the turn it opens was announced by the session manager. */
  private announced = false
  /**
   * Turn whose failure is already logged. CLI reports twice, through error then closing
   * turn/completed; show one banner.
   */
  private reportedErrorTurn: string | null = null
  private readonly completedTurns = new Set<string>()
  /** Actual CLI-selected model, needed when conversation configuration says default. */
  private threadModel: string | null = null
  /** Sign-in and plan from the last account/updated, to report only real changes. */
  private account: string | null = null
  /** The thread's goal as Codex last reported it; null without one. */
  private goal: ThreadGoal | null = null
  private goalRevision = 0
  private changingGoal = false
  /**
   * config.toml values as the CLI resolves them for this cwd and home, read once per process: what
   * the `CLI_DEFAULT` network access, service tier and approvals reviewer apply. A promise so the
   * read overlaps the rest of the startup; opening the thread waits for it (about 2 ms).
   */
  private cliDefaults: Promise<CliDefaults> = Promise.resolve(NO_CLI_DEFAULTS)

  /** See AgentRunner: update this.config only after successful application. */
  get appliedConfig(): AgentConfig {
    return this.config
  }

  constructor(private readonly ctx: RunnerContext) {
    this.conversationId = ctx.conversationId
    this.config = ctx.config as CodexConfig
    this.interactions = new PendingInteractions(ctx, () => this.turn.open)
    this.asyncQuestions = new CodexAsyncQuestions(ctx)
    this.turn = new TurnLifecycle(ctx, this.interactions, { promptsOutliveTurn: true, awaitPromptsAfterTurn: true })
    // Through `this.ctx` at call time, as everywhere else in this runner.
    const emit: RunnerContext['emit'] = (...args) => this.ctx.emit(...args)
    const notice = (code: string, message: string, level: 'info' | 'warning', details?: unknown) => this.notice(code, message, level, details)
    const runner = this
    this.items = new CodexItemStream({
      get cwd() { return ctx.cwd },
      emit,
      userEcho: () => this.flushPendingSteer(),
      completed: (item, raw, parent) => this.afterItemCompleted(item, raw, parent),
    })
    this.requests = new CodexServerRequests(this.interactions, {
      get threadId() { return runner.threadId },
      notice,
    })
    this.subAgents = new CodexSubAgents({
      get threadId() { return runner.threadId },
      emit,
      notice,
      items: this.items,
      requests: this.requests,
      childTurnEnded: () => {
        if (!this.turn.open) this.ctx.setStatus(this.interactions.hasBlocking ? 'awaiting_input' : 'idle')
      },
      goalTask: () => this.goal?.status === 'active'
        ? { id: GOAL_TASK_ID, kind: 'goal', description: this.goal.objective, stoppable: true }
        : null,
    })
  }

  /** CLI_DEFAULT maps to null, meaning apply CLI-configured policy, exactly the sentinel's intent. */
  private approvalPolicy(): AskForApproval | null {
    return this.config.askForApproval === CLI_DEFAULT ? null : this.config.askForApproval
  }

  /**
   * Reviewer sent when the thread opens and on every turn, explicit for `CLI_DEFAULT` too. Left
   * unset, Codex picks one itself, and that pick moves between releases: `auto_review` for
   * workspace-write with on-request approvals in 0.175, `user` in 0.176, `auto_review` again in
   * 0.180. A CLI update must not take the user's approvals away without them choosing it. Probed on
   * codex-cli 0.178.0: the value persists in the thread and an omitted or null field keeps it, so
   * sending it also undoes an earlier choice.
   */
  private async approvalsReviewer(): Promise<ApprovalsReviewer | null> {
    return this.config.approvalsReviewer || (await this.cliDefaults).approvalsReviewer
  }

  /**
   * Sillage sandbox strings map to protocol object unions here using generated types. The policy
   * is explicit on every turn, so it replaces the CLI's own: see `codexNetworkAccessSchema` for
   * why network access needs the CLI's value looked up rather than left to it.
   */
  private async sandboxPolicy(): Promise<SandboxPolicy> {
    const setting = this.config.networkAccess
    switch (this.config.sandbox) {
      case 'read-only':
        return { type: 'readOnly', networkAccess: setting === 'on' }
      case 'danger-full-access':
        return { type: 'dangerFullAccess' }
      case 'workspace-write':
        return {
          type: 'workspaceWrite',
          // Reread each turn so worktrees created mid-session appear on the next.
          writableRoots: [...this.config.additionalDirectories, ...(this.ctx.workTrees?.() ?? []), ...(this.ctx.outputsDir ? [this.ctx.outputsDir] : [])],
          networkAccess: setting === CLI_DEFAULT ? (await this.cliDefaults).networkAccess : setting === 'on',
          excludeTmpdirEnvVar: false,
          excludeSlashTmp: false,
        }
    }
  }

  /**
   * Speed tier for this turn, always explicit. Probed on codex-cli 0.172.0: `serviceTier` applies
   * to this turn and the next ones, an omitted field keeps the thread's tier, and `"default"` (or
   * null) is standard speed. Omitting it for the CLI default would leave a tier chosen earlier in
   * the session in force, so the sentinel sends config.toml's `service_tier`, else standard.
   */
  private async serviceTier(): Promise<string> {
    return this.config.serviceTier || (await this.cliDefaults).serviceTier || 'default'
  }

  /**
   * Defaults when the read fails or a key is absent: no network, standard speed, the user reviews.
   * Passing cwd includes project layers, as the CLI would see them for this conversation.
   */
  private async readCliDefaults(client: CodexAppServerClient): Promise<CliDefaults> {
    try {
      const [{ config }, allowed] = await Promise.all([
        client.call<ConfigReadResponse, 'config/read'>('config/read', { cwd: this.ctx.cwd }),
        this.allowedReviewers(client),
      ])
      const reviewer = config?.approvals_reviewer ?? 'user'
      return {
        networkAccess: config?.sandbox_workspace_write?.network_access === true,
        serviceTier: config?.service_tier || null,
        approvalsReviewer: !allowed || allowed.includes(reviewer) ? reviewer : null,
      }
    } catch {
      return NO_CLI_DEFAULTS
    }
  }

  /**
   * Reviewers a managed requirement allows, null without one. Probed on codex-cli 0.180.0: a turn
   * naming another reviewer is refused (« invalid thread settings override »), and config/read does
   * not show the requirement.
   */
  private async allowedReviewers(client: CodexAppServerClient): Promise<ApprovalsReviewer[] | null> {
    try {
      const { requirements } = await client.call<ConfigRequirementsReadResponse, 'configRequirements/read'>('configRequirements/read', undefined)
      return (requirements as ExperimentalRequirements | null)?.allowedApprovalsReviewers ?? null
    } catch {
      return null
    }
  }

  async start(): Promise<void> {
    try {
      await this.startThread()
    } catch (error) {
      if (error instanceof CodexRpcError && /failed to load configuration/i.test(error.message)) {
        // Configuration errors can contain secrets. Expose only the table name, never raw TOML.
        const server = /in `mcp_servers\.([a-zA-Z0-9_-]+)`/.exec(error.message)?.[1]
        if (server) {
          throw badRequest('codex_mcp_config_invalid',
            `Codex cannot load MCP server "${server}". Check its transport settings in Codex config.toml and Sillage.`, { server })
        }
        throw badRequest('codex_config_invalid', 'Codex cannot load its configuration. Check Codex config.toml.')
      }
      throw error
    }
  }

  private async startThread(): Promise<void> {
    this.client = new CodexAppServerClient({
      binary: this.ctx.binary,
      cwd: this.ctx.cwd,
      env: agentProcessEnv(this.ctx.processEnv),
      onNotification: (method, params) => {
        try { this.translate(method, params) }
        catch (error) {
          const reason = error instanceof Error ? error.message : String(error)
          this.notice('codex_translation_failed', `Sillage cannot read Codex event ${method}: ${reason}`, 'warning', { method, reason, params })
        }
      },
      onServerRequest: (method, params, id) => this.requests.handle(method, params, id),
      onExit: (code) => this.onProcessExit(code),
    })

    await this.client.initialize(CLIENT_INFO)
    this.cliDefaults = this.readCliDefaults(this.client)

    // Before both thread/start and thread/resume. Probing established roots belong to
    // the process rather than thread, disappear with app-server, and must be restored
    // on every launch.
    const skillRoots = this.ctx.skillRoots(this.config)
    if (skillRoots.length > 0) await this.setSkillRoots(skillRoots)

    const resolved = this.ctx.resolveMcpServers(this.config)
    this.mcpServers = resolved.servers
    this.mcpFailures = failedStatuses(resolved.failures)
    // Pass to resume as well as start: this is required, not defensive. Thread
    // overrides are not persisted with threads. Probing showed threads created
    // with MCP servers lose them entirely when resumed without configuration,
    // without errors or traces. Do not simplify.
    const threadConfig = {
      ...toCodexThreadConfig(this.mcpServers),
      // Also enable structured questions during normal working mode.
      'features.default_mode_request_user_input': true,
      // That feature is flagged under development, so Codex warns about it on every thread start
      // (924 notices in production before this). Sillage turns it on deliberately: silence it.
      // Probed on codex-cli 0.172.0: the warning goes from 1 to 0.
      suppress_unstable_features_warning: true,
      // Since 0.176 Codex lists skills by name alone, so one is only picked when its name happens to
      // match the task. Skill authors, Sillage's library included, write "use when" in the
      // description: keep it in the catalog.
      'features.omit_skill_descriptions': false,
      // Project instructions arrive from SILLAGE.md through
      // developerInstructions: reading repository AGENTS.md too would duplicate them. Zero
      // disables only project files; CODEX_HOME AGENTS.md remains active
      // (probed on codex-cli 0.157.1).
      ...(this.ctx.maskedInstructionRoots().length > 0 ? { project_doc_max_bytes: 0 } : {}),
    }

    // Equivalent to Claude's appended system prompt. Probing the installed CLI
    // established instructions last throughout the thread; nullable
    // developer_instructions passed by collaboration mode on every turn does not
    // erase them. Resend on thread/resume for the same reason as MCP
    // configuration.
    // The question tool is named both ways because 0.176 moved it: the old name still answers a
    // direct call, but is undefined inside exec (probed on 0.177.1).
    const developerInstructions = [
      this.ctx.projectOverview(this.config),
      'Sillage displays structured user questions as interactive forms. When asking the user to choose or clarify, use the available request_user_input or request_user_input_async tool instead of listing choices in a plain message. If neither is listed directly, request_user_input is in the deferred message_user namespace: load it through tool search, or call tools.message_user__request_user_input inside exec. Never treat a suggested option as a submitted answer.',
    ].filter(Boolean).join('\n\n')

    // The resume response's collaborationMode (0.156.0+) is the mode of the thread's last turn,
    // which may differ from the conversation's: it is deliberately not read. Probed on
    // codex-cli 0.172.0, a thread last run in Plan resumes reporting plan, yet the next turn/start
    // carrying default runs in Default (and the reverse); the restored mode only applies to a turn
    // that omits the field. Sillage always sends it (see collaborationMode()), so the composer's
    // mode is the one that runs and there is no mismatch to align or report.
    const approvalsReviewer = await this.approvalsReviewer()
    const started = this.ctx.resumeSessionId
      ? await this.client.call<ThreadResumeResponse, 'thread/resume'>('thread/resume', {
          threadId: this.ctx.resumeSessionId,
          cwd: this.ctx.cwd,
          approvalPolicy: this.approvalPolicy(),
          approvalsReviewer,
          sandbox: this.config.sandbox,
          model: this.config.model,
          config: threadConfig,
          developerInstructions,
          // Without this the response includes full history and base64 images:
          // 48 MB observed September 27, 2026, enough to OOM the daemon on every resume.
          // Sillage already maintains its own log and reads none of that history.
          excludeTurns: true,
        })
      : await this.client.call<ThreadStartResponse, 'thread/start'>('thread/start', {
          cwd: this.ctx.cwd,
          approvalPolicy: this.approvalPolicy(),
          approvalsReviewer,
          sandbox: this.config.sandbox,
          model: this.config.model,
          config: threadConfig,
          developerInstructions,
        })

    this.threadId = started.thread.id
    this.threadModel = started.model
    this.ctx.setAgentSessionId(started.thread.id)
    this.ctx.emit(
      {
        type: 'session.started',
        agent: 'codex',
        agentSessionId: started.thread.id,
        model: started.model,
        cwd: started.cwd,
        // App-server publishes no tool list because it depends on sandbox and MCP
        // configuration. Empty is preferable to guessed.
        tools: [],
      },
      started,
    )
    detach(this.publishMcpStatus(), 'MCP status publication')
    detach(this.publishSkills(), 'skills publication')
    this.ctx.emit({ type: 'commands.updated', commands: [REVIEW_COMMAND] })
    // A resumed thread may carry a goal set in an earlier process; nothing announces it again.
    if (this.ctx.resumeSessionId) detach(this.readGoal(), 'goal read')
  }

  private async readGoal(): Promise<void> {
    if (!this.client || !this.threadId) return
    const revision = this.goalRevision
    const { goal } = await this.client.call<ThreadGoalGetResponse, 'thread/goal/get'>('thread/goal/get', { threadId: this.threadId })
    // A notification or a user action can overtake the read made at resume.
    if (revision === this.goalRevision) this.updateGoal(goal)
  }

  async threadGoal(body: ThreadGoalBody): Promise<ThreadGoal | null> {
    const client = this.client
    const threadId = this.threadId
    if (!client || !threadId) throw badRequest('goal_no_thread', 'Start the conversation before setting a goal.')
    const changed = () => conflict('goal_changed', 'The goal has changed. Reload it before continuing.')
    if (this.changingGoal) throw changed()
    this.changingGoal = true
    try {
      await this.readGoal()
      const current = this.goal
      if (body.action === 'get') return current
      if (body.action === 'create') {
        if (current || body.threadId !== threadId) throw changed()
      } else {
        const { expected } = body
        if (!current || expected.threadId !== threadId || current.createdAt !== expected.createdAt ||
            current.objective !== expected.objective || current.status !== expected.status ||
            current.tokenBudget !== expected.tokenBudget) throw changed()
        if (body.action === 'pause' ? current.status !== 'active' : current.status === 'active') throw changed()
        if (body.action === 'resume') {
          if (current.status === 'complete') throw changed()
          if (body.tokenBudget !== null && body.tokenBudget <= current.tokensUsed) {
            throw badRequest('goal_budget_spent', 'Set a total budget above the tokens already used.')
          }
        }
      }

      const revision = this.goalRevision
      if (body.action === 'clear') {
        const { cleared } = await client.call<ThreadGoalClearResponse, 'thread/goal/clear'>('thread/goal/clear', { threadId, origin: 'user' })
        if (!cleared) throw changed()
        if (this.goalRevision === revision) this.updateGoal(null)
      } else {
        const { goal } = await client.call<ThreadGoalSetResponse, 'thread/goal/set'>('thread/goal/set', {
          threadId, origin: 'user', status: body.action === 'resume' ? 'active' : 'paused',
          ...(body.action === 'create' ? { objective: body.objective } : {}),
          ...(body.action === 'pause' ? {} : { tokenBudget: body.tokenBudget }),
        })
        if (this.goalRevision === revision) this.updateGoal(goal)
      }
      return this.goal
    } finally {
      this.changingGoal = false
    }
  }

  /**
   * A goal shows as a notice that each update replaces (objective, state, tokens against the
   * budget) and, while active, as background work: probed on codex-cli 0.172.0, an active goal
   * starts turns on its own, and the CLI checks the budget only after a turn (16 k tokens spent on
   * a 3 k budget). Its stop button pauses it.
   */
  private updateGoal(goal: ThreadGoal | null): void {
    const previous = this.goal
    if (isDeepStrictEqual(goal, previous)) return
    this.goalRevision++
    this.goal = goal
    const shown = goal ?? previous
    if (!shown) return
    const stopped = goal !== null && (goal.status === 'blocked' || goal.status === 'usageLimited' || goal.status === 'budgetLimited')
    this.notice('codex_goal', goal ? `Codex goal (${goal.status}): ${goal.objective}` : `Codex goal cleared: ${shown.objective}`,
      stopped ? 'warning' : 'info',
      { objective: shown.objective, status: goal?.status ?? 'cleared', tokensUsed: shown.tokensUsed, tokenBudget: shown.tokenBudget,
        timeUsedSeconds: shown.timeUsedSeconds },
      `codex-goal:${this.threadId ?? 'thread'}`)
    this.subAgents.publish()
  }

  /**
   * Publish available skills and retain their paths server-side. Composers select names and this
   * table resolves files on send; otherwise client-supplied paths would dictate what the CLI reads.
   * Query the thread cwd to include repository skills; without cwds only machine skills are
   * returned.
   */
  private async publishSkills(): Promise<void> {
    const client = this.client
    if (!client) return

    try {
      const listed = await client.call<SkillsListResponse, 'skills/list'>('skills/list', {
        cwds: [this.ctx.cwd],
      })

      this.skillPaths = new Map()
      const skills: AgentSkillDto[] = []
      for (const entry of listed.data) {
        for (const skill of entry.skills) {
          // Disabled skills remain inventoried but invoking does nothing:
          // offering them would promise behavior the CLI cannot deliver.
          if (!skill.enabled) continue
          this.skillPaths.set(skill.name, skill.path)
          skills.push({
            name: skill.name,
            // Long descriptions begin with model-facing activation conditions
            // such as Use when; UI summaries are written for readers.
            description:
              skill.interface?.shortDescription ?? skill.shortDescription ?? skill.description,
          })
        }
      }

      this.ctx.emit({ type: 'skills.updated', skills })
    } catch (err) {
      // Without inventory the composer offers nothing but conversation still works:
      // there is no reason to terminate the session.
      this.logger.warn({ err }, 'skills unavailable')
    }
  }

  /** Retain only CLI-published skill names with their paths. */
  private resolveSkills(names: string[]): Map<string, string> {
    const resolved = new Map<string, string>()
    for (const name of names) {
      const path = this.skillPaths.get(name)
      if (path) resolved.set(name, path)
    }
    return resolved
  }

  /**
   * Publish thread MCP inventory using threadId; otherwise app-server returns only user-configured
   * servers and hides Sillage overrides, the consequence of preserving user config.toml. Each
   * startup announcement rereads the entire inventory; deduplicate identical publications so logs
   * retain only actual state/tool changes.
   */
  private async publishMcpStatus(): Promise<void> {
    const client = this.client
    const threadId = this.threadId
    if (!client || !threadId) return

    try {
      const inventory: ListMcpServerStatusResponse['data'] = []
      let cursor: string | null = null
      const cursors = new Set<string>()
      do {
        const page: ListMcpServerStatusResponse = await client.call('mcpServerStatus/list', {
          threadId, detail: 'toolsAndAuthOnly', cursor,
        })
        inventory.push(...page.data)
        cursor = page.nextCursor
        if (cursor && cursors.has(cursor)) throw new Error('Curseur MCP répété par Codex.')
        if (cursor) cursors.add(cursor)
      } while (cursor)
      // As with Claude, servers excluded for missing secrets were never supplied,
      // so CLI inventory cannot include them.
      const servers = [
        ...this.mcpFailures,
        ...fromCodexMcpStatus(inventory, this.mcpServers, this.mcpStartup),
      ]

      const payload = JSON.stringify(servers)
      if (payload === this.lastMcpPayload) return
      this.lastMcpPayload = payload

      this.ctx.emit({ type: 'mcp.updated', servers })
    } catch (err) {
      // Threads remain usable without inventory; only status displays lag,
      // recovering on the next startup announcement.
      this.logger.warn({ err }, 'MCP inventory unavailable')
    }
  }

  /**
   * Unexpected process death, equivalent to Claude runner consumption-loop failure: close pending
   * prompts, journal the error, and set failure state so session management releases it. The next
   * message resumes the thread.
   */
  private onProcessExit(code: number | null): void {
    this.subAgents.settleAll()
    this.client = null
    const cut = this.turn.open
    this.turn.abandon()
    this.turnId = null

    // Death during startup means no session existed. Pending initialize or
    // thread/start rejects, start fails, and session management cleans up and
    // returns the HTTP error. Logging here too would record session termination
    // and error state for a conversation that never started.
    if (!this.threadId) return

    if (cut) {
      // What was streamed stays readable, and what the dead turn consumed is still counted:
      // `session.ended` closes the turn but carries neither.
      this.items.closeCutAnswers(null)
      const usage = this.turnUsage.finish()
      if (usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheCreationTokens > 0) {
        this.ctx.emit({ type: 'usage.consumed', model: this.config.model ?? null, costUsd: 0, ...usage })
      }
    }
    this.interactions.expireAll()
    this.asyncQuestions.expireAll()
    // Update status before journaling so rejected writes cannot leave a
    // dead process's conversation running.
    this.ctx.setStatus('error')
    journalDeath(this.ctx, {
      type: 'error',
      code: 'runner_failed',
      message: `codex app-server stopped unexpectedly (code ${code ?? 'unknown'}).`,
      recoverable: true,
    })
  }

  private translate(method: string, params: unknown): void {
    const reason = notificationShapeError(method, params)
    if (reason) {
      const key = `${method}:${reason}`
      if (!this.warnedNotificationShapes.has(key)) {
        this.warnedNotificationShapes.add(key)
        this.notice('codex_translation_failed', `Sillage cannot read Codex event ${method}: ${reason}`, 'warning', { method, reason })
      }
      return
    }
    if (method === 'thread/started') {
      this.subAgents.threadStarted((params as ThreadStartedNotification).thread)
      return
    }
    const threadId = (params as { threadId?: string } | null)?.threadId
    // Subagent turns must never close the main thread's turn.
    if (this.threadId && threadId && threadId !== this.threadId) {
      this.subAgents.notification(method, params, threadId)
      return
    }
    const nativeTurnId = (params as { turnId?: string } | null)?.turnId
    if (nativeTurnId && !this.turn.open && method.startsWith('item/')) this.beginTurn(nativeTurnId)
    switch (method) {
      case 'item/plan/delta':
      case 'item/agentMessage/delta': {
        const p = params as AgentMessageDeltaNotification
        if (method === 'item/agentMessage/delta') {
          this.items.answerDelta(p.itemId, p.delta)
        }
        this.ctx.emit({ type: 'message.delta', messageId: p.itemId, text: p.delta, parentToolCallId: null })
        return
      }

      case 'item/reasoning/textDelta':
      case 'item/reasoning/summaryTextDelta': {
        const p = params as ReasoningTextDeltaNotification
        this.ctx.emit({ type: 'thinking.delta', messageId: p.itemId, text: p.delta, parentToolCallId: null })
        return
      }

      case 'item/commandExecution/outputDelta': {
        const p = params as CommandExecutionOutputDeltaNotification
        this.ctx.emit({ type: 'tool.output_delta', toolCallId: p.itemId, chunk: p.delta })
        return
      }

      case 'item/fileChange/outputDelta': {
        const p = params as CommandExecutionOutputDeltaNotification
        this.ctx.emit({ type: 'tool.output_delta', toolCallId: p.itemId, chunk: p.delta })
        return
      }

      case 'item/mcpToolCall/progress': {
        const p = params as McpToolCallProgressNotification
        this.ctx.emit({ type: 'tool.output_delta', toolCallId: p.itemId, chunk: `${p.message}\n` }, p)
        return
      }

      case 'turn/diff/updated': {
        const p = params as TurnDiffUpdatedNotification
        this.ctx.emit({ type: 'diff.updated', files: [], patch: p.diff }, p)
        return
      }

      case 'item/fileChange/patchUpdated': {
        const p = params as FileChangePatchUpdatedNotification
        this.ctx.emit({ type: 'tool.input_updated', toolCallId: p.itemId, input: { changes: p.changes } }, p)
        return
      }

      case 'item/commandExecution/terminalInteraction': {
        const p = params as TerminalInteractionNotification
        this.ctx.emit({ type: 'tool.output_delta', toolCallId: p.itemId, chunk: `\n> ${p.stdin}\n` }, p)
        return
      }

      case 'thread/settings/updated': {
        const p = params as ThreadSettingsUpdatedNotification
        const model = p.threadSettings.model
        if (this.threadModel && model !== this.threadModel) this.notice('codex_model_changed', `Codex model: ${model}`, 'info', { model })
        this.threadModel = model
        return
      }

      case 'item/reasoning/summaryPartAdded': {
        const p = params as { itemId: string; summaryIndex: number }
        if (p.summaryIndex > 0) this.ctx.emit({ type: 'thinking.delta', messageId: p.itemId, text: '\n\n', parentToolCallId: null })
        return
      }

      case 'serverRequest/resolved': {
        const p = params as ServerRequestResolvedNotification
        this.requests.resolved(p.requestId)
        return
      }

      case 'thread/status/changed': {
        const p = params as ThreadStatusChangedNotification
        if (p.status.type === 'active') {
          this.ctx.setStatus(this.interactions.hasBlocking ? 'awaiting_input' : 'running')
        } else if (p.status.type === 'systemError') {
          this.notice('codex_session_error', 'Codex reports a session error.', 'warning', p)
        }
        return
      }

      case 'warning':
      case 'guardianWarning': {
        const p = params as WarningNotification
        this.notice(method, p.message, 'warning', p)
        return
      }

      case 'configWarning': {
        const p = params as ConfigWarningNotification
        this.notice(method, p.summary, 'warning', p)
        return
      }

      case 'model/rerouted': {
        const p = params as ModelReroutedNotification
        // Named by turn: the next one asks for the configured model again.
        this.ctx.emit({ type: 'model.fallback', fallback: { from: p.fromModel, to: p.toModel, category: p.reason === 'highRiskCyberActivity' ? 'cyber' : null, until: 'turn' } })
        this.notice('codex_model_rerouted', `Codex uses ${p.toModel} instead of ${p.fromModel}.`, 'warning', p)
        return
      }

      case 'model/safetyBuffering/updated': {
        const p = params as ModelSafetyBufferingUpdatedNotification
        if (p.showBufferingUi) this.notice('codex_safety_buffering', 'Codex is checking its answer before sending it.', 'info', p)
        return
      }

      case 'model/verification':
        this.notice('codex_verification', 'Codex asks for an account verification.', 'warning', params)
        return

      case 'hook/started': {
        const p = params as HookStartedNotification
        this.ctx.emit({ type: 'tool.started', toolCallId: `hook-${p.run.id}`, name: `Hook/${p.run.eventName}`,
          input: { source: p.run.sourcePath, scope: p.run.scope }, parentToolCallId: null }, p)
        return
      }

      case 'hook/completed': {
        const p = params as HookCompletedNotification
        this.ctx.emit({ type: 'tool.completed', toolCallId: `hook-${p.run.id}`,
          output: { message: p.run.statusMessage, entries: p.run.entries },
          isError: p.run.status === 'failed' || p.run.status === 'blocked', durationMs: Number(p.run.durationMs ?? 0) }, p)
        return
      }

      case 'item/autoApprovalReview/started': {
        const p = params as ItemGuardianApprovalReviewStartedNotification
        this.ctx.emit({ type: 'tool.started', toolCallId: `review-${p.reviewId}`, name: 'AutoApprovalReview',
          input: p.action, parentToolCallId: null }, p)
        return
      }

      case 'item/autoApprovalReview/completed': {
        const p = params as ItemGuardianApprovalReviewCompletedNotification
        this.ctx.emit({ type: 'tool.completed', toolCallId: `review-${p.reviewId}`, output: p.review,
          isError: p.review.status === 'denied', durationMs: p.completedAtMs - p.startedAtMs }, p)
        // The notice keeps what `thread/approveGuardianDeniedAction` needs, so it can be allowed later.
        if (p.review.status === 'denied') {
          this.notice(AUTO_REVIEW_DENIED_NOTICE, p.review.rationale ?? 'Automatic review denied this action.', 'warning',
            denialOf(p), autoReviewNoticeId(p.reviewId))
        }
        return
      }

      case 'mcpServer/startupStatus/updated': {
        const p = params as McpServerStatusUpdatedNotification
        this.mcpStartup.set(p.name, { status: p.status, error: p.error })
        detach(this.publishMcpStatus(), 'MCP status publication')
        return
      }

      // Content-free invalidation signal: notifications report skill-file changes;
      // skills/list supplies their actual contents.
      case 'skills/changed': {
        detach(this.publishSkills(), 'skills publication')
        return
      }

      case 'item/started': {
        const { item } = params as { item: ThreadItem }
        this.items.started(item, params)
        return
      }

      case 'item/completed': {
        const { item } = params as { item: ThreadItem }
        this.items.completed(item, params)
        return
      }

      // A review's turn is announced under its own id, but completes under its root's (see
      // startReview): the root id is the turn. Ordinary turns are their own root.
      case 'turn/started': {
        const p = params as TurnStartedNotification
        this.beginTurn(p.turn.rootTurnId ?? p.turn.id)
        return
      }

      /**
       * Mid-turn failures. When CLI will retry itself (broken streams, temporary overload), journal
       * nothing because the turn continues and banners would falsely claim failure. Otherwise
       * explain the thread's silence through its failure event.
       */
      case 'error': {
        const p = params as ErrorNotification
        if (p.willRetry) {
          this.notice('codex_retry', `Codex is retrying after an interruption: ${p.error.message}`, 'info', { message: p.error.message })
          return
        }
        this.reportedErrorTurn = p.turnId
        this.ctx.emit(describeTurnError(p.error, !this.ctx.processEnv?.CODEX_HOME), p)
        return
      }

      case 'turn/completed': {
        const p = params as TurnCompletedNotification
        if (this.completedTurns.has(p.turn.id)) return
        if (this.turnId && this.turnId !== p.turn.id) {
          this.rememberCompleted(p.turn.id)
          return
        }
        // A completion can be the first word of its turn (a version that announces none, answering
        // turn/start after the end): opened here, so it closes like any other.
        this.beginTurn(p.turn.id)
        // Failed turns carry causes. Exhausted quota previously stopped conversations
        // silently because turn.completed alone says no more
        // than a successful completion.
        if (p.turn.status === 'failed' && p.turn.error && this.reportedErrorTurn !== p.turn.id) {
          this.ctx.emit(describeTurnError(p.turn.error, !this.ctx.processEnv?.CODEX_HOME), p)
        }
        this.reportedErrorTurn = null
        // The turn's own prompts die with it; a background sub-agent's wait for their answer.
        this.requests.expireTurn(p.threadId, p.turn.id)
        if (p.turn.status !== 'completed') this.asyncQuestions.expireAll()
        this.endTurn(p.turn.status, p)
        return
      }

      case 'thread/tokenUsage/updated': {
        const p = params as ThreadTokenUsageUpdatedNotification
        this.turnUsage.update(p)
        const last = p.tokenUsage.last
        const window = p.tokenUsage.modelContextWindow

        /**
         * Context occupancy is the latest request's input size, not thread totals.
         * total.totalTokens accumulates turns (12570, 25497, 38794 across three measured turns),
         * exceeding 100 percent and never decreasing even after compaction. last.inputTokens
         * follows actual sent context including cache. Turns without user input, such as
         * compaction, report zero: retain the gauge instead of claiming empty context.
         */
        const used = last.inputTokens
        this.ctx.emit({
          type: 'usage.updated',
          costUsd: 0,
          inputTokens: last.inputTokens,
          outputTokens: last.outputTokens,
          // Unlike Claude, app-server reports context windows spontaneously:
          // no extra request required.
          context: window && used > 0
            ? { usedTokens: used, maxTokens: window, ratio: used / window }
            : null,
          rateLimit: null,
        })
        return
      }

      case 'turn/plan/updated': {
        const p = params as TurnPlanUpdatedNotification
        this.ctx.emit({
          type: 'plan.updated',
          items: (p.plan ?? []).map((entry) => ({
            text: entry.step,
            status:
              entry.status === 'completed'
                ? 'completed'
                : entry.status === 'inProgress'
                  ? 'in_progress'
                  : 'pending',
          })),
        })
        return
      }

      case 'account/rateLimits/updated': {
        const p = params as AccountRateLimitsUpdatedNotification
        const window = p.rateLimits.primary ?? p.rateLimits.secondary
        if (!window) return
        this.ctx.emit(
          {
            type: 'usage.updated',
            costUsd: 0,
            inputTokens: 0,
            outputTokens: 0,
            rateLimit: {
              type: describeWindow(p.rateLimits.limitName, window.windowDurationMins, true),
              // Invent no warning thresholds: only CLI-reported exceeded limits
              // change status; percentages speak for themselves.
              status: p.rateLimits.rateLimitReachedType ? 'rejected' : 'allowed',
              utilization: window.usedPercent / 100,
              // Seconds on the wire, as in the usage read (`usage.ts`); Sillage counts in milliseconds.
              resetsAt: window.resetsAt === null ? null : window.resetsAt * 1000,
              // The id a usage read gives the same window (`usage.ts`): the label above differs.
              window: `${p.rateLimits.limitId ?? ''}:${p.rateLimits.primary ? 'primary' : 'secondary'}`,
            },
          },
          p,
        )
        return
      }

      /**
       * Unlike Claude Code, Codex does not name threads automatically. This notification arrives
       * only after external renaming (TUI, thread/name/set), so Codex conversations retain their
       * first-message excerpt.
       */
      case 'thread/goal/updated': {
        const p = params as ThreadGoalUpdatedNotification
        if (p.threadId === this.threadId) this.updateGoal(p.goal)
        return
      }

      // Also sent on resuming a thread that has none: only a goal this session knew says anything.
      case 'thread/goal/cleared': {
        const p = params as ThreadGoalClearedNotification
        if (p.threadId === this.threadId && this.goal) this.updateGoal(null)
        return
      }

      case 'thread/name/updated': {
        const p = params as ThreadNameUpdatedNotification
        if (p.threadName) this.suggested = p.threadName
        return
      }

      /**
       * Probed on 0.172.0: sent on every thread start once routing is known, so the first one says
       * nothing new. Later ones matter only when the plan or sign-in actually changed.
       */
      case 'account/updated': {
        const p = params as AccountUpdatedNotification
        const account = `${p.authMode}:${p.planType}`
        if (this.account !== null && account !== this.account) {
          this.notice('codex_account_changed', `Codex account changed: ${p.planType ?? p.authMode ?? 'signed out'}`, 'info', p)
        }
        this.account = account
        return
      }

      // The summary is the useful text; the generic event line used to hide it.
      case 'deprecationNotice': {
        const p = params as DeprecationNoticeNotification
        this.notice(method, p.details ? `${p.summary}\n${p.details}` : p.summary, 'warning', p)
        return
      }

      default: {
        // codex/event notifications duplicate the typed v2 stream with v1 events.
        if (method.startsWith('codex/event/') || NOTIFICATION_POLICY[method] === 'ignore') return
        // Journal every state while rendering replaces the previous marker.
        this.notice('codex_event', `Codex event: ${method}`, 'info', { method, params },
          `codex-notice:${this.turnId ?? 'session'}:${method}`)
        return
      }
    }
  }

  private notice(code: string, message: string, level: 'info' | 'warning', details?: unknown, id?: string): void {
    this.ctx.emit({ type: 'agent.notice', id, code, message, level, details }, { method: code, params: details })
  }

  /**
   * The one way a turn ends, whether Codex reports it or the interrupt fallback gives up on it:
   * replies cut mid-stream are kept as messages, usage is counted, `turn.completed` is journaled.
   * Prompts are the caller's to expire first: which ones die depends on how the turn ended.
   */
  private endTurn(status: TurnStatus, raw: unknown): void {
    if (this.turnId) this.rememberCompleted(this.turnId)
    this.turnId = null
    // A completion still `inProgress` would be an anomaly: like any end short of finishing, a failure.
    const outcome: TurnOutcome = status === 'completed' ? 'completed' : status === 'interrupted' ? 'interrupted' : 'failed'
    this.turn.end({
      stopReason: status,
      outcome,
      // App-server reports no cost, unbilled on subscriptions anyway: inventing one is worse than omission.
      usage: { costUsd: 0, ...this.turnUsage.finish() },
      raw,
      // Interrupted replies without steering close before the turn's completion event,
      // preserving their position within the same logged turn.
      close: () => this.items.closeCutAnswers(raw),
    })
  }

  /**
   * Opens the turn Codex names. Already open under another id, it follows the new one, which
   * turn/interrupt and the completion will name, without journaling a second start: a turn
   * started over an open one would never be closed in the thread.
   */
  private beginTurn(id: string): void {
    if (this.turnId === id || this.completedTurns.has(id)) return
    this.turnId = id
    this.turnUsage.start(id)
    if (this.turn.open) return
    this.turn.begin({ announced: this.announced })
    this.announced = false
  }

  /** Codex can repeat a completion, or send one for a turn the interrupt fallback already closed. */
  private rememberCompleted(id: string): void {
    this.completedTurns.add(id)
    if (this.completedTurns.size > 64) this.completedTurns.delete(this.completedTurns.values().next().value!)
  }

  /** What an item's completion means beyond its own events: a question asked in text, sub-agent work. */
  private afterItemCompleted(item: ThreadItem, raw: unknown, parent: string | null): void {
    if (item.type === 'agentMessage') this.asyncQuestions.request(item, raw)
    this.subAgents.itemCompleted(item, parent)
  }

  async answerQuestion(requestId: string, answer: QuestionAnswer): Promise<boolean> {
    if (this.interactions.resolveQuestion(requestId, answer)) return true
    return this.asyncQuestions.answer(requestId, answer, async (text, clientMessageId, threadId) => {
      if (!this.client || !this.threadId) throw new Error('The Codex session is closed.')
      const input: UserInput[] = [{ type: 'text', text, text_elements: [] }]
      const child = threadId && threadId !== this.threadId ? this.subAgents.toolCallOf(threadId) : null
      if (child && threadId) await this.client.call('turn/start', { threadId, input, clientUserMessageId: clientMessageId })
      else await this.startTurn(input, clientMessageId)
      this.ctx.emit({ type: 'message.completed', messageId: clientMessageId, role: 'user',
        blocks: [{ type: 'text', text }], parentToolCallId: child || null })
    })
  }

  resolveElicitation(requestId: string, answer: ElicitationAnswer): boolean {
    return this.interactions.resolveElicitation(requestId, answer)
  }

  /**
   * Codex does not submit plans for approval: Plan mode produces thread items rather than blocking
   * requests. Returning false explicitly conveys that no decision was made.
   */
  reviewPlan(_requestId: string, _review: PlanReview): boolean {
    return false
  }

  resolvePermission(requestId: string, decision: PermissionDecision): boolean {
    return this.interactions.resolvePermission(requestId, decision)
  }

  async send(
    text: string,
    attachments: OutgoingAttachment[],
    mentions: OutgoingMention[],
    skills: string[],
  ): Promise<void> {
    if (!this.client || !this.threadId) throw new Error('The Codex session has not started.')

    // A review takes no attachments: with any, the message is an ordinary one.
    const review = attachments.length === 0 && mentions.length === 0 ? codexReviewTarget(text) : null
    if (review) return this.handOver(() => this.startReview(review))

    // The manager journaled the message before starting this runner; only steering echoes here.
    const { input } = buildUserInput(text, attachments, mentions, this.resolveSkills(skills), this.ctx.sessionReferenceContext?.(text, this.appliedConfig))
    return this.handOver(() => this.startTurn(input))
  }

  /**
   * Starts the turn of a sent message. The session manager journaled its `turn.started` with the
   * message (`MessageDelivery.announce`), so the turn opens without another, whichever comes first:
   * the request's response or a notification of the turn.
   */
  private async handOver(start: () => Promise<void>): Promise<void> {
    this.ctx.setStatus('running')
    this.announced = true
    try {
      await start()
    } catch (error) {
      if (!this.turn.open && this.client) this.ctx.setStatus('idle')
      throw error
    } finally {
      // Answered, the request has opened its turn already, or never will: a turn the CLI starts
      // on its own later (a goal's) announces itself.
      this.announced = false
    }
  }

  /**
   * Probed on codex-cli 0.172.0 (inline delivery, on a throwaway repository): the response carries
   * the review's turn; the CLI then announces a turn with another id whose `rootTurnId` is that
   * one, runs commands, and ends with `exitedReviewMode` plus an `agentMessage` holding the same
   * review text, so the review reads as an ordinary answer. `turn/completed` carries the root id.
   */
  private async startReview(target: ReviewTarget): Promise<void> {
    if (!this.client || !this.threadId) throw new Error('The Codex session is closed.')
    const { turn } = await this.client.call<ReviewStartResponse, 'review/start'>('review/start', { threadId: this.threadId, target })
    if (turn.status === 'inProgress' && !this.completedTurns.has(turn.id)) this.beginTurn(turn.id)
  }

  private async startTurn(input: UserInput[], clientUserMessageId?: string): Promise<void> {
    if (!this.client || !this.threadId) throw new Error('The Codex session is closed.')
    // Configuration travels per turn as defined by the protocol,
    // making setting changes immediate.
    const turn = await this.client.callExperimental<TurnStartResponse>('turn/start', {
      threadId: this.threadId,
      clientUserMessageId,
      input,
      cwd: this.ctx.cwd,
      approvalPolicy: this.approvalPolicy(),
      approvalsReviewer: await this.approvalsReviewer(),
      sandboxPolicy: await this.sandboxPolicy(),
      model: this.config.model,
      serviceTier: await this.serviceTier(),
      effort: this.config.reasoningEffort || null,
      // app-server sends no reasoning summary unless asked (probed on 0.163.0: empty
      // `summary` without this field), unlike `codex exec`, so the thread showed no thinking.
      summary: 'auto',
      collaborationMode: this.collaborationMode(),
    } satisfies ExperimentalTurnStartParams)
    // Notifications can precede RPC responses, including completion.
    if (turn.turn.status === 'inProgress' && !this.completedTurns.has(turn.turn.id)) {
      // Some versions respond without turn/started notifications.
      this.beginTurn(turn.turn.id)
    }
  }

  /**
   * Turn collaboration mode, null until the actual model is known. Protocol settings.model is
   * required while conversation model may be CLI_DEFAULT; use thread/start's reported model.
   * Without it omit mode rather than invent model IDs. Never omit it to mean "default": on a resumed
   * thread an omitted mode falls back to the one the CLI restored from the last turn.
   */
  private collaborationMode(): CollaborationMode | null {
    const model = this.config.model || this.threadModel
    if (!model) return null

    return {
      mode: this.config.collaborationMode,
      settings: {
        model,
        // Retain conversation effort rather than CLI preset effort, which would
        // silently overwrite the user's choice.
        reasoning_effort: this.config.reasoningEffort || null,
        developer_instructions: null,
      },
    }
  }

  /**
   * Steer the active turn. expectedTurnId is a protocol precondition rejecting turns changed
   * between display and click, the desired behavior. Installed-CLI probing confirmed stable turn
   * IDs: steering redirects within the existing turn. Journal messages here like send; app-server
   * echoes userMessage items ignored by translation to avoid duplicate writes.
   */
  async steer(
    text: string,
    attachments: OutgoingAttachment[],
    mentions: OutgoingMention[],
    skills: string[],
  ): Promise<boolean> {
    if (!this.client || !this.threadId || !this.turnId) return false

    const { blocks, input } = buildUserInput(text, attachments, mentions, this.resolveSkills(skills), this.ctx.sessionReferenceContext?.(text, this.appliedConfig))
    this.pendingSteer = { blocks }
    try {
      await this.client.call('turn/steer', {
        threadId: this.threadId,
        expectedTurnId: this.turnId,
        input,
      })
    } catch (error) {
      // Rejected after turn completion: nothing sent, nothing journaled.
      this.pendingSteer = null
      throw error
    }
    this.flushPendingSteer()
    return true
  }

  private flushPendingSteer(): void {
    if (!this.pendingSteer) return
    const { blocks } = this.pendingSteer
    this.pendingSteer = null
    this.ctx.emit({
      type: 'message.completed',
      messageId: randomUUID(),
      role: 'user',
      blocks,
      parentToolCallId: null,
    })
  }

  /**
   * Side question through `thread/sample` (experimental, 0.175). Probed on 0.177.3 against a fake
   * Responses API: the model gets the thread's context plus the prompt, with the thread's model
   * and tools; no `item/*` or `turn/*` notification follows, the rollout and `thread/read` keep
   * nothing, and the next turn's input holds none of it. The thread's token totals leave samples
   * out, so the response's own counters are journaled apart. The source must be the latest turn:
   * finished, or in progress with `allowInProgressTurn`; a thread without a turn has no rollout
   * to sample from. `thread/turns/list` names that turn, also after a resume, which loads no turns.
   */
  async askSideQuestion(question: string, options: SideQuestionOptions): Promise<string | null> {
    const client = this.client
    const threadId = this.threadId
    if (!client || !threadId) return null
    options.signal.throwIfAborted()
    const latest = await client
      .call<ThreadTurnsListResponse, 'thread/turns/list'>('thread/turns/list', { threadId, limit: 1, itemsView: 'notLoaded' })
      // « not materialized yet »: no turn ever ran, so there is no context to answer from.
      .then((page) => page.data[0] ?? null, () => null)
    if (!latest) return null

    let requestId: number | null = null
    // The sample stops where the model is, rather than spending tokens on an answer nobody reads.
    const cancel = () => {
      if (requestId !== null) detach(client.callExperimental('thread/sample/cancel', { requestId }), 'side question cancellation')
    }
    options.signal.addEventListener('abort', cancel, { once: true })
    try {
      const sample = await client.callExperimental<CodexSample>('thread/sample', {
        threadId,
        expectedTurnId: latest.id,
        allowInProgressTurn: latest.status === 'inProgress',
        prompt: sideQuestionPrompt(question, options.history, true),
      }, { timeoutMs: SIDE_QUESTION_TIMEOUT_MS, onId: (id) => { requestId = id } })
      const count = (value: number | bigint | null) => Math.max(0, Number(value ?? 0))
      const input = count(sample.inputTokens)
      const cached = Math.min(input, count(sample.cachedInputTokens))
      const output = count(sample.outputTokens)
      if (input + output > 0) {
        this.ctx.emit({
          type: 'usage.consumed',
          model: this.config.model || this.threadModel,
          costUsd: 0,
          inputTokens: input - cached,
          cacheReadTokens: cached,
          cacheCreationTokens: 0,
          outputTokens: output,
        }, { method: 'thread/sample', usage: { inputTokens: input, cachedInputTokens: cached, outputTokens: output } })
      }
      // Null text: the model tried a tool or wrote nothing; the caller says there is no answer.
      return sample.text ?? ''
    } finally {
      options.signal.removeEventListener('abort', cancel)
    }
  }

  /**
   * Allows an action the automatic review denied. Probed on codex-cli 0.178.0 against a fake model:
   * the request adds a developer message to the thread's history (« The user has manually approved
   * a specific action that was previously `Rejected` », with the action) and nothing else. It
   * starts no turn and retries nothing; the agent and the reviewer read the message at their next
   * sampling, within the running turn or the next one. Each call adds another message, so callers
   * allow a denial once.
   */
  async allowDeniedAction(details: unknown): Promise<boolean> {
    const denial = readDenial(details)
    if (!denial || !this.client || !this.threadId || denial.threadId !== this.threadId) return false
    await this.client.call('thread/approveGuardianDeniedAction', { threadId: this.threadId, event: guardianAssessmentEvent(denial) })
    return true
  }

  /** Compaction uses a dedicated app-server request unlike Claude, without conversation messages. */
  async compact(): Promise<boolean> {
    if (!this.client || !this.threadId) return false
    await this.client.call('thread/compact/start', { threadId: this.threadId })
    // Notifications cannot distinguish compaction from ordinary turns:
    // only this initiating request knows what it started.
    this.ctx.emit({ type: 'context.compaction_started' })
    return true
  }

  /**
   * Only the goal can be stopped from the task list, by pausing it (origin `user`): reversible,
   * unlike clearing it, and it keeps the CLI from starting further goal turns. Sub-agents have no
   * targeted stop in the protocol.
   */
  async stopBackgroundTask(taskId: string): Promise<boolean> {
    if (taskId !== GOAL_TASK_ID || !this.client || !this.threadId || this.goal?.status !== 'active') return false
    await this.threadGoal({ action: 'pause', expected: this.goal })
    return true
  }

  async applyConfig(config: AgentConfig): Promise<boolean> {
    if (config.agent !== 'codex') return false
    // Account home is app-server environment read at startup: account changes
    // restart the process and resume threads from the new home, sharing
    // session directories.
    if (config.account !== this.config.account) return false
    // MCP servers are thread overrides read at thread/start and thread/resume only: app-server has
    // no call to replace them (`config/mcpServer/reload` takes no server list).
    // Accepting the change here left newly enabled servers missing until a new conversation
    // (probed on codex-cli 0.163.0); restarting resumes the thread with the new list.
    if (JSON.stringify(this.ctx.resolveMcpServers(config).servers) !== JSON.stringify(this.mcpServers)) {
      return false
    }
    // Unlike Claude plugins, roots change live. Empty lists remove the library
    // and skills/changed updates inventory.
    const skillRoots = this.ctx.skillRoots(config)
    if (this.client && JSON.stringify(skillRoots) !== JSON.stringify(this.skillRoots)) {
      await this.setSkillRoots(skillRoots)
    }
    this.config = config
    return true
  }

  /**
   * Reapply roots to reread everything. Probing showed app-server detects directory arrivals but
   * not removal; renaming, disabling, or deleting otherwise leaves old names inventoried. Existing
   * publishSkills relays subsequent skills/changed.
   */
  async reloadSkillLibrary(): Promise<void> {
    if (this.skillRoots.length > 0) await this.setSkillRoots(this.skillRoots)
  }

  /** No per-server call: `config/mcpServer/reload` rereads config files, not the thread overrides Sillage passes. */
  async reconnectMcpServer(): Promise<boolean> {
    return false
  }

  /**
   * Replace library roots with each plugin's skills directory, the skill-directory shape app-server
   * expects. Failure leaves sessions usable without libraries so older CLIs lacking this method
   * remain functional.
   */
  private async setSkillRoots(roots: string[]): Promise<void> {
    if (!this.client) return
    try {
      await this.client.call<SkillsExtraRootsSetResponse, 'skills/extraRoots/set'>('skills/extraRoots/set', {
        extraRoots: roots.map((root) => join(root, 'skills')),
      })
      this.skillRoots = roots
    } catch (err) {
      this.logger.warn({ err }, 'skill library unavailable')
    }
  }

  async suggestedTitle(): Promise<string | null> {
    return this.suggested
  }

  async interrupt(): Promise<void> {
    this.asyncQuestions.expireAll()
    // Without active turns there is nothing to interrupt: the protocol requires turnId.
    // Still provide an escape: returning silently when conversation state is busy
    // without an open turn would leave it busy permanently.
    if (!this.client || !this.threadId || !this.turnId) {
      // Prompts outlive turns here (`promptsOutliveTurn`), but not a Stop: everything waiting goes.
      this.interactions.expireAll()
      this.turn.settleWithoutTurn()
      return
    }
    const interrupted = this.turnId
    const token = this.turn.token
    const client = this.client

    // Do not set idle on the reply: app-server sends authoritative turn/completed.
    // Announcing earlier would flush queued messages while interrupted turns
    // still finish. The fallback covers completions that never arrive,
    // such as unanswered approval requests; otherwise conversations
    // would stay busy until idle timeout and subsequent messages
    // would queue needlessly. Armed before asking: the request itself can
    // go unanswered, and nothing else would close the turn.
    this.turn.armWatchdog(CodexRunner.interruptGraceMs, () => this.closeInterrupted())

    try {
      await client.call('turn/interrupt', { threadId: this.threadId, turnId: interrupted })
    } catch (err) {
      // An RPC error is an answer (the turn had already ended, for one): the watchdog stays in charge.
      if (err instanceof CodexRpcError || this.client !== client) return
      // No answer within the request timeout: the app-server is wedged and would hang the next
      // turn/start the same way. Close the turn, then retire the process like a crash, so the
      // next message starts a fresh one on the same thread.
      if (this.turn.token === token) this.closeInterrupted()
      // Not waited for: the next message may start a fresh one at once, while this one is ended.
      detach(client.close(), 'stopping a wedged codex app-server')
      this.onProcessExit(null)
    }
  }

  /** Closes for the CLI a turn it was asked to stop and never closed: everything still asked goes with it. */
  private closeInterrupted(): void {
    this.interactions.expireAll()
    this.endTurn('interrupted', null)
  }

  async stop(): Promise<void> {
    this.subAgents.settleAll()
    this.asyncQuestions.expireAll()
    this.turn.dispose()
    this.interactions.expireAll()
    const client = this.client
    this.client = null
    // Until its process is gone: a restart's next app-server, or the daemon's exit, follows.
    await client?.close()
  }
}
