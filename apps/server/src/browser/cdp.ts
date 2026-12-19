import { EventEmitter } from 'node:events'

/** A browser on this machine accepts a connection at once, or is in trouble. */
const OPEN_MS = 10_000
/** Longest wait for an answer, unless the caller knows better: a slow one is a browser in trouble. */
const ANSWER_MS = 30_000

/** A command the browser did not answer in time; it may still run it. */
export class CdpTimeout extends Error {}

/** The connection closed before the answer: the browser quit, crashed or was closed. */
export class CdpClosed extends Error {
  constructor() {
    super('DevTools connection closed')
  }
}

/**
 * The daemon's own DevTools connection to a browser, separate from the agent's: Chromium accepts
 * several clients, so the live view and takeover never go through Playwright and never disturb it.
 * Flat sessions: page commands carry the `sessionId` of `Target.attachToTarget({ flatten: true })`.
 * Node's built-in WebSocket client (Node 22+), so `ws` need not become a direct dependency.
 *
 * Every wait is bounded (card #253): a browser that stopped answering held whatever asked it for
 * ever, and behind it the checks of every other profile's sites.
 */
export class CdpConnection extends EventEmitter {
  private nextId = 1
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout | undefined }>()

  private constructor(private readonly socket: WebSocket) {
    super()
    socket.addEventListener('message', (event) => {
      let message: { id?: number; method?: string; params?: unknown; sessionId?: string; result?: unknown; error?: { message: string } }
      try {
        message = JSON.parse(String(event.data))
      } catch {
        return
      }
      if (message.id !== undefined) {
        const waiter = this.pending.get(message.id)
        if (!waiter) return
        this.pending.delete(message.id)
        clearTimeout(waiter.timer)
        if (message.error) waiter.reject(new Error(message.error.message))
        else waiter.resolve(message.result)
        return
      }
      if (message.method) this.emit('event', message.method, message.params ?? {}, message.sessionId ?? null)
    })
    socket.addEventListener('close', () => {
      for (const waiter of this.pending.values()) {
        clearTimeout(waiter.timer)
        waiter.reject(new CdpClosed())
      }
      this.pending.clear()
      this.emit('close')
    })
  }

  static open(url: string, timeoutMs = OPEN_MS): Promise<CdpConnection> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url)
      const timer = setTimeout(() => {
        reject(new CdpTimeout(`The browser's DevTools did not answer at ${url} within ${timeoutMs / 1000} s.`))
        socket.close()
      }, timeoutMs)
      socket.addEventListener('open', () => {
        clearTimeout(timer)
        resolve(new CdpConnection(socket))
      }, { once: true })
      socket.addEventListener('error', () => {
        clearTimeout(timer)
        reject(new Error(`Cannot reach the browser's DevTools at ${url}`))
      }, { once: true })
    })
  }

  /** `timeoutMs` 0 waits for as long as the connection lasts: a person's navigation to a slow site. */
  send<T = unknown>(method: string, params: Record<string, unknown> = {}, sessionId?: string | null, timeoutMs = ANSWER_MS): Promise<T> {
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new CdpClosed())
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      const timer = timeoutMs > 0
        ? setTimeout(() => {
          this.pending.delete(id)
          reject(new CdpTimeout(`The browser did not answer ${method} within ${timeoutMs / 1000} s.`))
        }, timeoutMs)
        : undefined
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer })
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  }

  close(): void {
    this.socket.close()
  }
}
