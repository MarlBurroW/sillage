import type { FastifyInstance } from 'fastify'
import { PREVIEW_HOST_PREFIX, createPreviewShareBodySchema, openPreviewBodySchema, stopPreviewBodySchema, type PreviewCheckDto, type PreviewListDto, type PreviewOpenDto, type PreviewShareDto, type PreviewShareListDto, type PreviewStopDto, type StoppedPreviewListDto } from '@sillage/protocol'
import { previewLabels, previewShares } from '@sillage/db'
import { and, desc, eq } from 'drizzle-orm'
import type { AppContext } from '../context.js'
import { notFound, conflict } from '../errors.js'
import { requireAdmin, requireUser } from '../http/require-user.js'
import { INSTANCE_PROFILE, instanceCapabilities } from '../instance/profile.js'
import { parseStopId, previewTargets, recordSeen, seenPreviews } from './targets.js'
import { canReadConversation } from '../conversations/access.js'
import { serviceView, type CliTaskStopper } from '../services/visible.js'
import { HEALTH_PATH, type PreviewService, type PreviewShareRow } from './service.js'
import { frameOpener } from './frame-policy.js'

/** How long stopping waits for the server to be gone, so the thread and the list update at once. */
const STOP_WAIT_MS = 5000

/** `stopTask` stops servers that are an agent's background tasks through their CLI, as Services does. */
export function registerPreviewRoutes(app: FastifyInstance, ctx: AppContext, previews: PreviewService | null, stopTask?: CliTaskStopper): void {
  // Without the proxy (Desktop: one account, on loopback), a preview is the port itself.
  const direct = !instanceCapabilities(INSTANCE_PROFILE).previewProxy

  const targets = (userId: string, isAdmin: boolean, fresh = false) => previewTargets(ctx, [ctx.config.server.port, ...(previews ? [previews.listenerPort] : [])], userId, isAdmin, fresh)

  app.get('/api/previews', async (request): Promise<PreviewListDto> => {
    const user = requireUser(request)
    const domain = previews?.domain() ?? ''
    const listed = await targets(user.id, user.isAdmin)
    recordSeen(ctx, listed)
    return {
      mode: direct ? 'direct' : domain ? 'proxy' : 'unconfigured',
      domain,
      listenerPort: previews?.listenerPort ?? null,
      targets: listed.map((target) => {
        const root = direct ? `http://127.0.0.1:${target.port}/` : domain && previews ? previews.address(user.id, target.port, request.protocol === 'https') : null
        return { ...target, address: root && target.path ? `${root}${target.path.slice(1)}` : root }
      }),
    }
  })

  /** The conversation's servers that ran, for the thread's "stopped" lines. */
  app.get<{ Params: { conversationId: string } }>('/api/previews/conversations/:conversationId', async (request): Promise<StoppedPreviewListDto> => {
    const user = requireUser(request)
    if (!canReadConversation(ctx.db, request.params.conversationId, user.id)) throw notFound('conversation_not_found', 'Conversation not found.')
    return { previews: seenPreviews(ctx, request.params.conversationId) }
  })

  /** Dismisses a stopped server's line; it comes back, title kept, if the server listens again. */
  app.delete<{ Params: { conversationId: string; port: string } }>('/api/previews/conversations/:conversationId/:port', async (request, reply) => {
    const user = requireUser(request)
    if (!canReadConversation(ctx.db, request.params.conversationId, user.id)) throw notFound('conversation_not_found', 'Conversation not found.')
    ctx.db.update(previewLabels).set({ seenAt: null })
      .where(and(eq(previewLabels.conversationId, request.params.conversationId), eq(previewLabels.port, Number(request.params.port)))).run()
    return reply.status(204).send()
  })

  /**
   * Stops a dev server from the thread card or the Preview tab, with the rights Services gives.
   * Waits for it to be gone, then drops the conversation's "stopped" line: the person stopped it,
   * the thread need not tell them.
   */
  app.post('/api/previews/stop', async (request): Promise<PreviewStopDto> => {
    const user = requireUser(request)
    const { port, stopId } = stopPreviewBodySchema.parse(request.body)
    const target = (await targets(user.id, user.isAdmin, true)).find((entry) => entry.port === port)
    const owner = target?.stopId === stopId ? parseStopId(stopId) : null
    if (!target || !owner) throw notFound('preview_target_gone', 'This server is no longer running.')
    const view = serviceView(ctx)
    const stopped = owner.kind === 'app'
      ? await view.controlApp(owner.id, 'stop', user.id, user.isAdmin, { waitMs: STOP_WAIT_MS })
      : await view.stopProcess(owner.id, user.id, user.isAdmin, { stopTask, waitMs: STOP_WAIT_MS })
    if (target.conversationId) {
      ctx.db.update(previewLabels).set({ seenAt: null })
        .where(and(eq(previewLabels.conversationId, target.conversationId), eq(previewLabels.port, port))).run()
    }
    return { stopped }
  })

  app.post('/api/previews', async (request): Promise<PreviewOpenDto> => {
    const user = requireUser(request)
    const { port, path } = openPreviewBodySchema.parse(request.body)
    // Desktop's single account owns the machine, and discovery is Linux-only: any local port goes,
    // straight to loopback, which is already another origin than Sillage.
    if (direct) {
      const address = `http://127.0.0.1:${port}/`
      return { url: path ? `${address}${path.slice(1)}` : address, address }
    }
    if (!previews?.domain()) throw conflict('previews_unconfigured', 'An administrator must set a preview domain first.')
    // Only ports this account sees in Services: never Sillage itself, another account's private
    // project, or whatever else listens on the machine.
    if (!(await targets(user.id, user.isAdmin)).some((target) => target.port === port)) {
      throw notFound('preview_target_unknown', 'Nothing of yours listens on this port.')
    }
    // The page asking frames the preview next: the origin guard already checked it is Sillage's.
    return previews.open(user.id, port, request.protocol === 'https', path, frameOpener(request.headers.origin))
  })

  const shareDto = (row: PreviewShareRow, secure: boolean): PreviewShareDto => ({
    id: row.id, url: previews!.shareUrl(row.id, secure), port: row.port, label: row.label, projectId: row.projectId,
    createdAt: row.createdAt, expiresAt: row.expiresAt, revokedAt: row.revokedAt,
  })

  /** Public demo links are the account's own: each person lists and revokes theirs. */
  app.get('/api/previews/shares', async (request): Promise<PreviewShareListDto> => {
    const user = requireUser(request)
    if (!previews) return { shares: [] }
    // Expired and revoked links stay listed a week, so a link that stopped working is explained.
    const since = Date.now() - 7 * 24 * 3_600_000
    const rows = ctx.db.select().from(previewShares).where(eq(previewShares.userId, user.id)).orderBy(desc(previewShares.createdAt)).all()
      .filter((row) => (row.revokedAt ?? row.expiresAt) > since)
    return { shares: rows.map((row) => shareDto(row, request.protocol === 'https')) }
  })

  app.post('/api/previews/shares', async (request, reply): Promise<PreviewShareDto> => {
    const user = requireUser(request)
    const { port, hours } = createPreviewShareBodySchema.parse(request.body)
    if (!previews) throw conflict('preview_shares_unavailable', 'Public demo links need Sillage Server.')
    if (!previews.domain()) throw conflict('previews_unconfigured', 'An administrator must set a preview domain first.')
    const target = (await targets(user.id, user.isAdmin)).find((entry) => entry.port === port)
    if (!target) throw notFound('preview_target_unknown', 'Nothing of yours listens on this port.')
    const row = previews.createShare({ userId: user.id, projectId: target.projectId, port, label: target.title ?? target.label, hours })
    reply.status(201)
    return shareDto(row, request.protocol === 'https')
  })

  app.delete<{ Params: { id: string } }>('/api/previews/shares/:id', async (request, reply) => {
    const user = requireUser(request)
    const row = ctx.db.select().from(previewShares).where(eq(previewShares.id, request.params.id)).get()
    if (!row || row.userId !== user.id || !previews) throw notFound('preview_share_not_found', 'Demo link not found.')
    previews.revokeShare(row.id)
    return reply.status(204).send()
  })

  /**
   * Routing check for the settings page, admin only: requests a preview host through the public
   * address, as a browser would, and names the first link that fails (DNS, TLS, proxy rule).
   */
  app.post('/api/previews/check', async (request): Promise<PreviewCheckDto> => {
    requireAdmin(request)
    if (!previews) return { status: 'unconfigured', url: null, detail: 'Desktop opens previews directly.' }
    const domain = previews.domain()
    if (!domain) return { status: 'unconfigured', url: null, detail: null }
    if (!previews.listening) return { status: 'listener_down', url: null, detail: `port ${previews.listenerPort}` }
    // The same scheme browsers will use; a fixed id matching the `pv-<hex>` pattern proxies route.
    const url = `${request.protocol === 'https' || !isLocalRequest(request.hostname) ? 'https' : 'http'}://${PREVIEW_HOST_PREFIX}c4ec4ec4ec4e.${domain}${HEALTH_PATH}`
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: 'manual', headers: { 'cache-control': 'no-cache' } })
      const body = await response.text()
      if (response.ok && body.includes(previews.instanceNonce)) return { status: 'ok', url, detail: null }
      if ([502, 503, 504].includes(response.status)) return { status: 'upstream', url, detail: `HTTP ${response.status}` }
      return { status: 'not_routed', url, detail: `HTTP ${response.status}` }
    } catch (err) {
      const cause = (err as { cause?: { code?: string; message?: string } }).cause
      const code = cause?.code ?? (err instanceof Error ? err.name : String(err))
      if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return { status: 'dns', url, detail: code }
      if (/CERT|TLS|SSL|ALTNAME|SELF_SIGNED/i.test(`${code} ${cause?.message ?? ''}`)) return { status: 'tls', url, detail: code }
      return { status: 'unreachable', url, detail: code }
    }
  })
}

/** A request from the machine itself or a private test name, where plain http is expected. */
function isLocalRequest(hostname: string): boolean {
  return /^(?:localhost|127\.|\[?::1\]?)/.test(hostname) || hostname.endsWith('.test')
}
