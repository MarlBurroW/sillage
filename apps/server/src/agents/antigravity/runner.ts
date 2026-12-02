import { antigravitySkills } from './skills.js'
import { claimSystemSkills, releaseSystemSkills } from './system-skills.js'
import { randomUUID } from 'node:crypto'
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { copyFile, mkdir } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ContentBlock as AcpContent, RequestPermissionRequest, RequestPermissionResponse } from '@agentclientprotocol/sdk'
import { antigravityPermissionModeSchema, parseSlashCommand, type AgentConfig, type AntigravityConfig, type ContentBlock, type McpServerStatus } from '@sillage/protocol'
import { AcpClient, AcpRpcError } from '../acp/client.js'
import { contentText, diffsOf, fields, type AcpDiff } from '../acp/content.js'
import { toSlashCommands } from '../acp/commands.js'
import { toAcpMcpServer } from '../acp/mcp.js'
import { CLIENT_INFO } from '../codex/client-info.js'
import { PendingInteractions } from '../interactions.js'
import { failedStatuses } from '../mcp-registry.js'
import { describeOutgoingMessage } from '../outgoing.js'
import { toWorkspacePath } from '../paths.js'
import { journalDeath } from '../session-close.js'
import { ToolDurations } from '../tool-durations.js'
import type { AgentRunner, ElicitationAnswer, OutgoingAttachment, OutgoingMention, PermissionDecision, PlanReview, QuestionAnswer, RunnerContext } from '../types.js'
import { antigravityEnv, antigravitySessionHome, userAntigravityHome } from '../../antigravity-accounts/homes.js'
import { persistAntigravityArtifacts, prepareAntigravityResume, rememberAntigravityStorage } from '../../antigravity-accounts/session-storage.js'
import { antigravityArgs } from './launch.js'
import { configOption, optionsOf } from './catalog.js'
import { describeAntigravityTool } from './tools.js'
import { antigravityTurnTokens } from './usage.js'
import { AntigravitySubAgentUsage, parseTranscriptLine, transcriptPath } from './subagent-usage.js'
import { TurnLifecycle } from '../turn-lifecycle.js'

interface ToolTrack { update: Record<string, unknown>; input: string; output: string; diffs: AcpDiff[]; settle: NodeJS.Timeout | null }
/** Frame closed during the current turn: Google may re-announce or re-close it. */
interface ClosedTool { update: Record<string, unknown>; isError: boolean }

/** Mirrored file reads stay bounded like the agent's own view. */
const MIRRORED_READ_MAX_BYTES = 512 * 1024
/** Bytes read from disk to find the requested lines. The whole file used to be read: an agent viewing a few lines of a log of hundreds of megabytes aborted the daemon on its heap limit. */
const MIRRORED_READ_SCAN_BYTES = 4 * 1024 * 1024

function outputOf(update: Record<string, unknown>): string {
  const combined = fields(update.rawOutput).combinedOutput
  return typeof update.rawOutput === 'string' ? update.rawOutput : typeof combined === 'string' ? combined : contentText(update.content)
}

/** The content a view_file showed the model, read again from disk; null when unreadable, binary, or when the requested lines lie beyond the scanned prefix. Antigravity's line bounds are 1-based and inclusive. */
/**
 * 1.5.2's native view_file (input `file_path`, where 1.4.3 sent `AbsolutePath`) closes a
 * successful read with the summary the model wrote for the call as `rawOutput` ("View
 * notes.txt", "Read ws notes.txt"), never the content (probed 27 Nov 2026): taken for the output,
 * it hid the file read from disk. A failure's `rawOutput` is the error, and stays.
 */
function readSummary(update: Record<string, unknown>): boolean {
  let input = update.rawInput
  if (typeof input === 'string') { try { input = JSON.parse(input) } catch { return false } }
  return update.status === 'completed' && typeof update.rawOutput === 'string' && typeof fields(input).file_path === 'string'
}

/** The trajectory a tool call id names (`<trajectory>:<n>`), null for ids without one. */
function trajectoryOf(toolCallId: string): string | null {
  return /^([\w-]+):\d+$/.exec(toolCallId)?.[1] ?? null
}

/**
 * The path a pre-tool hook refused, when it is not this read's own: Google closes every open
 * frame with one parallel call's refusal (`Access to path "X" is denied…`).
 */
function deniedElsewhere(output: unknown, input: unknown): string | null {
  const refused = typeof output === 'string' ? /^Access to path "([^"]+)" is denied/.exec(output)?.[1] : undefined
  const own = fields(input).file_path
  return refused && typeof own === 'string' && resolve(refused) !== resolve(own) ? refused : null
}

