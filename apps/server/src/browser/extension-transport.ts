import { createHash } from 'node:crypto'
import type { WebSocket } from 'ws'
import { z } from 'zod'

export const MAX_FRAME = 8 * 1024 * 1024
export const cdpSchema = z.object({
  id: z.number().int().nonnegative().optional(),
  method: z.string().min(1).max(256).optional(),
  sessionId: z.string().max(256).optional(),
}).passthrough()

export const digest = (secret: string) => createHash('sha256').update(secret).digest('hex')
export function send(socket: WebSocket, message: object): void {
  if (socket.readyState !== socket.OPEN) return
  // A slow receiver must not accumulate unbounded screenshots or queued actions.
  if (socket.bufferedAmount > MAX_FRAME) { socket.close(1013, 'browser_backpressure'); return }
  socket.send(JSON.stringify(message))
}

