import { join } from 'node:path'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { WebSocket as ServerSocket } from 'ws'
import {
  USER_BROWSER_AGENT_PREFIX,
  USER_BROWSER_CDP_PREFIX,
  USER_BROWSER_EXTENSION_ORIGINS,
  USER_BROWSER_EXTENSION_FOLDER,
  USER_BROWSER_EXTENSION_PATH,
  userBrowserRenameSchema,
  type UserBrowserDevicesDto,
  type UserBrowserExtensionFolderDto,
  type UserBrowserLinkTicketDto,
} from '@sillage/protocol'
import { eq } from 'drizzle-orm'
import { conversations } from '@sillage/db'
import type { AppContext } from '../http/context.js'
import { HttpError, notFound } from '../http/errors.js'
import { requireUser } from '../http/require-user.js'
import { INSTANCE_PROFILE } from '../instance/profile.js'
import { CLOSE, type UserBrowserHub } from './hub.js'
import type { UserBrowserOffers } from './offers.js'
import { extensionDist, extensionZip, writeExtensionFolder } from './package.js'
import { callUserBrowserTool } from './tools.js'

/**
 * The two WebSockets of the user's browser. Neither carries a session cookie: the extension
 * proves its device secret in the handshake, Playwright MCP presents its conversation's token.
 * Both paths are exempt from the cookie check and the origin guard in `app.ts`, which would
 * otherwise refuse the extension's `chrome-extension://` origin.
 */
export function registerUserBrowserRoutes(app: FastifyInstance, hub: UserBrowserHub): void {
  app.get(USER_BROWSER_EXTENSION_PATH, { websocket: true }, (socket: ServerSocket, request) => {
    // Only the Sillage extension: a web page cannot fake this origin, so a site the user visits
    // cannot open this socket from their browser.
    if (!USER_BROWSER_EXTENSION_ORIGINS.includes(request.headers.origin ?? '')) {
      socket.close(CLOSE.forbidden, 'origin')
      return
    }
    hub.acceptExtension(socket)
  })

  app.get<{ Params: { id: string }; Querystring: { token?: string } }>(`${USER_BROWSER_CDP_PREFIX}:id`, { websocket: true }, (socket: ServerSocket, request) => {
    if (!hub.verify(request.params.id, request.query.token ?? '')) {
      socket.close(CLOSE.unauthorized, 'unauthorized')
      return
    }
    hub.attachRelay(request.params.id, socket)
  })

  /**
   * The browser tools' calls (`mcp/user-browser-mcp.mjs`), one per tool use. The conversation's
   * token authenticates them, like the CDP relay; file uploads arrive inline, hence the limit.
   */
  app.post<{ Params: { id: string }; Body: { tool?: string; args?: Record<string, unknown> } }>(`${USER_BROWSER_AGENT_PREFIX}:id`, { bodyLimit: 32 * 1024 * 1024 }, async (request, reply) => {
    const token = (request.headers.authorization ?? '').replace(/^Bearer /, '')
    if (!hub.verify(request.params.id, token)) return reply.status(401).send({ error: 'unauthorized' })
    const tool = typeof request.body?.tool === 'string' ? request.body.tool : ''
    return callUserBrowserTool(hub, request.params.id, tool, request.body?.args ?? {})
  })
}


/** Settings › Your browser: an account's linked browsers, naming or unlinking one, and the download that links a new one. */
export function registerUserBrowserSettingsRoutes(app: FastifyInstance, ctx: AppContext, hub: UserBrowserHub, offers: UserBrowserOffers): void {
  /** Only the owner answers an offer: it concerns their own browser, not a project member's. */
  app.post<{ Params: { id: string; requestId: string } }>('/api/conversations/:id/user-browser-offers/:requestId/dismiss', async (request, reply) => {
    const user = requireUser(request)
    const owner = ctx.db.select({ userId: conversations.userId }).from(conversations).where(eq(conversations.id, request.params.id)).get()
    if (!owner || owner.userId !== user.id) throw notFound('conversation_not_found', 'Conversation not found.')
    if (!(await offers.dismiss(request.params.id, request.params.requestId))) throw notFound('user_browser_offer_not_found', 'This offer is no longer waiting for an answer.')
    return reply.status(204).send()
  })

  app.get('/api/user-browser/devices', async (request): Promise<UserBrowserDevicesDto> => {
    const user = requireUser(request)
    return { devices: hub.devicesOf(user.id), latestVersion: hub.latestExtension() }
  })

  app.patch<{ Params: { id: string } }>('/api/user-browser/devices/:id', async (request, reply) => {
    const user = requireUser(request)
    const { label } = userBrowserRenameSchema.parse(request.body)
    const outcome = hub.rename(user.id, request.params.id, label)
    if (outcome === 'not_found') throw notFound('device_not_found', 'Browser not found.')
    if (outcome === 'taken') throw new HttpError(409, 'device_name_taken', 'Another of your browsers already has this name.')
    return reply.status(204).send()
  })

  app.delete<{ Params: { id: string } }>('/api/user-browser/devices/:id', async (request, reply) => {
    const user = requireUser(request)
    if (!hub.revoke(user.id, request.params.id)) throw notFound('device_not_found', 'Browser not found.')
    return reply.status(204).send()
  })

  /**
   * The extension stamped with the address the account reaches Sillage at and a single-use ticket:
   * loaded within half an hour, it links itself with no typing. Never cached: each download holds
   * its own ticket.
   */
  app.get('/api/user-browser/extension.zip', async (request, reply) => {
    const user = requireUser(request)
    const dist = extensionDist()
    if (!dist) throw new HttpError(503, 'extension_not_built', 'The browser extension is not part of this installation.')
    const zip = extensionZip(dist, { instance: requestOrigin(request), ticket: hub.issueTicket(user.id) })
    return reply
      .type('application/zip')
      .header('content-disposition', 'attachment; filename="sillage-extension.zip"')
      .header('cache-control', 'no-store')
      .send(Buffer.from(zip))
  })

  /**
   * Desktop app only: the same extension written to its data directory, for the Chrome of this
   * machine to load; the app shows the folder. Each call stamps a new ticket into it.
   */
  app.post('/api/user-browser/extension-folder', async (request): Promise<UserBrowserExtensionFolderDto> => {
    const user = requireUser(request)
    if (INSTANCE_PROFILE !== 'desktop') throw notFound('extension_folder_desktop_only', 'Only the desktop app writes the extension to a folder.')
    const dist = extensionDist()
    if (!dist) throw new HttpError(503, 'extension_not_built', 'The browser extension is not part of this installation.')
    const path = join(ctx.config.paths.data, USER_BROWSER_EXTENSION_FOLDER)
    writeExtensionFolder(dist, path, { instance: requestOrigin(request), ticket: hub.issueTicket(user.id) })
    return { path }
  })

  /**
   * For the extension's link page, which Sillage opens in this browser once it finds the extension
   * installed with nothing stamped in it (from the Chrome Web Store). The page shows this address
   * for the user to confirm, then spends the ticket as a download would.
   */
  app.post('/api/user-browser/link-ticket', async (request): Promise<UserBrowserLinkTicketDto> => {
    const user = requireUser(request)
    return { instance: requestOrigin(request), ticket: hub.issueTicket(user.id) }
  })
}

/** The address this browser reaches Sillage at: the extension connects back to it. */
function requestOrigin(request: FastifyRequest): string {
  return `${request.protocol}://${request.headers.host ?? ''}`
}