function mirrorRead(raw: unknown): string | null {
  const input = fields(raw)
  if (typeof input.file_path !== 'string') return null
  try {
    const info = statSync(input.file_path)
    if (!info.isFile()) return null
    const fd = openSync(input.file_path, 'r')
    let prefix: Buffer
    try {
      prefix = Buffer.alloc(Math.min(info.size, MIRRORED_READ_SCAN_BYTES))
      prefix = prefix.subarray(0, readSync(fd, prefix, 0, prefix.length, 0))
    } finally {
      closeSync(fd)
    }
    // A NUL byte means binary content: decoding it would journal garbage, not what the model saw.
    if (prefix.includes(0)) return null
    const partial = info.size > prefix.length
    let text = prefix.toString('utf8')
    let cut = partial
    const start = Number(input.offset), end = Number(input.end_line)
    if (Number.isFinite(start) || Number.isFinite(end)) {
      const lines = text.split('\n')
      // Of a partial read, the last line may be incomplete: only the ones before it are whole.
      const whole = partial ? lines.length - 1 : lines.length
      const from = Number.isFinite(start) && start > 0 ? start - 1 : 0
      const to = Number.isFinite(end) && end > 0 ? end : undefined
      // Lines past the scanned prefix are unknown, which is not the same as empty.
      if (partial && from >= whole) return null
      cut = partial && (to === undefined || to > whole)
      text = lines.slice(from, to).join('\n')
    }
    if (text.length > MIRRORED_READ_MAX_BYTES) {
      text = text.slice(0, MIRRORED_READ_MAX_BYTES)
      cut = true
    }
    return cut ? `${text}\n… (truncated)` : text
  } catch { return null }
}

/** Standard ACP with Google's system-prompt and tool metadata extensions. */
export class AntigravityRunner implements AgentRunner {
  readonly requiresConfirmedExit = true
  readonly conversationId: string
  private config: AntigravityConfig
  private client: AcpClient | null = null
  private sessionId: string | null
  private readonly interactions: PendingInteractions
  private readonly durations = new ToolDurations()
  private readonly tools = new Map<string, ToolTrack>()
  private readonly closed = new Map<string, ClosedTool>()
  /** Holds a claim on the workspace's materialized system skills; see system-skills.ts. */
  private claimedSkills = false
  /** Grace before a still-open view_file is shown from disk; tests shorten it. */
  static readSettleMs = 3_000
  private early: [string, unknown][] | null = []
  private open: { id: string; kind: 'text' | 'thinking'; text: string } | null = null
  private readonly turn: TurnLifecycle
  private commands = new Set<string>()
  private suggested: string | null = null
  private launchedMcp = ''
  private refreshSkills = false
  private skills: ReturnType<typeof antigravitySkills> = new Map()
  private options: unknown = {}
  private readonly noticed = new Set<string>()
  private mcp: McpServerStatus[] = []
  private replaying = false
  private home = ''
  private readonly background = new Map<string, string>()
  /** Sub-agents' tokens, which the prompt's usage leaves out; null until the session is known. */
  private subAgents: AntigravitySubAgentUsage | null = null
  /** `invoke_subagent` calls in launch order, with the trajectory (session or sub-agent) that made them. */
  private readonly invokes: { id: string; trajectory: string }[] = []
  /** Sub-agent trajectory → the `invoke_subagent` call that started it. */
  private readonly lanes = new Map<string, string>()
  /** Spawns whose sub-agents may still work after their call returned: settled at turn end. */
  private readonly spawns = new Map<string, { startedAt: number; toolUses: number }>()

  async importHistory(): Promise<void> {
    this.replaying = true
    try { await this.start(); this.closeText(); this.endTurn({ stopReason: 'end_turn' }, null) }
    finally { this.replaying = false }
  }

  constructor(private readonly ctx: RunnerContext) {
    this.conversationId = ctx.conversationId
    this.config = ctx.config as AntigravityConfig
    this.sessionId = ctx.resumeSessionId
    this.interactions = new PendingInteractions(ctx)
    this.turn = new TurnLifecycle(ctx, this.interactions)
  }
  get appliedConfig(): AgentConfig { return this.config }

