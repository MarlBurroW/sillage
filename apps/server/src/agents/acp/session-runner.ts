import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import type { ContentBlock as AcpContent, PermissionOption as AcpPermissionOption, RequestPermissionResponse } from '@agentclientprotocol/sdk'
import type { AgentConfig, ContentBlock, PermissionOption, SillageEvent, SlashCommandDto } from '@sillage/protocol'
import { PendingInteractions } from '../interactions.js'
import { journalDeath } from '../session-close.js'
import { TurnLifecycle } from '../turn-lifecycle.js'
import type { ElicitationAnswer, OutgoingAttachment, OutgoingMention, PermissionDecision, PlanReview, QuestionAnswer, RunnerContext } from '../types.js'
import type { AcpClient } from './client.js'
import { toSlashCommands } from './commands.js'
import { fields } from './content.js'
import { TextLanes } from './text-lanes.js'

type Fields = Record<string, unknown>

/** Grace before an interrupted turn is closed without the CLI's confirmation. */
export const ACP_CANCEL_GRACE_MS = 15_000

/**
 * The journal's word for how an ACP prompt ended. ACP's `end_turn` and `cancelled` are journaled as
 * `completed` and `interrupted`, the words these runners have always written; any other word stays
 * the CLI's own (`max_tokens`, `refusal`, Grok's `hook_blocked`). How the turn ended is then read
 * from that word by `stopReasonOutcome` (`TurnLifecycle.end`), which knows ACP's words as well as
 * these: no second table here, and the normalization never changes the outcome.
 */
export function acpStopReason(stopReason: unknown): string {
  if (stopReason === 'end_turn') return 'completed'
  if (stopReason === 'cancelled') return 'interrupted'
  return String(stopReason ?? 'completed')
}

/**
 * What the ACP runners (Grok, Antigravity, Copilot) share: one `AcpClient` process per
 * conversation, a turn per `session/prompt`, interactions answered through `PendingInteractions`.
 * Each runner was written by copying the previous one, and the copies drifted (permission option
 * choice, interrupt guards, notices); what does not depend on the CLI lives here once.
 */
export abstract class AcpSessionRunner<C extends AgentConfig> {
  // Every ACP client waits for native history to close. Keep its slot until exit is confirmed.
  readonly requiresConfirmedExit = true
  readonly conversationId: string
  protected config: C
  protected client: AcpClient | null = null
  protected sessionId: string | null
  protected readonly interactions: PendingInteractions
  protected readonly turn: TurnLifecycle
  /** Streamed reply and reasoning, per thread. */
  protected readonly text = new TextLanes((event) => this.ctx.emit(event))
  /** Title the CLI proposed (`session_info_update`). */
  protected suggested: string | null = null
  /** The slash commands the CLI announced: a message naming one goes to the CLI as typed. */
  protected commandNames = new Set<string>()
  /**
   * Whether the CLI announces an unchanged command list again: then only a change is journaled.
   * Copilot repeats it at startup and Grok at every model step. Antigravity sends it once per session
   * it opens (1.4.3 sources: `_schedule_available_commands` in `new_session` and in the shared
   * resume/load path), so it journals each one, one per process.
   */
  protected readonly repeatsCommands: boolean = false
  /** How notices name the CLI. */
  protected abstract readonly label: string
  private listedCommands = ''
  private readonly noticed = new Set<string>()

  constructor(protected readonly ctx: RunnerContext) {
    this.conversationId = ctx.conversationId
    this.config = ctx.config as C
    this.sessionId = ctx.resumeSessionId
    this.interactions = new PendingInteractions(ctx, () => this.turn.open)
    this.turn = new TurnLifecycle(ctx, this.interactions)
  }

  get appliedConfig(): AgentConfig { return this.config }

  /** Set by `stop`: the pool has let go of this runner and will not ask it for anything again. */
  protected stopped = false

  abstract start(): Promise<void>

