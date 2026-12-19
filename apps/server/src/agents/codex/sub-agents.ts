import { randomUUID } from 'node:crypto'
import type { BackgroundTask } from '@sillage/protocol'
import type {
  AgentMessageDeltaNotification,
  CommandExecutionOutputDeltaNotification,
  ErrorNotification,
  ServerRequestResolvedNotification,
  ThreadItem,
  ThreadStartedNotification,
  ThreadTokenUsageUpdatedNotification,
  TurnCompletedNotification,
  WarningNotification,
} from '@sillage/codex-bindings/v2'
import type { RunnerContext } from '../types.js'
import { codexErrorCode } from './errors.js'
import type { CodexItemStream } from './item-stream.js'
import type { CodexServerRequests } from './server-requests.js'
import { CodexSubAgentUsage } from './turn-usage.js'

/**
 * Input of the synthetic `Agent` call standing for a Codex sub-agent. Model and effort use the
 * keys of Claude's Agent tool input (`model`, `effort`), so both CLIs show them the same way; they
 * stay absent until Codex names them rather than reading as null.
 */
interface SubAgentInput {
  description: string
  prompt: string
  model?: string
  effort?: string
}

interface ChildThread {
  toolId: string
  parent: string | null
  description: string
  input: SubAgentInput
  startedAt: number
  running: boolean
}

/** What a sub-agent runs on, as far as one Codex record knows. */
interface SubAgentRunsOn {
  model?: string
  reasoningEffort?: string
}

function runsOn(source: { model?: string | null; reasoningEffort?: string | null }): SubAgentRunsOn {
  return { model: source.model ?? undefined, reasoningEffort: source.reasoningEffort ?? undefined }
}

function subAgentInput(description: string, prompt: string, { model, reasoningEffort }: SubAgentRunsOn): SubAgentInput {
  return { description, prompt, ...(model ? { model } : {}), ...(reasoningEffort ? { effort: reasoningEffort } : {}) }
}

/** What the sub-agents need from their runner. */
export interface CodexSubAgentsHost {
  /** The main thread's id: activity reported on it is never a sub-agent's. */
  readonly threadId: string | null
  emit: RunnerContext['emit']
  notice(code: string, message: string, level: 'info' | 'warning', details?: unknown): void
  /** Items of every thread: a sub-agent's are journaled under its call. */
  readonly items: Pick<CodexItemStream, 'started' | 'completed'>
  readonly requests: Pick<CodexServerRequests, 'resolved' | 'expireTurn'>
  /** A sub-agent's turn ended: the conversation settles unless a main turn still runs. */
  childTurnEnded(): void
  /** Background work listed with the sub-agents: the thread's goal while it is active, else null. */
  goalTask(): BackgroundTask | null
}

/**
 * Codex sub-agents (collaboration tools, `subAgentActivity`, threads with a parent) as synthetic
 * `Agent` calls and background tasks, with what their threads say journaled under those calls and
 * the tokens they spend counted apart. Their threads report on the same connection as the main
 * one, and their turns never close the main thread's turn: they can outlive it.
 *
 * Kept apart from `CodexRunner`, which hands it every notification of a thread other than its own
 * and every completed item.
 */
export class CodexSubAgents {
  private readonly threads = new Map<string, ChildThread>()
  private readonly usage = new CodexSubAgentUsage()

  constructor(private readonly host: CodexSubAgentsHost) {}

  /** The call a sub-agent's thread is journaled under; null for a thread Sillage never saw start. */
  toolCallOf(threadId: string): string | null {
    return this.threads.get(threadId)?.toolId ?? null
  }

  /** `thread/started`: a thread with a parent is a sub-agent, which the spawning call may not have named yet. */
  threadStarted(thread: ThreadStartedNotification['thread']): void {
    if (!thread.parentThreadId) return
    this.usage.setModel(thread.id, thread.model)
    const parent = this.threads.get(thread.parentThreadId)?.toolId ?? null
    this.ensure(thread.id, thread.agentNickname ?? thread.name ?? 'Codex', parent, thread.preview, runsOn(thread))
  }

