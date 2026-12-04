import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import type {
  ContentBlock as AcpContentBlock,
  NewSessionResponse,
  PromptResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  ResumeSessionResponse,
  SessionConfigOption,
  SessionNotification,
} from '@agentclientprotocol/sdk'
import {
  CLI_DEFAULT,
  grokPermissionModeSchema,
  hostAuthFailureCode,
  toolPresentation,
  type ToolPresentation,
  parseElicitationFields,
  parseSlashCommand,
  type AgentConfig,
  type AgentQuestion,
  type BackgroundTaskOutput,
  type GrokConfig,
  type GrokPermissionMode,
  type McpServerStatus,
  type PlanFollowUpOption,
  type SillageEvent,
} from '@sillage/protocol'
import { TurnLifecycle } from '../turn-lifecycle.js'
import { TextLanes } from '../acp/text-lanes.js'
import { AcpClient, AcpRpcError } from '../acp/client.js'
import { CLIENT_INFO } from '../codex/client-info.js'
import { PendingInteractions } from '../interactions.js'
import { failedStatuses } from '../mcp-registry.js'
import { describeOutgoingMessage } from '../outgoing.js'
import { toWorkspacePath } from '../paths.js'
import { agentProcessEnv } from '../process-env.js'
import { journalDeath } from '../session-close.js'
import { ToolDurations } from '../tool-durations.js'
import type {
  AgentRunner,
  ElicitationAnswer,
  OutgoingAttachment,
  OutgoingMention,
  PermissionDecision,
  PlanReview,
  QuestionAnswer,
  RunnerContext,
} from '../types.js'
import { builtInModels, MODELS_UPDATE_WAIT_MS, toSlashCommands } from './catalog.js'
import { grokHome, outputFiles, readOutputTail, runningTasks, type GrokBackgroundTask } from './background.js'
import { consumedAnything, parseSessionUsage, toTurnUsage, usageSince, type SessionUsage } from './session-usage.js'
import { grokLaunch, sameLaunch, toAcpMcpServer, type GrokLaunch } from './launch.js'
import {
  commandOutput,
  contentText,
  describeTool,
  diffsOf,
  fields,
  nativeToolName,
  QUESTION_TOOL,
  type AcpDiff,
} from './tools.js'
import { detach } from '../../detach.js'
import { AgentSignInError } from '../sign-in-error.js'

/** Grok's words for a sign-in it cannot use mid-session; an expired one was not reproducible without real credentials. */
const GROK_AUTH_FAILURE = /authentication required|unauthorized|\b401\b|grok login|sign in again/i

/** Grok Build adapter (invariant I3) normalizing `grok agent stdio` ACP. One process per conversation like Codex; turns are `session/prompt` requests responding only at completion with stop reasons and usage. Model, effort and permission mode change live; web tools, skills and MCP servers are launch-time settings. Grok extends ACP with `_x.ai/…` notifications and requests (`_x.ai/ask_user_question`, `_x.ai/exit_plan_mode`, `_x.ai/mcp/elicit`). Read only extensions adding otherwise unavailable state; ignore interface noise such as tips and TUI queues. All claims probed on Grok Build 1.0.62 and checked in public xai-org/grok-build Apache-2.0 sources. */

/** `_x.ai/…` notifications unrelated to journal content. */
const NOISE = new Set([
  '_x.ai/session/setup', '_x.ai/announcements/update', '_x.ai/settings/update',
  '_x.ai/sessions/changed', '_x.ai/queue/changed', '_x.ai/session/prompt_complete', '_x.ai/mcp/init_progress',
  '_x.ai/mcp_initialized', '_x.ai/mcp/servers_updated', '_x.ai/mcp/tools_changed', '_x.ai/git_head_changed',
  '_x.ai/fs_notify', '_x.ai/fs/index', '_x.ai/fs/index/delta', '_x.ai/session/interjection', '_x.ai/hooks/event',
])

/** `_x.ai/session_notification` variants handled elsewhere or irrelevant to conversations. */
const NOTIFICATION_NOISE = new Set([
  'tool_call_delta_chunk', 'pending_interaction', 'interaction_resolved', 'response_completed', 'response_started',
  'turn_usage', 'model_changed', 'session_summary_generated', 'last_turn_summary', 'turn_completed',
  'image_compressed', 'auto_continue_completed',
  // Said again by `background_tasks`, the full list, and by the wake-up turn that follows.
  'task_backgrounded', 'task_completed',
])

/** `_x.ai/session/usage` answers at once; a CLI ignoring it must not hold a turn's end for long. */
const USAGE_READ_TIMEOUT_MS = 5_000

/** Grace period for Grok to close canceled turns before forced completion. */
const CANCEL_GRACE_MS = 15_000

/** Plan-approval follow-up choices. Grok returns to `default` itself; 'let agent decide' subsequently switches to `auto`. */
const PLAN_FOLLOW_UP_OPTIONS: PlanFollowUpOption[] = [
  { id: 'default', label: 'Valider et demander', hint: 'Chaque écriture et chaque commande restent soumises à ton accord' },
  { id: 'auto', label: 'Valider et laisser décider', hint: "Grok n'interrompt que pour ce qui lui paraît risqué" },
]

/** Already-journaled tool state, preventing unchanged updates. */
interface ToolTrack {
  native: string
  name: string
  rawInput: unknown
  normalizedInput: unknown
  rawOutput?: unknown
  content?: unknown
  presentation: ToolPresentation
  input: string
  output: string
  diffs: AcpDiff[]
  /** Spawning call of the sub-agent running it, null on the main thread. */
  parent: string | null
  /** What Grok announced about the sub-agent a spawning call started (type, model), kept over input refinements. */
  extra?: Record<string, unknown>
}

/** A sub-agent Grok announced (`subagent_spawned`), under the call that spawned it. */
interface SubAgentTrack {
  call: string
  /** `subagent_id`, which names its task. */
  taskId: string
  finished: boolean
}

/** Grok permission flags and session mode requested by Sillage modes. */
function permissionFlags(mode: GrokPermissionMode): { yoloMode: boolean; autoMode: boolean; sessionMode: string } {
  return {
    yoloMode: mode === 'bypassPermissions',
    autoMode: mode === 'auto',
    sessionMode: mode === 'plan' ? 'plan' : 'default',
  }
}

export class GrokRunner implements AgentRunner {
  readonly conversationId: string

  private client: AcpClient | null = null
  private sessionId: string | null = null
  private config: GrokConfig
  private launched: GrokLaunch | null = null
  /** MCP servers used when opening sessions. */
  private launchedMcp = ''
  private readonly interactions: PendingInteractions
  private readonly durations = new ToolDurations()

