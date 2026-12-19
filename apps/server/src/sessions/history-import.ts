import type { SillageEvent } from '@sillage/protocol'
import type { TurnUsageRecorder } from '../consumption/recorder.js'
import type { EventLog } from '../events/event-log.js'

/** Bounds of one commit, those of Claude transcript imports: neither one transaction for the whole history nor one per event. */
const BATCH_EVENTS = 128
const BATCH_BYTES = 1024 * 1024

/**
 * The journal of a native session being adopted (`SessionManager.importNativeHistory`). What the
 * runner replays happened elsewhere, earlier: it goes through `EventLog.appendBatch`, which keeps
 * it off the cross-conversation subscribers (see there why), and the runner context sends no
 * notification for it. The conversation reads as if each event had been appended: same rows,
 * same row projection, same turn usage.
 */
export class HistoryImport {
  private batch: { ts: number; event: SillageEvent; raw?: unknown }[] = []
  private bytes = 0
  private format: string | undefined
  private finished = false

  constructor(
    private readonly log: EventLog,
    private readonly conversationId: string,
    private readonly usage: TurnUsageRecorder | null,
  ) {}

  /** Dated now, as `append` would have dated it. */
  add(event: SillageEvent, raw: unknown, rawFormat: string | undefined): void {
    // A full batch, or one of another provenance, goes out as the next event arrives rather than
    // after the last: the batch is never left empty for `flush`, whose commit recounts turns. So
    // does the batch before a session start: the turn usage of its events, observed once it is
    // written, reads the model from the row, which the start would already have changed.
    if (this.batch.length && (this.batch.length >= BATCH_EVENTS || this.bytes >= BATCH_BYTES || rawFormat !== this.format || event.type === 'session.started')) this.write(false)
    this.format = rawFormat
    const item = { ts: Date.now(), event, raw }
    this.batch.push(item)
    this.bytes += Buffer.byteLength(JSON.stringify(item))
    // A stopped runner still unwinding: nothing comes after it to write it.
    if (this.finished) this.flush()
  }

  /**
   * Writes what is pending, turns recounted. Before each status the runner sets, whose broadcast
   * reads the row's counters, and once the import is over.
   */
  flush(): void {
    this.write(true)
  }

  /** The runner has stopped: what it still emits is written as it comes. */
  finish(): void {
    this.flush()
    this.finished = true
  }

  private write(recountTurns: boolean): void {
    if (!this.batch.length) return
    const batch = this.batch
    this.batch = []
    this.bytes = 0
    // A batch that ends a turn recounts, as a live turn's end does: a daemon killed mid-import
    // leaves a row that no later flush will correct, and that cannot be adopted again. Once per
    // batch at most, where the live path recounted at every turn.
    const recount = recountTurns || batch.some((item) => item.event.type === 'turn.completed')
    const lastSeq = this.log.appendBatch(this.conversationId, batch, this.format, undefined, recount)
    // The batch is numbered in order from the journal's last seq, without gaps.
    const firstSeq = lastSeq - batch.length + 1
    batch.forEach((item, index) => this.usage?.observe(this.conversationId, { seq: firstSeq + index, ts: item.ts, event: item.event }, item.raw))
  }
}
