import type { SillageEvent, ToolPresentation } from '@sillage/protocol'
import { toWorkspacePath } from '../paths.js'
import { ToolDurations } from '../tool-durations.js'
import type { RunnerContext } from '../types.js'
import { diffsOf, type AcpDiff } from './content.js'

type Fields = Record<string, unknown>

/** A call as the CLI's own module describes it: the journal's name and input, and how it reads. */
export interface AcpToolCall {
  name: string
  input: unknown
  /** The legacy channel, with `titles: 'legacy'`. */
  title?: string | null
  /** The current channel, with `titles: 'presentation'`. */
  presentation?: ToolPresentation
}

/** What is kept of a call between its frames. Each CLI adds its own fields (`X`). */
export interface AcpToolTrack {
  /** The call's frames merged, see `AcpToolTracker.merged`. */
  update: Fields
  /** The call as the journal last showed it. */
  call: AcpToolCall
  /** The spawning call of the sub-agent running it, null on the main thread. */
  parent: string | null
  /** What `tool.output_delta` has streamed so far. */
  output: string
  /** The latest `diff` blocks: the files the call changes, journaled once it succeeds. */
  diffs: AcpDiff[]
}

export interface AcpToolTrackerOptions {
  /**
   * Where the ACP title goes. Grok writes `presentation`, and its `tool.input_updated` may rename the
   * call. Copilot and Antigravity write the legacy `title` and never rename: their titles may repeat
   * an argument (Copilot's shell description, Antigravity's `toolAction`; see `tool.started` in the
   * protocol's events), so moving them over is a change of its own, not part of sharing this code.
   */
  titles: 'presentation' | 'legacy'
  /**
   * Whether a `diff` with an empty `oldText` created its file. Copilot and Grok send one for a new
   * file. Antigravity sends `null` for a new file and an empty text for an existing empty one, or for
   * an edit with no target text (`extract_tool_content`, 1.4.3 sources).
   */
  emptyOldTextCreates: boolean
}

/**
 * The tool-call skeleton the ACP runners (Grok, Copilot, Antigravity) had each copied: open a call,
 * merge its frames, journal a description only when it changed, stream cumulative output as deltas,
 * close it with its duration and, on success, the files it edited. The copies had drifted (where the
 * title goes, what an empty `oldText` means); what still differs on purpose is an option, and what
 * each tool means (names, inputs, outputs, errors) stays in the CLI's module.
 */
export class AcpToolTracker<X extends object = Record<never, never>> implements Iterable<[string, AcpToolTrack & X]> {
  private readonly tracks = new Map<string, AcpToolTrack & X>()
  /** What `describe` compares a new description with, per call. */
  private readonly shown = new Map<string, string>()
  private readonly durations = new ToolDurations()

  constructor(
    private readonly ctx: Pick<RunnerContext, 'emit' | 'cwd'>,
    private readonly options: AcpToolTrackerOptions,
  ) {}

  get(id: string): (AcpToolTrack & X) | undefined { return this.tracks.get(id) }
  has(id: string): boolean { return this.tracks.has(id) }
  get size(): number { return this.tracks.size }
  keys(): IterableIterator<string> { return this.tracks.keys() }
  values(): IterableIterator<AcpToolTrack & X> { return this.tracks.values() }
  [Symbol.iterator](): IterableIterator<[string, AcpToolTrack & X]> { return this.tracks.entries() }

  /**
   * A frame over what the call's earlier frames said: later fields replace earlier ones. ACP frames
   * repeat only what changed, so a closing frame alone may lack the input, the title or the content.
   * `earlier` stands in for a call no longer tracked (Antigravity re-announcing one it closed).
   */
  merged(id: string, frame: Fields, earlier?: Fields): Fields {
    return { ...(this.tracks.get(id)?.update ?? earlier), ...frame }
  }

  /**
   * Starts following a call and journals it as `tool.started`. `again`: the journal already shows
   * this call, closed, and the CLI announced it anew; its row is updated rather than repeated.
   */
  open(id: string, opening: { update: Fields; call: AcpToolCall; parent: string | null; again?: boolean }, extra: X, raw: unknown): AcpToolTrack & X {
    const track = { ...extra, update: opening.update, call: opening.call, parent: opening.parent, output: '', diffs: [] } as AcpToolTrack & X
    this.tracks.set(id, track)
    this.shown.set(id, this.key(opening.call))
    this.durations.start(id)
    if (opening.again) this.ctx.emit(this.inputUpdated(id, opening.call), raw)
    else this.ctx.emit(this.started(id, opening.call, opening.parent), raw)
    return track
  }

