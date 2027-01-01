import { Readable } from 'node:stream'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { previewPathSchema, machineGrantEdit, machineAccessSchema, machinePinsSchema, machineProjectSelection, machineReplies } from '@sillage/protocol'
import { discover } from '../../machines/discovery.js'
import { parseMachineAction, type MachinesService } from '../../machines/service.js'
import { relayWatch } from '../../machines/watches.js'
import { relayTerminal } from '../../machines/channels.js'
import { ACTIVITY, CHANNEL, CLAIM, connectionSignal, machineOrigin } from '../../machines/transport.js'
import { frameOpener } from '../../previews/frame-policy.js'
import { publicUrlOf } from '../../settings/app-settings.js'
import type { AppContext } from '../context.js'
import { attachmentHeader } from '../attachment-header.js'
import { conflict } from '../errors.js'
import { requireAdmin, requireUser } from '../require-user.js'

const invitation = z.object({
  access: machineAccessSchema.default([]),
  label: z.string().trim().min(1).max(64),
  writable: z.boolean().default(false), files: z.boolean().default(false), local: z.boolean().default(false),
  projectId: z.string().min(1).nullable().optional(), projectIds: machineProjectSelection.optional(),
}).strict().refine(b => (b.projectId === undefined) !== (b.projectIds === undefined)).transform(b => ({
  ...b, projectId: b.projectIds ?? b.projectId!,
}))
const connect = z.object({ code: z.string().max(4096), address: z.string().max(255).optional() })
const idOf = (request: FastifyRequest) => z.object({ id: z.string().uuid() }).parse(request.params).id

/** Registered after Fastify's WebSocket plugin. The browser only sees its own
 * authenticated Sillage. Peer credentials stay on the two servers. */
export function registerMachineChannels(app: FastifyInstance, machines: MachinesService): void {
  app.get(CHANNEL, { websocket: true }, (socket, request) => machines.acceptChannel(socket, request.headers))
  app.get('/api/machines/links/:id/watch', { websocket: true }, (socket, request) => {
    const params = z.object({ id: z.string().uuid() }).safeParse(request.params)
    if (!params.success || !request.user) return socket.close(4401, 'unauthorized')
    relayWatch(socket, machines.connectChannel(request.user.id, params.data.id, { kind: 'watch' }))
  })
  app.get('/api/machines/links/:id/terminal', { websocket: true }, (socket, request) => {
    const query = z.object({ terminalId: z.string().uuid() }).safeParse(request.query)
    const params = z.object({ id: z.string().uuid() }).safeParse(request.params)
    if (!params.success || !query.success || !request.user) return socket.close(4401, 'unauthorized')
    relayTerminal(socket, machines.connectChannel(request.user.id, params.data.id, { kind: 'terminal', id: query.data.terminalId }))
  })
}

