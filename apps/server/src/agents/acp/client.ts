import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { launchOf } from '../launch.js'
import { exitsWithin, groupEmptiesWithin, killTree } from '../../platform/process-tree.js'
import { inSessionScope } from '../../platform/session-scopes.js'
import { Socket } from 'node:net'
import type { Readable } from 'node:stream'
import { setImmediate as loopTurn } from 'node:timers/promises'
import type { InitializeRequest, InitializeResponse } from '@agentclientprotocol/sdk'
import { RunnerExitTimeout } from '../session-close.js'
import { detach } from '../../detach.js'
import { subsystemLogger, type Logger } from '../../logging/logger.js'

/** Newline-delimited stdio JSON-RPC Agent Client Protocol used by editors such as Zed and Grok's `grok agent stdio`. Handwritten transport with official SDK types rather than `ClientSideConnection`, whose zod validation would reject agent-specific session/update variants (`_x.ai/…`) instead of showing unknown notices once. Like Codex app-server: minimal transport without business logic; runners decide translations. */

/** Default request timeout; turn-long `session/prompt` has none. */
const REQUEST_TIMEOUT_MS = 30_000

/** A stop, counted from the end of the agent's input: SIGTERM, SIGKILL, then its exit is given up on. */
const TERM_AFTER_MS = 2_000
const KILL_AFTER_MS = 5_000
const GIVE_UP_AFTER_MS = 7_000

/** How long a broken input waits for the exit it most often comes from. */
const EXIT_AFTER_BROKEN_INPUT_MS = 1_000

/** Retains RPC codes: agent rejections are not transport failures. */
export class AcpRpcError extends Error {
  /** `codeSent` is false when the agent's error held no code: `code` then only stands in for it. */
  constructor(message: string, readonly code: number, readonly data?: unknown, readonly codeSent = true) {
    super(message)
    this.name = 'AcpRpcError'
  }
}

type RpcId = string | number

interface PendingCall {
  method: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout | null
}

export interface AcpClientOptions {
  /** Short CLI name prefixing stderr logs. */
  label: string
  binary: string
  args: string[]
  cwd?: string
  env?: NodeJS.ProcessEnv
  /** Agent notifications (session/update and its underscore-prefixed extensions). */
  onNotification?: (method: string, params: unknown) => void
  /** Agent requests needing replies: `session/request_permission` and unsupported capabilities. Exceptions become RPC errors. */
  onRequest?: (method: string, params: unknown) => Promise<unknown>
  /** Unexpected process death outside requested `close()`; see `CodexClientOptions.onExit`. */
  onExit?: (code: number | null, stderrTail: string) => void
  /** Login services consume OAuth URLs privately instead of logging them. */
  onStderr?: (text: string) => void
  /** The same for its output: a line that is no frame, without the secrets `redact` hides. */
  onStrayLine?: (line: string) => void
  /**
   * Hides secrets in what the agent writes outside the protocol: its stderr, hence the exit reason and
   * what `onStderr` and `onExit` receive, and the output lines that are no frame. It is given whole
   * lines, since a value can be cut between two chunks, and at the end what follows the last one; but
   * not always all the lines a value spans: one of several (a private key) has to be recognised by each
   * of them. Frames are left to whoever reads them, the errors the agent answers included.
   */
  redact?: (text: string) => string
  /**
   * The agent leads a process group, and a stop that has to signal it ends that group: a signal to the
   * agent alone orphans what a launcher such as npx started. Windows has no groups and walks the tree.
   */
  group?: boolean
}

/** Retained stderr explaining startup deaths. */
const STDERR_TAIL_CHARS = 4_000

/**
 * The last lines a CLI wrote to stderr before dying, or '' when it wrote nothing. A CLI that
 * refuses to start says why there (Copilot 1.0.129 exits on a malformed `settings.json` with
 * the file to fix), and without it the conversation only shows an exit code.
 */
export function exitReason(stderrTail: string): string {
  return stderrTail.trim().split('\n').map((line) => line.trim()).filter(Boolean).slice(-3).join('\n').slice(-600)
}

/**
 * Hands over the whole lines of `stream`, and what follows the last one once it ends or at a `flush`;
 * a `stop` drops it. Cut at `\n` alone: from Node 24 on, `readline` also cuts at U+2028 and U+2029,
 * which JSON allows inside a string, and a frame holding one was lost.
 */
