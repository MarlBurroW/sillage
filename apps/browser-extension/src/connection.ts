import { EXTENSION_PATH, PROOF_LABELS, PROTOCOL_VERSION, protocolMismatch, type Request, type Theme } from './protocol.js'
import type { Link, Status } from './storage.js'

/**
 * Chrome 116+ keeps an extension service worker alive while its WebSocket carries traffic; the
 * idle timeout is 30 s, so a message every 20 s holds the connection (and the worker) open.
 */
const KEEPALIVE_MS = 20_000
const MAX_BACKOFF_MS = 30_000

export interface Identity {
  enabled: boolean
  userAgent: string
  version: string
  label: string
  /** The page engine's actions, so Sillage knows what this version can do. */
  actions: string[]
}

/** How to reach the instance: a link once enrolled, or a ticket to enroll with. */
export type Credentials = { kind: 'link'; link: Link } | { kind: 'ticket'; instance: string; ticket: string }

interface Callbacks {
  handle: (request: Request) => Promise<unknown>
  status: (status: Status) => void
  identity: () => Promise<Identity>
  /** The daemon accepted the ticket: store the link, then reconnect with it. */
  enrolled: (link: Link) => Promise<void>
  /** This browser's name in Sillage, from a daemon that proved itself. */
  named: (label: string) => void
  /** The account's look, from the same welcome. */
  themed: (theme: Theme) => void
  /** The extension version this Sillage hands out, from the same welcome. */
  latest: (version: string | null) => void
}

/**
 * One WebSocket to the instance. The daemon speaks first with a challenge; the extension proves it
 * knows the device secret and challenges back; the daemon must prove it too before any request is
 * served. On localhost this second proof is what stops another program that took the port.
 */
export class Connection {
  private socket: WebSocket | null = null
  private ready = false
  private backoff = 1000
  private keepalive: ReturnType<typeof setInterval> | null = null
  private retry: ReturnType<typeof setTimeout> | null = null
  private current: Credentials | null = null
  /** Credentials the daemon refused: not retried until they change, or the extension reloads. */
  private refused: string | null = null
  private refusedStatus: 'refused' | 'outdated' = 'refused'

  constructor(private readonly callbacks: Callbacks) {}

  /** Idempotent, called on every wake-up: opens a connection unless one is open or opening. */
  ensure(credentials: Credentials | null): void {
    if (!credentials) {
      this.close()
      this.callbacks.status('unlinked')
      return
    }
    const key = JSON.stringify(credentials)
    if (this.refused === key) {
      this.callbacks.status(this.refusedStatus)
      return
    }
    const same = this.current !== null && JSON.stringify(this.current) === key
    if (same && this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) return
    if (!same) this.close()
    this.current = credentials
    if (this.retry === null) this.open(credentials)
  }

