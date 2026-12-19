import type { FastifyInstance } from 'fastify'
import type { WebSocket } from 'ws'
import { listenClientMessageSchema, spokenLanguageSchema, type ListenServerMessage } from '@sillage/protocol'
import type { AppContext } from '../http/context.js'
import { findReadableProject } from '../projects/access.js'
import type { SecretStore } from '../secrets/store.js'
import { projectLexicon, voiceChat } from '../stt/lexicon.js'
import { clientFor } from '../voice/clients.js'
import { transcribeLive, type LiveTranscription } from '../voice/listen.js'

/** WebSocket ping cadence: a peer that misses two is gone and its socket closed. */
const HEARTBEAT_MS = 30 * 1000

/**
 * A microphone followed live, in voice mode or for a dictation: the browser sends its sound and says
 * when the person is done, the provider's words come back as they are recognized. The provider's key
 * stays here, which is why its socket is not the browser's.
 */
export function registerListenHub(app: FastifyInstance, ctx: AppContext, secrets: SecretStore): void {
  app.get<{ Querystring: { language?: string; projectId?: string } }>('/api/voice/listen', { websocket: true }, (socket: WebSocket, request) => {
    const { user } = request
    if (!user) {
      socket.close(4401, 'unauthorized')
      return
    }

    /** The one the sound belongs to; 0 while it is nobody's. */
    let turn = 0
    let live: LiveTranscription
    try {
      const client = clientFor(ctx.db, secrets, 'listening')
      const language = spokenLanguageSchema.catch('en').parse(request.query.language)
      let terms: string[] = []
      // Written by a model the first time, which takes seconds: the sentences after that profit from it.
      const project = findReadableProject(ctx.db, request.query.projectId ?? '', user.id, { archived: 'include' })
      // ElevenLabs charges more for a vocabulary.
      const chat = client.provider !== 'elevenlabs' && project ? voiceChat(ctx.db, secrets) : null
      if (project && chat) projectLexicon(project, language, chat).then((lexicon) => { terms = lexicon?.written ?? [] }, () => {})

      live = transcribeLive(client, {
        language,
        terms: () => terms,
        report: (message: ListenServerMessage) => {
          // The browser goes on sending until it knows: another session would open for a lost turn,
          // and the words of the next one be taken for its own.
          if (message.t === 'failed' && message.turn === turn) turn = 0
          if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message))
        },
      })
    } catch (err) {
      request.log.warn({ err }, 'voice listening unavailable')
      socket.close(4400, 'not_configured')
      return
    }

    socket.on('message', (data: Buffer, binary: boolean) => {
      if (binary) {
        if (turn > 0) live.append(turn, data)
        return
      }
      const message = listenClientMessageSchema.safeParse(parse(data))
      if (!message.success) return
      switch (message.data.t) {
        case 'turn': turn = message.data.turn; break
        case 'commit': live.commit(message.data.turn); break
        case 'drop': live.drop(message.data.turn); break
      }
    })

    let alive = true
    socket.on('pong', () => { alive = true })
    const heartbeat = setInterval(() => {
      if (!alive) {
        socket.terminate()
        return
      }
      alive = false
      socket.ping()
    }, HEARTBEAT_MS)

    socket.on('close', () => {
      clearInterval(heartbeat)
      live.close()
    })
  })
}

function parse(data: Buffer): unknown {
  try {
    return JSON.parse(data.toString('utf8')) as unknown
  } catch {
    return null
  }
}
