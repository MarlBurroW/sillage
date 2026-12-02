import type { FastifyInstance } from 'fastify'
import type { WebSocket } from 'ws'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { conversations } from '@sillage/db'
import type { BrowserStatusDto, PersonalBrowserStatusDto } from '@sillage/protocol'
import { agentToolsFor } from '../agents/agent-tools.js'
import type { AppContext } from '../http/context.js'
import { forbidden, notFound } from '../http/errors.js'
import { requireAdmin, requireUser } from '../http/require-user.js'
import { canReadConversation } from '../http/routes/conversations.js'
import type { BrowserManager } from './manager.js'
import { DEVICE_CONNECT_PATH, DEVICE_REDEEM_PATH, EXTENSION_CONNECT_PATH, EXTENSION_REDEEM_PATH, isExtensionOriginRequest } from './personal-origin.js'
import { registerExtensionDownload } from './extension-download.js'

const redeemSchema = z.object({ code: z.string().trim().min(20).max(128), name: z.string().trim().min(1).max(80) })
const pauseSchema = z.object({ paused: z.boolean() })

export function registerPersonalBrowserRoutes(app: FastifyInstance, ctx: AppContext, browsers: BrowserManager): void {
  const personal = browsers.personal
  const prefix = '/api/conversations/:id/personal-browser'
  registerExtensionDownload(app)

  app.get<{ Params: { id: string } }>(prefix, async (request, reply): Promise<PersonalBrowserStatusDto> => {
    const user = requireUser(request)
    reply.header('Cache-Control', 'no-store')
    const id = request.params.id
    if (!canReadConversation(ctx, id, user.id)) throw notFound('conversation_not_found', 'Conversation not found.')
    const conversation = ctx.db.select({ projectId: conversations.projectId, config: conversations.config }).from(conversations).where(eq(conversations.id, id)).get()!
    let strict = false
    try { strict = JSON.parse(conversation.config).strictMcp === true } catch { /* Invalid config is handled at session launch. */ }
    return {
      ...personal.status(id, user.id),
      deviceDestination: browsers.devices.destination(id, user.id),
      toolsInstalled: browsers.install.status().mcp.installed,
      toolsEnabled: !strict && agentToolsFor(ctx.db, ctx.config, conversation.projectId).browser,
      projectId: conversation.projectId,
    }
  })

  app.post<{ Params: { id: string } }>(`${prefix}/pair`, async (request, reply) => {
    const user = requireUser(request)
    personal.rateLimit(`owner:${user.id}`)
    reply.header('Cache-Control', 'no-store')
    return personal.createPairing(request.params.id, user.id)
  })

  app.delete<{ Params: { id: string } }>('/api/conversations/:id/browser-device-destination', async (request, reply) => {
    personal.assertOwner(request.params.id, requireUser(request).id)
    browsers.devices.release(request.params.id)
    return reply.status(204).send()
  })

  app.delete<{ Params: { id: string } }>(prefix, async (request, reply) => {
    personal.assertOwner(request.params.id, requireUser(request).id)
    personal.revoke(request.params.id)
    return reply.status(204).send()
  })

  app.post<{ Params: { id: string } }>(`${prefix}/pause`, async (request, reply) => {
    personal.assertOwner(request.params.id, requireUser(request).id)
    personal.pause(request.params.id, pauseSchema.parse(request.body).paused)
    return reply.status(204).send()
  })

  app.post('/api/browser-extension/install', async (request, reply): Promise<BrowserStatusDto> => {
    requireAdmin(request)
    browsers.install.install({ engine: false }).catch(() => {})
    reply.status(202)
    return browsers.install.status()
  })

  const devices = browsers.devices
  app.get('/api/me/browser-devices', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    return { devices: devices.list(requireUser(request).id) }
  })
  app.post('/api/me/browser-devices/pair', async (request, reply) => {
    const owner = requireUser(request).id
    personal.rateLimit(`device-owner:${owner}`)
    reply.header('Cache-Control', 'no-store')
    return devices.pair(owner)
  })
  app.delete<{ Params: { id: string } }>('/api/me/browser-devices/:id', async (request, reply) => {
    devices.forget(requireUser(request).id, request.params.id)
    return reply.status(204).send()
  })

  for (const [redeemPath, connectPath, service] of [
    [EXTENSION_REDEEM_PATH, EXTENSION_CONNECT_PATH, personal],
    [DEVICE_REDEEM_PATH, DEVICE_CONNECT_PATH, devices],
  ] as const) {
    app.options(redeemPath, async (request, reply) => {
      if (!isExtensionOriginRequest(request)) throw forbidden('forbidden_origin', 'Only a browser extension may pair here.')
      return reply.header('Access-Control-Allow-Origin', request.headers.origin!)
        .header('Vary', 'Origin').header('Access-Control-Allow-Methods', 'POST')
        .header('Access-Control-Allow-Headers', 'Content-Type').status(204).send()
    })
    app.post(redeemPath, { bodyLimit: 1024 }, async (request, reply) => {
      personal.rateLimit(request.ip)
      const { code, name } = redeemSchema.parse(request.body)
      reply.header('Cache-Control', 'no-store')
      if (isExtensionOriginRequest(request)) reply.header('Access-Control-Allow-Origin', request.headers.origin!).header('Vary', 'Origin')
      return service.redeem(code, name)
    })

    app.get(connectPath, { websocket: true, preValidation: async (request) => { personal.rateLimit(request.ip) } }, (socket: WebSocket) => {
      service.connect(socket)
    })
  }
}