function readLines(stream: Readable, onLines: (lines: string[]) => void): { flush: () => void; stop: () => void } {
  let rest = ''
  const onData = (text: string) => {
    // Only the new text is searched: a large frame comes in hundreds of chunks.
    const lines = text.split('\n')
    lines[0] = rest + lines[0]
    rest = lines.pop()!
    if (lines.length > 0) onLines(lines)
  }
  const flush = () => {
    const last = rest
    rest = ''
    if (last) onLines([last])
  }
  // The stream decodes, so that a character cut between two chunks stays whole.
  stream.setEncoding('utf8').on('data', onData).on('end', flush)
  return { flush, stop: () => { rest = ''; stream.off('data', onData).off('end', flush) } }
}

/**
 * Resolves once everything an agent has already written is read. The first turn of the loop can end
 * without a look at the pipes; the second cannot.
 */
export async function outputRead(): Promise<void> {
  await loopTurn()
  await loopTurn()
}

export class AcpClient {
  private readonly child: ChildProcessWithoutNullStreams
  private readonly exited: Promise<void>
  private readonly stopReading: (() => void)[] = []
  private readonly pending = new Map<number, PendingCall>()
  private nextId = 1
  private closed = false
  private waitingForExit: Promise<void> | null = null
  /** Whether the group was signalled: from then on, the agent's own exit no longer ends the stop. */
  private groupSignalled = false
  private stderrTail = ''
  /** Under the client's label (`grok`, `antigravity-catalog`…): its stderr and protocol oddities. */
  private readonly logger: Logger

  constructor(private readonly options: AcpClientOptions) {
    this.logger = subsystemLogger(options.label)
    const launch = launchOf(options.binary)
    const scoped = inSessionScope(launch.command, [...launch.args, ...options.args], options.env)
    this.child = spawn(scoped.command, scoped.args, {
      cwd: options.cwd,
      env: scoped.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      // On Windows this would open a console, and `taskkill /T` needs no group.
      detached: options.group === true && process.platform !== 'win32',
    })
    this.exited = new Promise((resolve) => this.child.once('exit', () => resolve()))

    const { redact } = options
    const stderr = redact ? readLines(this.child.stderr, (lines) => this.keepStderr(`${redact(lines.join('\n'))}\n`)) : null
    // The last words of an agent may have no line end, where a frame cut short is worth nothing.
    if (stderr) this.stopReading.push(() => { stderr.flush(); stderr.stop() })
    else this.child.stderr.on('data', (chunk: Buffer) => this.keepStderr(chunk.toString()))

    this.stopReading.push(readLines(this.child.stdout, (lines) => {
      for (const line of lines) this.handleLine(line)
    }).stop)

    const left = (code: number | null) => {
      // A child that inherited stderr keeps it open: its end would come after the reason given here.
      stderr?.flush()
      // A login service keeps its stderr private (it carries OAuth URLs), so its reason stays out.
      const reason = options.onStderr ? '' : exitReason(this.stderrTail)
      this.fail(new Error(`${options.label} stopped (code ${code ?? 'unknown'})${reason ? `: ${reason}` : '.'}`), code)
    }
    this.child.on('exit', (code) => {
      // Node looks at all its children when one ends: an exit can be told before the last words are read.
      if (options.group) detach(outputRead().then(() => left(code)), 'reading the last words of an ACP agent')
      else left(code)
    })
    this.child.on('error', (error) => this.fail(error))
    this.child.stdin.on('error', (error) => {
      if (!options.group) this.fail(error)
      // The exit says more than EPIPE does: its code, and what the agent wrote before it left.
      else detach(exitsWithin(this.exited, EXIT_AFTER_BROKEN_INPUT_MS).then(outputRead).then(() => this.fail(error)), 'waiting for the exit of an ACP agent')
    })
  }

  get pid(): number | undefined {
    return this.child.pid
  }

  private keepStderr(text: string): void {
    this.stderrTail = (this.stderrTail + text).slice(-STDERR_TAIL_CHARS)
    if (this.options.onStderr) this.options.onStderr(text)
    else this.logger.info({ stderr: text.trimEnd() }, 'CLI stderr')
  }