  /**
   * Replaces the CLI process before a prompt (skills reloaded, process gone). A `stop` that came
   * while the old process closed, or while a compaction the prompt waited for ended with it, must
   * not be followed by a new process that nothing would ever stop. The session's hand-over
   * deadline stops a runner waiting exactly there (card:250).
   */
  protected async restartClient(): Promise<void> {
    await this.closeClient()
    if (this.stopped) throw new Error('The session was stopped before its CLI could take the message.')
    await this.start()
  }

  /** The CLI process died on its own: nothing it was asked can be answered any more. */
  protected processDied(message: string): void {
    this.client = null
    this.turn.abandon()
    this.interactions.expireAll()
    this.ctx.setStatus('error')
    journalDeath(this.ctx, { type: 'error', code: 'runner_failed', message, recoverable: true })
  }

  /** Waits for the process to exit; on failure the client stays, so a retry can close it again. */
  protected async closeClient(): Promise<void> {
    const client = this.client
    this.client = null
    try { await client?.closeAndWait() }
    catch (error) {
      this.client = client
      throw error
    }
  }

  protected notice(code: string, message: string, level: 'info' | 'warning', details?: unknown, id?: string): void {
    this.ctx.emit({ type: 'agent.notice', ...(id ? { id } : {}), code, message, level, details }, details)
  }

  /** Once per runner: what a CLI repeats (unknown updates, a missing capability) is said once. */
  protected noticeOnce(code: string, message: string, details: unknown, level: 'info' | 'warning' = 'info', id?: string): void {
    if (this.noticed.has(code)) return
    this.noticed.add(code)
    this.notice(code, message, level, details, id)
  }

  /**
   * `session/cancel`, then a watchdog in case the CLI never answers the prompt. Prompts still
   * waiting are expired first: the CLI drops them on cancellation.
   */
  protected cancelTurn(onExpire: (token: number) => void, graceMs = ACP_CANCEL_GRACE_MS): void {
    if (!this.turn.open) { this.turn.settleWithoutTurn(); return }
    this.interactions.expireAll()
    if (this.sessionId) this.client?.notify('session/cancel', { sessionId: this.sessionId })
    this.turn.armWatchdog(graceMs, onExpire)
  }

  /**
   * One standard ACP `session/update`, handed to the hook of its kind. The three runners each had
   * this switch, copied and then drifted; what they do alike is done here, and a hook is where a
   * CLI differs. `thread` is the spawning call of the sub-agent whose session sent the update (Grok
   * gives sub-agents sessions of their own), null for the conversation's session.
   */
  protected onSessionUpdate(update: Fields, raw: unknown, thread: string | null = null): void {
    const kind = update.sessionUpdate
    switch (kind) {
      case 'agent_message_chunk':
      case 'agent_thought_chunk': {
        const content = fields(update.content)
        if (content.type === 'text') this.onTextChunk(kind === 'agent_message_chunk' ? 'text' : 'thinking', String(content.text ?? ''), update, thread)
        else this.onRichChunk(content, update, thread)
        return
      }
      case 'tool_call':
      case 'tool_call_update':
        this.onToolFrame(update, raw, thread)
        return
      case 'plan':
        this.onPlan(planItems(update.entries))
        return
      case 'available_commands_update':
        this.onCommands(this.slashCommands(update.availableCommands))
        return
      case 'usage_update':
        this.onContextWindow(update.used, update.size, raw)
        return
      case 'session_info_update':
        // An empty title proposes nothing: the session manager skips one anyway.
        if (typeof update.title === 'string' && update.title) this.suggested = update.title
        return
      case 'config_option_update':
        this.onConfigOptionUpdate(update)
        return
      case 'current_mode_update':
        this.onCurrentModeUpdate(update)
        return
      case 'user_message_chunk':
        this.onUserMessageChunk(update, raw)
        return
      default:
        this.onUnknownUpdate(String(kind), update, raw)
    }
  }

