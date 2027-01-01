import { WebSocket, type RawData } from 'ws'
import { z } from 'zod'
import { machinePreview } from '@sillage/protocol'
import { unauthorized } from '../errors.js'
import { AUTH, CHANNEL, peerTarget } from './transport.js'

// Nothing on the wire selects a hostname, local session cookie, endpoint or command.
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/)
const channel = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('watch') }),
  machinePreview.pick({ port: true, identity: true, from: true }).partial({ from: true }).extend({ kind: z.literal('preview'), projectId: id.nullable(), sessionId: id }),
  z.object({ kind: z.literal('terminal'), id: z.string().uuid() }),
])
export type MachineChannel = z.infer<typeof channel>
export const CHANNEL_HEADER = 'x-sillage-channel'

export function readChannel(value: string | string[] | undefined): MachineChannel {
  if (typeof value !== 'string' || value.length > 4096) throw unauthorized()
  return channel.parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')))
}

export async function connectChannel(origin: string, token: string, certificate: string | undefined, target: MachineChannel) {
  const { url, identity, lookup } = await peerTarget(origin, CHANNEL, certificate)
  url.protocol = 'wss:'
  const socket = new WebSocket(url, {
    ...identity, lookup, agent: false, handshakeTimeout: 8000, maxPayload: 16 * 1024 * 1024,
    perMessageDeflate: false, followRedirects: false, headers: {
      authorization: AUTH + token,
      [CHANNEL_HEADER]: Buffer.from(JSON.stringify(target)).toString('base64url'),
    },
  })
  socket.on('error', () => socket.terminate())
  return socket
}

/** Track both ends so a revoke or a forgotten link also cuts already-open streams. */
export class MachineChannels {
  private readonly sockets = new Map<WebSocket, string>()
  add(key: string, socket: WebSocket, allowed: () => boolean) {
    this.sockets.set(socket, key)
    const timer = setInterval(() => {
      // The registry can outlive a closed database during shutdown. Fail closed.
      try { if (allowed()) return } catch { /* lost access */ }
      socket.terminate()
    }, 5000).unref()
    socket.once('close', () => {
      clearInterval(timer)
      this.sockets.delete(socket)
    })
  }
  close() {
    for (const socket of this.sockets.keys()) socket.terminate()
    this.sockets.clear()
  }
  remove(key: string) {
    for (const [socket, owner] of this.sockets) if (owner === key) socket.terminate()
  }
}

// Hold the first colors and size while the TLS handshake completes. No input is
// retried after a network error. TerminalConnection owns reconnection and replay.
export function relayTerminal(browser: WebSocket, connect: Promise<WebSocket>) {
  let peer: WebSocket | undefined
  let size = 0
  const queue: RawData[] = []
  const close = () => {
    peer?.terminate()
    if (browser.readyState === browser.OPEN) browser.close()
  }
  browser.once('close', close)
  browser.on('error', close)
  browser.on('message', (message: Buffer, binary) => {
    if (binary || message.length > 512 * 1024) return close()
    if (peer?.readyState === WebSocket.OPEN) {
      if (peer.bufferedAmount > 2 * 1024 * 1024) return close()
      peer.send(message, { binary: false })
    } else {
      size += message.length
      if (size > 512 * 1024 || queue.length >= 100) return close()
      queue.push(message)
    }
  })
  connect.then(socket => {
    peer = socket
    if (browser.readyState !== browser.OPEN) return close()
    socket.once('open', () => {
      for (const message of queue.splice(0)) socket.send(message, { binary: false })
    })
    socket.once('close', (code) => {
      if (browser.readyState === browser.OPEN) browser.close(code === 4401 || code === 4404 ? code : 1011)
    })
    socket.on('message', (data, binary) => {
      if (binary || browser.readyState !== browser.OPEN || browser.bufferedAmount > 8 * 1024 * 1024) return close()
      browser.send(data, { binary: false })
    })
  }, close)
}
