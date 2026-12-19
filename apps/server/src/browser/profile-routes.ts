import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { WebSocket as ServerSocket } from 'ws'
import { and, asc, eq, isNull, ne } from 'drizzle-orm'
import { browserProfiles, browserProfileSites, type BrowserProfileRow, type UserRow } from '@sillage/db'
import {
  SEARCH_ENGINES,
  addBrowserProfileSiteBodySchema,
  browserClientMessageSchema,
  createBrowserProfileBodySchema,
  importBrowserCookiesBodySchema,
  updateBrowserProfileBodySchema,
  updateBrowserProfileSiteBodySchema,
  type BrowserCookieImportResultDto,
  type BrowserProfileDto,
  type BrowserProfileListDto,
  type BrowserProfileSiteDto,
  type BrowserProfileSiteListDto,
  type BrowserServerMessage,
  type BrowserSiteCookieDto,
  type BrowserSuggestionListDto,
} from '@sillage/protocol'
import type { AppContext } from '../context.js'
import { readUserSettings } from '../settings/user-settings.js'
import { forbidden, DomainError, notFound, badRequest, conflict } from '../errors.js'
import { lenientQueryText, parseQuery, queryFlag } from '../http/query.js'
import { requireUser } from '../http/require-user.js'
import { findReadableProject, requireReadableProject } from '../projects/access.js'
import { assertScopeWriter } from '../http/scope-access.js'
import { BrowserLaunchError } from './chromium.js'
import { fromCookieFile, toCookieFile } from './cookie-files.js'
import { validFaviconHost } from './favicons.js'
import type { BrowserManager } from './manager.js'
import { BrowserSiteRefusal, cookiesForDomain, normalizeSite } from './sites.js'

