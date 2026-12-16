/**
 * How long a CLI has to take a message, or to acknowledge a steer, before the session gives up on
 * it (card:250). A CLI that never answered kept its conversation delivering for good: every later
 * message queued behind a hand-over that would not come, Stop changed nothing, and only a daemon
 * restart freed the conversation.
 *
 * Each client already bounds its requests (30 s for Codex, OpenCode and ACP, 90 s for an ACP
 * session load), so these deadlines only catch what nothing else does: a wait inside a runner
 * with no deadline of its own. They sit above the longest chain of bounded steps a runner may take
 * (audited 12 Dec 2026: about 250 s for an OpenCode 2.x cold start and first send or a Copilot
 * load with its options, 120 s for Codex, 60 s for an OpenCode 2.x steer), so a slow but healthy
 * start is never cut: a client's own timeout fails it first. For scale, the slowest sends logged
 * on marldev (8–10 Dec 2026) took 1.6 s to start and snapshot, 0.9 s to hand over.
 */
export interface DeliveryDeadlines {
  /** CLI start (resume included), before snapshot and hand-over of one message. */
  handOverMs: number
  steerMs: number
  /** Arms a timer and returns its cancellation; the delivery property test runs a simulated clock. */
  schedule(ms: number, expire: () => void): () => void
}

export const DELIVERY_DEADLINES: DeliveryDeadlines = {
  handOverMs: 300_000,
  steerMs: 90_000,
  schedule(ms, expire) {
    const timer = setTimeout(expire, ms)
    // A deadline still pending must not keep a stopping daemon alive.
    timer.unref()
    return () => clearTimeout(timer)
  },
}

/** The CLI did not answer within its deadline. */
export class DeliveryTimeout extends Error {
  constructor(readonly seconds: number, what: string) {
    super(`The CLI did not ${what} within ${seconds} s.`)
  }
}

/**
 * One hand-over or steer against its deadline. `race` rejects once the deadline passes or `abort`
 * is called, and the raced work's late result is dropped with it: a message declared uncertain,
 * then resent by the user, must not also count as delivered when the first answer finally comes.
 */
export class Deadline {
  private fail!: (err: Error) => void
  private readonly passed: Promise<never>
  private readonly disarm: () => void

  constructor(deadlines: DeliveryDeadlines, ms: number, what: string) {
    this.passed = new Promise<never>((_resolve, reject) => { this.fail = reject })
    // Observed by `race`, which may come later or not at all.
    this.passed.catch(() => undefined)
    this.disarm = deadlines.schedule(ms, () => this.fail(new DeliveryTimeout(Math.round(ms / 1000), what)))
  }

  race<T>(work: Promise<T>): Promise<T> {
    return Promise.race([work, this.passed])
  }

  /** The CLI was stopped: nothing will answer any more, and the race ends now. */
  abort(): void {
    this.fail(new Error('The CLI was stopped before it acknowledged the message.'))
  }

  clear(): void {
    this.disarm()
  }
}