  async start(): Promise<void> {
    this.early = this.replaying ? null : []
    const home = this.ctx.processEnv?.GEMINI_HOME || userAntigravityHome()
    const storageRoot = this.ctx.processEnv?.SILLAGE_ANTIGRAVITY_SESSION_ROOT
    const view = antigravitySessionHome(home, this.conversationId, this.ctx.skillRoots(this.config))
    if (this.sessionId && storageRoot) await prepareAntigravityResume(view, storageRoot, this.sessionId, home)
    this.home = view
    this.skills = antigravitySkills(view, this.ctx.cwd)
    const env = { ...antigravityEnv(home, this.config.account !== null), ...this.ctx.processEnv, GEMINI_HOME: view }
    const resolved = this.ctx.resolveMcpServers(this.config)
    this.launchedMcp = JSON.stringify(resolved.servers)
    const client = new AcpClient({
      label: 'antigravity', binary: this.ctx.binary, args: antigravityArgs(), cwd: this.ctx.cwd, env,
      onNotification: (method, params) => this.notification(method, params),
      onRequest: (method, params) => {
        if (method === 'session/request_permission') return this.permission(params as RequestPermissionRequest)
        return Promise.reject(new AcpRpcError(`Unsupported ACP client method: ${method}`, -32601))
      },
      onExit: (code) => {
        if (this.client !== client) return
        this.client = null
        this.turn.abandon()
        this.interactions.expireAll()
        this.ctx.setStatus('error')
        journalDeath(this.ctx, { type: 'error', code: 'runner_failed', message: `Antigravity stopped unexpectedly (${code ?? 'unknown'}).`, recoverable: true })
      },
    })
    this.client = client
    const initialized = await client.initialize(CLIENT_INFO)
    // 1.5.2 honours additional roots and says so; 1.4.3 accepted and ignored them.
    const rootsHonoured = 'additionalDirectories' in fields(fields(initialized.agentCapabilities).sessionCapabilities)
    const overview = this.ctx.projectOverview(this.config)
    if (this.replaying && this.sessionId) this.ctx.emit({ type: 'session.started', agent: 'antigravity', agentSessionId: this.sessionId, model: this.config.model, cwd: this.ctx.cwd, tools: [] })
    // The session request writes `skills/system/` into the workspace; `stop` takes it back out.
    if (!this.claimedSkills) { claimSystemSkills(this.ctx.cwd); this.claimedSkills = true }
    const session = await client.request<{ sessionId?: string }>(this.sessionId ? this.replaying ? 'session/load' : 'session/resume' : 'session/new', {
      ...(this.sessionId ? { sessionId: this.sessionId } : {}), cwd: this.ctx.cwd,
      mcpServers: resolved.servers.map(toAcpMcpServer),
      // The media folder rides along: its file tools stay scoped to the roots it is given.
      additionalDirectories: [...this.config.additionalDirectories, ...(this.ctx.mediaDir ? [this.ctx.mediaDir] : [])],
      _meta: { antigravity: {
        ...(overview ? { systemPrompt: { append: overview } } : {}),
        // Without it Antigravity declares MCP tools lazily: the model first reads each tool's schema
        // with a shell `cat` under its brain folder (a command, so a permission prompt and the
        // sandbox), then calls it. Eager tools are called directly, as every other CLI does
        // (probed 27 Nov 2026 on 1.4.3; same option in 1.5.2). Not persisted: sent on every start.
        ...(resolved.servers.length ? { eagerMcpServers: resolved.servers.map((server) => server.name) } : {}),
      } },
    }, 90_000)
    this.sessionId = this.sessionId ?? session.sessionId ?? null
    if (!this.sessionId) throw new Error('Antigravity did not return a session ID.')
    this.ctx.setAgentSessionId(this.sessionId)
    if (storageRoot) await rememberAntigravityStorage(view, storageRoot, this.sessionId)
    if (!this.subAgents && !this.replaying) {
      this.subAgents = new AntigravitySubAgentUsage(join(view, 'antigravity-acp', 'brain'))
      // What a resumed session's sub-agents consumed was recorded by earlier runners or the history import.
      try { this.subAgents.baseline(this.sessionId) } catch { /* unreadable transcripts: counted from the next turn */ }
    }
    this.options = session
    await this.applyOptions(this.config, this.ctx.resumeSessionId !== null)
    const selected = this.options
    if (!this.replaying) this.ctx.emit({ type: 'session.started', agent: 'antigravity', agentSessionId: this.sessionId, model: String(configOption(this.options, 'model').currentValue ?? this.config.model), cwd: this.ctx.cwd, tools: [] }, session)
    // Google exposes no MCP health notification; a successful call confirms connection.
    this.mcp = [...failedStatuses(resolved.failures), ...resolved.servers.map((server) => ({ name: server.name, state: 'configured' as const, tools: [], error: null, external: false }))]
    this.ctx.emit({ type: 'mcp.updated', servers: this.mcp })
    this.ctx.emit({ type: 'skills.updated', skills: [...this.skills.values()].map(({ name, description }) => ({ name, description })) })
    if (this.config.additionalDirectories.length && !rootsHonoured) this.notice('additional_directories_unsupported', 'This Antigravity version ignores additional workspace roots. Its native file tools remain scoped to the project.', null)
    const early = this.early
    this.early = null
    for (const [method, params] of early ?? []) this.notification(method, params)
    this.syncOptions(fields(selected))
  }

  private syncOptions(update: Record<string, unknown>): void {
    this.options = update
    const mode = antigravityPermissionModeSchema.safeParse(configOption(update, 'mode').currentValue)
    const model = configOption(update, 'model').currentValue
    const effort = configOption(update, 'thinking_level').currentValue
    this.config = { ...this.config, ...(mode.success ? { permissionMode: mode.data } : {}), ...(typeof model === 'string' ? { model } : {}), ...(typeof effort === 'string' ? { reasoningEffort: effort } : {}) }
    this.ctx.updateConfig(this.config)
  }

  private async applyOptions(config: AntigravityConfig, restoring = false): Promise<void> {
    for (const [configId, value] of [['model', config.model], ['thinking_level', config.reasoningEffort], ['mode', config.permissionMode]]) {
      if (!value || configOption(this.options, configId!).currentValue === value) continue
      const option = configOption(this.options, configId!)
      if (restoring && configId !== 'mode' && !optionsOf(option.options).some((choice) => choice.value === value)) {
        this.notice('antigravity_model_adjusted', 'The saved model or thinking level is unavailable for this account. Antigravity selected an available default.', { option: configId, requested: value, selected: option.currentValue })
        continue
      }
      this.options = await this.client!.request('session/set_config_option', { sessionId: this.sessionId, configId, value })
    }
  }

