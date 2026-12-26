import type { ConversationRow } from '@sillage/db'
import { AgentSignInError } from '../agents/sign-in-error.js'
import { AgentStartError } from '../agents/start-error.js'
import type { ConversationStatus } from '@sillage/protocol'
import { describeOutgoingMessage } from '../agents/outgoing.js'
import type { OutgoingAttachment, OutgoingMention } from '../agents/types.js'
import type { EventLog } from '../events/event-log.js'
import type { MessageQueue } from './message-queue.js'
import type { RunnerPool } from './runner-pool.js'
import { closeOpenTurn } from './session-journal.js'
import type { TurnCheckpoints } from './turn-checkpoints.js'
import { Deadline, DeliveryTimeout, type DeliveryDeadlines } from './deadline.js'
import { subsystemLogger } from '../logging/logger.js'

/** A message announced by `announce`, until `deliver` has handed it over or given up. */
export interface Delivery {
  queueId: string
  /** The CLI has been given the message: from then on only the CLI can stop the turn. */
  handing: boolean
  /** Stop asked before the hand-over, or a forced stop during it. The turn is already closed in the journal; `deliver` drops the message, and with `terminate` stops the CLI it may have started. */
  cancel: 'interrupt' | 'terminate' | 'shutdown' | null
  /** Bounds the CLI's part of the delivery once it begins; see `DeliveryDeadlines`. */
  deadline: Deadline | null
}

/** Sends slower than this are logged with their phases. */
const SLOW_SEND_MS = 1_000

/** What a delivery needs from the session manager beyond the pool, checkpoints and queue. */
export interface MessageDeliveryHooks {
  closing(): boolean
  waitingForRestore(conversation: ConversationRow): Promise<unknown> | undefined
  /** Before snapshot of the turn the message opens; see `SessionManager.openCheckpoint`. */
  openCheckpoint(conversation: ConversationRow, messageId: string): Promise<void>
  setStatus(conversationId: string, status: ConversationStatus): void
  /** The conversation is idle again: pending moves, restarts and queued messages go now. */
  settleIdle(conversationId: string): Promise<void>
}

/** A sent message's way to the CLI: announced in the journal at once, handed over once the CLI is up, or dropped when a stop comes first. */
export class MessageDelivery {
  /** Conversations whose announced message has not reached the CLI yet; see `announce`. */
  readonly pending = new Map<string, Delivery>()

  constructor(
    private readonly log: EventLog,
    private readonly pool: RunnerPool,
    private readonly turnCheckpoints: TurnCheckpoints,
    private readonly queue: MessageQueue,
    private readonly hooks: MessageDeliveryHooks,
    private readonly deadlines: DeliveryDeadlines,
  ) {}

  /** Journals the user's message and opens the turn before any CLI work. Starting a CLI takes seconds on Windows, MCP servers included, and users saw nothing until then: the thread shows the message and the activity indicator at Enter, for every CLI alike. Runners therefore no longer echo in `send`. `isBusy` holds until the hand-over so a second message queues instead of racing the start. */
  announce(conversation: ConversationRow, queueId: string, text: string, attachments: OutgoingAttachment[], mentions: OutgoingMention[], skills: string[]): void {
    // Commands the CLI last published for this conversation: a leading `/name` among them is one.
    const published = this.log.latest(conversation.id, ['commands.updated'], 1)[0]?.event as { commands?: { name: string }[] } | undefined
    const commands = published?.commands?.map((command) => command.name) ?? []
    const { blocks } = describeOutgoingMessage(text, attachments, null, { mentions, skills, commands })
    this.queue.announce(conversation.id, { type: 'message.completed', messageId: queueId, role: 'user', blocks, parentToolCallId: null })
    this.log.append(conversation.id, { type: 'turn.started' })
    this.pending.set(conversation.id, { queueId, handing: false, cancel: null, deadline: null })
    this.hooks.setStatus(conversation.id, 'running')
  }

