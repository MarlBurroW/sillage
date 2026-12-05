import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { WebSocket as ServerSocket } from 'ws'
import { and, asc, eq, isNull, ne } from 'drizzle-orm'
import { browserProfiles, type BrowserProfileRow, type UserRow } from '@sillage/db'
import {
  browserClientMessageSchema,
  createBrowserProfileBodySchema,
  updateBrowserProfileBodySchema,
  type BrowserProfileDto,
  type BrowserProfileListDto,
  type BrowserServerMessage,
} from '@sillage/protocol'
import type { AppContext } from '../http/context.js'
import { forbidden, HttpError, notFound } from '../http/errors.js'
import { requireUser } from '../http/require-user.js'
import { visibleProject } from '../http/routes/projects.js'
import { assertScopeWriter } from '../http/scope-access.js'
import type { BrowserManager } from './manager.js'

/**
 * Who may do what with a browser profile, by the scope rule (`http/scope-access.ts`) with a
 * personal scope in place of the instance one. A personal profile is its account's alone,
 * administrators included: it holds that person's sign-ins. A project profile is edited by the
 * project's owner and used by everyone who sees the project, like its terminals: signing in to a
 * site is work in the project, not a change to its configuration.
 */
export function browserProfileAccess(ctx: AppContext, user: Pick<UserRow, 'id'>, row: Pick<BrowserProfileRow, 'ownerId' | 'projectId'>): { use: boolean; edit: boolean } {
  if (row.projectId === null) {
    const own = row.ownerId === user.id
    return { use: own, edit: own }
  }
  const project = visibleProject(ctx, row.projectId, user.id)
  return { use: project !== undefined, edit: project?.ownerId === user.id }
}

/** Personal and project browser profiles (card #215), and the live view people sign in through. */
export function registerBrowserProfileRoutes(app: FastifyInstance, ctx: AppContext, browsers: BrowserManager): void {
  const toDto = (row: BrowserProfileRow, user: UserRow): BrowserProfileDto => ({
    id: row.id,
    name: row.name,
    description: row.description,
    projectId: row.projectId,
    canEdit: browserProfileAccess(ctx, user, row).edit,
    running: browsers.isRunning({ kind: 'profile', profileId: row.id }),
    lastUsedAt: row.lastUsedAt,
    createdAt: row.createdAt,
  })

  /** A profile the caller may use; one they may not is reported as missing. */
  const usable = (id: string, user: UserRow) => {
    const row = ctx.db.select().from(browserProfiles).where(eq(browserProfiles.id, id)).get()
    if (!row || !browserProfileAccess(ctx, user, row).use) throw notFound('browser_profile_not_found', 'Browser profile not found.')
    return row
  }
  const editable = (id: string, user: UserRow) => {
    const row = usable(id, user)
    if (!browserProfileAccess(ctx, user, row).edit) throw forbidden('project_edit_forbidden', 'Only the owner can modify this project.')
    return row
  }
  const nameTaken = (row: Pick<BrowserProfileRow, 'ownerId' | 'projectId'>, name: string, exceptId?: string) => {
    const scope = row.projectId === null
      ? and(isNull(browserProfiles.projectId), eq(browserProfiles.ownerId, row.ownerId ?? ''))
      : eq(browserProfiles.projectId, row.projectId)
    const conditions = [scope, eq(browserProfiles.name, name), ...(exceptId ? [ne(browserProfiles.id, exceptId)] : [])]
    return ctx.db.select({ id: browserProfiles.id }).from(browserProfiles).where(and(...conditions)).get() !== undefined
  }
  const taken = () => new HttpError(409, 'browser_profile_name_taken', 'Another profile already has this name.')

  /** The caller's personal profiles, or with `projectId` that project's. */
  app.get<{ Querystring: { projectId?: string } }>('/api/browser-profiles', async (request): Promise<BrowserProfileListDto> => {
    const user = requireUser(request)
    const projectId = request.query.projectId
    if (projectId && !visibleProject(ctx, projectId, user.id)) throw notFound('project_not_found', 'Project not found.')
    const rows = ctx.db.select().from(browserProfiles)
      .where(projectId ? eq(browserProfiles.projectId, projectId) : and(isNull(browserProfiles.projectId), eq(browserProfiles.ownerId, user.id)))
      .orderBy(asc(browserProfiles.name))
      .all()
    return { profiles: rows.map((row) => toDto(row, user)) }
  })

  app.get<{ Params: { id: string } }>('/api/browser-profiles/:id', async (request): Promise<BrowserProfileDto> => {
    const user = requireUser(request)
    return toDto(usable(request.params.id, user), user)
  })

  app.post('/api/browser-profiles', async (request, reply): Promise<BrowserProfileDto> => {
    const user = requireUser(request)
    const body = createBrowserProfileBodySchema.parse(request.body)
    // Anyone has a personal scope; a project's belongs to its owner.
    if (body.projectId !== null) assertScopeWriter(ctx, user, body.projectId)
    const scope = { ownerId: body.projectId === null ? user.id : null, projectId: body.projectId }
    if (nameTaken(scope, body.name)) throw taken()
    const now = Date.now()
    const row: BrowserProfileRow = { id: randomUUID(), name: body.name, description: body.description, ...scope, lastUsedAt: null, createdAt: now, updatedAt: now }
    ctx.db.insert(browserProfiles).values(row).run()
    await browsers.prepareProfile(row.id)
    reply.status(201)
    return toDto(row, user)
  })

  app.patch<{ Params: { id: string } }>('/api/browser-profiles/:id', async (request): Promise<BrowserProfileDto> => {
    const user = requireUser(request)
    const row = editable(request.params.id, user)
    const body = updateBrowserProfileBodySchema.parse(request.body)
    if (body.name !== undefined && nameTaken(row, body.name, row.id)) throw taken()
    const next = { ...row, ...body, updatedAt: Date.now() }
    ctx.db.update(browserProfiles).set({ name: next.name, description: next.description, updatedAt: next.updatedAt }).where(eq(browserProfiles.id, row.id)).run()
    return toDto(next, user)
  })

  /** Removes the profile and its sign-ins from disk. */
  app.delete<{ Params: { id: string } }>('/api/browser-profiles/:id', async (request, reply) => {
    const user = requireUser(request)
    const row = editable(request.params.id, user)
    ctx.db.delete(browserProfiles).where(eq(browserProfiles.id, row.id)).run()
    await browsers.removeProfile(row.id)
    return reply.status(204).send()
  })

  /** Closes the profile's browser; its sign-ins stay on disk for the next start. */
  app.delete<{ Params: { id: string } }>('/api/browser-profiles/:id/browser', async (request, reply) => {
    const user = requireUser(request)
    const row = usable(request.params.id, user)
    await browsers.close({ kind: 'profile', profileId: row.id })
    return reply.status(204).send()
  })

  /** Live view and control; opening it starts the profile's browser. */
  app.get<{ Params: { id: string } }>('/api/browser-profiles/:id/live', { websocket: true }, (socket: ServerSocket, request) => {
    const user = request.user
    const row = user ? ctx.db.select().from(browserProfiles).where(eq(browserProfiles.id, request.params.id)).get() : undefined
    if (!user || !row || !browserProfileAccess(ctx, user, row).use) {
      socket.close(4404, 'not_found')
      return
    }
    const send = (message: BrowserServerMessage) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message))
    }
    const viewer = browsers.addViewer({ kind: 'profile', profileId: row.id }, send)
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
}