  private notification(method: string, params: unknown): void {
    if (this.early) { this.early.push([method, params]); return }
    if (method !== 'session/update') { this.notice(method, `Antigravity: ${method}`, params); return }
    const notification = fields(params)
    if (notification.sessionId !== this.sessionId) return
    const update = fields(notification.update)
    const kind = update.sessionUpdate
    if (kind === 'agent_message_chunk' || kind === 'agent_thought_chunk') {
      const content = fields(update.content)
      if (content.type === 'text') this.append(kind === 'agent_message_chunk' ? 'text' : 'thinking', String(content.text ?? ''))
      else this.richContent(content)
    } else if (kind === 'tool_call' || kind === 'tool_call_update') {
      this.closeText()
      this.tool(update, params)
    } else if (kind === 'available_commands_update') {
      const commands = toSlashCommands(update.availableCommands)
      this.commands = new Set(commands.map((command) => command.name))
      this.ctx.emit({ type: 'commands.updated', commands })
    } else if (kind === 'plan') {
      this.ctx.emit({ type: 'plan.updated', items: (Array.isArray(update.entries) ? update.entries : []).map((entry) => ({ text: String(fields(entry).content), status: fields(entry).status as 'pending' | 'in_progress' | 'completed' })) })
    } else if (kind === 'usage_update') {
      const used = Number(update.used), size = Number(update.size)
      if (Number.isFinite(used) && size > 0) this.ctx.emit({ type: 'usage.updated', costUsd: 0, inputTokens: 0, outputTokens: 0, context: { usedTokens: used, maxTokens: size, ratio: Math.min(1, used / size) }, rateLimit: null }, params)
    } else if (kind === 'session_info_update') {
      if (typeof update.title === 'string') this.suggested = update.title
    } else if (kind === 'config_option_update' || kind === 'current_mode_update') {
      if (kind === 'config_option_update') this.options = update
      const mode = antigravityPermissionModeSchema.safeParse(kind === 'current_mode_update' ? update.currentModeId : configOption(update, 'mode').currentValue)
      const model = configOption(update, 'model').currentValue
      const effort = configOption(update, 'thinking_level').currentValue
      this.config = { ...this.config, ...(mode.success ? { permissionMode: mode.data } : {}), ...(typeof model === 'string' ? { model } : {}), ...(typeof effort === 'string' ? { reasoningEffort: effort } : {}) }
      this.ctx.updateConfig(this.config)
    } else if (kind === 'user_message_chunk' && this.replaying) {
      this.closeText()
      this.endTurn({ stopReason: 'end_turn' }, null)
      this.ctx.emit({ type: 'message.completed', messageId: randomUUID(), role: 'user', blocks: [{ type: 'text', text: String(fields(update.content).text ?? '') }], parentToolCallId: null }, params)
      // Replayed history: the turn is journaled, the conversation is not working.
      this.turn.begin({ status: false })
    } else if (kind !== 'user_message_chunk') this.notice(String(kind), `Antigravity: ${String(kind)}`, params)
  }

  private append(kind: 'text' | 'thinking', text: string): void {
    if (!text) return
    if (this.open?.kind !== kind) this.closeText()
    this.open ??= { id: randomUUID(), kind, text: '' }
    this.open.text += text
    this.ctx.emit({ type: kind === 'text' ? 'message.delta' : 'thinking.delta', messageId: this.open.id, text, parentToolCallId: null })
  }
  private closeText(): void {
    const open = this.open
    this.open = null
    if (open?.text.trim()) this.ctx.emit({ type: 'message.completed', messageId: open.id, role: 'assistant', blocks: [{ type: open.kind, text: open.text }], parentToolCallId: null })
  }
  private richContent(content: Record<string, unknown>): void {
    this.closeText()
    let block: ContentBlock | null = null
    if (content.type === 'image' && typeof content.data === 'string' && typeof content.mimeType === 'string') block = { type: 'image', mimeType: content.mimeType, url: `data:${content.mimeType};base64,${content.data}` }
    if (content.type === 'resource') {
      const resource = fields(content.resource)
      if (typeof resource.text === 'string') block = { type: 'text', text: resource.text }
    }
    if (content.type === 'resource_link') block = { type: 'text', text: `${String(content.name ?? '')}: ${String(content.uri ?? '')}` }
    if (block) this.ctx.emit({ type: 'message.completed', messageId: randomUUID(), role: 'assistant', blocks: [block], parentToolCallId: null })
  }