  /** A streamed piece of the reply or of the reasoning. */
  protected onTextChunk(kind: 'text' | 'thinking', text: string, _update: Fields, thread: string | null): void {
    this.text.append(kind, text, thread)
  }

  /** A chunk other than text (an image, a resource). */
  protected onRichChunk(content: Fields, _update: Fields, thread: string | null): void {
    this.richContent(content, thread)
  }

  /** A `tool_call` or `tool_call_update` frame: what a call is and does is the CLI's own. */
  protected abstract onToolFrame(update: Fields, raw: unknown, thread: string | null): void

  protected onPlan(items: Extract<SillageEvent, { type: 'plan.updated' }>['items']): void {
    this.ctx.emit({ type: 'plan.updated', items })
  }

  /** The CLI's command list as the journal's; Copilot leaves out the commands it does not track. */
  protected slashCommands(available: unknown): SlashCommandDto[] {
    return toSlashCommands(available)
  }

  /** `usage_update`: the context window. */
  protected onContextWindow(used: unknown, size: unknown, raw: unknown): void {
    const context = contextUsage(used, size)
    if (context) this.ctx.emit(context, raw)
  }

  protected abstract onConfigOptionUpdate(update: Fields): void
  protected abstract onCurrentModeUpdate(update: Fields): void

  /** The echo of a prompt: Sillage journaled the message when it sent it. Replayed history is the exception. */
  protected onUserMessageChunk(_update: Fields, _raw: unknown): void {}

  /** An update this runner does not know: said once, so a new CLI version shows what it adds. */
  protected onUnknownUpdate(kind: string, _update: Fields, raw: unknown): void {
    this.noticeOnce(kind, `${this.label}: ${kind}`, raw)
  }

  /** A non-text block of the reply as a message of its own, ending the text streamed on its thread. */
  protected richContent(content: Fields, thread: string | null): void {
    this.text.close(thread)
    const block = richContentBlock(content)
    if (block) this.ctx.emit({ type: 'message.completed', messageId: randomUUID(), role: 'assistant', blocks: [block], parentToolCallId: thread })
  }

  private onCommands(commands: SlashCommandDto[]): void {
    const listed = JSON.stringify(commands)
    if (this.repeatsCommands && listed === this.listedCommands) return
    this.listedCommands = listed
    this.commandNames = new Set(commands.map((command) => command.name))
    this.ctx.emit({ type: 'commands.updated', commands })
  }

  resolvePermission(id: string, decision: PermissionDecision): boolean { return this.interactions.resolvePermission(id, decision) }
  answerQuestion(id: string, answer: QuestionAnswer): boolean { return this.interactions.resolveQuestion(id, answer) }
  resolveElicitation(id: string, answer: ElicitationAnswer): boolean { return this.interactions.resolveElicitation(id, answer) }
  reviewPlan(id: string, review: PlanReview): boolean { return this.interactions.resolvePlanReview(id, review) }
  async suggestedTitle(): Promise<string | null> { return this.suggested }
  /** MCP servers are launch-time settings in every ACP CLI so far. */
  async reconnectMcpServer(_name?: string): Promise<boolean> { return false }
  async stopBackgroundTask(_taskId?: string): Promise<boolean> { return false }
  async steer(_text?: string, _attachments?: OutgoingAttachment[], _mentions?: OutgoingMention[], _skills?: string[]): Promise<boolean> { return false }
  async compact(): Promise<boolean> { return false }
}

/** The CLI's own permission options, offered as they are rather than Sillage's defaults. */
export function permissionSuggestions(options: AcpPermissionOption[]): PermissionOption[] {
  return options.map((option) => ({
    id: option.optionId,
    label: option.name,
    scope: option.kind.endsWith('always') ? 'session' as const : 'once' as const,
    behavior: option.kind.startsWith('allow') ? 'allow' as const : 'deny' as const,
  }))
}

