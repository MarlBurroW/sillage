import type { BackgroundTaskOutput } from '@sillage/protocol'
import { detach } from '../../detach.js'

/**
 * Live output of Claude Code's foreground Bash commands. The CLI never streams it (`tool_progress`
 * carries only the elapsed time, probed on 2.1.341), but about 3 s into a command it registers a
 * shell task (`task_started`, `local_bash`, `is_backgrounded: false`) whose output `get_task_output`
 * reads while it runs. Reading that on a timer and forwarding what is new fills the tool card the way
 * Codex's output deltas do. Probed on 2.1.334 and 2.1.341.
 */

/** Bytes `get_task_output` returns at most: the end of the output file (SDK 0.3.341 docs, CLI 2.1.341). */
const READ_WINDOW_BYTES = 8192

/** Same mark the thread uses where it drops the start of a long live output. */
const GAP = '…\n'

const REPLACEMENT = '\uFFFD'

/** Shown position after a read and the text it adds. */
export interface FreshOutput {
  chunk: string
  shown: number
}

/**
 * What a read adds to the `shown` bytes already forwarded, or null when nothing new can be placed.
 *
 * The CLI reads the last 8 KiB of the file by byte and decodes them as UTF-8: a window that starts
 * inside a character opens with replacement characters, one per orphan byte, and a command that has
 * written only part of a character ends with one. New bytes are counted back from the end, which is
 * exact whatever came before them. A cut last character is held back until the next read; the end
 * is then placed by the window's size. Output that is not UTF-8 may lose a few
 * characters live; the tool's final result shows it whole.
 */
export function freshOutput(shown: number, read: BackgroundTaskOutput): FreshOutput | null {
  const total = read.totalBytes
  if (total <= shown) return null
  const text = read.output

  // At most three continuation bytes of a character cut by the window.
  let first = 0
  while (read.truncated && first < 3 && text[first] === REPLACEMENT) first++
  let end = text.length
  while (end > first && text[end - 1] === REPLACEMENT) end--
  let reached = total
  if (end < text.length) {
    const window = read.truncated ? READ_WINDOW_BYTES : total
    const held = window - first - Buffer.byteLength(text.slice(first, end))
    // The rest of the window cannot be the start of one character: wait for a cleaner read.
    if (held < 1 || held > 3) return null
    reached = total - held
  }
  if (reached <= shown) return null

  const wanted = reached - shown
  let counted = 0
  let index = end
  while (index > first && counted < wanted) {
    const width = text.charCodeAt(index - 1) >= 0xdc00 && text.charCodeAt(index - 1) <= 0xdfff && index - 2 >= first ? 2 : 1
    const code = text.codePointAt(index - width)!
    counted += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
    index -= width
  }
  let chunk: string
  if (counted < wanted) {
    // More was written between two reads than the window holds: mark the hole, and start at the
    // next whole line unless the window holds a single one.
    const newline = text.indexOf('\n', first)
    chunk = GAP + text.slice(newline !== -1 && newline + 1 < end ? newline + 1 : first, end)
  } else {
    // Past the boundary only when bytes before it were not UTF-8: keep the character out rather
    // than repeat one already shown.
    if (counted > wanted) index += text.codePointAt(index)! > 0xffff ? 2 : 1
    chunk = text.slice(index, end)
  }
  return { chunk, shown: reached }
}

/**
 * Reading cadence: once a second for the first minute, then less often, since a long build or
 * test run journals a row per read that brings something new.
 */
export function readDelay(elapsedMs: number): number {
  if (elapsedMs < 60_000) return 1_000
  if (elapsedMs < 300_000) return 2_000
  return 5_000
}

interface FollowedShell {
  toolCallId: string
  startedAt: number
  shown: number
  timer: ReturnType<typeof setTimeout> | null
}

/**
 * Follows foreground shells until their call returns. Every way a shell stops being followed (its
 * end, its call's result, a move to the background, the runner stopping) goes through `forget`: a
 * read still in flight then emits nothing, so no output lands after the call's final result.
 */
export class LiveShellOutput {
  private readonly shells = new Map<string, FollowedShell>()

  constructor(
    private readonly read: (taskId: string) => Promise<BackgroundTaskOutput | null>,
    private readonly emit: (toolCallId: string, chunk: string) => void,
    private readonly now: () => number = Date.now,
  ) {}

  /** Starts reading at once: the task is registered a few seconds in, with output already written. */
  follow(taskId: string, toolCallId: string): void {
    if (this.shells.has(taskId)) return
    const shell: FollowedShell = { toolCallId, startedAt: this.now(), shown: 0, timer: null }
    this.shells.set(taskId, shell)
    detach(this.poll(taskId, shell), 'reading live shell output')
  }

  forgetTask(taskId: string): void {
    const shell = this.shells.get(taskId)
    if (!shell) return
    if (shell.timer) clearTimeout(shell.timer)
    this.shells.delete(taskId)
  }

  forgetCall(toolCallId: string): void {
    for (const [taskId, shell] of this.shells) {
      if (shell.toolCallId === toolCallId) this.forgetTask(taskId)
    }
  }

  forgetAll(): void {
    for (const taskId of [...this.shells.keys()]) this.forgetTask(taskId)
  }

  private async poll(taskId: string, shell: FollowedShell): Promise<void> {
    shell.timer = null
    const read = await this.read(taskId).catch(() => null)
    if (this.shells.get(taskId) !== shell) return
    // Refused: the CLI no longer knows the task.
    if (read === null) {
      this.forgetTask(taskId)
      return
    }
    const fresh = freshOutput(shell.shown, read)
    if (fresh) {
      shell.shown = fresh.shown
      if (fresh.chunk) this.emit(shell.toolCallId, fresh.chunk)
    }
    shell.timer = setTimeout(() => detach(this.poll(taskId, shell), 'reading live shell output'), readDelay(this.now() - shell.startedAt))
    shell.timer.unref()
  }
}