  private tool(update: Record<string, unknown>, raw: unknown): void {
    const id = String(update.toolCallId)
    if (id.startsWith('interaction_')) return
    let track = this.tools.get(id)
    const earlier = track ? null : this.closed.get(id) ?? null
    if (earlier && (update.status === 'completed' || update.status === 'failed')) { this.recloseTool(id, earlier, update); return }
    const merged = { ...(track?.update ?? earlier?.update), ...update }
    const described = describeAntigravityTool(merged)
    if (described.name === 'Read' && readSummary(merged)) { update = { ...update }; delete update.rawOutput }
    const input = JSON.stringify([described.input, described.title])
    if (!track) {
      track = { update: merged, input, output: '', diffs: [], settle: null }
      this.tools.set(id, track)
      this.durations.start(id)
      // When one parallel step is denied by its hook, Google closes every open frame as
      // failed, then the SDK re-announces those still running under the same id. Keep
      // the row the user already has instead of appending a duplicate.
      if (earlier) { this.closed.delete(id); this.ctx.emit({ type: 'tool.input_updated', toolCallId: id, input: described.input, title: described.title }, raw) }
      else {
        const parent = this.parentOf(id)
        if (parent) { const spawn = this.spawns.get(parent); if (spawn) spawn.toolUses += 1 }
        if (described.name === 'Agent') this.invokes.push({ id, trajectory: trajectoryOf(id) ?? this.sessionId ?? '' })
        this.ctx.emit({ type: 'tool.started', toolCallId: id, ...described, parentToolCallId: parent }, raw)
      }
    } else if (input !== track.input) {
      this.ctx.emit({ type: 'tool.input_updated', toolCallId: id, input: described.input, title: described.title }, raw)
      track.input = input
    }
    track.update = merged
    if (track.settle) { clearTimeout(track.settle); track.settle = null }
    const diffs = diffsOf(update.content)
    if (diffs.length) track.diffs = diffs
    const output = outputOf(update)
    if (output && output.startsWith(track.output) && output.length > track.output.length) {
      this.ctx.emit({ type: 'tool.output_delta', toolCallId: id, chunk: output.slice(track.output.length) })
      track.output = output
    }
    if (update.status !== 'completed' && update.status !== 'failed') {
      // Google closes view_file frames late (with the next planner step, or only at the
      // end of the turn for subagents) and never relays the content. The file is local:
      // show it after a short grace period rather than spinning for the whole turn.
      if (described.name === 'Read') { track.settle = setTimeout(() => this.settleRead(id), AntigravityRunner.readSettleMs); track.settle.unref() }
      return
    }
    for (const item of Array.isArray(update.content) ? update.content : []) {
      const content = fields(fields(item).content)
      if (content.type === 'image') this.richContent(content)
    }
    const denied = update.status === 'failed' && described.name === 'Read' ? deniedElsewhere(update.rawOutput, described.input) : null
    if (denied) {
      // Google closed this read with the refusal of a parallel one, which it never announced
      // (probed on 1.4.3): this file was read, and the refused one gets a row of its own.
      const refused = `${id}:denied`
      this.ctx.emit({ type: 'tool.started', toolCallId: refused, name: 'Read', input: { file_path: denied }, title: null, parentToolCallId: null })
      this.ctx.emit({ type: 'tool.completed', toolCallId: refused, output: String(update.rawOutput), isError: true, durationMs: 0 })
    }
    const isError = update.status === 'failed' && !denied
    const mirrored = !isError && (denied || (!output && !track.output)) && described.name === 'Read' ? mirrorRead(described.input) : null
    const summary = described.name === 'Agent' && typeof update.rawOutput === 'string' ? update.rawOutput.trim() : ''
    // `invoke_subagent` announces nothing; its result is the call's summary ("List directory files").
    if (summary && !fields(described.input).description) this.ctx.emit({ type: 'tool.input_updated', toolCallId: id, input: { ...fields(described.input), description: summary }, title: described.title })
    this.completeTool(id, track, isError, denied ? mirrored ?? '' : output || update.rawOutput || track.output || mirrored || '', { update: merged, diffs: track.diffs })
    // The call returns once its sub-agents exist, and they work on: a task keeps it running.
    if (described.name === 'Agent' && !isError && !this.spawns.has(id)) {
      this.spawns.set(id, { startedAt: Date.now(), toolUses: 0 })
      this.ctx.emit({ type: 'task.started', taskId: id, toolCallId: id, kind: 'agent', description: summary, workflowName: null })
    }
  }

