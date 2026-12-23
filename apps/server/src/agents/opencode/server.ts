import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { launchOf } from '../launch.js'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import type { Event } from '@sillage/opencode-bindings'
import { assertSupportedOpencode, type OpencodeGeneration } from './version-guard.js'
import { detach } from '../../detach.js'
import { stopProcess, STOP_GRACE_MS } from '../../platform/process-tree.js'
import { inSessionScope } from '../../platform/session-scopes.js'
import { subsystemLogger } from '../../logging/logger.js'

/**
 * opencode serve and HTTP client.
 *
 * No stdio protocol like Codex: HTTP API, SSE event stream. Module owns process/requests/stream
 * without business logic, like CodexAppServerClient.
 *
 * Both server generations share this transport: same `serve` flags, announcement, Basic
 * authentication and SSE framing. They differ in the stream path (1.x `GET /event`, probed
 * 1.18.25/1.19.0/1.19.3; 2.x `GET /api/event`, probed 2.4.1) and in the password variable, which
 * 2.x renamed. Routes are the runners' business.
 */

const START_TIMEOUT_MS = 30_000
const REQUEST_TIMEOUT_MS = 30_000
/** Stream reconnect attempts before declaring server lost. */
const MAX_STREAM_RETRIES = 5

/** Preserve HTTP status: opencode rejection is not transport failure. */
export class OpencodeHttpError extends Error {
  constructor(message: string, readonly status: number, readonly body: unknown) {
    super(message)
    this.name = 'OpencodeHttpError'
  }
}

export interface OpencodeServerOptions<E = Event> {
  binary: string
  /** Server API to speak; 1 when omitted. */
  generation?: OpencodeGeneration
  cwd: string
  env?: NodeJS.ProcessEnv
  /**
   * OPENCODE_CONFIG_CONTENT injected over machine config, in the spoken generation's document
   * format (1.x `Config`, 2.x `Opencode2Config`). Only per-conversation channel: POST /mcp etc
   * affect whole instance; user files untouched.
   */
  config: object
  /** Stream events. Without handler stream stays unopened: probes do not need it. */
  onEvent?: (event: E) => void
  /**
   * Reconnected stream after interruption. Events during gap lost; caller must reread tracked
   * state.
   */
  onReconnect?: () => void
  /** Unexpected process death or permanently lost stream outside requested close(). */
  onExit?: (code: number | null) => void
  /** Between SIGTERM and SIGKILL when the server is stopped; tests shorten it. */
  stopGraceMs?: number
}

export class OpencodeServer<E = Event> {
  private closed = false
  /** Close current stream connection, one per attachment. */
  private connection = new AbortController()
  /** reloadInstance-requested reconnect, resolved at first event. */
  private restart: (() => void) | null = null
  /** The process's end, once asked for: `close` after a failure waits for the same one. */
  private ending: Promise<void> | null = null

  private constructor(
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly baseUrl: string,
    private readonly authorization: string,
    private readonly options: OpencodeServerOptions<E>,
  ) {}

  /** SSE path of the spoken generation. */
  private get eventPath(): string {
    return this.options.generation === 2 ? '/api/event' : '/event'
  }

