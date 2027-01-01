import type { TerminalClientMessage, TerminalColorsDto, TerminalServerMessage } from '@sillage/protocol'

/**
 * A terminal view's socket, kept alive across what a remote shell meets: a laptop that sleeps, a
 * phone that changes network, a server restart. It reconnects by itself and the server answers each
 * connection with a snapshot, so the view redraws from there instead of going quiet. A socket left
 * behind by sleep looks open until a write fails, which can take minutes: a ping without its pong
 * closes it sooner, and the page coming back into view checks at once.
 */

type ConnectionState =
  /** First connection, not answered yet. */
  | 'connecting'
  | 'open'
  /** Lost; the next attempt is scheduled. */
  | 'reconnecting'
  /** Over for good: the terminal is gone, or the sign-in expired. */
  | 'closed'

interface ConnectionHandlers {
  /**
   * The screen to redraw from: on each connection and whenever the server says start over.
   * `serverAnswers` says the server answers the program's queries, so this view must not.
   */
  onSnapshot(replay: string, cols: number, rows: number, exited: boolean, serverAnswers: boolean): void
  onOutput(data: string): void
  onExit(code: number): void
  /** The pty's size changed, this view's own request included. */
  onSize(cols: number, rows: number): void
  /** `reason` names why a connection is over (`unauthorized`, `terminal_not_found`) or failed. */
  onState(state: ConnectionState, reason?: string): void
}

const RETRY_DELAYS_MS = [500, 1000, 2000, 4000, 8000]
const PING_EVERY_MS = 20_000
const PONG_TIMEOUT_MS = 8_000

/** Errors after which reconnecting cannot help. */
const FINAL_ERRORS = new Set(['terminal_not_found'])

export class TerminalConnection {
  private socket: WebSocket | null = null
  private state: ConnectionState = 'connecting'
  private attempt = 0
  private retryTimer: number | null = null
  private pingTimer: number | null = null
  private pongTimer: number | null = null
  private watching = false
  private disposed = false

  constructor(
    private readonly projectId: string,
    private readonly terminalId: string,
    private readonly handlers: ConnectionHandlers,
    /** The theme, sent first on every connection (see `setColors`). */
    private colors: TerminalColorsDto,
    private readonly linkId?: string,
  ) {
    window.addEventListener('online', this.checkNow)
    document.addEventListener('visibilitychange', this.checkNow)
    this.connect()
  }

  private setState(state: ConnectionState, reason?: string): void {
    this.state = state
    this.handlers.onState(state, reason)
  }

  private connect(): void {
    if (this.disposed) return
    this.retryTimer = null
    const socket = new WebSocket(
      `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}` +
        (this.linkId ? '/api/machines/links/' + encodeURIComponent(this.linkId) : '/api/projects/' + encodeURIComponent(this.projectId)) +
        '/terminal?terminalId=' + encodeURIComponent(this.terminalId),
    )
    this.socket = socket

    socket.onopen = () => {
      this.attempt = 0
      // First, always: it also tells the server this view leaves query answers to it.
      this.send({ t: 'colors', colors: this.colors })
      // The server forgets a viewer's state with its socket.
      this.send({ t: 'watching', watching: this.watching })
      this.schedulePing()
    }

    socket.onmessage = (event) => {
      let message: TerminalServerMessage
      try {
        message = JSON.parse(String(event.data)) as TerminalServerMessage
      } catch {
        return
      }
      switch (message.t) {
        case 'ready':
          if (this.state !== 'open') this.setState('open')
          this.handlers.onSnapshot(message.replay, message.cols, message.rows, message.exited, message.answers === true)
          break
        case 'output':
          this.handlers.onOutput(message.data)
          break
        case 'exit':
          this.handlers.onExit(message.code)
          break
        case 'size':
          this.handlers.onSize(message.cols, message.rows)
          break
        case 'pong':
          this.answered()
          break
        case 'error':
          // A server older than this page refuses messages it does not know (ping, watching): its
          // refusal still proves the socket alive.
          if (message.code === 'bad_message') {
            this.answered()
            break
          }
          if (FINAL_ERRORS.has(message.code)) this.finish(message.code)
          break
      }
    }

    socket.onclose = (event) => {
      if (this.socket !== socket) return
      this.socket = null
      this.lost(event.code)
    }
  }

