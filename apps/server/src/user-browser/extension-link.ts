import type { WebSocket as ServerSocket } from 'ws'
import { userBrowserEventSchema, type UserBrowserEvent, type UserBrowserMethod, type UserBrowserRequests } from '@sillage/protocol'

/** Long enough for a slow page command, short enough that a vanished browser fails a tool call. */
const REQUEST_TIMEOUT_MS = 30_000

/** A refusal from the extension, with its stable code (`switched_off`, `held_by_other`…). */
export class UserBrowserError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
  }
}

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

/** One authenticated extension: requests out, answers and events in. */
export class ExtensionLink {
  enabled: boolean
  /** When the user last turned the switch on: the freshest one is the browser they mean. */
  enabledAt: number
  private nextId = 1
  private readonly pending = new Map<number, Pending>()
  private readonly listeners = new Set<(event: UserBrowserEvent) => void>()
  private readonly closeListeners = new Set<() => void>()
  private closed = false

  constructor(
    private readonly socket: ServerSocket,
    readonly deviceId: string,
    readonly userId: string,
    /** Follows renames, so tool output and refusals use the name the user knows. */
    public label: string,
    readonly userAgent: string,
    readonly version: string,
    enabled: boolean,
    /** Chrome's “Allow User Scripts” switch, which the in-page engine needs; follows state events. */
    public userScripts: boolean,
  ) {
    this.enabled = enabled
    this.enabledAt = enabled ? Date.now() : 0
    socket.on('message', (raw: Buffer) => this.receive(raw.toString()))
    socket.on('close', () => this.dispose())
    socket.on('error', () => this.dispose())
  }

  get isOpen(): boolean {
    return !this.closed
  }

  send<M extends UserBrowserMethod>(method: M, params: UserBrowserRequests[M]['params']): Promise<UserBrowserRequests[M]['result']> {
    if (this.closed) return Promise.reject(new UserBrowserError('offline', 'The browser disconnected from Sillage.'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new UserBrowserError('timeout', `The browser did not answer ${method} in time.`))
      }, REQUEST_TIMEOUT_MS)
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }

  onEvent(listener: (event: UserBrowserEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  onClose(listener: () => void): void {
    if (this.closed) listener()
    else this.closeListeners.add(listener)
  }

  close(code: number, reason: string): void {
    this.socket.close(code, reason)
    this.dispose()
  }

  private receive(text: string): void {
    let message: { id?: unknown; result?: unknown; error?: { code?: string; message?: string }; event?: unknown }
    try {
      message = JSON.parse(text)
    } catch {
      return
    }
    if (typeof message.id === 'number') {
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      clearTimeout(pending.timer)
      if (message.error) pending.reject(new UserBrowserError(message.error.code ?? 'failed', message.error.message ?? 'The browser refused.'))
      else pending.resolve(message.result)
      return
    }
    if (message.event === 'ping') return
    const parsed = userBrowserEventSchema.safeParse(message)
    if (!parsed.success) return
    if (parsed.data.event === 'state') {
      if (parsed.data.params.enabled && !this.enabled) this.enabledAt = Date.now()
      this.enabled = parsed.data.params.enabled
      if (parsed.data.params.userScripts !== undefined) this.userScripts = parsed.data.params.userScripts
    }
    for (const listener of this.listeners) listener(parsed.data)
  }

  private dispose(): void {
    if (this.closed) return
    this.closed = true
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new UserBrowserError('offline', 'The browser disconnected from Sillage.'))
    }
    this.pending.clear()
    for (const listener of this.closeListeners) listener()
    this.closeListeners.clear()
  }
}