/**
 * The option matching the user's decision, by kind. "Allow once" never falls back to an
 * `allow_always` option: granting more than was asked is worse than asking again.
 */
export function permissionAnswer(options: AcpPermissionOption[], decision: PermissionDecision | null): RequestPermissionResponse {
  if (!decision) return { outcome: { outcome: 'cancelled' } }
  const wanted = decision.decision === 'denied' ? ['reject_once', 'reject_always'] : decision.scope === 'once' ? ['allow_once'] : ['allow_always', 'allow_once']
  const option = wanted.map((kind) => options.find((entry) => entry.kind === kind)).find(Boolean)
  return option ? { outcome: { outcome: 'selected', optionId: option.optionId } } : { outcome: { outcome: 'cancelled' } }
}

/** A non-text chunk of the reply as a journal block; null for what the journal cannot show. */
export function richContentBlock(content: Record<string, unknown>): ContentBlock | null {
  if (content.type === 'image' && typeof content.data === 'string' && typeof content.mimeType === 'string') return { type: 'image', mimeType: content.mimeType, url: `data:${content.mimeType};base64,${content.data}` }
  if (content.type === 'resource' && typeof fields(content.resource).text === 'string') return { type: 'text', text: String(fields(content.resource).text) }
  if (content.type === 'resource_link') return { type: 'text', text: `${String(content.name ?? '')}: ${String(content.uri ?? '')}` }
  return null
}

/** ACP `plan` entries as the journal's plan items. */
export function planItems(entries: unknown): Extract<SillageEvent, { type: 'plan.updated' }>['items'] {
  return (Array.isArray(entries) ? entries : []).map((entry) => ({ text: String(fields(entry).content), status: fields(entry).status as 'pending' | 'in_progress' | 'completed' }))
}

/** ACP `usage_update`: the context window only, tokens are counted at turn end. */
export function contextUsage(used: unknown, size: unknown): Extract<SillageEvent, { type: 'usage.updated' }> | null {
  const usedTokens = Number(used), maxTokens = Number(size)
  if (!Number.isFinite(usedTokens) || !(maxTokens > 0)) return null
  return { type: 'usage.updated', costUsd: 0, inputTokens: 0, outputTokens: 0, context: { usedTokens, maxTokens, ratio: Math.min(1, usedTokens / maxTokens) }, rateLimit: null }
}

/**
 * Prompt blocks after the text: chosen skills inlined, mentions and attachments as `file://`
 * links. Images go inline; `audio` inlines audio too, for CLIs that accept it. `links: false`
 * leaves other attachments to the paths the prompt text already names.
 */
export function promptAttachments(input: {
  skills?: string[]
  mentions: OutgoingMention[]
  attachments: OutgoingAttachment[]
  audio?: boolean
  links?: boolean
}): AcpContent[] {
  const blocks: AcpContent[] = []
  for (const path of input.skills ?? []) blocks.push({ type: 'resource', resource: { uri: pathToFileURL(path).href, mimeType: 'text/markdown', text: readFileSync(path, 'utf8') } })
  for (const mention of input.mentions) blocks.push({ type: 'resource_link', name: mention.relativePath, uri: pathToFileURL(mention.path).href })
  for (const attachment of input.attachments) {
    if (attachment.inlineImage) {
      try { blocks.push({ type: 'image', mimeType: attachment.mimeType, data: readFileSync(attachment.path).toString('base64') }) }
      catch { blocks.push({ type: 'text', text: `Attached image: ${attachment.path}` }) }
    } else if (input.audio && attachment.mimeType.startsWith('audio/')) blocks.push({ type: 'audio', mimeType: attachment.mimeType, data: readFileSync(attachment.path).toString('base64') })
    else if (input.links !== false) blocks.push({ type: 'resource_link', name: attachment.filename, uri: pathToFileURL(attachment.path).href, mimeType: attachment.mimeType })
  }
  return blocks
}