  /**
   * Start server, wait for listening with stream connected.
   *
   * Choose port here: --port 0 picks 4096 when apparently free, even while previous conversation
   * server shuts down. Observed settings restart: new server announced 4096, first connection cut.
   * Per-process password prevents any local program driving session through port.
   */
  static async start<E = Event>(options: OpencodeServerOptions<E>): Promise<OpencodeServer<E>> {
    // Single launch point for sessions/catalog/commands/forks: reject opencode 2 everywhere rather
    // than run silently.
    await assertSupportedOpencode(options.binary)
    const password = randomBytes(24).toString('hex')
    const launch = launchOf(options.binary)
    const env = {
      ...(options.env ?? process.env),
      OPENCODE_CONFIG_CONTENT: JSON.stringify(options.config),
      // 1.x reads the first name, 2.x the second and ignores the first. Without its own password
      // 2.x refuses every route, its OpenAPI document included (probed 2.4.1).
      OPENCODE_SERVER_PASSWORD: password,
      OPENCODE_PASSWORD: password,
    }
    const serve = (port: number) => {
      const scoped = inSessionScope(launch.command, [...launch.args, 'serve', '--port', String(port), '--hostname', '127.0.0.1'], env)
      return spawn(scoped.command, scoped.args, { windowsHide: true, cwd: options.cwd, env: scoped.env, stdio: ['pipe', 'pipe', 'pipe'] })
    }

    // The free port is released before opencode binds it, so another process can take it in
    // between (seen under load). Only that failure is worth another port.
    let child = serve(await freePort())
    let baseUrl: string
    for (let attempt = 1; ; attempt++) {
      try {
        baseUrl = await listeningUrl(child)
        break
      } catch (err) {
        // Usually gone already (a port clash ends it); one that never announced is ended before
        // the failure is reported, so no server is left behind it.
        await endProcess(child, options.stopGraceMs)
        if (attempt >= PORT_ATTEMPTS || !isPortClash(err instanceof StartupError ? err.output : String(err))) throw err
        child = serve(await freePort())
      }
    }

    // After announcement output serves diagnostics only.
    const logger = subsystemLogger('opencode')
    const relay = (chunk: Buffer) => logger.info({ output: chunk.toString().trimEnd() }, 'CLI output')
    child.stdout.on('data', relay)
    child.stderr.on('data', relay)

    const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`
    const server = new OpencodeServer<E>(child, baseUrl, authorization, options)
    child.on('exit', (code) => server.fail(code))
    child.on('error', () => server.fail(null))

    if (options.onEvent) {
      try {
        await server.openStream()
      } catch (err) {
        await server.close()
        throw err
      }
    }
    return server
  }

  private fail(code: number | null): void {
    if (this.closed) return
    this.closed = true
    this.connection.abort()
    // Gone already when it exited; ended in the background when only its stream was lost.
    detach(this.end(), 'stopping opencode serve')
    this.options.onExit?.(code)
  }

  /** Ends the process once, whoever asks first. */
  private end(): Promise<void> {
    this.ending ??= endProcess(this.child, this.options.stopGraceMs)
    return this.ending
  }

  /** Connect stream, return at first server.connected: earlier requests would lose initial events. */
  private async openStream(): Promise<void> {
    const body = await this.connectStream()
    let connected!: () => void
    const ready = new Promise<void>((resolve) => { connected = resolve })
    detach(this.consume(body, connected), 'reading the CLI stream')
    await ready
  }

  private async connectStream(): Promise<ReadableStream<Uint8Array>> {
    this.connection = new AbortController()
    const response = await fetch(`${this.baseUrl}${this.eventPath}`, {
      headers: { accept: 'text/event-stream', authorization: this.authorization },
      signal: this.connection.signal,
    })
    if (!response.ok || !response.body) {
      throw new OpencodeHttpError(`GET ${this.eventPath} a répondu ${response.status}.`, response.status, null)
    }
    return response.body
  }

  private async consume(first: ReadableStream<Uint8Array>, connected: () => void): Promise<void> {
    let body = first
    let retries = 0
    let onFirstFrame = connected
    while (!this.closed) {
      try {
        await this.readFrames(body, () => {
          retries = 0
          onFirstFrame()
        })
      } catch {
        // Stream failure treated as end, followed by reconnect.
      }
      if (this.closed) return

      // Stream silent but process alive: reconnect rather than lose session; after attempts declare
      // server lost. Requested disconnection neither counts as failure nor waits.
      if (this.restart === null) {
        if (++retries > MAX_STREAM_RETRIES) return this.fail(null)
        await new Promise((resolve) => setTimeout(resolve, 200 * retries))
        if (this.closed) return
      }
      try {
        body = await this.connectStream()
      } catch {
        // Retry next iteration with longer delay.
        body = new ReadableStream({ start: (controller) => controller.close() })
        continue
      }
      const requested = this.restart
      this.restart = null
      onFirstFrame = requested ?? (() => {})
      if (!requested) this.options.onReconnect?.()
    }
  }

  /**
   * Reload config through POST /instance/dispose: skills/agents/commands. Database sessions
   * unaffected. 1.x only: 2.x reloads through `POST /api/location/reload` and keeps its stream.
   *
   * Probed: existing stream stays attached to disposed instance, silently open.
   * Disconnect/reconnect, wait first event like startup. Idle only: active turns die with instance.
   */
  async reloadInstance(): Promise<void> {
    await this.post('/instance/dispose')
    if (!this.options.onEvent || this.closed) return
    await new Promise<void>((resolve) => {
      this.restart = resolve
      this.connection.abort()
    })
  }

  /** SSE frames: data: lines terminated by blank line. Ignore rest. */
  private async readFrames(body: ReadableStream<Uint8Array>, onFrame: () => void): Promise<void> {
    const decoder = new TextDecoder()
    let buffer = ''
    for await (const chunk of body) {
      buffer += decoder.decode(chunk, { stream: true })
      let end: number
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        const data = frame
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n')
        if (!data) continue

        let event: E
        try {
          event = JSON.parse(data) as E
        } catch {
          subsystemLogger('opencode').warn({ frame: data.slice(0, 200) }, 'ignored unreadable SSE frame')
          continue
        }
        onFrame()
        this.options.onEvent?.(event)
      }
    }
  }

  /**
   * JSON request. Null timeoutMs for turn-duration /command,/summarize: limiting would cut
   * responses returned only at end.
   */
  async request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    timeoutMs: number | null = REQUEST_TIMEOUT_MS,
    /** The caller gave up (a side question closed): the request is dropped like on a timeout. */
    abort?: AbortSignal,
  ): Promise<T> {
    if (this.closed) throw new Error('Le serveur opencode est fermé.')
    const timeout = timeoutMs === null ? undefined : AbortSignal.timeout(timeoutMs)
    const signal = timeout && abort ? AbortSignal.any([timeout, abort]) : timeout ?? abort

    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        authorization: this.authorization,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })

    const text = await response.text()
    let parsed: unknown = null
    try {
      parsed = text ? JSON.parse(text) : null
    } catch {
      parsed = text
    }
    if (!response.ok) {
      throw new OpencodeHttpError(describeFailure(method, path, response.status, parsed), response.status, parsed)
    }
    return parsed as T
  }

  get<T>(path: string): Promise<T> {
    return this.request<T>('GET', path)
  }

  post<T>(path: string, body: unknown = {}, timeoutMs?: number | null, abort?: AbortSignal): Promise<T> {
    return this.request<T>('POST', path, body, timeoutMs, abort)
  }

  /**
   * Stops the server and resolves once its process has exited, bounded (`stopProcess`): SIGTERM,
   * then SIGKILL. Never rejects. Callers wait for it where a new server or the daemon's exit
   * follows; closed again, or after a failure, it waits for the same exit.
   */
  close(): Promise<void> {
    if (!this.closed) {
      this.closed = true
      this.connection.abort()
      // Pending reload must not hang on stream that will never arrive.
      this.restart?.()
    }
    return this.end()
  }
}

/** `stopProcess`, saying when even SIGKILL did not end the server: a process left behind. */
async function endProcess(child: ChildProcessWithoutNullStreams, graceMs = STOP_GRACE_MS): Promise<void> {
  if (!await stopProcess(child, { graceMs })) {
    subsystemLogger('opencode').warn({ pid: child.pid }, 'serve still running after SIGKILL, left behind')
  }
}

/** Launches tried when the chosen port is taken before opencode binds it. */
const PORT_ATTEMPTS = 3

/**
 * opencode could not bind its port. 2.x says `Failed to start server. Is port N in use?` inside
 * a ServeError, 1.19 only `Unexpected error` and `ServeError` (probed 2.4.2 and 1.19.3, port
 * already taken); Node's own wording covers the test fixtures.
 */
export function isPortClash(output: string): boolean {
  return /EADDRINUSE|address already in use|Is port \d+ in use|ServeError/i.test(output)
}

/** Startup failure keeping all the output, which the message shortens. */
class StartupError extends Error {
  constructor(message: string, readonly output: string) {
    super(message)
  }
}

/**
 * Free port requested from system then released, not reserved: if another process takes it,
 * opencode startup fails visibly.
 */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() => {
        if (address && typeof address === 'object') resolve(address.port)
        else reject(new Error('Aucun port libre obtenu du système.'))
      })
    })
  })
}

/** Address announced by opencode (“opencode server listening on http://…”). */
function listeningUrl(child: ChildProcessWithoutNullStreams): Promise<string> {
  return new Promise((resolve, reject) => {
    let output = ''
    const cleanup = () => {
      clearTimeout(timer)
      child.stdout.off('data', read)
      child.stderr.off('data', read)
      child.off('exit', onExit)
      child.off('error', onError)
    }
    const read = (chunk: Buffer) => {
      output += chunk.toString()
      const match = /listening on (http:\/\/\S+)/.exec(output)
      if (!match?.[1]) return
      cleanup()
      resolve(match[1])
    }
    const onExit = (code: number | null) => {
      cleanup()
      reject(new StartupError(`opencode serve s'est arrêté au démarrage (code ${code ?? 'inconnu'}). ${output.trim().slice(-400)}`, output))
    }
    const onError = (error: Error) => {
      cleanup()
      reject(error)
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error(`opencode serve n'a pas annoncé son adresse. ${output.trim().slice(-400)}`))
    }, START_TIMEOUT_MS)

    child.stdout.on('data', read)
    child.stderr.on('data', read)
    child.on('exit', onExit)
    child.on('error', onError)
  })
}

/** opencode errors carry message under data.message or at top level. */
function describeFailure(method: string, path: string, status: number, body: unknown): string {
  const fields = body as { data?: { message?: unknown }; message?: unknown } | null
  const detail = fields?.data?.message ?? fields?.message
  return typeof detail === 'string' && detail
    ? detail
    : `${method} ${path.split('?')[0]} a répondu ${status}.`
}
