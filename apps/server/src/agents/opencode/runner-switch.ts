import type { AgentConfig, BackgroundTaskOutput, ThreadGoalDto } from '@sillage/protocol'
import type { AgentRunner, RunnerContext } from '../types.js'
import { OpencodeRunner } from './runner.js'
import { Opencode2Runner, OPENCODE2_RAW_FORMAT } from './v2/runner.js'
import { opencodeGeneration, type OpencodeGeneration } from './version-guard.js'

/**
 * Arguments of an AgentRunner method, optional methods included. Relays take them whole rather
 * than restating each parameter: a restated list silently dropped `steer`'s options once.
 */
type Args<K extends keyof AgentRunner> = NonNullable<AgentRunner[K]> extends (...args: infer A) => unknown ? A : never

/** Builds the runner that speaks one OpenCode major's server; tests pass their own to watch the relays. */
export type OpencodeRunnerFactory = (
  generation: OpencodeGeneration,
  ctx: RunnerContext,
  declared: () => Record<string, unknown>,
) => AgentRunner

/** 2.x stamps its raw events with its own format: the adapter's default names the 1.x server. */
export const buildOpencodeRunner: OpencodeRunnerFactory = (generation, ctx, declared) =>
  generation === 2
    ? new Opencode2Runner({ ...ctx, emit: (event, raw) => ctx.emit(event, raw, OPENCODE2_RAW_FORMAT) }, declared)
    : new OpencodeRunner(ctx)

/**
 * Runner for whichever OpenCode major is installed.
 *
 * Adapters create runners synchronously, but only the binary's `--version` tells which server it
 * ships. Decide at start, the first asynchronous step, then delegate everything. Read per start
 * and cached on the binary's size and mtime: upgrading 1.x to 2.x in place switches the next
 * session without a daemon restart, and the 2.x server finds 1.x sessions migrated under the
 * same IDs.
 *
 * Every AgentRunner member is relayed, optional ones too: `implements` accepts a class without
 * them, and the session manager would then treat OpenCode as lacking a feature its runner has.
 * A member added to the interface fails typecheck in opencode-runner-switch.test.ts, which then
 * fails until this class relays it with every argument.
 */
export class OpencodeRunnerSwitch implements AgentRunner {
  readonly conversationId: string
  private inner: AgentRunner | null = null

  constructor(
    private readonly ctx: RunnerContext,
    /** Providers declared in Sillage, read at each start. 2.x only: 1.x has another shape for them. */
    private readonly declared: () => Record<string, unknown> = () => ({}),
    private readonly build: OpencodeRunnerFactory = buildOpencodeRunner,
  ) {
    this.conversationId = ctx.conversationId
  }

  get appliedConfig(): AgentConfig {
    return this.inner?.appliedConfig ?? this.ctx.config
  }

  /** Neither major sets it today. */
  get requiresConfirmedExit(): boolean | undefined {
    return this.inner?.requiresConfirmedExit
  }

  private get runner(): AgentRunner {
    if (!this.inner) throw new Error("La session opencode n'est pas démarrée.")
    return this.inner
  }

  async start(...args: Args<'start'>): Promise<void> {
    this.inner = this.build(await opencodeGeneration(this.ctx.binary), this.ctx, this.declared)
    await this.inner.start(...args)
  }

  /**
   * Adopting a native session needs the 2.x server, which keeps structured history. 1.x lists no
   * sessions to adopt (see `OpencodeAdapter.nativeSessions`), so reaching here on 1.x is a misuse.
   */
  async importHistory(...args: Args<'importHistory'>): Promise<void> {
    const runner = (await opencodeGeneration(this.ctx.binary)) === 2 ? this.build(2, this.ctx, this.declared) : null
    if (!runner?.importHistory) throw new Error('Importing an OpenCode session requires OpenCode 2.')
    this.inner = runner
    await runner.importHistory(...args)
  }

  send(...args: Args<'send'>): Promise<void> {
    return this.runner.send(...args)
  }

  async steer(...args: Args<'steer'>): Promise<boolean> {
    return this.inner ? this.inner.steer(...args) : false
  }

  async applyConfig(...args: Args<'applyConfig'>): Promise<boolean> {
    return this.inner ? this.inner.applyConfig(...args) : false
  }

  async reloadSkillLibrary(...args: Args<'reloadSkillLibrary'>): Promise<void> {
    await this.inner?.reloadSkillLibrary(...args)
  }

  async reconnectMcpServer(...args: Args<'reconnectMcpServer'>): Promise<boolean> {
    return this.inner ? this.inner.reconnectMcpServer(...args) : false
  }

  /** Neither major swaps the model by itself. */
  async leaveModelFallback(...args: Args<'leaveModelFallback'>): Promise<void> {
    await this.inner?.leaveModelFallback?.(...args)
  }

  /** Neither major needs it: both report their servers. */
  sillageToolsStarted(...args: Args<'sillageToolsStarted'>): void {
    this.inner?.sillageToolsStarted?.(...args)
  }

  async suggestedTitle(...args: Args<'suggestedTitle'>): Promise<string | null> {
    return this.inner ? this.inner.suggestedTitle(...args) : null
  }

  async interrupt(...args: Args<'interrupt'>): Promise<void> {
    await this.inner?.interrupt(...args)
  }

  resolvePermission(...args: Args<'resolvePermission'>): boolean {
    return this.inner?.resolvePermission(...args) ?? false
  }

  answerQuestion(...args: Args<'answerQuestion'>): boolean | Promise<boolean> {
    return this.inner?.answerQuestion(...args) ?? false
  }

  resolveElicitation(...args: Args<'resolveElicitation'>): boolean {
    return this.inner?.resolveElicitation(...args) ?? false
  }

  async compact(...args: Args<'compact'>): Promise<boolean> {
    return this.inner ? this.inner.compact(...args) : false
  }

  reviewPlan(...args: Args<'reviewPlan'>): boolean {
    return this.inner?.reviewPlan(...args) ?? false
  }

  async stopBackgroundTask(...args: Args<'stopBackgroundTask'>): Promise<boolean> {
    return this.inner ? this.inner.stopBackgroundTask(...args) : false
  }

  /** 2.x only: the 1.x runner reports no background tasks. */
  async readBackgroundTaskOutput(...args: Args<'readBackgroundTaskOutput'>): Promise<BackgroundTaskOutput | null> {
    return this.inner?.readBackgroundTaskOutput ? this.inner.readBackgroundTaskOutput(...args) : null
  }

  /** 2.x only: the 1.x server has no `generate` route, and its runner offers none. */
  async askSideQuestion(...args: Args<'askSideQuestion'>): Promise<string | null> {
    return this.inner?.askSideQuestion ? this.inner.askSideQuestion(...args) : null
  }

  async threadGoal(...args: Args<'threadGoal'>): Promise<ThreadGoalDto | null> {
    return this.inner?.threadGoal ? this.inner.threadGoal(...args) : null
  }

  /** Codex only so far: neither OpenCode major has an automatic review to overrule. */
  async allowDeniedAction(...args: Args<'allowDeniedAction'>): Promise<boolean> {
    return this.inner?.allowDeniedAction ? this.inner.allowDeniedAction(...args) : false
  }

  async stop(...args: Args<'stop'>): Promise<void> {
    await this.inner?.stop(...args)
  }
}
