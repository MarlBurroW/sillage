import type { FastifyInstance } from 'fastify'
import type { WebSocket } from 'ws'
import {
  terminalClientMessageSchema,
  type TerminalServerMessage,
} from '@sillage/protocol'
import { TerminalError, type TerminalManager, type TerminalSubscriber } from '../terminals/terminal-manager.js'
import type { AppContext } from '../http/context.js'
import { visibleProject } from '../http/routes/projects.js'

/**
 * Output queued on a socket past which its viewer is behind (a slow link, a phone in a pocket).
 * Its output is dropped rather than buffered without end, and once the queue drains it redraws
 * from a snapshot: a viewer skips ahead instead of slowing the shell everyone else uses.
 */
const LAG_HIGH_WATER = 2 * 1024 * 1024
const LAG_LOW_WATER = 256 * 1024
const LAG_CHECK_MS = 200

/** WebSocket ping cadence: a peer that misses two is gone and its socket closed. */
const HEARTBEAT_MS = 30 * 1000

/** Terminal socket separate from the journal socket. One socket per open terminal view rather than multiplexing: only one terminal is visible at once, and build output must not slow conversation-event delivery. */
export function registerTerminalHub(
  app: FastifyInstance,
  ctx: AppContext,
  terminals: TerminalManager,
): void {
  app.get<{ Params: { id: string }; Querystring: { terminalId?: string } }>(
    '/api/projects/:id/terminal',
    { websocket: true },
    (socket: WebSocket, request) => {
      const user = request.user
      if (!user) {
        socket.close(4401, 'unauthorized')
        return
      }

      const projectId = request.params.id
      if (!visibleProject(ctx, projectId, user.id)) {
        socket.close(4404, 'not_found')
        return
      }

      const send = (message: TerminalServerMessage) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message))
      }

      // REST opens terminals, never sockets: the route enforces limits and returns IDs;
      // creating terminals on socket attachment would open another on every reconnect.
      const terminalId = request.query.terminalId ?? ''

      let lagging = false
      let lagTimer: NodeJS.Timeout | null = null
      let watching = false
      /** Settled by the first message: `colors` from current clients, anything else from older ones. */
      let answersItself: boolean | null = null

      const sendSnapshot = (replay: string, cols: number, rows: number, exited: boolean) =>
        send({ t: 'ready', replay, cols, rows, exited, answers: true })

      const catchUp = () => {
        if (socket.readyState !== socket.OPEN) return
        if (socket.bufferedAmount > LAG_LOW_WATER) {
          lagTimer = setTimeout(catchUp, LAG_CHECK_MS)
          return
        }
        lagTimer = null
        try {
          const state = terminals.resync(projectId, terminalId)
          lagging = false
          sendSnapshot(state.replay, state.cols, state.rows, state.exited)
        } catch {
          socket.close()
        }
      }

      const subscriber: TerminalSubscriber = {
        onOutput: (data) => {
          if (lagging) return
          if (socket.bufferedAmount > LAG_HIGH_WATER) {
            lagging = true
            lagTimer = setTimeout(catchUp, LAG_CHECK_MS)
            return
          }
          send({ t: 'output', data })
        },
        // Keep sockets open so clients retain the final screen;
        // closing the tab decides when to discard it.
        onExit: (code) => send({ t: 'exit', code }),
        onResize: (cols, rows) => send({ t: 'size', cols, rows }),
        onSnapshot: (replay, cols, rows) => {
          if (!lagging) sendSnapshot(replay, cols, rows, false)
        },
        isWatching: () => watching,
        answersQueries: () => answersItself === true,
      }

      let attached
      try {
        attached = terminals.attach(projectId, terminalId, subscriber)
      } catch (err) {
        const code = err instanceof TerminalError ? err.code : 'terminal_unavailable'
        send({ t: 'error', code, message: err instanceof Error ? err.message : String(err) })
        socket.close()
        return
      }

      sendSnapshot(attached.replay, attached.cols, attached.rows, attached.exited)

      let alive = true
      socket.on('pong', () => {
        alive = true
      })
      const heartbeat = setInterval(() => {
        if (!alive) {
          socket.terminate()
          return
        }
        alive = false
        socket.ping()
      }, HEARTBEAT_MS)
      heartbeat.unref()

      socket.on('message', (raw: Buffer) => {
        let parsed
        try {
          parsed = terminalClientMessageSchema.parse(JSON.parse(raw.toString()))
        } catch {
          send({ t: 'error', code: 'bad_message', message: 'Unreadable message.' })
          return
        }

        if (answersItself === null) answersItself = parsed.t !== 'colors'

        switch (parsed.t) {
          case 'colors':
            terminals.setColors(projectId, terminalId, parsed.colors)
            break
          case 'input':
            terminals.write(projectId, terminalId, parsed.data)
            break
          case 'resize':
            terminals.resize(projectId, terminalId, parsed.cols, parsed.rows)
            break
          case 'ping':
            send({ t: 'pong' })
            break
          case 'watching':
            watching = parsed.watching
            break
          case 'resync':
            // The client dropped output on its side: same redraw as a lag detected here.
            if (!lagging) {
              lagging = true
              catchUp()
            }
            break
        }
      })

      // Keep terminals running: closing tabs must not interrupt active commands.
      // Extended inactivity eventually releases them.
      socket.on('close', () => {
        clearInterval(heartbeat)
        if (lagTimer) clearTimeout(lagTimer)
        attached.detach()
      })
    },
  )
}