  /** Journals a call's new description (`tool.input_updated`) when it changes what the journal shows; returns whether it did. */
  describe(id: string, call: AcpToolCall, raw?: unknown): boolean {
    const track = this.tracks.get(id)
    const key = this.key(call)
    if (!track || key === this.shown.get(id)) return false
    this.shown.set(id, key)
    track.call = call
    this.ctx.emit(this.inputUpdated(id, call), raw)
    return true
  }

  /** A description the runner journaled itself: later ones are compared with it. */
  assume(id: string, call: AcpToolCall): void {
    const track = this.tracks.get(id)
    if (!track) return
    this.shown.set(id, this.key(call))
    track.call = call
  }

  /** Keeps a frame's `diff` blocks; a frame without any leaves the earlier ones. */
  diffs(id: string, content: unknown): void {
    const track = this.tracks.get(id)
    const diffs = diffsOf(content)
    if (track && diffs.length) track.diffs = diffs
  }

  /**
   * Streams what a cumulative output adds to what was already streamed (`tool.output_delta`). An
   * output that does not extend it is not a continuation: it is left to `tool.completed`.
   */
  stream(id: string, output: string | null): void {
    const track = this.tracks.get(id)
    if (!track || !output || output.length <= track.output.length || !output.startsWith(track.output)) return
    this.ctx.emit({ type: 'tool.output_delta', toolCallId: id, chunk: output.slice(track.output.length) })
    track.output = output
  }

  /** The CLI closed the call: `tool.completed`, then the files a successful call edited (`file.edited`). */
  complete(id: string, result: { output: unknown; isError: boolean }, raw: unknown): void {
    const track = this.forget(id)
    if (!track) return
    this.ctx.emit({ type: 'tool.completed', toolCallId: id, output: result.output, isError: result.isError, durationMs: this.durations.stop(id) }, raw)
    if (result.isError) return
    for (const diff of track.diffs) {
      const created = diff.oldText === null || (this.options.emptyOldTextCreates && diff.oldText === '')
      this.ctx.emit({ type: 'file.edited', toolCallId: id, path: toWorkspacePath(this.ctx.cwd, diff.path), action: created ? 'created' : 'modified' })
    }
  }

  /**
   * A call the CLI will not close (the turn ended without it): `tool.completed` with no frame behind
   * it, so no edit is claimed. A failure unless the runner knows better (a read seen on disk).
   */
  abandon(id: string, output: unknown, isError = true): void {
    if (!this.forget(id)) return
    this.ctx.emit({ type: 'tool.completed', toolCallId: id, output, isError, durationMs: this.durations.stop(id) })
  }

  private forget(id: string): (AcpToolTrack & X) | undefined {
    const track = this.tracks.get(id)
    this.tracks.delete(id)
    this.shown.delete(id)
    return track
  }

  /** What the journal shows of a call: the legacy form never journals a new name, so a name alone is no change. */
  private key(call: AcpToolCall): string {
    return this.options.titles === 'presentation' ? JSON.stringify([call.name, call.input, call.presentation]) : JSON.stringify([call.input, call.title ?? null])
  }

  private started(id: string, call: AcpToolCall, parent: string | null): SillageEvent {
    return this.options.titles === 'presentation'
      ? { type: 'tool.started', toolCallId: id, name: call.name, input: call.input, presentation: call.presentation ?? {}, parentToolCallId: parent }
      : { type: 'tool.started', toolCallId: id, name: call.name, input: call.input, title: call.title ?? null, parentToolCallId: parent }
  }

  private inputUpdated(id: string, call: AcpToolCall): SillageEvent {
    return this.options.titles === 'presentation'
      ? { type: 'tool.input_updated', toolCallId: id, name: call.name, input: call.input, presentation: call.presentation ?? {} }
      : { type: 'tool.input_updated', toolCallId: id, input: call.input, title: call.title ?? null }
  }
}