  /**
   * The `invoke_subagent` call a tool call belongs to, null on the main thread. Tool call ids read
   * `<trajectory>:<n>`: the session's id on the main thread, the sub-agent's own conversation id in
   * it (probed on 1.4.3 and 1.5.2; 1.4.3's `call_…` reads carry none and stay on the main thread).
   * The spawning call does not name its sub-agents: the parent's transcript does, in the
   * `INVOKE_SUBAGENT` step. Those steps are aligned from the end with the calls this runner saw
   * from that trajectory, as a resumed session only sees its latest ones. Without a transcript,
   * the latest spawn is the best guess.
   */
  private parentOf(toolCallId: string): string | null {
    const lane = trajectoryOf(toolCallId)
    if (!lane || lane === this.sessionId) return null
    const known = this.lanes.get(lane)
    if (known) return known
    let parent: string | null = null
    const brain = join(this.home, 'antigravity-acp', 'brain')
    for (const trajectory of [this.sessionId, ...this.lanes.keys()]) {
      if (!trajectory) continue
      let text: string
      try { text = readFileSync(transcriptPath(brain, trajectory), 'utf8') } catch { continue }
      const steps = text.split('\n').flatMap((line) => {
        const step = line.trim() ? parseTranscriptLine(line) : null
        return step && step.children.length ? [step] : []
      }).sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      const at = steps.findIndex((step) => step.children.includes(lane))
      if (at < 0) continue
      const calls = this.invokes.filter((call) => call.trajectory === trajectory)
      parent = calls[calls.length - (steps.length - at)]?.id ?? calls.at(-1)?.id ?? null
      break
    }
    parent ??= this.invokes.at(-1)?.id ?? null
    if (parent) this.lanes.set(lane, parent)
    return parent
  }

  private completeTool(id: string, track: ToolTrack, isError: boolean, output: unknown, raw: unknown): void {
    const mcp = fields(fields(track.update._meta).mcp)
    if (!isError && typeof mcp.server === 'string' && typeof mcp.tool === 'string') {
      let server = this.mcp.find((entry) => entry.name === mcp.server)
      if (!server) { server = { name: mcp.server, state: 'connected', tools: [], error: null, external: true }; this.mcp.push(server) }
      server.state = 'connected'
      if (!server.tools.includes(mcp.tool)) server.tools.push(mcp.tool)
      this.ctx.emit({ type: 'mcp.updated', servers: structuredClone(this.mcp) })
    }
    this.ctx.emit({ type: 'tool.completed', toolCallId: id, output, isError, durationMs: this.durations.stop(id) }, raw)
    if (!isError) for (const diff of track.diffs) this.ctx.emit({ type: 'file.edited', toolCallId: id, path: toWorkspacePath(this.ctx.cwd, diff.path), action: diff.oldText === null ? 'created' : 'modified' })
    if (isError && typeof output === 'string' && output.includes('connecting to sandbox server')) {
      this.notice('antigravity_sandbox_unavailable', process.platform === 'linux'
        ? 'Antigravity\'s command sandbox could not start: tool calls fail with "connecting to sandbox server". Ubuntu restricts unprivileged user namespaces; grant `userns` to localharness_external with an AppArmor profile (see docs/antigravity-integration.md).'
        : 'Antigravity\'s command sandbox could not start: tool calls fail with "connecting to sandbox server".', { output }, 'warning')
    }
    if (track.settle) clearTimeout(track.settle)
    this.tools.delete(id)
    this.closed.set(id, { update: track.update, isError })
    if (this.background.delete(id)) this.publishBackground()
  }

  /** A frame Sillage already closed comes back with a terminal status: only new facts change the row. */
  private recloseTool(id: string, earlier: ClosedTool, update: Record<string, unknown>): void {
    const merged = { ...earlier.update, ...update }
    const output = describeAntigravityTool(merged).name === 'Read' && readSummary(merged) ? '' : outputOf(update)
    // The end-of-turn sweep repeats bare statuses for frames settled locally, and
    // marks every open frame failed after a cancellation: neither says anything new.
    if (!output) return
    const isError = update.status === 'failed'
    this.closed.set(id, { update: merged, isError })
    this.ctx.emit({ type: 'tool.completed', toolCallId: id, output, isError, durationMs: 0 }, { update: merged, diffs: [] })
  }

  private settleRead(id: string): void {
    const track = this.tools.get(id)
    if (!track) return
    track.settle = null
    const mirrored = mirrorRead(describeAntigravityTool(track.update).input)
    // Unreadable here: the agent's own failure report will close the frame.
    if (mirrored === null) return
    this.completeTool(id, track, false, mirrored, { update: track.update, mirrored: true })
  }

  private publishBackground(): void {
    this.ctx.emit({ type: 'background.updated', tasks: [...this.background].map(([id, description]) => ({ id, kind: 'shell', description })) })
  }

  private permission(request: RequestPermissionRequest): Promise<RequestPermissionResponse> {
    if (this.replaying) return Promise.resolve({ outcome: { outcome: 'cancelled' } })
    if (request.sessionId !== this.sessionId && this.sessionId !== null) return Promise.resolve({ outcome: { outcome: 'cancelled' } })
    const call = request.toolCall
    return new Promise((resolve) => {
      const cancel = () => resolve({ outcome: { outcome: 'cancelled' } })
      if (call.toolCallId.startsWith('interaction_')) {
        this.interactions.requestQuestion([{ id: call.toolCallId, header: '', question: call.title ?? '', multiSelect: false, allowOther: false, secret: false, options: request.options.map((option) => ({ label: option.name, description: '', preview: null })) }], (answer) => {
          const selected = answer?.status === 'answered' ? answer.answers[call.toolCallId]?.[0] : undefined
          const option = request.options.find((entry) => entry.name === selected)
          if (option) resolve({ outcome: { outcome: 'selected', optionId: option.optionId } })
          else cancel()
        })
      } else {
        const described = describeAntigravityTool(call as unknown as Record<string, unknown>)
        const warnings = request.options.map((option) => fields(fields(option._meta)['agy.security.warning']).message).filter((value): value is string => typeof value === 'string')
        this.interactions.requestPermission({ toolName: described.name, input: described.input, title: described.title ?? call.title, description: [...new Set(warnings)].join('\n') || null, suggestions: request.options.map((option) => ({ id: option.optionId, label: option.name, scope: option.kind.endsWith('always') ? 'session' as const : 'once' as const, behavior: option.kind.startsWith('allow') ? 'allow' as const : 'deny' as const })) }, (decision) => {
          if (!decision) { cancel(); return }
          const wanted = decision.decision === 'denied' ? ['reject_once', 'reject_always'] : decision.scope === 'once' ? ['allow_once'] : ['allow_always', 'allow_once']
          const option = wanted.map((kind) => request.options.find((entry) => entry.kind === kind)).find(Boolean)
          if (option) resolve({ outcome: { outcome: 'selected', optionId: option.optionId } })
          else cancel()
        })
      }
    })
  }

