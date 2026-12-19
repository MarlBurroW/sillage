import type { ListenServerMessage, ServerMessage } from '@sillage/protocol'

/** Every WebSocket opened since the last `installSockets()`, answering only what a test says. */
export class FakeSocket {
  static readonly OPEN = 1
  static all: FakeSocket[] = []
  readyState = 0
  bufferedAmount = 0
  sent: (string | ArrayBuffer)[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  constructor(readonly url: string) { FakeSocket.all.push(this) }
  send(data: string | ArrayBuffer): void { this.sent.push(data) }
  close(): void { this.drop() }
  accept(): void { this.readyState = 1; this.onopen?.() }
  drop(): void { if (this.readyState !== 3) { this.readyState = 3; this.onclose?.() } }
  say(message: ListenServerMessage | ServerMessage): void { this.onmessage?.({ data: JSON.stringify(message) }) }
  /** What was sent, sounds as their number of samples. */
  get told(): unknown[] { return this.sent.map((data) => typeof data === 'string' ? JSON.parse(data) as unknown : data.byteLength / 2) }
}

export function installSockets(): void {
  FakeSocket.all = []
  Object.assign(globalThis, { WebSocket: FakeSocket, location: { protocol: 'https:', host: 'sillage.test' } })
}
