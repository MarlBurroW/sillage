import type { ThreadItem } from '@sillage/codex-bindings/v2'
import { ToolDurations } from '../tool-durations.js'
import type { RunnerContext } from '../types.js'
import { completedItem, startedItem } from './item-events.js'

/** What the item stream needs from its runner. */
export interface CodexItemStreamHost {
  /** Workspace of the thread: edited paths are journaled relative to it. */
  readonly cwd: string
  emit: RunnerContext['emit']
  /** A main-thread user message came back: a steered message to journal before the reply it cut is closed. */
  userEcho(): void
  /** After an item's completion is journaled: what the runner derives from it (questions, sub-agents). */
  completed(item: ThreadItem, raw: unknown, parent: string | null): void
}

/**
 * Items of a Codex thread and its sub-agents as journal events: each started once and completed
 * once, whatever order and repetitions `item/started`, `item/completed` and the deltas arrive in,
 * and replies cut mid-stream closed with the text already shown.
 *
 * Kept apart from `CodexRunner` so this state can be fed notifications directly in tests; the
 * events of one item alone come from item-events.ts.
 */
export class CodexItemStream {
  private readonly startedItems = new Set<string>()
  private readonly completedItems = new Set<string>()
  private readonly durations = new ToolDurations()
  /**
   * Streamed main-thread reply text not yet completed, per item. Since 0.162.1 instant_interrupt
   * defaults on: turn/steer interrupts replies. Probed on 0.163.0, agentMessage receives deltas but
   * never item/completed, and thread/read drops it too. Without this buffer interrupted replies
   * exist only as deltas, invisible to search, CLI handoffs, and read_conversation.
   */
  private readonly streamedAnswers = new Map<string, string>()

  constructor(private readonly host: CodexItemStreamHost) {}

  /** Reply text streamed on the main thread, kept until its item completes or is cut. */
  answerDelta(itemId: string, delta: string): void {
    this.streamedAnswers.set(itemId, (this.streamedAnswers.get(itemId) ?? '') + delta)
  }

  /** `item/started`, journaled once: a repeat, or a start after the completion, says nothing new. */
  started(item: ThreadItem, raw: unknown, parent: string | null = null): void {
    if (this.startedItems.has(item.id) || this.completedItems.has(item.id)) return
    // Steered-message echoes signal the current reply was interrupted:
    // no other event says so and no further reply output arrives.
    // Journal steered messages before closing replies, matching ordering when
    // steer acknowledgments arrive alone before notifications.
    if (item.type === 'userMessage' && parent === null) {
      this.host.userEcho()
      this.closeCutAnswers(raw)
    }
    this.startedItems.add(item.id)
    this.durations.start(item.id)
    for (const event of startedItem(item, parent)) this.host.emit(event, raw)
  }

  /**
   * Close abandoned replies with already displayed text and mark IDs completed. Otherwise late
   * item/completed events would append blocks again because the client fold concatenates matching
   * IDs.
   */
  closeCutAnswers(raw: unknown): void {
    for (const [itemId, text] of this.streamedAnswers) {
      this.completedItems.add(itemId)
      this.startedItems.delete(itemId)
      this.durations.stop(itemId)
      if (text) {
        this.host.emit({ type: 'message.completed', messageId: itemId, role: 'assistant', blocks: [{ type: 'text', text }], parentToolCallId: null }, raw)
      }
    }
    this.streamedAnswers.clear()
  }

  /** `item/completed`, journaled once, and started first when its start never came. */
  completed(item: ThreadItem, raw: unknown, parent: string | null = null): void {
    if (this.completedItems.has(item.id)) return
    this.streamedAnswers.delete(item.id)
    if (!this.startedItems.has(item.id)) this.started(item, raw, parent)
    this.completedItems.add(item.id)
    this.startedItems.delete(item.id)
    if (this.completedItems.size > 4096) this.completedItems.delete(this.completedItems.values().next().value!)
    for (const event of completedItem(item, this.host.cwd, this.durations.stop(item.id), parent)) {
      // The native completion already retains the full payload, including large images/output.
      this.host.emit(event, event.type === 'tool.input_updated' ? undefined : raw)
    }
    this.host.completed(item, raw, parent)
  }
}