  async send(text: string, attachments: OutgoingAttachment[], mentions: OutgoingMention[], skills: string[] = []): Promise<void> {
    if (this.turn.open) throw new Error('Antigravity already has an active turn.')
    if (this.refreshSkills || !this.client) {
      await this.closeClient()
      await this.start(); this.refreshSkills = false
    }
    // Native document fallback reads paths with file tools. Copy only this turn's
    // attachments into its allowed home, never expose another user's uploads.
    const nativeAttachments: OutgoingAttachment[] = []
    if (attachments.length) await mkdir(join(this.home, 'attachments'), { recursive: true, mode: 0o700 })
    for (const attachment of attachments) {
      const dest = join(this.home, 'attachments', basename(attachment.path))
      await copyFile(attachment.path, dest)
      nativeAttachments.push({ ...attachment, path: dest })
    }
    const { promptText } = describeOutgoingMessage(text, nativeAttachments, this.ctx.sessionReferenceContext?.(text, this.config))
    const command = parseSlashCommand(text)
    const prompt: AcpContent[] = [{ type: 'text', text: command && this.commands.has(command.name) ? text : promptText }]
    if (!command || !this.commands.has(command.name)) {
      for (const name of skills) {
        const skill = this.skills.get(name)
        if (skill) prompt.push({ type: 'resource', resource: { uri: pathToFileURL(skill.path).href, mimeType: 'text/markdown', text: readFileSync(skill.path, 'utf8') } })
      }
      for (const mention of mentions) prompt.push({ type: 'resource_link', name: mention.relativePath, uri: pathToFileURL(mention.path).href })
      for (const attachment of nativeAttachments) {
        if (attachment.inlineImage) prompt.push({ type: 'image', mimeType: attachment.mimeType, data: readFileSync(attachment.path).toString('base64') })
        else if (attachment.mimeType.startsWith('audio/')) prompt.push({ type: 'audio', mimeType: attachment.mimeType, data: readFileSync(attachment.path).toString('base64') })
        else prompt.push({ type: 'resource_link', name: attachment.filename, uri: pathToFileURL(attachment.path).href, mimeType: attachment.mimeType })
      }
    }
    // The manager journaled the message before starting this runner.
    const token = this.turn.begin()
    const client = this.client!
    void client.request('session/prompt', { sessionId: this.sessionId, prompt }, null).then(
      async (result) => {
        if (this.client !== client) return
        if (command?.name === 'logout') {
          await this.ctx.accountSignedOut?.()
          this.notice('antigravity_account_signed_out', 'The Google account is signed out. Choose a connected account to continue.', null)
          await this.closeClient()
          await this.persistArtifacts()
        }
        this.endTurn(fields(result), result, token)
      },
      (error: unknown) => {
        if (this.client !== client) return
        this.ctx.emit({ type: 'error', code: 'turn_failed', message: error instanceof Error ? error.message : String(error), recoverable: true })
        this.endTurn({ stopReason: 'failed' }, null, token)
      },
    ).catch((error: unknown) => {
      this.ctx.emit({ type: 'error', code: 'account_logout_failed', message: error instanceof Error ? error.message : String(error), recoverable: true })
      this.endTurn({ stopReason: 'failed' }, null, token)
    })
  }
  private endTurn(response: Record<string, unknown>, raw: unknown, token?: number): void {
    const usage = fields(response.usage)
    // Before the turn closes, so benchmarks bounded at settlement include them.
    const spawned = new Map<string, number>()
    if (this.subAgents && this.sessionId && !this.replaying) {
      let used: ReturnType<AntigravitySubAgentUsage['settle']> = []
      try { used = this.subAgents.settle(this.sessionId) } catch { /* a transcript read must not keep the turn open */ }
      for (const { id, tokens } of used) {
        this.ctx.emit({ type: 'usage.consumed', model: null, costUsd: 0, ...tokens }, { antigravitySubAgent: id })
        const spawn = this.lanes.get(id)
        if (spawn) spawned.set(spawn, (spawned.get(spawn) ?? 0) + tokens.inputTokens + tokens.outputTokens + tokens.cacheReadTokens + tokens.cacheCreationTokens)
      }
    }
    // The parent waits for its sub-agents' reports before ending its turn: their work is over.
    for (const [id, spawn] of this.spawns) {
      const durationMs = Date.now() - spawn.startedAt
      const totalTokens = spawned.get(id)
      if (totalTokens) this.ctx.emit({ type: 'task.progress', taskId: id, activity: '', lastTool: null, toolUses: spawn.toolUses, totalTokens, durationMs, summary: null, workflow: null })
      this.ctx.emit({ type: 'task.completed', taskId: id, status: response.stopReason === 'cancelled' ? 'stopped' : 'completed', summary: '', durationMs, ambient: false })
    }
    this.spawns.clear()
    this.turn.end({
      stopReason: response.stopReason === 'end_turn' ? 'completed' : response.stopReason === 'cancelled' ? 'interrupted' : String(response.stopReason ?? 'completed'),
      usage: { costUsd: 0, ...antigravityTurnTokens(usage) },
      raw,
      close: () => {
        this.closeText()
        for (const [id, tool] of this.tools) {
          if (tool.settle) { clearTimeout(tool.settle); tool.settle = null }
          if ((this.client && this.background.has(id)) || (response.stopReason === 'end_turn' && !this.replaying && tool.update.kind === 'execute' && tool.update.status === 'in_progress')) {
            this.background.set(id, String(tool.update.title ?? id))
            continue
          }
          // A clean end means the read happened; only its closing notification is missing.
          const mirrored = response.stopReason === 'end_turn' && describeAntigravityTool(tool.update).name === 'Read' ? mirrorRead(describeAntigravityTool(tool.update).input) : null
          this.ctx.emit({ type: 'tool.completed', toolCallId: id, output: mirrored ?? 'Tool execution interrupted', isError: mirrored === null, durationMs: this.durations.stop(id) })
          this.tools.delete(id)
          this.background.delete(id)
        }
        this.closed.clear()
        this.publishBackground()
      },
    }, token)
  }
  async interrupt(): Promise<void> {
    if (!this.turn.open) { this.turn.settleWithoutTurn(); return }
    this.interactions.expireAll()
    this.client?.notify('session/cancel', { sessionId: this.sessionId })
    this.turn.armWatchdog(15_000, (token) => {
      const client = this.client; this.client = null; client?.close()
      this.endTurn({ stopReason: 'cancelled' }, null, token)
    })
  }
  async applyConfig(config: AgentConfig): Promise<boolean> {
    if (config.agent !== 'antigravity' || !this.client || this.turn.open) return false
    if (config.account !== this.config.account || config.skillLibrary !== this.config.skillLibrary || JSON.stringify(config.additionalDirectories) !== JSON.stringify(this.config.additionalDirectories) || JSON.stringify(this.ctx.resolveMcpServers(config).servers) !== this.launchedMcp) return false
    await this.applyOptions(config)
    this.config = config
    this.syncOptions(fields(this.options))
    return true
  }
  async reloadSkillLibrary(): Promise<void> { this.refreshSkills = true }
  async reconnectMcpServer(): Promise<boolean> { return false }
  async suggestedTitle(): Promise<string | null> { return this.suggested }
  resolvePermission(id: string, decision: PermissionDecision): boolean { return this.interactions.resolvePermission(id, decision) }
  answerQuestion(id: string, answer: QuestionAnswer): boolean { return this.interactions.resolveQuestion(id, answer) }
  resolveElicitation(id: string, answer: ElicitationAnswer): boolean { return this.interactions.resolveElicitation(id, answer) }
  reviewPlan(id: string, review: PlanReview): boolean { return this.interactions.resolvePlanReview(id, review) }
  async steer(): Promise<boolean> { return false }
  async compact(): Promise<boolean> { return false }
  async stopBackgroundTask(): Promise<boolean> { return false }
  private async closeClient(): Promise<void> {
    const client = this.client
    this.client = null
    try { await client?.closeAndWait() }
    catch (error) {
      this.client = client
      throw error
    }
  }

  async stop(): Promise<void> {
    this.turn.dispose()
    for (const tool of this.tools.values()) if (tool.settle) { clearTimeout(tool.settle); tool.settle = null }
    this.interactions.expireAll()
    await this.closeClient()
    await this.persistArtifacts()
    if (this.claimedSkills) { this.claimedSkills = false; releaseSystemSkills(this.ctx.cwd) }
  }
  private async persistArtifacts(): Promise<void> {
    const root = this.ctx.processEnv?.SILLAGE_ANTIGRAVITY_SESSION_ROOT
    if (root && this.home && this.sessionId) await persistAntigravityArtifacts(this.home, root, this.sessionId)
  }
  private notice(code: string, message: string, details: unknown, level: 'info' | 'warning' = 'info'): void {
    if (this.noticed.has(code)) return
    this.noticed.add(code)
    this.ctx.emit({ type: 'agent.notice', code, message, level, details }, details)
  }
}
