import type { FastifyInstance } from 'fastify'
import type { WebSocket as ServerSocket } from 'ws'
import { browserClientMessageSchema, installBrowserBodySchema, keepBrowserSigninsBodySchema, resolveBrowserSigninBodySchema, setConversationBrowserProfileBodySchema, type BrowserAgentAccessDto, type BrowserSigninsDto, type KeepBrowserSigninsDto, type BrowserListDto, type BrowserServerMessage, type BrowserStatusDto, type ConversationBrowserProfilesDto } from '@sillage/protocol'
import type { AppContext } from '../context.js'
import { forbidden, notFound, conflict } from '../errors.js'
import type { SessionManager } from '../sessions/session-manager.js'
import { browserToolsAvailability } from './agent-access.js'
import { toCookieParam } from './cookie-files.js'
import { cookiesForDomain, signedInHosts } from './sites.js'
import { requireAdmin, requireUser } from '../http/require-user.js'
import { canReadConversation } from '../conversations/access.js'
import { readStoredConfig } from '../conversations/stored-config.js'
import { BROWSER_CDP_PREFIX, type BrowserManager } from './manager.js'
import type { BrowserSigninRequests } from './signin-requests.js'
import { profilesForSession, setSessionProfile } from './profile-agents.js'
import { browserProfileAccess, registerBrowserProfileRoutes } from './profile-routes.js'
import { browserProfiles, conversations, type BrowserProfileRow, type UserRow } from '@sillage/db'
import { eq } from 'drizzle-orm'