  /** The socket is gone: give up for good on the codes that say so, otherwise try again shortly. */
  private lost(code?: number): void {
    this.clearPing()
    if (this.disposed || this.state === 'closed') return
    if (code === 4401) return this.finish('unauthorized')
    if (code === 4404) return this.finish('terminal_not_found')
    const delay = RETRY_DELAYS_MS[Math.min(this.attempt, RETRY_DELAYS_MS.length - 1)]!
    this.attempt += 1
    this.setState(this.state === 'connecting' && this.attempt === 1 ? 'connecting' : 'reconnecting')
    this.retryTimer = window.setTimeout(() => this.connect(), delay)
  }

  /**
   * Drops the current socket without waiting for its close handshake, which a dead path can hold
   * for a long time, and connects again. The server answers with a snapshot.
   */
  reconnect(): void {
    const socket = this.socket
    if (!socket || this.disposed || this.state === 'closed') return
    this.socket = null
    socket.onmessage = null
    socket.onclose = null
    socket.close()
    this.lost()
  }

  private finish(reason: string): void {
    this.setState('closed', reason)
    this.clearPing()
    const socket = this.socket
    this.socket = null
    socket?.close()
  }

  /** Only the next ping: a pong still awaited keeps its deadline. */
  private schedulePing(): void {
    if (this.pingTimer !== null) window.clearTimeout(this.pingTimer)
    this.pingTimer = window.setTimeout(() => this.ping(), PING_EVERY_MS)
  }

  private ping(): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return
    this.send({ t: 'ping' })
    if (this.pongTimer === null) {
      this.pongTimer = window.setTimeout(() => {
        // No answer: the socket is dead even if it looks open.
        this.pongTimer = null
        this.reconnect()
      }, PONG_TIMEOUT_MS)
    }
    this.schedulePing()
  }

  private answered(): void {
    if (this.pongTimer !== null) window.clearTimeout(this.pongTimer)
    this.pongTimer = null
  }

  private clearPing(): void {
    if (this.pingTimer !== null) window.clearTimeout(this.pingTimer)
    if (this.pongTimer !== null) window.clearTimeout(this.pongTimer)
    this.pingTimer = null
    this.pongTimer = null
  }

  /** Back online or back in view: check an open socket now, retry a lost one without waiting. */
  private readonly checkNow = () => {
    if (this.disposed || this.state === 'closed' || document.visibilityState !== 'visible') return
    if (this.socket?.readyState === WebSocket.OPEN) this.ping()
    else if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer)
      this.connect()
    }
  }

  send(message: TerminalClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message))
  }

  input(data: string): void {
    this.send({ t: 'input', data })
  }

  resize(cols: number, rows: number): void {
    this.send({ t: 'resize', cols, rows })
  }

  /** Dropped output on this side: ask for a snapshot to redraw from. */
  resync(): void {
    this.send({ t: 'resync' })
  }

  /** Theme changed: programs asking for the terminal's colours get the new ones. */
  setColors(colors: TerminalColorsDto): void {
    this.colors = colors
    this.send({ t: 'colors', colors })
  }

  setWatching(watching: boolean): void {
    if (watching === this.watching) return
    this.watching = watching
    this.send({ t: 'watching', watching })
  }

  get connected(): boolean {
    return this.state === 'open'
  }

  dispose(): void {
    this.disposed = true
    window.removeEventListener('online', this.checkNow)
    document.removeEventListener('visibilitychange', this.checkNow)
    if (this.retryTimer !== null) window.clearTimeout(this.retryTimer)
    this.clearPing()
    const socket = this.socket
    this.socket = null
    if (socket) {
      // A socket closed before it opened reports an error later: nobody listens any more.
      socket.onmessage = null
      socket.onclose = null
      socket.close()
    }
  }
}