  private releaseOutput(): void {
    for (const stop of this.stopReading) stop()
    this.child.stderr.removeAllListeners('data')
    // A surviving service can still write the inherited pipes. Drain them without keeping
    // this Node instance or its session callbacks alive for the lifetime of the service.
    for (const stream of [this.child.stdout, this.child.stderr]) {
      stream.resume()
      if (stream instanceof Socket) stream.unref()
    }
  }

  private fail(error: Error, code: number | null = null): void {
    if (this.closed) return
    this.closed = true
    this.releaseOutput()
    // When it exited, there is nothing to end; when its input broke, that is the end of input a stop starts with.
    if (this.options.group) detach(this.endGroup(), 'stopping an ACP agent')
    else this.child.kill()
    this.rejectAll(error)
    this.options.onExit?.(code, this.stderrTail)
  }

  private handleLine(line: string): void {
    if (!line.trim()) return

    let message: { id?: RpcId | null; method?: string; params?: unknown; result?: unknown; error?: unknown }
    try {
      const parsed: unknown = JSON.parse(line)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid RPC object')
      message = parsed as typeof message
      if (message.method !== undefined && typeof message.method !== 'string') throw new Error('Invalid RPC method')
    } catch {
      const { redact, onStrayLine } = this.options
      const text = line.trimEnd()
      const shown = redact?.(text) ?? text
      if (onStrayLine) onStrayLine(shown)
      else this.logger.warn({ line: shown.slice(0, 200) }, 'ignored non-JSON line')
      return
    }

    const hasId = message.id !== undefined && message.id !== null
    if (hasId && message.method === undefined) {
      if (typeof message.id !== 'number') return // Our requests use numeric IDs.
      const call = this.pending.get(message.id)
      if (!call) return
      this.pending.delete(message.id)
      if (call.timer) clearTimeout(call.timer)
      if (message.error !== undefined) {
        const error = message.error as { message?: string; code?: number; data?: unknown } | null
        call.reject(new AcpRpcError(
          error?.message ?? JSON.stringify(message.error), error?.code ?? -32000, error?.data, typeof error?.code === 'number',
        ))
      } else call.resolve(message.result ?? null)
      return
    }

    if (message.method !== undefined && hasId) {
      detach(this.answerRequest(message.id as RpcId, message.method, message.params), 'answering an ACP request')
      return
    }

    if (message.method !== undefined) this.options.onNotification?.(message.method, message.params)
  }

