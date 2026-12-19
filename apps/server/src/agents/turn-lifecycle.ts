import { stopReasonOutcome, type TurnOutcome } from '@sillage/protocol'
import type { RunnerContext } from './types.js'

export interface TurnUsage {
  costUsd: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreationTokens: number
  /** See `turn.completed`. */
  model?: string
  aiCredits?: number
}

const NO_USAGE: TurnUsage = { costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }

export interface TurnEnd {
  /** The CLI's own word, journaled as is. */
  stopReason: string
  /**
   * How the turn ended, from a runner that knows it apart from its word (OpenCode). The ACP runners
   * (Copilot, Antigravity, Grok) leave it out: their prompt's stop reason (`end_turn`, `cancelled`,
   * `max_tokens`, `refusal`, a CLI's own `permission_denied` or `hook_blocked`) is all they know,
   * so the protocol's reading of those words is applied here, once for the three.
   */
  outcome?: TurnOutcome
  usage?: TurnUsage
  /** Native payload journaled with `turn.completed`. */
  raw?: unknown
  /** Runner-specific closing (streamed text, tools still open), run before `turn.completed` so it lands inside the turn. */
  close?: () => void
}

/** What a runner's turns do differently on purpose, declared where the lifecycle is built. */
export interface TurnLifecycleOptions {
  /**
   * Prompts are not the turn's: neither its end nor a Stop with no turn open expires them, and the
   * runner closes each one when its CLI withdraws it. Claude: a background sub-agent keeps asking
   * after the main `result`, and the CLI aborts a main-thread prompt itself when it stops waiting.
   */
  promptsOutliveTurn?: boolean
  /**
   * A blocking prompt still waiting once the turn is over (a background sub-agent's, which
   * `promptsOutliveTurn` kept) leaves the conversation awaiting input rather than idle: someone
   * still has an answer to give. Codex.
   */
  awaitPromptsAfterTurn?: boolean
}

/**
 * The turn bookkeeping every runner needs, written once. Each runner had its own `beginTurn`,
 * `endTurn` and interrupt watchdog, and they had drifted: a stale completion closed the next turn
 * in one runner and not another, a watchdog ended a turn without journaling `turn.completed` in a
 * third. Each turn gets a token: completions answering an earlier turn (a cancelled prompt
 * resolving after the next one started) are ignored instead of closing the turn in progress.
 */
export class TurnLifecycle {
  /**
   * Upper bound on every runner's watchdog grace, whatever it asks for: the runner contract
   * shortens it to see the watchdog close a turn without waiting the 15 s a CLI is given, as
   * `ClaudeRunner.turnCloseGraceMs` does for Claude.
   */
  static graceCapMs = Number.POSITIVE_INFINITY

  private current: number | null = null
  private counter = 0
  private watchdog: NodeJS.Timeout | null = null

  constructor(
    private readonly ctx: Pick<RunnerContext, 'emit' | 'setStatus'>,
    private readonly interactions: { readonly hasBlocking: boolean; expireAll(): void },
    private readonly options: TurnLifecycleOptions = {},
  ) {}

  get open(): boolean {
    return this.current !== null
  }

  /** Token of the turn in progress, null between turns. */
  get token(): number | null {
    return this.current
  }

  /**
   * Opens a turn unless one is open; returns its token either way. `status: false` journals the
   * turn without showing the conversation as working (history being imported). `announced: true`
   * opens the runner's side of a turn the session layer already journaled with the user's message
   * (`MessageDelivery.announce`): written twice, its `turn.started` came once from each layer.
   */
  begin(options: { status?: boolean; announced?: boolean } = {}): number {
    if (this.current !== null) return this.current
    this.current = ++this.counter
    if (options.announced !== true) this.ctx.emit({ type: 'turn.started' })
    if (options.status !== false) this.ctx.setStatus(this.interactions.hasBlocking ? 'awaiting_input' : 'running')
    return this.current
  }

  /**
   * Closes the turn: runner-specific closing, prompts expired (nobody can answer them once the turn
   * is over; see `promptsOutliveTurn`), `turn.completed` journaled, conversation idle. With `token`, only that turn closes.
   * Returns whether it closed anything.
   */
  end(end: TurnEnd, token?: number): boolean {
    if (this.current === null) return false
    if (token !== undefined && token !== this.current) return false
    this.current = null
    this.clearWatchdog()
    end.close?.()
    if (!this.options.promptsOutliveTurn) this.interactions.expireAll()
    const outcome = end.outcome ?? stopReasonOutcome(end.stopReason)
    this.ctx.emit({ type: 'turn.completed', stopReason: end.stopReason, outcome, ...(end.usage ?? NO_USAGE) }, end.raw)
    this.ctx.setStatus(this.options.awaitPromptsAfterTurn && this.interactions.hasBlocking ? 'awaiting_input' : 'idle')
    return true
  }

  /**
   * After asking the CLI to stop: closes the turn after `graceMs` if the CLI never confirms. Bound to
   * the turn in progress, so it cannot close the next one.
   */
  armWatchdog(graceMs: number, onExpire: (token: number) => void): void {
    const token = this.current
    if (token === null) return
    this.clearWatchdog()
    this.watchdog = setTimeout(() => {
      this.watchdog = null
      if (this.current === token) onExpire(token)
    }, Math.min(graceMs, TurnLifecycle.graceCapMs))
    this.watchdog.unref()
  }

  clearWatchdog(): void {
    if (this.watchdog) clearTimeout(this.watchdog)
    this.watchdog = null
  }

  /**
   * Interrupt with no turn open. Still an escape hatch: a conversation shown busy without a turn
   * would otherwise stay busy, so expire what waits and return to idle.
   */
  settleWithoutTurn(): void {
    if (!this.options.promptsOutliveTurn) this.interactions.expireAll()
    this.ctx.setStatus('idle')
  }

  /** The CLI process died: forget the turn without journaling its end, which `journalDeath` writes as `session.ended`. */
  abandon(): void {
    this.current = null
    this.clearWatchdog()
  }

  /** The runner is going away: no timer may fire on its context afterwards. */
  dispose(): void {
    this.clearWatchdog()
  }
}