  /** Sends an event once the handshake is done; dropped otherwise, the daemon resyncs on hello. */
  emit(event: string, params: object): void {
    if (this.ready && this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ event, params }))
  }

  close(): void {
    if (this.retry !== null) clearTimeout(this.retry)
    this.retry = null
    this.stopKeepalive()
    const socket = this.socket
    this.socket = null
    this.ready = false
    this.current = null
    socket?.close(1000, 'closed')
  }

  private open(credentials: Credentials): void {
    this.callbacks.status('connecting')
    const instance = credentials.kind === 'link' ? credentials.link.instance : credentials.instance
    let url: URL
    try {
      url = new URL(EXTENSION_PATH, instance)
    } catch {
      this.callbacks.status('refused')
      return
    }
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(url)
    this.socket = socket
    this.ready = false
    let ownNonce = ''

    socket.onmessage = async (event) => {
      let message: { event?: string; params?: Record<string, unknown>; id?: number; method?: string }
      try {
        message = JSON.parse(String(event.data))
      } catch {
        return
      }
      if (!this.ready) {
        if (message.event === 'challenge' && typeof message.params?.nonce === 'string') {
          // An extension updated from the store may be ahead of a self-hosted Sillage: the user then
          // needs to update Sillage instead.
          const mismatch = protocolMismatch(message.params)
          if (mismatch) {
            this.mismatch(socket, credentials, mismatch)
            return
          }
          const identity = await this.callbacks.identity()
          if (credentials.kind === 'ticket') {
            socket.send(JSON.stringify({ event: 'enroll', params: { protocol: PROTOCOL_VERSION, ticket: credentials.ticket, ...identity } }))
            return
          }
          ownNonce = randomHex(32)
          const proof = await hmac(credentials.link.secret, PROOF_LABELS.extension + message.params.nonce)
          socket.send(JSON.stringify({
            event: 'hello',
            params: { protocol: PROTOCOL_VERSION, deviceId: credentials.link.deviceId, nonce: ownNonce, proof, ...identity },
          }))
          return
        }
        if (message.event === 'enrolled' && credentials.kind === 'ticket') {
          const { deviceId, secret } = message.params as { deviceId: string; secret: string }
          await this.callbacks.enrolled({ instance: credentials.instance, deviceId, secret })
          return
        }
        if (message.event === 'welcome' && credentials.kind === 'link') {
          const expected = await hmac(credentials.link.secret, PROOF_LABELS.daemon + ownNonce)
          if (!sameHex(expected, String(message.params?.proof ?? ''))) {
            socket.close(4403, 'daemon_proof')
            return
          }
          this.ready = true
          this.backoff = 1000
          if (typeof message.params?.label === 'string') this.callbacks.named(message.params.label)
          if (message.params?.theme && typeof message.params.theme === 'object') this.callbacks.themed(message.params.theme as Theme)
          this.callbacks.latest(typeof message.params?.latest === 'string' ? message.params.latest : null)
          this.callbacks.status('connected')
          this.startKeepalive(socket)
        }
        return
      }
      if (typeof message.id !== 'number' || typeof message.method !== 'string') return
      const id = message.id
      try {
        const result = await this.callbacks.handle(message as Request)
        this.reply({ id, result: result ?? {} })
      } catch (err) {
        const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : 'failed'
        this.reply({ id, error: { code, message: err instanceof Error ? err.message : String(err) } })
      }
    }

    socket.onclose = (event) => {
      if (this.socket !== socket) return
      this.stopKeepalive()
      this.socket = null
      this.ready = false
      // 4401: unknown or revoked device, spent ticket. 4403: the daemon failed its proof or refused
      // our origin. 4426: this Sillage needs a newer extension. Retrying would not change the
      // answer; a new link or a new download will.
      if (event.code === 4401 || event.code === 4403 || event.code === 4426) {
        this.refused = JSON.stringify(credentials)
        this.refusedStatus = event.code === 4426 ? 'outdated' : 'refused'
        this.callbacks.status(this.refusedStatus)
        return
      }
      this.callbacks.status('offline')
      this.scheduleRetry()
    }
  }

  /**
   * The two sides speak different protocols. A newer Sillage needs a newer extension: refused,
   * like a 4426. An older Sillage may be updated any time: retried at the usual pace.
   */
  private mismatch(socket: WebSocket, credentials: Credentials, status: 'outdated' | 'sillageOutdated'): void {
    this.socket = null
    this.stopKeepalive()
    socket.onclose = null
    socket.close(1000, 'protocol')
    if (status === 'outdated') {
      this.refused = JSON.stringify(credentials)
      this.refusedStatus = 'outdated'
      this.callbacks.status('outdated')
      return
    }
    this.callbacks.status('sillageOutdated')
    this.backoff = MAX_BACKOFF_MS
    this.scheduleRetry()
  }

  private reply(message: object): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message))
  }

  private scheduleRetry(): void {
    const delay = this.backoff
    this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS)
    this.retry = setTimeout(() => {
      this.retry = null
      if (this.current) this.open(this.current)
    }, delay)
  }

  private startKeepalive(socket: WebSocket): void {
    this.stopKeepalive()
    this.keepalive = setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) socket.send('{"event":"ping"}')
    }, KEEPALIVE_MS)
  }

  private stopKeepalive(): void {
    if (this.keepalive !== null) clearInterval(this.keepalive)
    this.keepalive = null
  }
}

async function hmac(secretHex: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', hexBytes(secretHex), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function hexBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return bytes
}

function randomHex(bytes: number): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Compares without stopping at the first difference. */
function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}