const listQuerySchema = z.object({ projectId: z.string().optional() })
const signOutQuerySchema = z.object({ signOut: queryFlag })
const cookieExportQuerySchema = z.object({ domain: z.string().optional() })
// Typed text and the address bar's host read as empty when unusable, as when missing: no
// suggestions for the one, the usual `browser_favicon_host` refusal for the other.
const suggestionsQuerySchema = z.object({ q: lenientQueryText })
const faviconQuerySchema = z.object({ host: lenientQueryText })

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
  const project = findReadableProject(ctx.db, row.projectId, user.id, { archived: 'include' })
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
      homeUrl: row.homeUrl,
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
  const taken = () => conflict('browser_profile_name_taken', 'Another profile already has this name.')

  /** The caller's personal profiles, or with `projectId` that project's. */
  app.get('/api/browser-profiles', async (request): Promise<BrowserProfileListDto> => {
    const user = requireUser(request)
    const { projectId } = parseQuery(listQuerySchema, request)
    if (projectId) requireReadableProject(ctx.db, projectId, user.id, { archived: 'include' })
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
    const row: BrowserProfileRow = { id: randomUUID(), name: body.name, description: body.description, ...scope, ignoredSites: '[]', signedInSites: '[]', homeUrl: body.homeUrl ?? SEARCH_ENGINES[readUserSettings(ctx.db, user.id).searchEngine].home, lastUsedAt: null, createdAt: now, updatedAt: now }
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
    ctx.db.update(browserProfiles).set({ name: next.name, description: next.description, homeUrl: next.homeUrl, updatedAt: next.updatedAt }).where(eq(browserProfiles.id, row.id)).run()
    return toDto(next, user)
  })

  /** Removes the profile and its sign-ins from disk. */
  app.delete<{ Params: { id: string } }>('/api/browser-profiles/:id', async (request, reply) => {
    const user = requireUser(request)
    const row = editable(request.params.id, user)
    // Their open notifications go with them.
    for (const site of browsers.sites.list(row.id)) browsers.sites.remove(site)
    browsers.sites.settled(row.id)
    ctx.db.delete(browserProfiles).where(eq(browserProfiles.id, row.id)).run()
    await browsers.removeProfile(row.id)
    return reply.status(204).send()
  })

  /** Closes the profile's browser; its sign-ins stay on disk for the next start. */
  app.delete<{ Params: { id: string } }>('/api/browser-profiles/:id/browser', async (request, reply) => {
    const user = requireUser(request)
    const row = usable(request.params.id, user)
    await browsers.closeByPerson({ kind: 'profile', profileId: row.id })
    return reply.status(204).send()
  })

  // Followed sites: listed and tested by whoever uses the profile, chosen by whoever edits it.
  const site = (profileId: string, siteId: string) => {
    const row = ctx.db.select().from(browserProfileSites).where(and(eq(browserProfileSites.id, siteId), eq(browserProfileSites.profileId, profileId))).get()
    if (!row) throw notFound('browser_site_not_found', 'Site not found.')
    return row
  }
  const refused = (err: unknown): never => {
    if (err instanceof BrowserSiteRefusal) throw new DomainError(`browser_site_${err.code}`, err.message, { status: err.code === 'taken' ? 409 : 400 })
    throw err
  }

  app.get<{ Params: { id: string } }>('/api/browser-profiles/:id/sites', async (request): Promise<BrowserProfileSiteListDto> => {
    const user = requireUser(request)
    const profile = usable(request.params.id, user)
    // A sign-in made in the open browser shows at once, rather than at the next pass.
    const cookies = await browsers.profileCookiesIfRunning(profile.id).catch(() => null)
    if (cookies) await browsers.sites.discover(profile.id, cookies)
    const rows = browsers.sites.list(profile.id)
    return { sites: rows.map((row) => browsers.sites.toDto(row)), detected: cookies ? browsers.sites.detected(profile.id, cookies) : [] }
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

  /**
   * Stops following a site. With `signOut`, the profile is signed out of it too (its cookies and
   * stored data deleted); otherwise it stays signed in and automatic following leaves it alone.
   */
  app.delete<{ Params: { id: string; siteId: string } }>('/api/browser-profiles/:id/sites/:siteId', async (request, reply) => {
    const user = requireUser(request)
    const profile = editable(request.params.id, user)
    const row = site(profile.id, request.params.siteId)
    if (parseQuery(signOutQuerySchema, request).signOut) {
      try {
        await browsers.sites.signOut(row)
      } catch (err) {
        if (err instanceof BrowserLaunchError) throw err
        throw new DomainError('browser_sign_out_failed', err instanceof Error ? err.message : String(err), { status: 502 })
      }
    } else {
      browsers.sites.remove(row)
    }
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

  /** The address bar's suggestions for typed text, from followed sites and the profile's history. */
  app.get<{ Params: { id: string } }>('/api/browser-profiles/:id/suggestions', async (request): Promise<BrowserSuggestionListDto> => {
    const user = requireUser(request)
    const profile = usable(request.params.id, user)
    const { q } = parseQuery(suggestionsQuerySchema, request)
    return { suggestions: browsers.history.suggest(profile.id, (q ?? '').slice(0, 200)) }
  })

  /** How many pages the history holds, for the profile's settings. */
  app.get<{ Params: { id: string } }>('/api/browser-profiles/:id/history', async (request): Promise<{ count: number }> => {
    const user = requireUser(request)
    return { count: browsers.history.count(usable(request.params.id, user).id) }
  })

  /** Empties the history, shared by everyone using the profile: its editor decides. */
  app.delete<{ Params: { id: string } }>('/api/browser-profiles/:id/history', async (request, reply) => {
    const user = requireUser(request)
    browsers.history.clear(editable(request.params.id, user).id)
    return reply.status(204).send()
  })

  /**
   * Every cookie of the profile, values included, as a Cookie-Editor file; `domain` keeps those a
   * followed site receives. Its editor only: whoever holds these holds the accounts.
   */
  app.get<{ Params: { id: string } }>('/api/browser-profiles/:id/cookies/export', async (request, reply) => {
    const user = requireUser(request)
    const profile = editable(request.params.id, user)
    const { domain } = parseQuery(cookieExportQuerySchema, request)
    const cookies = await browsers.exportCookies(profile.id)
    const site = domain ? normalizeSite(domain) : null
    const kept = site ? cookiesForDomain(site.domain, cookies) : cookies
    const name = `${profile.name.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || 'profile'}${site ? `-${site.domain}` : ''}-cookies.json`
    return reply
      .header('content-type', 'application/json; charset=utf-8')
      .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
      .header('cache-control', 'no-store')
      .send(JSON.stringify(kept.map(toCookieFile), null, 2))
  })

  /**
   * Adds cookies from a file to the profile, then follows the common sites they sign it in to.
   * The profile's browser stays open, so the person can check the sites at once.
   */
  app.post<{ Params: { id: string } }>('/api/browser-profiles/:id/cookies/import', { bodyLimit: 16 * 1024 * 1024 }, async (request): Promise<BrowserCookieImportResultDto> => {
    const user = requireUser(request)
    const profile = editable(request.params.id, user)
    const body = importBrowserCookiesBodySchema.parse(request.body)
    const now = Date.now()
    const params = body.cookies.map((entry) => fromCookieFile(entry, now))
    const valid = params.filter((entry) => entry !== null)
    const result = valid.length ? await browsers.importCookies(profile.id, valid) : { imported: 0, skipped: 0 }
    const followed = await browsers.sites.discover(profile.id).catch(() => [])
    return { imported: result.imported, skipped: result.skipped + (params.length - valid.length), followed: followed.map((row) => row.domain) }
  })

  /** A site's icon (`host` as the address bar shows it), fetched by the daemon from public addresses only. */
  app.get('/api/browser-favicons', async (request, reply) => {
    requireUser(request)
    const host = (parseQuery(faviconQuerySchema, request).host ?? '').toLowerCase()
    if (!validFaviconHost(host)) throw badRequest('browser_favicon_host', 'Not a host.')
    const icon = await browsers.favicons.get(host)
    if (!icon) throw notFound('browser_favicon_missing', 'No icon.')
    return reply
      .header('content-type', icon.type)
      // An SVG icon is a document: inert here, as file views serve them.
      .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'")
      .header('cache-control', 'private, max-age=86400')
      .send(icon.data)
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