  private async answerRequest(id: RpcId, method: string, params: unknown): Promise<void> {
    const handler = this.options.onRequest
    if (!handler) {
      this.write({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } })
      return
    }
    try {
      const result = await handler(method, params)
      this.write({ jsonrpc: '2.0', id, result: result ?? null })
    } catch (err) {
      this.write({
        jsonrpc: '2.0',
        id,
        error: {
          code: err instanceof AcpRpcError ? err.code : -32603,
          message: err instanceof Error ? err.message : String(err),
        },
      })
    }
  }

  private write(payload: unknown): void {
    if (this.closed) return
    this.child.stdin.write(`${JSON.stringify(payload)}\n`)
  }

  /** Calls agent methods. `timeoutMs: null` permits unbounded requests, notably `session/prompt`, whose response arrives only at turn completion. */
  request<T>(method: string, params: unknown, timeoutMs: number | null = REQUEST_TIMEOUT_MS): Promise<T> {
    if (this.closed) return Promise.reject(new Error(`Le client ${this.options.label} est fermé.`))

    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      const timer = timeoutMs === null
        ? null
        : setTimeout(() => {
            this.pending.delete(id)
            reject(new Error(`Délai dépassé sur ${method}.`))
          }, timeoutMs)
      this.pending.set(id, { method, resolve: resolve as (value: unknown) => void, reject, timer })
      this.write({ jsonrpc: '2.0', id, method, params })
    })
  }

  notify(method: string, params: unknown): void {
    this.write({ jsonrpc: '2.0', method, params })
  }

  /**
   * Handshake advertises neither filesystem nor terminals: agents retain native tools on the same server disk Sillage would access, avoiding redundant delegation round trips.
   * `capabilities` adds what one agent needs announced (forms it may send, vendor `_meta`).
   * With `exact` it is the whole announcement: an unknown agent may read `terminal: false` as support (deepagents does).
   */
  initialize(
    clientInfo: { name: string; title?: string; version: string },
    capabilities: Record<string, unknown> = {},
    { exact = false, timeoutMs }: { exact?: boolean; timeoutMs?: number } = {},
  ): Promise<InitializeResponse> {
    const params: InitializeRequest = {
      protocolVersion: 1,
      clientCapabilities: exact ? capabilities : { fs: { readTextFile: false, writeTextFile: false }, terminal: false, ...capabilities },
      clientInfo,
    }
    return this.request<InitializeResponse>('initialize', params, timeoutMs)
  }

  private rejectAll(error: Error): void {
    for (const call of this.pending.values()) {
      if (call.timer) clearTimeout(call.timer)
      call.reject(error)
    }
    this.pending.clear()
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.releaseOutput()
    // EOF gives the CLI time to commit native history before it is signalled.
    this.child.stdin.end()
    if (this.options.group) detach(this.endGroup(), 'stopping an ACP agent')
    else {
      const child = this.child
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill()
      }, TERM_AFTER_MS).unref()
    }
    this.rejectAll(new Error(`Client ${this.options.label} fermé.`))
  }

  /** Native SQLite histories must be closed before another account resumes them. */
  async closeAndWait(): Promise<void> {
    if (this.options.group) {
      this.close()
      return this.endGroup()
    }
    if (!this.child.pid || this.child.exitCode !== null || this.child.signalCode !== null) {
      this.close()
      return
    }
    if (this.waitingForExit) return this.waitingForExit
    // A descendant can keep the pipes open indefinitely. The CLI's exit is the point at
    // which its SQLite handles are gone. Never signal unrelated work holding its stdio.
    const child = this.child
    this.waitingForExit = new Promise<void>((resolve, reject) => {
      const force = setTimeout(() => child.kill('SIGKILL'), KILL_AFTER_MS)
      const deadline = setTimeout(() => {
        cleanup()
        reject(this.exitTimeout())
      }, GIVE_UP_AFTER_MS)
      const onExit = () => { cleanup(); resolve() }
      function cleanup() {
        clearTimeout(force)
        clearTimeout(deadline)
        child.off('exit', onExit)
      }
      child.once('exit', onExit)
      this.close()
    }).finally(() => { this.waitingForExit = null })
    return this.waitingForExit
  }

  private exitTimeout(): RunnerExitTimeout {
    return new RunnerExitTimeout(`Could not confirm that ${this.options.label} (PID ${this.child.pid}) stopped.`)
  }

  /**
   * Ends the group once, whoever asks first. Only an end that was not confirmed can be asked for
   * again: the PID of a group that has ended may belong to someone else.
   */
  private endGroup(): Promise<void> {
    this.waitingForExit ??= this.stopGroup().then((ended) => {
      if (ended) return
      this.waitingForExit = null
      throw this.exitTimeout()
    })
    return this.waitingForExit
  }

  /**
   * Ends an agent whose input has ended, with everything in its group, and tells whether nothing is
   * left. When the end of input was enough nothing is signalled: a server the agent left running on
   * purpose survives.
   */
  private async stopGroup(): Promise<boolean> {
    const { pid } = this.child
    if (pid === undefined) return true
    // `taskkill` has no gentle signal: there, the agent gets the whole wait to leave by itself.
    const windows = process.platform === 'win32'
    const gone = (ms: number) => windows ? exitsWithin(this.exited, ms) : groupEmptiesWithin(pid, ms)
    if (this.groupSignalled) {
      // Asked again: what was stuck may have ended since, and its PID belong to someone else.
      if (await gone(0)) return true
    } else {
      if (await exitsWithin(this.exited, windows ? KILL_AFTER_MS : TERM_AFTER_MS)) return true
      this.groupSignalled = true
      if (!windows) {
        killTree(pid, 'SIGTERM')
        if (await gone(KILL_AFTER_MS - TERM_AFTER_MS)) return true
      }
    }
    killTree(pid, 'SIGKILL')
    return gone(GIVE_UP_AFTER_MS - KILL_AFTER_MS)
  }
}
