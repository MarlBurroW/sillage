import type { FastifyInstance } from 'fastify'
import type { WebSocket as ServerSocket } from 'ws'
import { browserClientMessageSchema, setConversationBrowserProfileBodySchema, type BrowserListDto, type BrowserServerMessage, type BrowserStatusDto, type ConversationBrowserProfilesDto } from '@sillage/protocol'
import type { AppContext } from '../http/context.js'
import { HttpError, notFound } from '../http/errors.js'
import { requireAdmin, requireUser } from '../http/require-user.js'
import { canReadConversation } from '../http/routes/conversations.js'
import { BROWSER_CDP_PREFIX, type BrowserManager } from './manager.js'
import { profilesForSession, setSessionProfile } from './profile-agents.js'
import { browserProfileAccess, registerBrowserProfileRoutes } from './profile-routes.js'
import { browserProfiles, conversations, type UserRow } from '@sillage/db'
import { eq } from 'drizzle-orm'

export function registerBrowserRoutes(app: FastifyInstance, ctx: AppContext, browsers: BrowserManager): void {
  app.get('/api/browser/status', async (request): Promise<BrowserStatusDto> => {
    requireUser(request)
    return browsers.install.status()
  })

  /** Answers at once; the status reports progress and the outcome. */
  app.post('/api/browser/install', async (request, reply): Promise<BrowserStatusDto> => {
    requireAdmin(request)
    // Failures are kept in the status the screen polls.
    browsers.install.install().catch(() => {})
    reply.status(202)
    return browsers.install.status()
  })

  /** Conversation browsers follow the conversation's visibility, profile browsers their profile's. */
  app.get('/api/browsers', async (request): Promise<BrowserListDto> => {
    const user = requireUser(request)
    const visible = (await browsers.list()).filter((browser) => {
      if (browser.conversationId) return canReadConversation(ctx, browser.conversationId, user.id)
      const row = browser.profile ? ctx.db.select().from(browserProfiles).where(eq(browserProfiles.id, browser.profile.id)).get() : undefined
      return row !== undefined && browserProfileAccess(ctx, user, row).use
    })
    return { browsers: visible }
  })

  app.delete<{ Params: { id: string } }>('/api/conversations/:id/browser', async (request, reply) => {
    const user = requireUser(request)
    if (!canReadConversation(ctx, request.params.id, user.id)) throw notFound('conversation_not_found', 'Conversation not found.')
    // A profile's browser is shared: closing it from one session only ends that session's browsing.
    if (browsers.agentOwner(request.params.id).kind === 'profile') browsers.resetConversation(request.params.id)
    else await browsers.close({ kind: 'conversation', conversationId: request.params.id })
    return reply.status(204).send()
  })

  /**
   * The profiles a conversation's browser may work in: those its session reaches (its account's
   * own, its project's) that the viewer may also use, so nobody puts another account's sign-ins
   * behind a conversation they watch.
   */
  const panelProfiles = (conversationId: string, user: UserRow) => {
    if (!canReadConversation(ctx, conversationId, user.id)) throw notFound('conversation_not_found', 'Conversation not found.')
    const conversation = ctx.db.select({ userId: conversations.userId, projectId: conversations.projectId }).from(conversations).where(eq(conversations.id, conversationId)).get()
    if (!conversation) throw notFound('conversation_not_found', 'Conversation not found.')
    return profilesForSession(ctx.db, { userId: conversation.userId, projectId: conversation.projectId })
      .filter((row) => browserProfileAccess(ctx, user, row).use)
  }

  app.get<{ Params: { id: string } }>('/api/conversations/:id/browser/profiles', async (request): Promise<ConversationBrowserProfilesDto> => {
    const user = requireUser(request)
    const profiles = panelProfiles(request.params.id, user)
    const owner = browsers.agentOwner(request.params.id)
    return {
      current: owner.kind === 'profile' ? owner.profileId : null,
      profiles: profiles.map((row) => ({ id: row.id, name: row.name, projectId: row.projectId })),
    }
  })

  /**
   * Sets the profile the conversation's browser works in, its agent's included (as
   * `use_browser_profile` does), null for its own; `open` starts it at once for the person.
   */
  app.put<{ Params: { id: string } }>('/api/conversations/:id/browser/profile', async (request): Promise<{ current: string | null }> => {
    const user = requireUser(request)
    const body = setConversationBrowserProfileBodySchema.parse(request.body)
    const profiles = panelProfiles(request.params.id, user)
    if (body.profileId !== null && !profiles.some((row) => row.id === body.profileId)) throw notFound('browser_profile_not_found', 'Browser profile not found.')
    setSessionProfile(ctx.db, browsers, request.params.id, body.profileId)
    if (body.open) {
      await browsers.openFor(browsers.agentOwner(request.params.id)).catch((err: unknown) => {
        throw new HttpError(502, 'browser_launch_failed', err instanceof Error ? err.message : String(err))
      })
    }
    return { current: body.profileId }
  })

  /** Live view and takeover. Anyone who can read the conversation may watch and act, like its terminals. */
  app.get<{ Params: { id: string } }>('/api/conversations/:id/browser/live', { websocket: true }, (socket: ServerSocket, request) => {
    const user = request.user
    if (!user || !canReadConversation(ctx, request.params.id, user.id)) {
      socket.close(4404, 'not_found')
      return
    }
    const send = (message: BrowserServerMessage) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message))
    }
    // Reconnects (the client retries) when the session switches to another browser.
    const viewer = browsers.addViewer({ kind: 'conversation', conversationId: request.params.id }, send, () => socket.close(4409, 'browser_changed'))
    socket.on('message', (raw: Buffer) => {
      let parsed
      try {
        parsed = browserClientMessageSchema.parse(JSON.parse(raw.toString()))
      } catch {
        send({ t: 'error', code: 'bad_message', message: 'Unreadable message.' })
        return
      }
      viewer.handle(parsed).catch(() => {})
    })
    socket.on('close', viewer.detach)
  })

  /**
   * The agent's DevTools endpoint: Playwright MCP connects here, and the daemon pipes it to the
   * conversation's Chromium, or the browser profile it chose, launching it on first use.
   * Authenticated by the per-conversation token in the URL (the MCP server runs without a browser
   * session), exempted from the cookie check in `app.ts`.
   */
  app.get<{ Params: { id: string }; Querystring: { token?: string } }>(`${BROWSER_CDP_PREFIX}:id`, { websocket: true }, (socket: ServerSocket, request) => {
    const conversationId = request.params.id
    if (!browsers.verify(conversationId, request.query.token ?? '')) {
      socket.close(4401, 'unauthorized')
      return
    }
    const agent = browsers.attachAgent(conversationId, {
      send: (text) => { if (socket.readyState === socket.OPEN) socket.send(text) },
      close: (code, reason) => socket.close(code, reason),
    })
    socket.on('message', (raw: Buffer) => agent.receive(raw.toString()))
    socket.on('close', agent.detach)
  })

  registerBrowserProfileRoutes(app, ctx, browsers)
}