  /** A notification about a thread other than the main one. */
  notification(method: string, params: unknown, threadId: string): void {
    // Counted for every sub-agent thread, including one Sillage never saw start: its tokens
    // were consumed all the same.
    if (method === 'thread/tokenUsage/updated') {
      this.usage.update(params as ThreadTokenUsageUpdatedNotification)
      return
    }
    if (method === 'turn/completed') this.settle(threadId)
    const child = this.threads.get(threadId)
    if (child) this.translate(method, params, threadId, child.toolId)
  }

  /** What an item's completion means for sub-agents: one spawned, messaged, finished. */
  itemCompleted(item: ThreadItem, parent: string | null): void {
    if (item.type === 'subAgentActivity') this.activity(item, parent)
    if (item.type === 'collabAgentToolCall') {
      for (const threadId of item.receiverThreadIds) {
        if (threadId === this.host.threadId) continue
        // Probed on 0.169.0: the child's thread/started carries no model, the spawning call does.
        if (item.tool === 'spawnAgent') this.usage.setModel(threadId, item.model)
        const state = item.agentsStates[threadId]
        if (['spawnAgent', 'resumeAgent', 'sendInput', 'followupTask'].includes(item.tool) && item.status !== 'failed') {
          this.ensure(threadId, threadId, parent, item.prompt ?? '', item.tool === 'spawnAgent' ? runsOn(item) : {})
        }
        if (state && ['completed', 'errored', 'shutdown', 'interrupted', 'notFound'].includes(state.status)) {
          this.complete(threadId, state.message ?? state.status, state.status === 'errored' || state.status === 'notFound')
        }
      }
    }
  }

  /** Sub-agents cut off mid-turn (process gone, runner stopped) still consumed what they reported. */
  settleAll(): void {
    for (const id of this.usage.unsettled()) this.settle(id)
  }

  /** Running sub-agents, plus an active goal: the full list, as `background.updated` replaces it. */
  publish(): void {
    const tasks: BackgroundTask[] = [...this.threads]
      .filter(([, agent]) => agent.running)
      .map(([id, agent]) => ({ id, kind: 'agent', description: agent.description }))
    const goal = this.host.goalTask()
    if (goal) tasks.push(goal)
    this.host.emit({ type: 'background.updated', tasks })
  }

  private settle(threadId: string): void {
    const usage = this.usage.settle(threadId)
    if (usage) this.host.emit({ type: 'usage.consumed', costUsd: 0, ...usage })
  }

  private ensure(threadId: string, label: string, parent: string | null, prompt = '', known: SubAgentRunsOn = {}): string {
    const previous = this.threads.get(threadId)
    if (previous?.running) {
      this.describe(previous, known)
      return previous.toolId
    }
    // consumption/codex-subagent-history.ts reads the thread back from this id: keep its shape.
    const toolId = `codex-agent-${threadId}-${randomUUID()}`
    // A restarted agent keeps the model it was created with: later activities carry none.
    const input = subAgentInput(label, prompt || label, { model: known.model ?? previous?.input.model,
      reasoningEffort: known.reasoningEffort ?? previous?.input.effort })
    this.threads.set(threadId, { toolId, parent, description: label, input, startedAt: Date.now(), running: true })
    this.host.emit({ type: 'tool.started', toolCallId: toolId, name: 'Agent', input, parentToolCallId: parent })
    this.host.emit({ type: 'task.started', taskId: threadId, toolCallId: toolId, kind: 'agent', description: label, workflowName: null })
    this.publish()
    return toolId
  }

  /**
   * Model and effort learned after the call started (a spawning call seen after the agent's first
   * event) reach the row through its input, the journal's only per-call record.
   */
  private describe(agent: ChildThread, known: SubAgentRunsOn): void {
    const model = known.model ?? agent.input.model
    const reasoningEffort = known.reasoningEffort ?? agent.input.effort
    if (model === agent.input.model && reasoningEffort === agent.input.effort) return
    agent.input = subAgentInput(agent.input.description, agent.input.prompt, { model, reasoningEffort })
    this.host.emit({ type: 'tool.input_updated', toolCallId: agent.toolId, input: agent.input })
  }

