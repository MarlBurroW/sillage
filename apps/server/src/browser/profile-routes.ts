import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { WebSocket as ServerSocket } from 'ws'
import { and, asc, eq, isNull, ne } from 'drizzle-orm'
import { browserProfiles, browserProfileSites, type BrowserProfileRow, type UserRow } from '@sillage/db'
import {
  addBrowserProfileSiteBodySchema,
  browserClientMessageSchema,
  createBrowserProfileBodySchema,
  updateBrowserProfileBodySchema,
  updateBrowserProfileSiteBodySchema,
  type BrowserProfileDto,
  type BrowserProfileListDto,
  type BrowserProfileSiteDto,
  type BrowserProfileSiteListDto,
  type BrowserServerMessage,
  type BrowserSiteCookieDto,
} from '@sillage/protocol'
import type { AppContext } from '../http/context.js'
import { forbidden, HttpError, notFound } from '../http/errors.js'
import { requireUser } from '../http/require-user.js'
import { visibleProject } from '../http/routes/projects.js'
import { assertScopeWriter } from '../http/scope-access.js'
import type { BrowserManager } from './manager.js'
import { BrowserSiteRefusal, cookiesForDomain, siteSuggestions } from './sites.js'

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
  const toDtos = (rows: BrowserProfileRow[], user: UserRow): BrowserProfileDto[] => {
    const summaries = browsers.sites.summaries(rows.map((row) => row.id))
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      projectId: row.projectId,
      canEdit: browserProfileAccess(ctx, user, row).edit,
      running: browsers.isRunning({ kind: 'profile', profileId: row.id }),
      sites: summaries.get(row.id) ?? { total: 0, attention: 0 },
      lastUsedAt: row.lastUsedAt,
      createdAt: row.createdAt,
    }))
  }
  const toDto = (row: BrowserProfileRow, user: UserRow): BrowserProfileDto => toDtos([row], user)[0] as BrowserProfileDto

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
    return { profiles: toDtos(rows, user) }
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
    // Their open notifications go with them.
    for (const site of browsers.sites.list(row.id)) browsers.sites.remove(site)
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

  // Followed sites: listed and tested by whoever uses the profile, chosen by whoever edits it.
  const site = (profileId: string, siteId: string) => {
    const row = ctx.db.select().from(browserProfileSites).where(and(eq(browserProfileSites.id, siteId), eq(browserProfileSites.profileId, profileId))).get()
    if (!row) throw notFound('browser_site_not_found', 'Site not found.')
    return row
  }
  const refused = (err: unknown): never => {
    if (err instanceof BrowserSiteRefusal) throw new HttpError(err.code === 'taken' ? 409 : 400, `browser_site_${err.code}`, err.message)
    throw err
  }

  app.get<{ Params: { id: string } }>('/api/browser-profiles/:id/sites', async (request): Promise<BrowserProfileSiteListDto> => {
    const user = requireUser(request)
    const profile = usable(request.params.id, user)
    const rows = browsers.sites.list(profile.id)
    const cookies = await browsers.profileCookiesIfRunning(profile.id).catch(() => null)
    return { sites: rows.map((row) => browsers.sites.toDto(row)), suggestions: cookies ? siteSuggestions(cookies, rows.map((row) => row.domain)) : [] }
  })

  app.post<{ Params: { id: string } }>('/api/browser-profiles/:id/sites', async (request, reply): Promise<BrowserProfileSiteDto> => {
    const user = requireUser(request)
    const profile = editable(request.params.id, user)
    const body = addBrowserProfileSiteBodySchema.parse(request.body)
    try {
      const row = browsers.sites.add(profile.id, body.url)
      reply.status(201)
      return browsers.sites.toDto(row)
    } catch (err) {
      return refused(err)
    }
  })

  app.patch<{ Params: { id: string; siteId: string } }>('/api/browser-profiles/:id/sites/:siteId', async (request): Promise<BrowserProfileSiteDto> => {
    const user = requireUser(request)
    const profile = editable(request.params.id, user)
    const body = updateBrowserProfileSiteBodySchema.parse(request.body)
    try {
      return browsers.sites.toDto(browsers.sites.update(site(profile.id, request.params.siteId), body))
    } catch (err) {
      return refused(err)
    }
  })

  app.delete<{ Params: { id: string; siteId: string } }>('/api/browser-profiles/:id/sites/:siteId', async (request, reply) => {
    const user = requireUser(request)
    const profile = editable(request.params.id, user)
    browsers.sites.remove(site(profile.id, request.params.siteId))
    return reply.status(204).send()
  })

  /** Visits the site now and answers with what the visit found: the "Test" button. */
  app.post<{ Params: { id: string; siteId: string } }>('/api/browser-profiles/:id/sites/:siteId/refresh', async (request): Promise<BrowserProfileSiteDto> => {
    const user = requireUser(request)
    const profile = usable(request.params.id, user)
    const row = await browsers.sites.refresh(site(profile.id, request.params.siteId).id)
    if (!row) throw notFound('browser_site_not_found', 'Site not found.')
    return browsers.sites.toDto(row)
  })

  /** The site's cookies, for choosing which one means signed in. Names and expiry only. */
  app.get<{ Params: { id: string; siteId: string } }>('/api/browser-profiles/:id/sites/:siteId/cookies', async (request): Promise<{ cookies: BrowserSiteCookieDto[] }> => {
    const user = requireUser(request)
    const profile = usable(request.params.id, user)
    const row = site(profile.id, request.params.siteId)
    const cookies = cookiesForDomain(row.domain, await browsers.profileCookies(profile.id))
    return {
      cookies: cookies
        .map((cookie) => ({ name: cookie.name, domain: cookie.domain, expiresAt: cookie.session ? null : Math.round(cookie.expires * 1000), httpOnly: cookie.httpOnly }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    }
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