export function registerBrowserRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  { browsers, browserSignins, sessions }: {
    browsers: BrowserManager
    /** Agents' sign-in requests; absent in tests, where every answer finds the request closed. */
    browserSignins?: Pick<BrowserSigninRequests, 'resolve'>
    sessions: Pick<SessionManager, 'isWarm' | 'reloadConfig'>
  },
): void {
  app.get('/api/browser/status', async (request): Promise<BrowserStatusDto> => {
    requireUser(request)
    return browsers.install.status()
  })

  /** Installs what is missing, or with `update` a more recent engine. Answers at once; the status reports progress and the outcome. */
  app.post('/api/browser/install', async (request, reply): Promise<BrowserStatusDto> => {
    requireAdmin(request)
    const { update } = installBrowserBodySchema.parse(request.body ?? {})
    // Failures are kept in the status the screen polls.
    browsers.install.install(update ? 'update' : 'missing').catch(() => {})
    reply.status(202)
    return browsers.install.status()
  })

  /** Conversation browsers follow the conversation's visibility, profile browsers their profile's. */
  app.get('/api/browsers', async (request): Promise<BrowserListDto> => {
    const user = requireUser(request)
    const visible = (await browsers.list()).filter((browser) => {
      if (browser.conversationId) return canReadConversation(ctx.db, browser.conversationId, user.id)
      const row = browser.profile ? ctx.db.select().from(browserProfiles).where(eq(browserProfiles.id, browser.profile.id)).get() : undefined
      return row !== undefined && browserProfileAccess(ctx, user, row).use
    })
    return { browsers: visible }
  })

  app.delete<{ Params: { id: string } }>('/api/conversations/:id/browser', async (request, reply) => {
    const user = requireUser(request)
    if (!canReadConversation(ctx.db, request.params.id, user.id)) throw notFound('conversation_not_found', 'Conversation not found.')
    // A profile's browser is shared: closing it from one session only ends that session's browsing.
    if (browsers.agentOwner(request.params.id).kind === 'profile') browsers.resetConversation(request.params.id)
    else await browsers.closeByPerson({ kind: 'conversation', conversationId: request.params.id })
    return reply.status(204).send()
  })

  /** Whether the browser the conversation's agent works in is open to this person: its own, or a profile they may use. */
  const mayUseAgentBrowser = (conversationId: string, user: UserRow): boolean => {
    const owner = browsers.agentOwner(conversationId)
    if (owner.kind === 'conversation') return true
    const row = ctx.db.select().from(browserProfiles).where(eq(browserProfiles.id, owner.profileId)).get()
    return row !== undefined && browserProfileAccess(ctx, user, row).use
  }

  /**
   * Whether the conversation's agent can act in the browser its panel shows, and why not (card
   * #234). Asking starts the MCP server's installation when only it is missing.
   */
  const agentAccess = (conversationId: string, user: UserRow): BrowserAgentAccessDto => {
    if (!canReadConversation(ctx.db, conversationId, user.id)) throw notFound('conversation_not_found', 'Conversation not found.')
    const conversation = ctx.db.select({ userId: conversations.userId, projectId: conversations.projectId, config: conversations.config }).from(conversations).where(eq(conversations.id, conversationId)).get()
    if (!conversation) throw notFound('conversation_not_found', 'Conversation not found.')
    const availability = browserToolsAvailability(ctx.db, ctx.config, browsers, conversation)
    const warm = sessions.isWarm(conversationId)
    return {
      available: availability.available,
      reason: availability.available ? null : availability.reason,
      error: availability.available ? null : availability.error,
      warm,
      given: warm ? browsers.agentToolsGiven(conversationId) ?? null : null,
      canInstall: user.isAdmin,
      canApply: conversation.userId === user.id,
    }
  }

  app.get<{ Params: { id: string } }>('/api/conversations/:id/browser/agent-access', async (request): Promise<BrowserAgentAccessDto> => {
    return agentAccess(request.params.id, requireUser(request))
  })

  /**
   * Hands the tools to the running session that started without them: Claude adds the server
   * live, other CLIs restart at the end of their turn and resume. Only the conversation's owner,
   * like any change to how its session runs.
   */
  app.post<{ Params: { id: string } }>('/api/conversations/:id/browser/agent-access', async (request): Promise<BrowserAgentAccessDto> => {
    const user = requireUser(request)
    const access = agentAccess(request.params.id, user)
    if (!access.canApply) throw forbidden('conversation_write_forbidden', 'Only the conversation owner can write to it.')
    if (access.warm && access.available && access.given === false) await sessions.reloadConfig(request.params.id)
    return agentAccess(request.params.id, user)
  })

  /**
   * The person answers an agent's request to sign in: done, or not now (card #234). The
   * conversation's owner, whose answer goes to the agent as a message.
   */
  app.post<{ Params: { id: string; requestId: string } }>('/api/conversations/:id/browser/signin/:requestId', async (request, reply) => {
    const user = requireUser(request)
    const body = resolveBrowserSigninBodySchema.parse(request.body)
    if (!canReadConversation(ctx.db, request.params.id, user.id)) throw notFound('conversation_not_found', 'Conversation not found.')
    const conversation = ctx.db.select({ userId: conversations.userId, config: conversations.config }).from(conversations).where(eq(conversations.id, request.params.id)).get()
    if (conversation?.userId !== user.id) throw forbidden('conversation_write_forbidden', 'Only the conversation owner can write to it.')
    readStoredConfig('conversation', conversation.config)
    if (!(await browserSignins?.resolve(request.params.id, request.params.requestId, body.outcome))) throw notFound('browser_signin_not_found', 'This request is no longer open.')
    return reply.status(204).send()
  })

  /**
   * The profiles a conversation's browser may work in: those its session reaches (its account's
   * own, its project's) that the viewer may also use, so nobody puts another account's sign-ins
   * behind a conversation they watch.
   */
  /** The sites a profile is signed in to, followed or seen when its browser last ran. */
  const profileSites = (row: BrowserProfileRow): string[] => {
    let seen: unknown = []
    try {
      seen = JSON.parse(row.signedInSites)
    } catch {
      // A hand-edited value: the followed sites still say enough.
    }
    const others = Array.isArray(seen) ? seen.filter((entry): entry is string => typeof entry === 'string') : []
    return [...new Set([...browsers.sites.list(row.id).map((site) => site.domain), ...others])]
  }

  const panelProfiles = (conversationId: string, user: UserRow) => {
    if (!canReadConversation(ctx.db, conversationId, user.id)) throw notFound('conversation_not_found', 'Conversation not found.')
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
      profiles: profiles.map((row) => ({ id: row.id, name: row.name, projectId: row.projectId, sites: profileSites(row) })),
    }
  })

  /**
   * Sites the conversation's own browser looks signed in to: what a person can keep in a profile
   * before the browser closes and forgets them (card #234). None once it works in a profile.
   */
  app.get<{ Params: { id: string } }>('/api/conversations/:id/browser/signins', async (request): Promise<BrowserSigninsDto> => {
    const user = requireUser(request)
    if (!canReadConversation(ctx.db, request.params.id, user.id)) throw notFound('conversation_not_found', 'Conversation not found.')
    if (browsers.agentOwner(request.params.id).kind === 'profile') return { sites: [] }
    const cookies = await browsers.conversationCookies(request.params.id).catch(() => null)
    return { sites: cookies ? signedInHosts(cookies) : [] }
  })

  /**
   * Keeps sign-ins made in the conversation's own browser: their cookies go into a profile the
   * session reaches and the viewer may use, then the conversation works there, on the page it
   * showed. Its own browser closes with whatever was not kept.
   */
  app.post<{ Params: { id: string } }>('/api/conversations/:id/browser/keep-signins', async (request): Promise<KeepBrowserSigninsDto> => {
    const user = requireUser(request)
    const body = keepBrowserSigninsBodySchema.parse(request.body)
    const conversationId = request.params.id
    if (!panelProfiles(conversationId, user).some((row) => row.id === body.profileId)) throw notFound('browser_profile_not_found', 'Browser profile not found.')
    if (browsers.agentOwner(conversationId).kind === 'profile') throw conflict('browser_in_profile', 'This conversation already browses in a profile.')
    const cookies = await browsers.conversationCookies(conversationId).catch(() => null)
    if (!cookies) throw conflict('browser_closed', 'This browser is not open.')
    const chosen = cookies.filter((cookie) => body.domains.some((domain) => cookiesForDomain(domain, [cookie]).length > 0))
    const params = chosen.map((cookie) => toCookieParam(cookie)).filter((param) => param !== null)
    const { imported } = await browsers.importCookies(body.profileId, params)
    // Followed and listed at once, as a sign-in made in the profile itself would be.
    await browsers.sites.discover(body.profileId).catch(() => [])
    // A redirect can set its cookie while the tab still shows about:blank. Read the
    // address at the handoff, once the destination profile has opened and imported it.
    const url = browsers.watchedUrl(conversationId)
    setSessionProfile(ctx.db, browsers, conversationId, body.profileId)
    await browsers.openFor({ kind: 'profile', profileId: body.profileId }, conversationId, url ?? undefined).catch(() => {})
    return { profileId: body.profileId, imported }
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
    if (body.open) await browsers.openFor(browsers.agentOwner(request.params.id), request.params.id)
    return { current: body.profileId }
  })

  /**
   * Live view and takeover. Anyone who can read the conversation may watch and act in its own
   * browser, like its terminals. When its agent works in a profile, the viewer must also be allowed
   * to use that profile: a member reading the conversation otherwise browsed signed in as the
   * owner of a personal profile (audit of card #234, n°1). Checked at each connection: views
   * reconnect whenever the conversation changes browser.
   */
  app.get<{ Params: { id: string } }>('/api/conversations/:id/browser/live', { websocket: true }, (socket: ServerSocket, request) => {
    const user = request.user
    if (!user || !canReadConversation(ctx.db, request.params.id, user.id)) {
      socket.close(4404, 'not_found')
      return
    }
    const send = (message: BrowserServerMessage) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message))
    }
    if (!mayUseAgentBrowser(request.params.id, user)) {
      send({ t: 'error', code: 'profile_forbidden', message: 'This conversation browses in a browser profile you cannot use.' })
      socket.close(4403, 'profile_forbidden')
      return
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
