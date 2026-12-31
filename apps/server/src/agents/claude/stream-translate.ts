import type {
  FastModeDisabledReason,
  FastModeState,
  PermissionMode,
  SDKMessage,
  SDKPermissionDenial,
  SDKSystemMessage,
  SlashCommand,
} from '@anthropic-ai/claude-agent-sdk'
import type { AdvisorOutcome, ClaudeConfig, ContentBlock, TurnOutcome } from '@sillage/protocol'
import { claudeTurnCost, claudeTurnTokens } from '../../consumption/turn-usage.js'
import { detach } from '../../detach.js'
import { toWorkspacePath } from '../paths.js'
import { ToolDurations } from '../tool-durations.js'
import { TurnLifecycle } from '../turn-lifecycle.js'
import type { RunnerContext } from '../types.js'
import { advisorIterations } from './advisor.js'
import { editedPath, fileExists } from './file-edits.js'
import type { LiveShellOutput } from './live-output.js'
import { sandboxFailureReason } from './sandbox-support.js'
import { describeFastMode, describePluginErrors, translateSignal } from './signals.js'
import { assistantPart, compactTrigger, toolResult } from './translate.js'
import { parseWorkflowProgress } from './workflow-progress.js'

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

/** `terminal_reason` values of a turn cut short by an interrupt. */
export function isAbortReason(reason: string | undefined): boolean {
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

/**
 * What the translator needs from its runner: the journal, the live configuration, and the requests
 * only a running session can make. The runner answers for the CLI process; the translator only
 * reads what it says.
 */
export interface ClaudeStreamHost {
  /** Workspace of the session: edited paths are journaled relative to it. */
  readonly cwd: string
  emit: RunnerContext['emit']
  setStatus: RunnerContext['setStatus']
  /** The session's open prompts: a turn opening while one still waits shows the conversation awaiting input. */
  readonly interactions: { readonly hasBlocking: boolean; expireAll(): void }
  /** Settings in force now, which move on with live changes: the model asked for, Fast. */
  config(): ClaudeConfig
  /** Whether the session runs on the host CLI's own sign-in, which decides how a refused sign-in is fixed. */
  hostLogin(): boolean
  /** Time allowed for the CLI to close a turn suspected of getting no `result`; see `armTurnWatchdog`. */
  turnCloseGraceMs(): number
  /** Foreground commands whose output is read while they run; see live-output.ts. */
  readonly liveOutput: Pick<LiveShellOutput, 'follow' | 'forgetTask' | 'forgetCall'>
  /** Each `init`, before `session.started`; `first` is the process's first, which starts what only start-up needs. */
  sessionInit(init: SDKSystemMessage, first: boolean): void
  /** The CLI changed permission mode by itself, as when the agent enters plan mode. */
  permissionModeChanged(mode: PermissionMode): void
  publishCommands(commands: SlashCommand[]): void
  /** Explains an empty failure by the damaged config stderr named; true when it did. */
  reportConfigDamage(raw?: unknown): boolean
  /** Context occupancy, which `result` omits: the CLI must be asked for it. */
  publishContextUsage(): Promise<void>
}

/**
 * The Claude Code stream as journal events: one SDK message in, the events it means out, with the
 * state the stream carries from one message to the next (the open turn, calls in flight, streamed
 * message ids, sub-agent threads, advisor answers awaiting their usage).
 *
 * Kept apart from `ClaudeRunner` so tests feed it messages directly rather than reaching a private
 * method by cast, and so the rules that open and close a turn sit beside the messages that do it.
 */
export class ClaudeStreamTranslator {
  private readonly durations = new ToolDurations()
  /**
   * Pending writes per call: target path and pre-call existence. Tool results contain neither, so
   * retain them.
   */
  private readonly pendingEdits = new Map<string, { path: string; existed: boolean }>()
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
  /** Session/model from last journaled `session.started`, preventing per-turn repetition. */
  private initSignature: string | null = null
  /** Last init `plugin_errors`, reported only on change. */
  private pluginErrorsSignature = '[]'
  /**
   * The CLI swapped the session model after a refusal: init then names the fallback, which says
   * nothing about where the configured alias resolves. Cleared when the user picks a model again.
   */
  private swapped = false
  /** Latest CLI Fast state, journaling changes only. */
  private fastMode: { state: FastModeState; reason: FastModeDisabledReason | null } | null = null
  /**
   * From the turn's opening until its `result`, or the watchdog standing in for one. Prompts outlive
   * the turn: a background sub-agent still asks after the main `result`, and the CLI withdraws a
   * main-thread prompt itself when it stops waiting for it (`ClaudeRunner.expireOnAbort`).
   */
  private readonly turns: TurnLifecycle
  /** The turn Sillage asked the CLI to interrupt, for CLIs whose `result` does not say so. */
  private interruptedTurn: number | null = null
  /** `error` of the turn's last assistant message, which names an authentication failure; cleared at `result`. */
  private assistantError: string | null = null
  /** Last `total_cost_usd` the CLI process reported. */
  private processCostUsd = 0
  /** An `init` was read: the first of the process starts what only start-up needs. */
  private initialized = false

  constructor(private readonly host: ClaudeStreamHost) {
    this.turns = new TurnLifecycle(host, host.interactions, { promptsOutliveTurn: true })
  }

  /** A turn is open: from the first work message, or the message Sillage sent, until its `result`. */
  get turnOpen(): boolean {
    return this.turns.open
  }

  /** Sillage asked the CLI to interrupt the open turn, which has not closed yet. */
  get interruptRequested(): boolean {
    return this.interruptedTurn !== null && this.interruptedTurn === this.turns.token
  }

  /**
   * Sillage is about to ask the CLI to stop: marks the open turn as interrupted, for CLIs whose
   * `result` does not say so. Before the request, since the closing `result` can arrive before the
   * CLI answers it. Returns that turn, null when none is open, for `interruptAnswered`.
   */
  requestInterrupt(): number | null {
    this.interruptedTurn = this.turns.token
    return this.interruptedTurn
  }

  /**
   * The CLI answered the interrupt request for `turn`. The interrupted turn stays open: the answer
   * comes before its `result`, and idle would flush the queue, so a queued message reached the CLI
   * while that turn still finished and its `result` then closed the new one. Codex waits for its
   * `turn/completed` for the same reason. The `result` closes it, or the watchdog when none comes
   * (no real turn behind the open one, a CLI ignoring the request).
   *
   * Bound to `turn`: when its `result` came first and a queued message has opened the next turn, the
   * watchdog stays off. Armed on that turn, it closed it as interrupted after 15 s of a long command
   * running without a word on the main thread.
   */
  interruptAnswered(turn: number | null): void {
    if (turn === null) {
      // Nothing was running: no `result` will come. A turn the CLI opened meanwhile is its own,
      // and its `result` closes it.
      if (!this.turns.open) this.turns.settleWithoutTurn()
      return
    }
    if (this.turns.token === turn) this.armTurnWatchdog('interrupted')
  }

  /** The user picked a model again: `session.started` may name the alias it came from once more. */
  modelChosen(): void {
    if (!this.swapped) return
    this.swapped = false
    // The thread already names the fallback: the next init is journaled whatever it names, so that
    // going back to the configured model within the same turn shows too.
    this.initSignature = null
    this.host.emit({ type: 'model.fallback', fallback: null })
  }

  /** A fallback answers in place of the configured model, until a model is set again. */
  get modelSwapped(): boolean {
    return this.swapped
  }

  /** The stream ended: no `result` will close the open turn, and no watchdog must fire for it. */
  streamEnded(): void {
    this.turns.abandon()
    this.interruptedTurn = null
  }

  /** The runner is stopping: no watchdog may fire on its context afterwards. */
  dispose(): void {
    this.turns.dispose()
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
   *
   * `announced`: the user's message opened it, and `MessageDelivery.announce` already journaled its
   * `turn.started`; see `TurnLifecycle.begin`.
   */
  openTurn(options: { announced?: boolean } = {}): void {
    this.turns.begin(options)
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
   * has same interruption fallback for same reason. Bound to the turn open now, which is the only
   * one it may close.
   */
  private armTurnWatchdog(stopReason: 'local_command' | 'interrupted'): void {
    this.turns.armWatchdog(this.host.turnCloseGraceMs(), (token) => {
      this.interruptedTurn = null
      // A slash command the CLI answered itself did what was asked. The usage is spelled out, in
      // the key order this end was always journaled with, rather than left to the lifecycle's
      // default: journals written before and after card 329 stay byte for byte alike.
      this.turns.end({
        stopReason,
        outcome: stopReason === 'interrupted' ? 'interrupted' : 'completed',
        usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 },
      }, token)
    })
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

  translate(message: SDKMessage): void {
    // A sub-agent speaking says nothing about the main turn: a background agent keeps streaming
    // after the main `result`, and once interrupted a sub-agent can still flush. Opening a turn for
    // it left one that no `result` would close; disarming the watchdog for it kept an interrupted
    // turn open as long as the sub-agent talked.
    const subAgent = this.threadOf(message) !== null
    if (!subAgent) {
      this.turns.clearWatchdog()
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
          this.host.emit({ type: 'thinking.progress', estimatedTokens: estimated })
          return
        }
        if (message.subtype === 'compact_boundary') {
          const meta = message.compact_metadata
          this.host.emit(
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
          if (message.permissionMode) this.host.permissionModeChanged(message.permissionMode)
          // CLI announces compaction whether requested through Sillage or automatic threshold.
          if (message.status === 'compacting') {
            this.host.emit({ type: 'context.compaction_started' }, message)
          }
          // Failure produces no compaction boundary: without forwarding, context stays full
          // silently.
          if (message.compact_result === 'failed') {
            this.host.emit(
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
          this.host.emit(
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
            this.host.liveOutput.follow(message.task_id, message.tool_use_id)
          }
          this.host.emit(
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
          this.host.emit(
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
          this.host.liveOutput.forgetTask(message.task_id)
          this.host.emit(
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
          this.host.publishCommands(message.commands)
          return
        }
        if (message.subtype === 'init') {
          const first = !this.initialized
          this.initialized = true
          this.host.sessionInit(message, first)
          // CLI emits init every turn, not just launch: database counted equal `session.started`
          // and turns. Only first is startup; later journaled only on session/model changes,
          // revealing typed `/model`, fallback, `/clear` opening another session.
          const signature = `${message.session_id}\n${message.model}`
          if (signature !== this.initSignature) {
            this.initSignature = signature
            this.host.emit(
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
                requestedModel: this.swapped ? null : this.host.config().model || 'default',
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
            if (notice) this.host.emit(notice, message)
          }
          return
        }
        // A session-wide swap persists until the model is set again; 'local' (a subagent, a side
        // question) leaves the session model alone. Older CLIs omit the scope: session.
        if (message.subtype === 'model_refusal_fallback' && message.scope !== 'local') {
          this.swapped = true
          this.host.emit({
            type: 'model.fallback',
            fallback: { from: message.original_model, to: message.fallback_model, category: message.api_refusal_category ?? null, until: 'session' },
          })
        }
        // A command moved to the background or ended has returned from its call: its card is final.
        if (message.subtype === 'task_updated' && (message.patch.is_backgrounded === true || message.patch.end_time !== undefined)) {
          this.host.liveOutput.forgetTask(message.task_id)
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
          this.host.emit({ type: 'message.delta', messageId, text: delta.text, parentToolCallId })
        } else if (delta.type === 'thinking_delta') {
          this.host.emit({ type: 'thinking.delta', messageId, text: delta.thinking, parentToolCallId })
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
            this.host.emit({ type: 'tool.started', toolCallId: part.toolCallId, name: part.name, input: part.input, parentToolCallId }, block)
          }
        }

        if (blocks.length > 0) {
          this.host.emit(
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
          this.host.emit({ type: 'prompt.injected', text: content }, message)
          this.armTurnWatchdog('local_command')
          return
        }

        for (const block of content) {
          const result = toolResult(block as unknown as Record<string, unknown>)
          if (!result) continue

          // Before the result, so a read still in flight cannot append to the final output.
          this.host.liveOutput.forgetCall(result.toolCallId)
          this.host.emit({ type: 'tool.completed', ...result, durationMs: this.durations.stop(result.toolCallId) }, block)

          const edit = this.pendingEdits.get(result.toolCallId)
          this.pendingEdits.delete(result.toolCallId)
          // Failed calls wrote nothing: journaling edits would show nonexistent disk changes.
          if (edit && !result.isError) {
            this.host.emit({
              type: 'file.edited',
              toolCallId: result.toolCallId,
              path: toWorkspacePath(this.host.cwd, edit.path),
              action: edit.existed ? 'modified' : 'created',
            })
          }
        }
        return
      }

      case 'result': {
        // A `result` closes a turn, and one the stream never opened is opened here first: a
        // start-up failure before any work message, a `result` coming after the watchdog gave up
        // on its turn. The journal stays bracketed, and the turn's usage still counts.
        this.turns.begin()
        // An interrupt closes the turn as an execution error whose only cause is an internal
        // `[ede_diagnostic] …` line (2.1.332): shown as a red error after a plain Stop, and counted
        // in error filters. `terminal_reason` names the abort; Sillage's own request covers CLIs
        // that do not send it.
        const interrupted = message.subtype === 'error_during_execution'
          && (isAbortReason(message.terminal_reason) || this.interruptRequested)
        this.interruptedTurn = null
        const assistantError = this.assistantError
        this.assistantError = null
        const authFailure = (text: string, startupFailureReason?: string) =>
          authFailureCode(assistantError, text, this.host.hostLogin(), startupFailureReason)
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
          this.host.emit(
            {
              type: 'error',
              code: 'sandbox_required_unavailable',
              message: sandboxFailureReason(message.errors) ?? message.errors.join('\n'),
              recoverable: true,
            },
            message,
          )
        } else if (message.subtype !== 'success' && !message.errors.join('').trim() && this.host.reportConfigDamage(message)) {
          // Said in a notice with the files named: the result itself has nothing to show.
        } else if (message.subtype !== 'success') {
          const text = message.errors.join('\n')
          this.host.emit(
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
          this.host.emit(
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
          this.host.emit(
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
        this.turns.end({
          stopReason: interrupted ? 'interrupted' : message.subtype,
          outcome,
          // Sub-agents and advisor included, like the cost. Cache fields too: CLI context mostly
          // uses cache, and totals without them do not reflect usage.
          usage: { costUsd: turnCost, ...claudeTurnTokens(message) },
          raw: message,
        })
        // Each `result` carries Fast state including rate-limit cooldown, revealing mid-turn
        // changes.
        this.publishFastMode(message.fast_mode_state, message.fast_mode_disabled_reason)
        // Context requires CLI query; `result` omits it. Query afterward to avoid delaying turn
        // completion.
        detach(this.host.publishContextUsage(), 'context usage publication')
        return
      }

      case 'rate_limit_event': {
        const info = message.rate_limit_info
        this.host.emit(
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

  /**
   * Completes the advisor calls of a finished API message, giving each the usage of its run.
   * `messageId` null settles every call still waiting, without usage when none was reported.
   */
  private settleAdvice(messageId: string | null, runs: Pick<AdvisorOutcome, 'model' | 'usage'>[]): void {
    const settled = this.pendingAdvice.filter((advice) => messageId === null || advice.messageId === messageId)
    if (settled.length === 0) return
    this.pendingAdvice = this.pendingAdvice.filter((advice) => !settled.includes(advice))
    settled.forEach((advice, index) => {
      this.host.emit({
        type: 'tool.completed',
        toolCallId: advice.toolCallId,
        output: { ...advice.outcome, ...runs[index] },
        isError: advice.outcome.status === 'unavailable',
        durationMs: advice.durationMs,
      })
    })
  }

  /** Forward CLI signals (see `signals.ts`); ignore nonsignals. */
  private emitSignal(message: SDKMessage): void {
    const event = translateSignal(message)
    if (event) this.host.emit(event, message)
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
    const event = describeFastMode(state, current.reason, this.host.config().fastMode, previous)
    if (event) this.host.emit(event)
  }
}