  private complete(threadId: string, output: unknown, isError = false): void {
    const agent = this.threads.get(threadId)
    if (!agent?.running) return
    agent.running = false
    this.publish()
    this.host.emit({ type: 'tool.completed', toolCallId: agent.toolId, output, isError,
      durationMs: Date.now() - agent.startedAt })
    this.host.emit({ type: 'task.completed', taskId: threadId, status: isError ? 'failed' : 'completed',
      summary: typeof output === 'string' ? output : JSON.stringify(output), durationMs: Date.now() - agent.startedAt, ambient: false })
  }

  private activity(item: Extract<ThreadItem, { type: 'subAgentActivity' }>, parent: string | null): void {
    // interacted means message delivery rather than activity: Codex TUI ignores it
    // for the same reason. If delivery restarts the agent, its thread's turn/started
    // re-adds it. Counting delivery as startup left finished subagents running
    // forever after messages, or marked the main thread active when subagents
    // wrote to /root, with no later event closing them.
    if (item.kind === 'interacted' || item.agentThreadId === this.host.threadId) return
    this.usage.setModel(item.agentThreadId, item.model)
    if (item.kind === 'started') {
      // Probed on 0.172.0: `started` carries the resolved model and effort (the parent's when the
      // spawn named none), `completed` carries null for both.
      this.ensure(item.agentThreadId, item.agentPath, parent, '', runsOn(item))
    } else {
      this.complete(item.agentThreadId, { agent: item.agentPath, status: item.kind })
    }
  }

  private translate(method: string, params: unknown, threadId: string, parent: string): void {
    switch (method) {
      case 'turn/started': {
        const child = this.threads.get(threadId)!
        this.ensure(threadId, child.description, child.parent)
        return
      }
      case 'item/started': {
        const { item } = params as { item: ThreadItem }
        this.host.items.started(item, params, parent)
        return
      }
      case 'item/completed': {
        const { item } = params as { item: ThreadItem }
        this.host.items.completed(item, params, parent)
        return
      }
      case 'item/agentMessage/delta':
      case 'item/plan/delta':
      case 'item/reasoning/textDelta':
      case 'item/reasoning/summaryTextDelta': {
        const p = params as AgentMessageDeltaNotification
        this.host.emit({ type: method.includes('/reasoning/') ? 'thinking.delta' : 'message.delta',
          messageId: p.itemId, text: p.delta, parentToolCallId: parent })
        return
      }
      case 'item/commandExecution/outputDelta':
      case 'item/fileChange/outputDelta': {
        const p = params as CommandExecutionOutputDeltaNotification
        this.host.emit({ type: 'tool.output_delta', toolCallId: p.itemId, chunk: p.delta })
        return
      }
      case 'turn/completed': {
        const p = params as TurnCompletedNotification
        this.host.requests.expireTurn(threadId, p.turn.id)
        this.complete(threadId, p.turn.items.filter((item) => item.type === 'agentMessage')
          .map((item) => item.text).join('\n\n') || p.turn.error?.message || p.turn.status, p.turn.status === 'failed')
        this.host.childTurnEnded()
        return
      }
      case 'serverRequest/resolved': {
        const p = params as ServerRequestResolvedNotification
        this.host.requests.resolved(p.requestId)
        return
      }
      default:
        if (method === 'error' || method === 'warning') this.problem(method, params, threadId)
    }
  }

  /**
   * A sub-agent's warning or error, with its own text: the generic line used instead hid usage
   * limits behind "a sub-agent reports a problem". Same split as the main thread: a retry is
   * information, anything else a warning. Not an `error` event, which would fail the parent turn.
   */
  private problem(method: 'error' | 'warning', params: unknown, threadId: string): void {
    const agent = this.threads.get(threadId)?.description || 'Codex'
    if (method === 'warning') {
      const { message } = params as WarningNotification
      this.host.notice('codex_subagent_warning', `${agent}: ${message}`, 'warning', { agent, message })
      return
    }
    const p = params as ErrorNotification
    const message = p.error.additionalDetails ? `${p.error.message}\n${p.error.additionalDetails}` : p.error.message
    if (p.willRetry) {
      this.host.notice('codex_retry', `${agent} is retrying after an interruption: ${message}`, 'info', { agent, message })
    } else {
      this.host.notice('codex_subagent_error', `${agent}: ${message}`, 'warning',
        { agent, message, code: codexErrorCode(p.error.codexErrorInfo) })
    }
  }
}