  private readonly text = new TextLanes((event) => this.ctx.emit(event))
  /** Sub-agent sessions (`child_session_id`): their updates join the thread of the call that spawned them. */
  private readonly children = new Map<string, SubAgentTrack>()
  /** Spawning calls already closed, by the `subagent_id` their result names: a background spawn returns before Grok announces the sub-agent. */
  private readonly spawnResults = new Map<string, { call: string; input: unknown; presentation: ToolPresentation }>()
  /** Thread of each spawning call, to tell what a background sub-agent still runs when a turn ends. */
  private readonly spawnParents = new Map<string, string | null>()
  /** Background work still running, by the session (main or sub-agent) whose list named it. */
  private readonly background = new Map<string, GrokBackgroundTask[]>()
  /** Output file of every background task seen, ended ones included. */
  private readonly outputs = new Map<string, string>()
  private lastBackground = '[]'
  private readonly tools = new Map<string, ToolTrack>()
  private readonly closedTools = new Set<string>()
  /** Cardless calls (`ask_user_question`) whose later updates must remain hidden. */
  private readonly silentTools = new Set<string>()
  private mcpNames: string[] = []
  private mcpFailures: McpServerStatus[] = []
  private readonly mcpStatus = new Map<string, McpServerStatus>()
  /** Grok MCP `elicitationId` to Sillage request mapping. */
  private readonly elicitations = new Map<string, string>()
  private commandNames = new Set<string>()
  /** Latest published snapshots. Grok repeats commands at every model step and context sizes on every update including text fragments; journal only changes. */
  private lastCommands = ''
  private lastContext = 0
  private readonly noticed = new Set<string>()

  private readonly turn: TurnLifecycle
  /** Sillage-requested compaction in progress. */
  private compacting: 'manual' | 'auto' | null = null
  /** Per-model context windows from session catalogs. */
  private readonly contextLimits = new Map<string, number>()
  /** Per-model reasoning efforts: Grok refuses (`-32602`) an effort the current model does not offer. */
  private readonly efforts = new Map<string, string[]>()
  /** Started on its built-in model list: settles when the account's arrives (`_x.ai/models/update`). */
  private accountModels: { arrived: Promise<void>; settle: () => void } | null = null
  private currentModel: string | null = null
  private currentEffort: string | null = null
  private sessionMode = 'default'
  private suggested: string | null = null
  /** Notifications arriving before session IDs are known. Grok publishes commands and MCP states before `session/new` responds (probed); replay after responses rather than lose them. */
  private early: [string, unknown][] | null = []
  /** Last `_x.ai/session/usage` totals of this process; null when the CLI gives none, leaving prompt responses as the only source. */
  private usageBase: SessionUsage | null = null
  /** Readings run one after another, so that no consumption is counted twice. */
  private usageReads: Promise<unknown> = Promise.resolve()
  /** `session/prompt` requests not answered yet: what Grok consumes meanwhile belongs to their turn. */
  private promptsInFlight = 0
  /** Token of a turn Grok started by itself, when background work reported back. */
  private wake: number | null = null
  /** A prompt answered and its turn closing, once its usage is read. */
  private closing: Promise<void> | null = null

  get appliedConfig(): AgentConfig {
    return this.config
  }

  constructor(private readonly ctx: RunnerContext) {
    this.conversationId = ctx.conversationId
    this.config = ctx.config as GrokConfig
    this.interactions = new PendingInteractions(ctx)
    this.turn = new TurnLifecycle(ctx, this.interactions)
  }

  private launchFor(config: GrokConfig): GrokLaunch {
    return grokLaunch(config, this.ctx.skillRoots(config))
  }

  async start(): Promise<void> {
    const launch = this.launchFor(this.config)
    this.launched = launch
    const resolved = this.ctx.resolveMcpServers(this.config)
    this.mcpNames = resolved.servers.map((server) => server.name)
    this.mcpFailures = failedStatuses(resolved.failures)
    this.launchedMcp = JSON.stringify(resolved.servers)

    this.client = new AcpClient({
      label: 'grok',
      binary: this.ctx.binary,
      args: launch.args,
      cwd: this.ctx.cwd,
      env: agentProcessEnv({ ...this.ctx.processEnv, ...launch.env }),
      onNotification: (method, params) => {
        try { this.onNotification(method, params) }
        catch (error) {
          this.notice('translation_failed', `Impossible de lire la notification Grok ${method} : ${error instanceof Error ? error.message : String(error)}`, 'warning', params)
        }
      },
      onRequest: (method, params) => this.onRequest(method, params),
      onExit: (code, stderr) => this.onProcessExit(code, stderr),
    })

    const init = await this.client.initialize(CLIENT_INFO)
    const modelState = fields(fields(init._meta).modelState)
    if (builtInModels(modelState)) {
      let settle = () => {}
      const arrived = new Promise<void>((resolve) => { settle = resolve })
      this.accountModels = { arrived, settle }
    }
    this.readModels(modelState)

    const flags = permissionFlags(this.config.permissionMode)
    // Disable repository instructions through agent profiles: `agentsMd: false` is
    // the sole switch; otherwise `AGENTS.md`/`CLAUDE.md` always load.
    // Profiles replace defaults without changing tools (probed).
    const masked = this.ctx.maskedInstructionRoots().length > 0
    const meta = {
      yoloMode: flags.yoloMode,
      autoMode: flags.autoMode,
      ...(this.config.reasoningEffort ? { reasoningEffort: this.config.reasoningEffort } : {}),
      ...(masked ? { agentProfile: { name: 'sillage', description: 'Sillage session', agentsMd: false } } : {}),
    }
    const mcpServers = resolved.servers.map(toAcpMcpServer)

    let session: NewSessionResponse | ResumeSessionResponse
    let sessionId: string
    if (this.ctx.resumeSessionId) {
      // Use session/resume rather than session/load: the latter replays all history through
      // `session/update`, already journaled. It rejects `additionalDirectories`.
      session = await this.client.request<ResumeSessionResponse>('session/resume', {
        sessionId: this.ctx.resumeSessionId,
        cwd: this.ctx.cwd,
        mcpServers,
        _meta: meta,
      }).catch((error: unknown) => { throw this.explainSignIn(error) })
      sessionId = this.ctx.resumeSessionId
    } else {
      // Project instructions (SILLAGE.md, memory, handoff) go through `rules`, appended
      // to system prompts in `<human_rules>`. Read only on creation:
      // resumes retain saved system prompts.
      // ACP `systemPrompt` is ignored (probed).
      const rules = this.ctx.projectOverview(this.config)
      const created = await this.client.request<NewSessionResponse>('session/new', {
        cwd: this.ctx.cwd,
        mcpServers,
        _meta: {
          ...meta,
          ...(rules ? { rules } : {}),
          ...(this.config.model ? { modelId: this.config.model } : {}),
        },
      }).catch((error: unknown) => { throw this.explainSignIn(error) })
      session = created
      sessionId = created.sessionId
    }
    this.sessionId = sessionId
    this.ctx.setAgentSessionId(sessionId)
    const early = this.early ?? []
    this.early = null

    this.readModels(fields((session as { models?: unknown }).models))
    this.readOptions(session.configOptions ?? [])
    this.adopt(await this.applySessionOptions(this.config))
    await this.applyPermissionMode(this.config.permissionMode, true)
    // Totals count from this process's start, resumed sessions included (probed: zero after
    // `session/resume`); read rather than assumed so that a CLI keeping them stays right.
    this.usageBase = await this.readSessionUsage()

    this.ctx.emit(
      {
        type: 'session.started',
        agent: 'grok',
        agentSessionId: sessionId,
        model: this.currentModel ?? this.config.model,
        cwd: this.ctx.cwd,
        tools: [],
      },
      session,
    )
    this.publishMcp()
    for (const [method, params] of early) this.onNotification(method, params)
  }