  /** Hands an announced message to the CLI, starting it when necessary. Failures are journaled where the message already sits and the conversation returns to idle: nobody awaits an HTTP reply anymore. Returns whether the CLI took the message. */
  async deliver(
    conversation: ConversationRow,
    queueId: string,
    release: () => void,
    text: string,
    attachments: OutgoingAttachment[],
    resolved: OutgoingMention[],
    skills: string[],
  ): Promise<boolean> {
    const conversationId = conversation.id
    const delivery = this.pending.get(conversationId)
    const started = Date.now()
    let deadline: Deadline | null = null
    try {
      // Not bounded by the deadline below: a restore is the user's own operation, shown as such,
      // and each of its git commands has a timeout.
      const restore = this.hooks.waitingForRestore(conversation)
      if (restore) {
        await restore
        if (delivery?.cancel) {
          await this.drop(conversationId, delivery.cancel)
          return false
        }
      }
      deadline = new Deadline(this.deadlines, this.deadlines.handOverMs, 'take the message')
      if (delivery) delivery.deadline = deadline
      // Cold starts and the before snapshot are independent, and both are slow on Windows:
      // overlap them rather than paying for one after the other.
      const [runner] = await deadline.race(Promise.all([this.pool.ensure(conversation), this.hooks.openCheckpoint(conversation, queueId)]))
      if (delivery?.cancel) {
        await this.drop(conversationId, delivery.cancel)
        return false
      }
      // The CLI may have died or been stopped while the snapshot finished: handing it the message
      // would reopen a turn that no process closes.
      if (this.pool.runners.get(conversationId)?.runner !== runner) throw new Error('The CLI stopped before receiving the message.')
      this.queue.handing(conversationId, queueId)
      if (delivery) delivery.handing = true
      const prepared = Date.now()
      await deadline.race(runner.send(text, attachments, resolved, skills))
      if (this.hooks.closing()) return false
      this.queue.finish(conversationId, queueId, 'sent')
      // Only slow hand-overs are worth a log line: the Desktop keeps stderr, and this is what
      // the user waits for after Enter.
      if (Date.now() - started > SLOW_SEND_MS) {
        subsystemLogger('sessions', { conversationId }).warn({ startMs: prepared - started, handOverMs: Date.now() - prepared }, 'slow send')
      }
      this.pool.touch(conversationId)
      return true
    } catch (err) {
      this.turnCheckpoints.abandon(conversationId)
      const timedOut = err instanceof DeliveryTimeout
      // Silent past its deadline, the CLI is not trusted with anything else, and a forced stop may
      // have left a start that never ends: the next message starts a fresh CLI. Its turn, if it
      // ever had the message, is closed below.
      if (timedOut || delivery?.cancel === 'terminate') this.pool.abandon(conversationId)
      if (this.hooks.closing() && delivery?.handing) return false
      // Stopped while its CLI was starting: the stop explains the failure and has closed the turn.
      if (delivery?.cancel) {
        // A forced stop cut the hand-over itself: whether the CLI read the message is unknown.
        if (delivery.handing) this.queue.fail(conversationId, queueId)
        await this.drop(conversationId, delivery.cancel)
        return false
      }
      // The failure may be the journal itself, or a conversation deleted while its CLI started:
      // journaling must not throw past the status reset below, or the thread stays busy.
      try {
        this.queue.fail(conversationId, queueId)
        // A CLI refusing its sign-in says so with its own code, which the thread turns into the fix,
        // and so does an added agent that cannot start.
        this.log.append(conversationId, err instanceof AgentSignInError || err instanceof AgentStartError
          ? { type: 'error', code: err.code, message: err.message, recoverable: true }
          : timedOut ? {
              type: 'error',
              code: 'delivery_timeout',
              message: `${err.message} Sillage stopped it; the message waits in the queue, to send again or remove.`,
              recoverable: true,
            } : {
              type: 'error',
              code: 'send_failed',
              message: `The message could not be handed to the CLI: ${err instanceof Error ? err.message : String(err)}`,
              recoverable: true,
            })
      } catch (journalErr) {
        subsystemLogger('sessions', { conversationId }).error({ err: journalErr }, 'send failure not journaled')
      }
      // `announce` opened a turn no CLI will close: the recoverable error above does not end it in
      // the thread, which kept its activity indicator and Stop button forever. This layer journaled
      // that `turn.started` (the only one for Claude and Codex, which adopt it with
      // `begin({ announced: true })`), so it is this layer's to close when no runner took the
      // message: the CLI never started, died before the hand-over, or `send` threw or timed out.
      closeOpenTurn(this.log, conversationId, 'failed')
      this.pending.delete(conversationId)
      this.hooks.setStatus(conversationId, 'idle')
      return false
    } finally {
      deadline?.clear()
      // Closing this turn can already have started the next delivery.
      if (this.pending.get(conversationId) === delivery) this.pending.delete(conversationId)
      release()
    }
  }

  /**
   * The CLI was stopped for good (`terminate`) with a message still on its way: nothing will
   * acknowledge it now, and a CLI that never answered would otherwise hold the conversation until
   * the deadline. `deliver` drops the message at once, as uncertain if the CLI may have read it.
   */
  abort(conversationId: string): void {
    const delivery = this.pending.get(conversationId)
    if (!delivery) return
    if (delivery.cancel !== 'shutdown') delivery.cancel = 'terminate'
    delivery.deadline?.abort()
  }

  /**
   * Stop asked while a message was on its way and the CLI did not have it yet: a cold start takes
   * seconds on Windows, and the message used to reach the CLI anyway once it was up. Closes the turn
   * `announce` opened, now, so Stop takes effect at once; `deliver` then drops the message.
   */
  cancel(conversationId: string, kind: 'interrupt' | 'terminate'): boolean {
    const delivery = this.pending.get(conversationId)
    if (!delivery || delivery.handing) return false
    if (delivery.cancel) return true
    delivery.cancel = kind
    this.queue.finish(conversationId, delivery.queueId, 'cancelled')
    this.log.append(conversationId, { type: 'turn.completed', stopReason: 'interrupted', outcome: 'interrupted', costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 })
    return true
  }

  /** `deliver`'s side of a cancellation: the message is dropped, a terminated conversation loses its CLI, an interrupted one keeps it warm and sends what was queued meanwhile. */
  private async drop(conversationId: string, kind: 'interrupt' | 'terminate' | 'shutdown'): Promise<void> {
    this.pending.delete(conversationId)
    this.turnCheckpoints.close(conversationId)
    if (kind === 'shutdown') {
      await this.pool.stop(conversationId, { keepQueue: true })
      return
    }
    if (kind === 'terminate') {
      await this.pool.stop(conversationId)
      this.queue.expire(conversationId)
      return
    }
    await this.hooks.settleIdle(conversationId)
  }
}
