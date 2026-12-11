import type { ListenClientMessage, ListenServerMessage, SpokenLanguage } from '@sillage/protocol'

/** Detector frames per message: about a tenth of a second, ten messages a second while someone speaks. */
const BATCH = 3
/** The last words usually come within a fifth of a second; after this, the sentence goes the ordinary way. */
const PATIENCE_MS = 4_000
/** The same when not one word came back: a phone that changed networks keeps a dead socket for minutes. */
const SILENT_PATIENCE_MS = 1_500

export interface LiveEarEvents {
  /** All the words heard so far in this turn, and how likely it is over, when the provider says. */
  onPartial(turn: number, text: string, finished: number | null): void
  onFinal(turn: number, text: string): void
  /** Its words will not come: the connection, the server or the provider dropped it. */
  onLost(turn: number): void
}

interface Turn {
  /** Its first words came, believed or not. */
  begun: boolean
  /** Runs once it is over, until its last words come. */
  timer: ReturnType<typeof setTimeout> | null
}

/**
 * Sends the microphone to the server while someone speaks, and brings their words back as they are
 * recognized. Never retries: a turn it loses is told at once, and the next one gets a new socket.
 */
export class LiveEar {
  private readonly path: string
  private socket: WebSocket | null = null
  /** Waiting for the socket to open. */
  private waiting: (string | ArrayBuffer)[] = []
  private turns = 0
  /** Those whose last words have not come. */
  private readonly open = new Map<number, Turn>()
  private batch: Float32Array[] = []
  /** The server said something since the last turn began. */
  private answered = false

  constructor({ language, projectId }: { language: SpokenLanguage; projectId?: string }, private readonly events: LiveEarEvents) {
    this.path = `/api/voice/listen?${new URLSearchParams({ language, ...(projectId ? { projectId } : {}) })}`
    // Before the first words, not with them.
    this.connect()
  }

  /** Someone starts speaking: the sound that follows is theirs. */
  begin(): number {
    const turn = ++this.turns
    this.open.set(turn, { begun: false, timer: null })
    this.batch = []
    this.answered = false
    this.send({ t: 'turn', turn })
    return turn
  }

  hear(frame: Float32Array): void {
    if (this.batch.push(frame) >= BATCH) this.flush()
  }

  /** They are done: their last words are wanted. */
  commit(turn: number): void {
    const state = this.open.get(turn)
    if (!state) return
    this.flush()
    this.send({ t: 'commit', turn })
    this.wait(state)
  }

  /** It was noise. */
  drop(turn: number): void {
    if (!this.open.delete(turn)) return
    this.batch = []
    this.send({ t: 'drop', turn })
  }

  close(): void {
    const { socket } = this
    this.socket = null
    this.waiting = []
    socket?.close()
    for (const turn of [...this.open.keys()]) this.settle(turn, () => this.events.onLost(turn))
  }

  private wait(turn: Turn): void {
    const left = this.socket?.bufferedAmount ?? 0
    turn.timer = setTimeout(() => {
      // A weak connection still carrying the sound is worth more than starting over.
      const now = this.socket?.bufferedAmount ?? 0
      if (now > 0 && now < left) this.wait(turn)
      else this.close()
    }, this.answered ? PATIENCE_MS : SILENT_PATIENCE_MS)
  }

  private settle(turn: number, tell: () => void): void {
    const state = this.open.get(turn)
    if (!state) return
    if (state.timer) clearTimeout(state.timer)
    this.open.delete(turn)
    tell()
  }

  /**
   * Live models open on a breath or a quiet room with a word of their own, « Oui. » most often,
   * said once and never again: a lone word is believed when it comes a second time.
   */
  private believes(turn: Turn, text: string): boolean {
    const first = !turn.begun
    turn.begun = true
    return !first || /\s\p{L}/u.test(text.trim())
  }

  private flush(): void {
    const { batch } = this
    if (batch.length === 0) return
    this.batch = []
    const size = batch[0]!.length
    const samples = new DataView(new ArrayBuffer(batch.length * size * 2))
    for (const [index, frame] of batch.entries()) {
      for (let i = 0; i < size; i++) samples.setInt16((index * size + i) * 2, Math.max(-1, Math.min(1, frame[i]!)) * 0x7fff, true)
    }
    this.write(samples.buffer)
  }

  private send(message: ListenClientMessage): void {
    this.write(JSON.stringify(message))
  }

  private write(data: string | ArrayBuffer): void {
    const socket = this.connect()
    if (socket.readyState === WebSocket.OPEN) socket.send(data)
    else this.waiting.push(data)
  }

  private connect(): WebSocket {
    if (this.socket) return this.socket
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${this.path}`)
    this.socket = socket
    socket.onopen = () => {
      if (socket !== this.socket) return
      for (const data of this.waiting) socket.send(data)
      this.waiting = []
    }
    socket.onmessage = ({ data }: MessageEvent<string>) => {
      const message = JSON.parse(data) as ListenServerMessage
      const { turn } = message
      this.answered = true
      const state = this.open.get(turn)
      if (!state) return
      switch (message.t) {
        case 'partial':
          if (this.believes(state, message.text)) this.events.onPartial(turn, message.text, message.finished)
          return
        case 'final': return this.settle(turn, () => this.events.onFinal(turn, message.text))
        case 'failed': return this.settle(turn, () => this.events.onLost(turn))
      }
    }
    // Errors are followed by a close.
    socket.onclose = () => { if (socket === this.socket) this.close() }
    return socket
  }
}