  /** Context windows and current model in `_meta.modelState` or `models`. */
  private readModels(models: Record<string, unknown>, options: { current?: boolean } = {}): void {
    for (const entry of Array.isArray(models.availableModels) ? models.availableModels : []) {
      const model = fields(entry)
      if (typeof model.modelId !== 'string') continue
      const meta = fields(model._meta)
      if (typeof meta.totalContextTokens === 'number') this.contextLimits.set(model.modelId, meta.totalContextTokens)
      if (Array.isArray(meta.reasoningEfforts)) {
        this.efforts.set(model.modelId, meta.reasoningEfforts.map((effort) => fields(effort).id).filter((id): id is string => typeof id === 'string'))
      }
    }
    if (options.current !== false && typeof models.currentModelId === 'string') this.currentModel = models.currentModelId
  }

  private readOptions(options: SessionConfigOption[]): void {
    for (const option of options) {
      const value = (option as { currentValue?: unknown }).currentValue
      if (typeof value !== 'string') continue
      if (option.id === 'model') this.currentModel = value
      if (option.id === 'reasoning_effort') this.currentEffort = value
    }
  }

  /**
   * Apply configured model/effort when differing from announced session settings. `CLI_DEFAULT`
   * preserves Grok values. A model the account no longer offers, or an effort the model does not,
   * is refused with `-32602` (probed on 1.0.62 and 1.0.94; `session/new` instead switches to the
   * default model without a word): the session keeps Grok's value rather than failing to start,
   * and the returned configuration says which. Effort comes after the model, against its list.
   */
  private async applySessionOptions(config: GrokConfig): Promise<GrokConfig> {
    let applied = config
    if (config.model && config.model !== this.currentModel && !(await this.setModel(config.model))) {
      applied = { ...applied, model: this.currentModel ?? CLI_DEFAULT }
      this.notice('grok_model_unavailable', `Grok no longer offers ${config.model}: the session continues on ${this.currentModel ?? 'its default model'}.`, 'warning', { requested: config.model, model: this.currentModel })
    }
    const effort = config.reasoningEffort
    if (effort && effort !== this.currentEffort) {
      const offered = this.currentModel ? this.efforts.get(this.currentModel) : undefined
      if ((offered?.length && !offered.includes(effort)) || !(await this.setOption('reasoning_effort', effort))) {
        applied = { ...applied, reasoningEffort: this.currentEffort ?? CLI_DEFAULT }
        this.notice('grok_effort_unavailable', `${this.currentModel ?? 'This model'} does not offer the ${effort} effort: the session continues on ${this.currentEffort ?? 'its default effort'}.`, 'warning', { requested: effort, effort: this.currentEffort, model: this.currentModel })
      }
    }
    return applied
  }

  /** A process started on its built-in list refuses the account's models until that list arrives: wait for it, then ask again. */
  private async setModel(model: string): Promise<boolean> {
    if (await this.setOption('model', model)) return true
    const pending = this.accountModels
    if (!pending) return false
    let waited: NodeJS.Timeout | undefined
    await Promise.race([pending.arrived, new Promise<void>((resolve) => { waited = setTimeout(resolve, MODELS_UPDATE_WAIT_MS) })])
    clearTimeout(waited)
    this.accountModels = null
    return this.setOption('model', model)
  }

  /** Whether Grok took the value; false when it refused it as unknown. */
  private async setOption(configId: string, value: string): Promise<boolean> {
    try {
      const result = await this.client!.request<{ configOptions?: SessionConfigOption[] }>(
        'session/set_config_option',
        { sessionId: this.sessionId, configId, value },
      )
      this.readOptions(result.configOptions ?? [])
      return true
    } catch (error) {
      if (error instanceof AcpRpcError && error.code === -32602) return false
      throw error
    }
  }

  /** Keeps the conversation's settings on what Grok actually runs, so the composer shows it and later starts do not ask again. */
  private adopt(config: GrokConfig): void {
    if (config === this.config) return
    this.config = config
    this.ctx.updateConfig(config)
  }

  /** Live permission modes. Notify `_x.ai/yolo_mode_changed` for `yoloMode`/`autoMode`, affecting all process sessions, of which there is one. Plan mode uses `session/set_mode`. */
  private async applyPermissionMode(mode: GrokPermissionMode, initial = false): Promise<void> {
    const flags = permissionFlags(mode)
    if (!initial) this.client!.notify('_x.ai/yolo_mode_changed', { yolo_mode: flags.yoloMode, auto_mode: flags.autoMode })
    if (flags.sessionMode !== this.sessionMode) {
      await this.client!.request('session/set_mode', { sessionId: this.sessionId, modeId: flags.sessionMode })
      this.sessionMode = flags.sessionMode
    }
  }

  private publishMcp(): void {
    this.ctx.emit({ type: 'mcp.updated', servers: [...this.mcpFailures, ...this.mcpStatus.values()] })
  }

  private onProcessExit(code: number | null, stderr: string): void {
    this.client = null
    const wasStarted = this.sessionId !== null
    this.turn.abandon()
    this.wake = null
    // Death during startup makes `start()` fail; managers report it.
    if (!wasStarted) return

    this.interactions.expireAll()
    this.ctx.setStatus('error')
    const tail = stderr.trim().split('\n').slice(-3).join('\n')
    journalDeath(this.ctx, {
      type: 'error',
      code: 'runner_failed',
      message: `grok agent s'est arrêté de façon inattendue (code ${code ?? 'inconnu'})${tail ? ` : ${tail}` : '.'}`,
      recoverable: true,
    })
  }

  // ─── Incoming stream ────────────────────────────────────────────────────────────

  private onNotification(method: string, params: unknown): void {
    if (method === '_x.ai/models/update') {
      // The account's catalog, sent when Grok started on a stale cache with its built-in list
      // (probed on 1.0.62: 500,000-token windows instead of 256,000). Its `currentModelId` is the
      // account default, not this session's model, which `config_option_update` reports. Read at
      // once, even before the session exists: `start()` may be waiting for it.
      this.readModels(fields(params), { current: false })
      this.accountModels?.settle()
      return
    }
    if (this.early) {
      this.early.push([method, params])
      return
    }
    if (method === 'session/update') {
      const notification = params as SessionNotification
      // Sub-agents publish under their own session ID: their thread goes under the spawning call.
      if (notification.sessionId === this.sessionId) this.onUpdate(notification, null)
      else {
        const child = this.children.get(notification.sessionId)
        if (child) this.onUpdate(notification, child.call)
      }
      return
    }
    if (method === '_x.ai/session_notification') {
      const sessionId = fields(params).sessionId
      const update = fields(fields(params).update)
      const main = sessionId === this.sessionId
      if (update.sessionUpdate === 'turn_completed') {
        // Any session: background sub-agents complete under their own ID, after their prompt.
        if (!main || !this.onTurnCompleted(update)) this.settleOutsideTurn()
        return
      }
      const child = typeof sessionId === 'string' ? this.children.get(sessionId) : undefined
      if (typeof update.sessionUpdate === 'string' && update.sessionUpdate.startsWith('subagent_') && (main || child)) {
        this.onSubAgent(update, main ? null : child!.call)
        return
      }
      if (update.sessionUpdate === 'background_tasks' && (main || child)) {
        this.onBackgroundTasks(sessionId as string, update, child?.taskId)
        return
      }
      if (!main) return
      this.onExtensionUpdate(update)
      return
    }
    if (method === '_x.ai/task_backgrounded' || method === '_x.ai/task_completed') {
      // Said again by `background_tasks`, the full list, and by the wake-up turn that follows.
      const update = fields(fields(params).update)
      const task = method === '_x.ai/task_completed' ? fields(update.task_snapshot) : update
      if (typeof task.task_id === 'string' && typeof task.output_file === 'string') this.outputs.set(task.task_id, task.output_file)
      return
    }
    if (method === '_x.ai/mcp/server_status') {
      this.onMcpStatus(params)
      return
    }
    if (method === '_x.ai/mcp/elicit_complete') {
      const id = fields(params).elicitationId
      const requestId = typeof id === 'string' ? this.elicitations.get(id) : undefined
      if (requestId) this.interactions.expire(requestId)
      return
    }
    if (NOISE.has(method)) return
    this.noticeOnce(method, `Notification Grok : ${method}`, params)
  }