export function registerMachineRoutes(app: FastifyInstance, ctx: AppContext, machines: MachinesService): void {
  function origin(request: FastifyRequest) {
    if (app.remoteAccess) {
      const gate = app.remoteAccess.allowed()
      return gate ? machineOrigin('https://' + gate.hostname) : null
    }
    const address = publicUrlOf(ctx.db, ctx.config) || request.protocol + '://' + request.host
    return machineOrigin(address.replace(/\/$/, ''))
  }
  for (const path of [CLAIM, ACTIVITY]) {
    app.post(path, async (request, reply) => {
      reply.header('Cache-Control', 'no-store')
      return machines.receive(path, request.headers.authorization ?? '', request.body, false, connectionSignal(reply.raw))
    })
  }
  app.get('/api/machines', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const user = requireUser(request)
    return machines.list(user.id, origin(request), user.isAdmin)
  })
  app.post('/api/machines/lan', async (request) => {
    requireAdmin(request)
    const { address } = z.object({ address: z.string().min(1).nullable() }).parse(request.body)
    await machines.lan.set(address)
    return { active: machines.lan.active }
  })
  app.post('/api/machines/discover', async (request) => {
    requireAdmin(request)
    return discover()
  })
  app.post('/api/machines/pair', async (request, reply) => {
    const user = requireAdmin(request)
    const { address } = z.object({ address: z.string().trim().max(254) }).parse(request.body)
    reply.header('Cache-Control', 'no-store')
    return machines.lan.pairings.begin(user.id, address)
  })
  app.post('/api/machines/requests/:id', async (request, reply) => {
    const user = requireAdmin(request)
    const { label, projectId, writable, files, access } = invitation.parse(request.body)
    machines.approve(user.id, idOf(request), projectId, label, writable, files, access)
    return reply.status(204).send()
  })
  app.delete('/api/machines/requests/:id', async (request, reply) => {
    requireAdmin(request)
    machines.lan.pairings.take(idOf(request))
    return reply.status(204).send()
  })
  app.post('/api/machines/pair/:id', async (request) => {
    return machines.finish(requireAdmin(request).id, idOf(request))
  })
  app.post('/api/machines/invite', async (request, reply) => {
    const { projectId, label, writable, local, files, access } = invitation.parse(request.body)
    if (local) requireAdmin(request)
    reply.header('Cache-Control', 'no-store')
    return machines.invite(requireUser(request).id, origin(request), projectId, label, writable, local, files, access)
  })
  app.post('/api/machines/connect', async (request) => {
    const { code, address } = connect.parse(request.body)
    return machines.connect(requireUser(request).id, code, address)
  })
  app.post('/api/machines/links/:id', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    return machines.activity(requireUser(request).id, idOf(request), parseMachineAction(request.body), connectionSignal(reply.raw))
  })
  app.post('/api/machines/links/:id/preview', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/)
    const { projectId, sessionId, identity, path } = z.object({
      path: previewPathSchema.optional(),
      projectId: id.nullable(), sessionId: id, identity: z.string().regex(/^[0-9a-f]{64}$/),
    }).parse(request.body)
    return machines.openPreview(requireUser(request).id, idOf(request), projectId, sessionId, identity,
      request.protocol === 'https', frameOpener(request.headers.origin), path)
  })
  // Stream a versioned download with backpressure. No peer URLs, credentials, temp files,
  // user-supplied media type or full-sized browser buffers are needed for a large binary.
  app.get('/api/machines/links/:id/download', async (request, reply) => {
    const user = requireUser(request)
    const link = idOf(request)
    const signal = connectionSignal(reply.raw)
    const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/).optional()
    const { projectId, sessionId, worktreeId, source, path, version } = z.object({
      projectId: id, sessionId: id, worktreeId: id, source: z.enum(['project', 'outputs', 'attachment']),
      path: z.string().min(1).max(4096), version: z.string().regex(/^[0-9a-f]{64}$/),
    }).parse(request.query)
    const read = async (offset: number) => {
      const action = parseMachineAction({ action: 'file', projectId: projectId ?? null, sessionId: sessionId ?? null,
        worktreeId: worktreeId ?? null, request: { kind: 'read', source, path, version, offset } })
      const { result } = machineReplies.file.parse(await machines.activity(user.id, link, action, signal))
      if (result.kind !== 'read') throw conflict('machine_refused', 'File unavailable or changed.')
      return result
    }
    const first = await read(0)
    async function *blocks() {
      let block = first
      while (!signal.aborted) {
        const bytes = Buffer.from(block.data, 'base64')
        yield bytes
        const next = block.offset + bytes.length
        if (next === first.file.sizeBytes) return
        if (!bytes.length || next > first.file.sizeBytes) throw new Error('Invalid machine download block')
        block = await read(next)
        if (block.file.sizeBytes !== first.file.sizeBytes) throw new Error('File changed during download')
      }
    }
    return reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff')
      .header('Cross-Origin-Resource-Policy', 'same-origin')
      .header('Content-Disposition', attachmentHeader(first.file.filename)).header('Content-Length', first.file.sizeBytes)
      .type('application/octet-stream').send(Readable.from(blocks(), { objectMode: false }))
  })
  app.put('/api/machines/grants/:id/access', async (request, reply) => {
    machines.changeGrant(requireUser(request).id, idOf(request), machineGrantEdit.parse(request.body))
    return reply.status(204).send()
  })
  app.put('/api/machines/links/:id/address', async (request, reply) => {
    const { address } = z.object({ address: z.string().trim().min(1).max(254) }).parse(request.body)
    await machines.relocation.change(requireUser(request).id, idOf(request), address)
    return reply.status(204).send()
  })
  app.put('/api/machines/links/:id/pins', async (request, reply) => {
    machines.setPins(requireUser(request).id, idOf(request), machinePinsSchema.parse(request.body))
    return reply.status(204).send()
  })
  for (const kind of ['links', 'grants'] as const) {
    app.delete('/api/machines/' + kind + '/:id', async (request, reply) => {
      machines.remove(requireUser(request).id, kind, idOf(request))
      return reply.status(204).send()
    })
  }
}