  /** `parent` is the spawning call of the sub-agent publishing it, null for the main session. */
  private onUpdate(notification: SessionNotification, parent: string | null): void {
    const { update } = notification
    // Context sizes accompany every update's `_meta`; a sub-agent's are its own context.
    const totalTokens = fields(notification._meta).totalTokens
    if (parent === null && typeof totalTokens === 'number' && totalTokens > 0) this.reportContext(totalTokens)
    // Only their thread: a sub-agent's commands, plan, title, settings and context are not the conversation's.
    const thread = ['agent_message_chunk', 'agent_thought_chunk', 'user_message_chunk', 'tool_call', 'tool_call_update']
    if (parent !== null && !thread.includes(update.sessionUpdate)) return

    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
      case 'agent_thought_chunk': {
        const block = update.content as AcpContentBlock
        if (block.type !== 'text') return
        if (parent === null) this.wakeUp()
        this.text.append(update.sessionUpdate === 'agent_message_chunk' ? 'text' : 'thinking', block.text, parent)
        return
      }
      case 'user_message_chunk':
        // Echo of input Sillage already journaled on send; a sub-agent's is its spawn prompt.
        return
      case 'tool_call':
        if (this.closedTools.has(update.toolCallId)) return
        if (parent === null) this.wakeUp()
        this.text.close(parent)
        this.onToolCall(update.toolCallId, update._meta, update.title, update.rawInput, notification, update.name, parent)
        this.onToolUpdate(update.toolCallId, update, notification)
        return
      case 'tool_call_update':
        // Closed background tools keep updating once their work ends, without any turn following.
        if (this.closedTools.has(update.toolCallId)) return
        if (parent === null) this.wakeUp()
        this.text.close(parent)
        if (!this.tools.has(update.toolCallId) && !this.silentTools.has(update.toolCallId)) {
          this.onToolCall(update.toolCallId, update._meta, update.title, update.rawInput, notification, update.name, parent)
        }
        this.onToolUpdate(update.toolCallId, update, notification)
        return
      case 'plan':
        this.wakeUp()
        this.ctx.emit({
          type: 'plan.updated',
          items: update.entries.map((entry) => ({ text: entry.content, status: entry.status })),
        })
        return
      case 'available_commands_update': {
        const commands = toSlashCommands(update.availableCommands)
        const payload = JSON.stringify(commands)
        if (payload === this.lastCommands) return
        this.lastCommands = payload
        this.commandNames = new Set(commands.map((command) => command.name))
        this.ctx.emit({ type: 'commands.updated', commands })
        return
      }
      case 'session_info_update':
        if (update.title) this.suggested = update.title
        return
      case 'config_option_update':
        this.readOptions(update.configOptions)
        return
      case 'current_mode_update':
        this.onModeChanged(update.currentModeId)
        return
      case 'usage_update':
        if (update.size > 0) this.emitContext(update.used, update.size)
        return
      default:
        this.noticeOnce(`update:${update.sessionUpdate}`, `Mise à jour Grok : ${update.sessionUpdate}`, update)
    }
  }

  /** Grok-specific variants absent from standard ACP. */
  private onExtensionUpdate(update: Record<string, unknown>): void {
    const kind = typeof update.sessionUpdate === 'string' ? update.sessionUpdate : ''
    switch (kind) {
      case 'auto_compact_started':
        if (!this.compacting) {
          this.compacting = 'auto'
          this.ctx.emit({ type: 'context.compaction_started' })
        }
        return
      case 'auto_compact_completed': {
        const trigger = this.compacting ?? 'auto'
        this.compacting = null
        this.ctx.emit({
          type: 'context.compacted',
          trigger,
          preTokens: typeof update.tokens_before === 'number' ? update.tokens_before : null,
          postTokens: typeof update.tokens_after === 'number' ? update.tokens_after : null,
        }, update)
        return
      }
      case 'auto_compact_failed':
      case 'auto_compact_cancelled':
        this.compacting = null
        this.notice('compaction_failed', `La compaction n'a pas abouti (${kind}).`, 'warning', update)
        return
      default:
        if (NOTIFICATION_NOISE.has(kind)) return
        this.noticeOnce(`x:${kind}`, `Événement Grok : ${kind}`, update)
    }
  }

  /** Grok changes modes itself after plan approval. Update configuration so controls and resumed sessions do not revert to plan mode. */
  private onModeChanged(mode: string): void {
    this.sessionMode = mode
    if (mode !== 'plan' && this.config.permissionMode === 'plan') {
      this.config = { ...this.config, permissionMode: 'default' }
      this.ctx.updateConfig(this.config)
    }
  }

  private reportContext(used: number): void {
    const limit = this.currentModel ? this.contextLimits.get(this.currentModel) : undefined
    if (limit) this.emitContext(used, limit)
  }

  private emitContext(used: number, limit: number): void {
    if (used === this.lastContext) return
    this.lastContext = used
    this.ctx.emit({
      type: 'usage.updated',
      costUsd: 0,
      inputTokens: 0,
      outputTokens: 0,
      context: { usedTokens: used, maxTokens: limit, ratio: Math.min(1, used / limit) },
      rateLimit: null,
    })
  }

  private onToolCall(id: string, meta: unknown, title: unknown, rawInput: unknown, raw: unknown, name: unknown, parent: string | null): void {
    if (this.tools.has(id) || this.silentTools.has(id)) return
    const native = nativeToolName(meta, title, name)
    if (native === QUESTION_TOOL) {
      this.silentTools.add(id)
      return
    }
    const described = describeTool(native, rawInput)
    const presentation = toolPresentation(title, [native, described.name])
    this.tools.set(id, { native, name: described.name, rawInput, normalizedInput: described.input, presentation, input: JSON.stringify(described.input), output: '', diffs: [], parent })
    if (described.name === 'Agent') this.spawnParents.set(id, parent)
    this.durations.start(id)
    this.ctx.emit({ type: 'tool.started', toolCallId: id, ...described, presentation, parentToolCallId: parent }, raw)
  }

  /** Tool updates refine input (Grok adds `variant`), accumulate command `rawOutput.output`, then complete calls. */
  private onToolUpdate(
    id: string,
    update: { status?: string | null; rawInput?: unknown; rawOutput?: unknown; content?: unknown; title?: string | null; locations?: unknown; _meta?: unknown; name?: string | null },
    raw: unknown,
  ): void {
    const track = this.tools.get(id)
    if (!track) {
      if (update.status === 'completed' || update.status === 'failed') this.silentTools.delete(id)
      return
    }

    const native = update._meta || update.name ? nativeToolName(update._meta, track.native, update.name) : track.native
    const inputChanged = (update.rawInput !== undefined && update.rawInput !== null) || native !== track.native
    track.native = native
    if (update.rawInput !== undefined && update.rawInput !== null) track.rawInput = update.rawInput
    const refined = inputChanged ? describeTool(track.native, track.rawInput) : { name: track.name, input: track.normalizedInput }
    const described = track.extra ? { ...refined, input: { ...fields(refined.input), ...track.extra } } : refined
    const presentation = { ...track.presentation }
    if (update.title !== undefined && update.title !== null) {
      presentation.title = toolPresentation(update.title, [track.native, described.name]).title
    }
    if (Array.isArray(update.locations)) presentation.paths = toolPresentation(null, [], update.locations).paths
    const input = inputChanged ? JSON.stringify(described.input) : track.input
    if (input !== track.input || described.name !== track.name || JSON.stringify(presentation) !== JSON.stringify(track.presentation)) {
      track.input = input
      track.normalizedInput = described.input
      track.name = described.name
      track.presentation = presentation
      this.ctx.emit({ type: 'tool.input_updated', toolCallId: id, name: described.name, input: described.input, presentation }, raw)
    }
    const output = commandOutput(update.rawOutput)
    if (update.content != null) track.content = update.content
    if (update.rawOutput != null && !output) track.rawOutput = update.rawOutput
    const diffs = diffsOf(update.content)
    if (diffs.length > 0) track.diffs = diffs

    if (output !== null && output.length > track.output.length && output.startsWith(track.output)) {
      this.ctx.emit({ type: 'tool.output_delta', toolCallId: id, chunk: output.slice(track.output.length) })
      track.output = output
    }

    if (update.status !== 'completed' && update.status !== 'failed') return
    this.tools.delete(id)
    if (track.name === 'Agent') this.spawnReturned(id, track)
    // A repeated terminal notification must not create an empty second call.
    this.closedTools.add(id)
    if (this.closedTools.size > 4096) this.closedTools.delete(this.closedTools.values().next().value!)
    const failed = update.status === 'failed'
    this.ctx.emit(
      {
        type: 'tool.completed',
        toolCallId: id,
        output: toolOutput({ content: track.content, rawOutput: track.rawOutput }, track),
        isError: failed,
        durationMs: this.durations.stop(id),
      },
      // Retain pre-completion `diff` blocks for `describeEdit`.
      { update, diffs: track.diffs },
    )
    if (!failed) for (const event of this.fileEdits(id, track)) this.ctx.emit(event)
  }

  private fileEdits(id: string, track: ToolTrack): SillageEvent[] {
    return track.diffs.map((diff) => ({
      type: 'file.edited' as const,
      toolCallId: id,
      path: toWorkspacePath(this.ctx.cwd, diff.path),
      action: diff.oldText === null || diff.oldText === '' ? ('created' as const) : ('modified' as const),
    }))
  }

  private onMcpStatus(params: unknown): void {
    const status = fields(params)
    if (status.sessionId !== this.sessionId || typeof status.name !== 'string') return
    const state = status.status === 'ready' ? 'connected' : status.status === 'failed' || status.status === 'error' ? 'failed' : 'pending'
    const tools = Array.isArray(status.tools) ? status.tools.filter((tool): tool is string => typeof tool === 'string') : []
    this.mcpStatus.set(status.name, {
      name: status.name,
      state,
      tools,
      error: state === 'failed' && typeof status.reason === 'string' ? status.reason : null,
      external: !this.mcpNames.includes(status.name),
    })
    this.publishMcp()
  }

  // ─── Agent requests ─────────────────────────────────────────────────────────

  private onRequest(method: string, params: unknown): Promise<unknown> {
    if (fields(params).sessionId === this.sessionId) this.wakeUp()
    switch (method) {
      case 'session/request_permission':
        return this.onPermission(params as RequestPermissionRequest)
      case '_x.ai/ask_user_question':
        return this.onQuestion(fields(params))
      case '_x.ai/exit_plan_mode':
        return this.onPlanReview(fields(params))
      case '_x.ai/mcp/elicit':
        return this.onElicitation(fields(params))
      default:
        return Promise.reject(new AcpRpcError(`Method not supported by Sillage: ${method}`, -32601))
    }
  }

  /** Permission requests. Grok proposes native options (`allow-once`, `allow-edits-session`, `always-allow`, `reject-once`…) and reads responses by kind; choose the user action's option while retaining its native ID. Rejections end whole turns (`PermissionRejected`), not just calls. */
  private onPermission(request: RequestPermissionRequest): Promise<RequestPermissionResponse> {
    const call = request.toolCall
    const described = describeTool(nativeToolName(call._meta, call.title, call.name), call.rawInput)
    return new Promise((resolve) => {
      this.interactions.requestPermission(
        { toolName: described.name, input: described.input, title: typeof call.title === 'string' ? call.title : null },
        (decision) => {
          if (!decision) {
            resolve({ outcome: { outcome: 'cancelled' } })
            return
          }
          const kinds = decision.decision === 'allowed'
            ? decision.scope === 'once' ? ['allow_once', 'allow_always'] : ['allow_always', 'allow_once']
            : ['reject_once', 'reject_always']
          const option = kinds.map((kind) => request.options.find((entry) => entry.kind === kind)).find(Boolean)
          resolve(option ? { outcome: { outcome: 'selected', optionId: option.optionId } } : { outcome: { outcome: 'cancelled' } })
        },
      )
    })
  }

  /** `ask_user_question` requests keyed by question headings as Grok requires. */
  private onQuestion(params: Record<string, unknown>): Promise<unknown> {
    const listed = Array.isArray(params.questions) ? params.questions.map(fields) : []
    const questions: AgentQuestion[] = listed
      .filter((question) => typeof question.question === 'string')
      .map((question) => ({
        id: String(question.question),
        header: typeof question.header === 'string' ? question.header : '',
        question: String(question.question),
        multiSelect: question.multiSelect === true,
        allowOther: true,
        secret: false,
        options: (Array.isArray(question.options) ? question.options.map(fields) : []).map((option) => ({
          label: String(option.label ?? ''),
          description: typeof option.description === 'string' ? option.description : '',
          preview: typeof option.preview === 'string' ? option.preview : null,
        })),
      }))
    return new Promise((resolve) => {
      this.interactions.requestQuestion(questions, (answer) => {
        resolve(answer?.status === 'answered' ? { outcome: 'accepted', answers: answer.answers } : { outcome: 'cancelled' })
      })
    })
  }

  /** Plan submitted by Grok when leaving plan mode (exit_plan_mode). */
  private onPlanReview(params: Record<string, unknown>): Promise<unknown> {
    return new Promise((resolve) => {
      this.interactions.requestPlanReview(
        { plan: typeof params.planContent === 'string' ? params.planContent : '', followUpOptions: PLAN_FOLLOW_UP_OPTIONS },
        (review) => {
          if (review?.decision !== 'approved') {
            resolve({ outcome: 'cancelled' })
            return
          }
          resolve({ outcome: 'approved' })
          const parsed = grokPermissionModeSchema.safeParse(review.followUpMode)
          const mode = parsed.success && (parsed.data === 'auto' || parsed.data === 'default') ? parsed.data : 'default'
          // Grok returns to `default` itself; only `auto` needs another action.
          this.sessionMode = 'default'
          if (mode === 'auto') this.client?.notify('_x.ai/yolo_mode_changed', { yolo_mode: false, auto_mode: true })
          this.config = { ...this.config, permissionMode: mode }
          this.ctx.updateConfig(this.config)
        },
      )
    })
  }

  private onElicitation(params: Record<string, unknown>): Promise<unknown> {
    const mode = params.mode === 'url' ? 'url' : 'form'
    return new Promise((resolve) => {
      const requestId = this.interactions.requestElicitation(
        {
          serverName: typeof params.serverName === 'string' ? params.serverName : 'mcp',
          mode,
          message: typeof params.message === 'string' ? params.message : '',
          url: mode === 'url' && typeof params.url === 'string' ? params.url : null,
          fields: mode === 'form' ? parseElicitationFields(params.requestedSchema) : [],
          title: null,
        },
        (answer) => {
          if (typeof params.elicitationId === 'string') this.elicitations.delete(params.elicitationId)
          if (!answer) resolve({ outcome: 'cancel' })
          else if (answer.action === 'accept') resolve({ outcome: 'accept', content: answer.content })
          else resolve({ outcome: answer.action })
        },
      )
      if (typeof params.elicitationId === 'string') this.elicitations.set(params.elicitationId, requestId)
    })
  }

  private notice(code: string, message: string, level: 'info' | 'warning', details?: unknown, id?: string): void {
    this.ctx.emit({ type: 'agent.notice', id, code, message, level, details }, details)
  }

  /** Future-version events remain visible once. */
  private noticeOnce(key: string, message: string, details: unknown): void {
    if (this.noticed.has(key)) return
    this.noticed.add(key)
    this.notice(key, message, 'info', details, `grok-notice:${key}`)
  }

  // ─── Turns ───────────────────────────────────────────────────────────────────

  /** Turn body. Image blocks go inline: 1.0.94 announces `image: true` (1.0.62 announced false yet read them, as its TUI sends them). Mentioned files become `file://` links expanded like `@path`; other attachments remain textual paths. */
  private promptBlocks(text: string, attachments: OutgoingAttachment[], mentions: OutgoingMention[]): AcpContentBlock[] {
    const { promptText } = describeOutgoingMessage(text, attachments, this.ctx.sessionReferenceContext?.(text, this.appliedConfig))
    const blocks: AcpContentBlock[] = []
    if (promptText) blocks.push({ type: 'text', text: promptText })
    for (const mention of mentions) {
      blocks.push({ type: 'resource_link', name: mention.relativePath, uri: pathToFileURL(mention.path).href })
    }
    for (const attachment of attachments) {
      if (!attachment.inlineImage) continue
      try {
        blocks.push({ type: 'image', mimeType: attachment.mimeType, data: readFileSync(attachment.path).toString('base64') })
      } catch {
        blocks.push({ type: 'text', text: `Image jointe : ${attachment.path}` })
      }
    }
    return blocks
  }

  async send(text: string, attachments: OutgoingAttachment[], mentions: OutgoingMention[]): Promise<void> {
    if (!this.client || !this.sessionId) throw new Error("La session Grok n'est pas démarrée.")
    // The manager journaled the message before starting this runner.
    // Known slash commands pass unchanged for Grok expansion.
    const command = parseSlashCommand(text)
    const prompt = command && this.commandNames.has(command.name)
      ? [{ type: 'text' as const, text }]
      : this.promptBlocks(text, attachments, mentions)
    // Sent during a wake-up turn, the prompt waits in Grok's queue and its response closes the turn.
    this.wake = null
    detach(this.runPrompt(prompt, this.turn.begin()), 'Grok prompt')
  }

  /** `token` binds the answer to its own turn: a cancelled prompt answering late must not close the next one. */
  /** The process runs on the machine's own sign-in rather than an extra account's `GROK_HOME`. */
  private onHostSignIn(): boolean {
    return !this.ctx.processEnv?.GROK_HOME
  }

  /**
   * Grok answers a session opened without a sign-in with only "Authentication required" (probed
   * on 1.0.62): say what to do, with the code the thread turns into the fix on the host sign-in.
   */
  private explainSignIn(error: unknown): unknown {
    if (!(error instanceof Error && /authentication required/i.test(error.message))) return error
    return this.onHostSignIn()
      ? new AgentSignInError(hostAuthFailureCode('grok'), 'Grok is not signed in on this machine. Sign it in again in Settings › Grok accounts, or run `grok login` there.')
      : new Error('The Grok account chosen for this conversation is no longer signed in. Sign it in again in Settings › Grok accounts.')
  }

  private async runPrompt(prompt: AcpContentBlock[], token: number): Promise<void> {
    const client = this.client
    if (!client) return
    let response: PromptResponse
    this.promptsInFlight++
    try {
      response = await client.request<PromptResponse>('session/prompt', { sessionId: this.sessionId, prompt }, null)
    } catch (error) {
      this.promptsInFlight--
      // Process death is reported through onProcessExit.
      if (!this.client) return
      const message = error instanceof Error ? error.message : String(error)
      this.ctx.emit({
        type: 'error',
        code: this.onHostSignIn() && GROK_AUTH_FAILURE.test(message) ? hostAuthFailureCode('grok') : 'turn_failed',
        message,
        recoverable: true,
      })
      this.closeTurn('failed', await this.consumedSinceLastReading(), undefined, null, token)
      return
    }
    this.promptsInFlight--
    const meta = fields(response._meta)
    // Permission rejections end turns as `cancelled`: rejection, not interruption.
    const stopReason = meta.cancellationCategory === 'PermissionRejected' ? 'permission_denied' : response.stopReason
    // The session totals rather than the prompt's own usage, which lacks its cost while a
    // background sub-agent runs (`usageIsIncomplete`) and leaves out what ran between prompts.
    const closing = this.consumedSinceLastReading().then((spent) => {
      this.closeTurn(stopReason, spent, meta.usage as Partial<SessionUsage> | undefined, response, token)
    })
    this.closing = closing
    await closing.finally(() => { if (this.closing === closing) this.closing = null })
  }

  /**
   * Sub-agents (probed on 1.0.62 and 1.0.94). `subagent_spawned` comes on the parent's session with
   * `{subagent_id, child_session_id, subagent_type, description, model}`, `subagent_progress` while it
   * works, `subagent_finished` with `{status, tool_calls, duration_ms, tokens_used, output}`; its
   * thread streams under `child_session_id`. The announcement names no tool call: a background
   * spawn has already returned `subagent_id: <id>`, a foreground one is the spawning call still
   * open on that thread. The agents pane then reads the call (`subagent_type`, `model`), the task
   * and the thread under it, as for the other CLIs. `thread` is the session's spawning call, null
   * for the main session; sub-agents nest.
   */
  private onSubAgent(update: Record<string, unknown>, thread: string | null): void {
    const text = (value: unknown) => (typeof value === 'string' ? value : '')
    const session = text(update.child_session_id)
    const taskId = text(update.subagent_id) || session
    if (!session) return
    if (update.sessionUpdate === 'subagent_spawned') {
      if (this.children.has(session)) return
      const returned = this.spawnResults.get(taskId)
      const call = returned?.call ?? this.openSpawn(thread)
      if (!call) return
      this.spawnResults.delete(taskId)
      this.children.set(session, { call, taskId, finished: false })
      const subagentType = text(update.subagent_type)
      this.ctx.emit({
        type: 'task.started', taskId, toolCallId: call, kind: 'agent', description: text(update.description), workflowName: null,
        ...(subagentType ? { subagentType } : {}),
      }, update)
      const extra = { ...(subagentType ? { subagent_type: subagentType } : {}), ...(text(update.model) ? { model: text(update.model) } : {}) }
      const track = this.tools.get(call)
      if (track) track.extra = extra
      const input = { ...fields(track ? track.normalizedInput : returned?.input), ...extra }
      if (track) { track.normalizedInput = input; track.input = JSON.stringify(input) }
      this.ctx.emit({ type: 'tool.input_updated', toolCallId: call, name: 'Agent', input, presentation: track?.presentation ?? returned?.presentation }, update)
      return
    }
    const child = this.children.get(session)
    if (!child || child.finished) return
    // `subagent_progress` says nothing the thread does not: the pane describes activity from it.
    if (update.sessionUpdate !== 'subagent_finished') return
    child.finished = true
    this.text.close(child.call)
    const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
    const durationMs = typeof update.duration_ms === 'number' ? update.duration_ms : null
    // Tokens and tool count only come at the end: no activity is claimed, the agent is done.
    this.ctx.emit({ type: 'task.progress', taskId: child.taskId, activity: '', lastTool: null, toolUses: count(update.tool_calls), totalTokens: count(update.tokens_used), durationMs: durationMs ?? 0, summary: null, workflow: null }, update)
    const status = update.status === 'completed' ? 'completed' : ['cancelled', 'canceled', 'stopped', 'interrupted', 'killed'].includes(text(update.status)) ? 'stopped' : 'failed'
    this.ctx.emit({ type: 'task.completed', taskId: child.taskId, status, summary: text(update.output), durationMs, ambient: false }, update)
  }

  /** A session's full list of background work: what runs across all sessions becomes `background.updated`. */
  private onBackgroundTasks(sessionId: string, update: Record<string, unknown>, parentTaskId?: string): void {
    for (const [taskId, file] of outputFiles(update)) this.outputs.set(taskId, file)
    this.background.set(sessionId, runningTasks(update, parentTaskId))
    const tasks = [...this.background.values()].flat().map(({ outputFile: _file, ...task }) => task)
    const payload = JSON.stringify(tasks)
    if (payload === this.lastBackground) return
    this.lastBackground = payload
    this.ctx.emit({ type: 'background.updated', tasks }, update)
  }

  /** The latest spawning call still open on a thread and not yet given its sub-agent: a foreground spawn waits for it. */
  private openSpawn(thread: string | null): string | null {
    const linked = new Set([...this.children.values()].map((child) => child.call))
    const open = [...this.tools].filter(([id, track]) => track.name === 'Agent' && track.parent === thread && !linked.has(id))
    return open.at(-1)?.[0] ?? null
  }

  /** A spawning call returned: a background one names the sub-agent Grok announces next. */
  private spawnReturned(id: string, track: ToolTrack): void {
    if ([...this.children.values()].some((child) => child.call === id)) return
    const result = toolOutput({ content: track.content, rawOutput: track.rawOutput }, track)
    const output = typeof result === 'string' ? result : JSON.stringify(result)
    const named = /subagent_id:\s*([\w-]+)/.exec(output) ?? /<subagent_meta>[^<]*?\bid=([\w-]+)/.exec(output)
    if (named) this.spawnResults.set(named[1]!, { call: id, input: track.normalizedInput, presentation: track.presentation })
  }

  /** Whether a thread belongs to a sub-agent working after its spawning call returned, or nested in one. */
  private inBackground(thread: string | null): boolean {
    for (let call = thread; call !== null; call = this.spawnParents.get(call) ?? null) {
      if (!this.tools.has(call) && [...this.children.values()].some((child) => child.call === call && !child.finished)) return true
    }
    return false
  }

  /**
   * Background work reporting back while the session is idle (a sub-agent, a shell, a monitor, a
   * `/loop`) makes Grok run a turn without a prompt: `prompt_id` `subagent-completed-…` or
   * `task-completed-…`, ended by its `turn_completed`. It is a turn of its own: its text must not
   * join the next one, the conversation works meanwhile and can be interrupted (`session/cancel`
   * ends it, probed), and it takes a prompt index that fork cuts count as a `turn.completed`.
   * Probed on 1.0.62 and 1.0.94.
   */
  private wakeUp(): void {
    if (this.turn.open || this.promptsInFlight > 0 || this.compacting || this.early) return
    this.wake = this.turn.begin()
  }

  /** `turn_completed` of the main session. Returns whether it closed a wake-up turn; prompt turns end with their response. */
  private onTurnCompleted(update: Record<string, unknown>): boolean {
    if (this.promptsInFlight > 0 || this.compacting) return false
    // Answered prompts have sent their own `turn_completed`: this one is a wake-up, read once that turn is closed.
    if (this.closing) {
      detach(this.closing.then(() => { if (!this.onTurnCompleted(update)) this.settleOutsideTurn() }), 'Grok wake-up turn')
      return true
    }
    // A wake-up that published nothing still took a prompt index.
    this.wakeUp()
    const token = this.wake
    if (token === null || this.turn.token !== token) return false
    this.wake = null
    const stopReason = typeof update.stop_reason === 'string' ? update.stop_reason : 'end_turn'
    const own = fields(update.usage) as Partial<SessionUsage>
    detach(this.consumedSinceLastReading().then((spent) => this.closeTurn(stopReason, spent, own, update, token)), 'Grok wake-up turn')
    return true
  }

  /** Session totals, or null when this CLI does not give them. */
  private async readSessionUsage(): Promise<SessionUsage | null> {
    const client = this.client
    if (!client || !this.sessionId) return null
    try {
      return parseSessionUsage(await client.request('_x.ai/session/usage', { sessionId: this.sessionId }, USAGE_READ_TIMEOUT_MS))
    } catch {
      return null
    }
  }

  /** What Grok consumed since the previous reading; null without session totals. */
  private consumedSinceLastReading(): Promise<SessionUsage | null> {
    const reading = this.usageReads.then(async () => {
      const base = this.usageBase
      if (!base) return null
      const totals = await this.readSessionUsage()
      // A failed reading ends the totals for this process: the turn falls back on its prompt's
      // usage, which a later reading would count again.
      this.usageBase = totals
      if (!totals) return null
      return usageSince(base, totals)
    })
    this.usageReads = reading.catch(() => {})
    return reading
  }

  /**
   * Consumption no prompt response will carry: a background sub-agent finishing after its prompt,
   * a wake-up turn. Only between prompts, whose own reading takes in whatever ran meanwhile; a
   * prompt starting during this reading may see part of its usage counted here, never twice.
   */
  private settleOutsideTurn(): void {
    // An open wake-up turn takes it in when it ends.
    if (this.promptsInFlight > 0 || this.wake !== null || !this.usageBase) return
    detach(this.consumedSinceLastReading().then((spent) => {
      if (spent && consumedAnything(spent)) this.emitConsumed(spent)
    }), 'Grok usage reading')
  }

  private emitConsumed(spent: SessionUsage): void {
    // The session model: Grok names models apart in `modelUsage` (`grok-4.6-build` for `grok-4.6`).
    this.ctx.emit({ type: 'usage.consumed', model: null, ...toTurnUsage(spent) })
  }

  /** Ends a prompt's turn with what the session totals say it consumed, or with the prompt's own usage when the CLI gives no totals. */
  private closeTurn(stopReason: string, spent: SessionUsage | null, promptUsage: Partial<SessionUsage> | undefined, raw: unknown, token: number): void {
    const closed = this.endTurn(stopReason, spent ?? promptUsage, raw, token)
    // A prompt answering after the interruption watchdog closed its turn still consumed.
    if (!closed && spent && consumedAnything(spent)) this.emitConsumed(spent)
  }

  private endTurn(stopReason: string, usage: Partial<SessionUsage> | undefined, raw: unknown, token: number): boolean {
    // Including a wake-up turn closed by the interruption watchdog.
    if (this.wake === token) this.wake = null
    // A Grok hook of the user's (Sillage turns off Claude's and Cursor's) blocked the prompt or
    // stopped the turn (documented in 1.0.94): nothing in the thread would say why it ended.
    if ((stopReason === 'hook_blocked' || stopReason === 'hook_stopped') && this.turn.token === token) {
      this.notice(`grok_${stopReason}`, stopReason === 'hook_blocked' ? 'A Grok hook blocked this message.' : 'A Grok hook stopped this turn.', 'warning', raw)
    }
    return this.turn.end({
      stopReason: stopReason === 'end_turn' ? 'completed' : stopReason === 'cancelled' ? 'interrupted' : stopReason,
      usage: toTurnUsage(usage),
      raw,
      close: () => {
        // Background sub-agents outlive the turn that spawned them: their thread stays open.
        const aborted = [...this.tools].filter(([, track]) => !this.inBackground(track.parent)).map(([id]) => id)
        this.text.close(null)
        for (const child of this.children.values()) if (!this.inBackground(child.call)) this.text.close(child.call)
        for (const id of aborted) {
          this.tools.delete(id)
          this.ctx.emit({ type: 'tool.completed', toolCallId: id, output: 'Tool execution aborted', isError: true, durationMs: this.durations.stop(id) })
        }
      },
    }, token)
  }

  async interrupt(): Promise<void> {
    if (!this.client || !this.sessionId || !this.turn.open) {
      this.turn.settleWithoutTurn()
      return
    }
    // Pending requests block turns. Grok drops them on cancellation,
    // so canceled responses here no longer affect anything.
    this.interactions.expireAll()
    this.client.notify('session/cancel', { sessionId: this.sessionId })
    // `session/prompt` canceled responses end turns;
    // safeguards cover responses that never arrive.
    this.turn.armWatchdog(CANCEL_GRACE_MS, (token) => this.endTurn('cancelled', undefined, null, token))
  }

  /** Steers through `_x.ai/interject`, injecting text at the next safe point (probed). Another `session/prompt` would queue until completion. Attachments use paths. */
  async steer(text: string, attachments: OutgoingAttachment[], mentions: OutgoingMention[] = [], skills: string[] = []): Promise<boolean> {
    if (!this.client || !this.sessionId || !this.turn.open) return false
    const { blocks, promptText } = describeOutgoingMessage(text, attachments.map((attachment) => ({ ...attachment, inlineImage: false })), this.ctx.sessionReferenceContext?.(text, this.appliedConfig), { mentions, skills })
    await this.client.request('_x.ai/interject', { sessionId: this.sessionId, text: promptText })
    this.ctx.emit({ type: 'message.completed', messageId: randomUUID(), role: 'user', blocks, parentToolCallId: null })
    return true
  }

  /** Compacts through `_x.ai/compact_conversation`, responding after summary persistence. `auto_compact_completed` reports before/after sizes. */
  async compact(): Promise<boolean> {
    const client = this.client
    if (!client || !this.sessionId || this.turn.open) return false
    this.compacting = 'manual'
    this.ctx.emit({ type: 'context.compaction_started' })
    client.request('_x.ai/compact_conversation', { sessionId: this.sessionId }, null).then(
      () => {
        if (this.compacting !== 'manual') return
        this.compacting = null
        this.ctx.emit({ type: 'context.compacted', trigger: 'manual', preTokens: null, postTokens: null })
      },
      (err: unknown) => {
        if (!this.client) return
        this.compacting = null
        this.notice('compaction_failed', `La compaction a échoué : ${err instanceof Error ? err.message : String(err)}`, 'warning')
      },
    )
    return true
  }

  resolvePermission(requestId: string, decision: PermissionDecision): boolean {
    return this.interactions.resolvePermission(requestId, decision)
  }

  answerQuestion(requestId: string, answer: QuestionAnswer): boolean {
    return this.interactions.resolveQuestion(requestId, answer)
  }

  resolveElicitation(requestId: string, answer: ElicitationAnswer): boolean {
    return this.interactions.resolveElicitation(requestId, answer)
  }

  reviewPlan(requestId: string, review: PlanReview): boolean {
    return this.interactions.resolvePlanReview(requestId, review)
  }

  /** Grok stops background work through model tools (`kill_command_or_subagent`), not client requests. */
  async stopBackgroundTask(): Promise<boolean> {
    return false
  }

  /** Tail of the file Grok writes a background task's output to, without asking the CLI. */
  async readBackgroundTaskOutput(taskId: string): Promise<BackgroundTaskOutput | null> {
    const file = this.outputs.get(taskId)
    return file ? readOutputTail(file, grokHome(this.ctx.processEnv)) : null
  }

  /** Model, effort and permission modes change live; web tools, skills and MCP require fresh processes. */
  async applyConfig(config: AgentConfig): Promise<boolean> {
    if (config.agent !== 'grok' || !this.launched || !this.client || !this.sessionId) return false
    if (!sameLaunch(this.launchFor(config), this.launched)) return false
    if (JSON.stringify(this.ctx.resolveMcpServers(config).servers) !== this.launchedMcp) return false
    // Accounts are process `GROK_HOME` and require restarting to change.
    if (config.account !== this.config.account) return false
    try {
      const applied = await this.applySessionOptions(config)
      if (config.permissionMode !== this.config.permissionMode) await this.applyPermissionMode(config.permissionMode)
      this.config = config
      this.adopt(applied)
    } catch {
      return false
    }
    return true
  }

  /** MCP servers are launch-time settings; the ACP extension reports status but offers no reconnect. */
  async reconnectMcpServer(): Promise<boolean> {
    return false
  }

  /** Libraries arrive through `--plugin-dir`; `_x.ai/plugins/reload` reloads without session restarts. Failures preserve old skills and go to logs rather than conversations. */
  async reloadSkillLibrary(): Promise<void> {
    if (!this.client) return
    await this.client.request('_x.ai/plugins/reload', { sessionId: this.sessionId }).catch((err: unknown) => {
      process.stderr.write(`[grok ${this.conversationId}] relecture des skills impossible : ${err instanceof Error ? err.message : String(err)}\n`)
    })
  }

  async suggestedTitle(): Promise<string | null> {
    return this.suggested
  }

  async stop(): Promise<void> {
    this.turn.dispose()
    const client = this.client
    this.client = null
    this.interactions.expireAll()
    client?.close()
  }
}

/** Completed tool display: command output, returned text or model-facing Grok output. `rawOutput` is a Rust enum (`{type: "SearchReplace", EditsApplied: {…, tool_output_for_prompt}}`), storing model text beneath variant keys when present. */
function toolOutput(update: { rawOutput?: unknown; content?: unknown }, track: ToolTrack): unknown {
  if (track.output) return track.output
  const text = contentText(update.content)
  if (text) return text
  const raw = fields(update.rawOutput)
  if (typeof raw.output_for_prompt === 'string') return raw.output_for_prompt
  // `spawn_subagent` and other text results (probed on 1.0.62 and 1.0.94).
  if (raw.type === 'Text' && typeof raw.text === 'string') return raw.text
  for (const value of Object.values(raw)) {
    const variant = fields(value)
    for (const key of ['tool_output_for_prompt', 'content', 'OkayOutput']) {
      if (typeof variant[key] === 'string' && variant[key]) return variant[key]
    }
  }
  return update.rawOutput ?? ''
}
