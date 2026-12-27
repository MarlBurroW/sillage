import { eq } from 'drizzle-orm'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { conversations, type ProjectRow } from '@sillage/db'
import { agentDefaultOf, isAcpAgent, readProjectDefaults, type AgentConfig, type AgentKind, type ClaudeSessionsDto } from '@sillage/protocol'
import { agentNotFound } from '../../acp-agents/known.js'
import type { AgentRegistry, NativeSessionSource } from '../../agents/registry.js'
import { createConversation } from '../../conversations/create.js'
import { discardFailedImport } from '../../conversations/delete.js'
import { conversationChange } from '../../events/app-events.js'
import type { Services } from '../../composition.js'
import type { SessionManager } from '../../sessions/session-manager.js'
import { readUserSettings } from '../../settings/user-settings.js'
import { badRequest, conflict, notFound } from '../errors.js'
import { parseQuery } from '../query.js'
import { requireUser } from '../require-user.js'
import type { AppContext } from '../context.js'
import { conversationToDto } from './conversations.js'
import { requireReadableProject } from '../../projects/access.js'

const accountQuery = z.object({ account: z.string().uuid().optional() })

type ImportServices = Pick<Services, 'events'> & { sessions: Pick<SessionManager, 'sendMessage' | 'accountHome' | 'importNativeHistory' | 'useCli'> }

/**
 * Sessions begun with a CLI outside Sillage, offered for adoption in a project, for every CLI whose
 * adapter declares `nativeSessions`: `GET /api/projects/:id/<agent>-sessions` lists those of the
 * project folder no conversation holds yet, and `POST …/<agent>-sessions/:sessionId/import` adopts
 * one. Paths carry the CLI's name because the draft page builds them from it. Claude keeps its own
 * module (`claude-sessions.ts`).
 *
 * The agents an administrator added come and go while the server runs, and learn what they can do
 * from their last check: they share one pair of paths, `agent-sessions/:agent`, and are asked for
 * at each request.
 *
 * Import lists again rather than trusting the ID: only a session the CLI reports for this very
 * folder is adopted, so the native cwd is always checked.
 */
export function registerNativeSessionImportRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  { sessions, events, registry }: ImportServices & { registry: Pick<AgentRegistry, 'all' | 'adapter'> },
): void {
  for (const { kind, nativeSessions } of registry.all()) {
    if (nativeSessions && !isAcpAgent(kind)) registerImportRoutes(app, ctx, { sessions, events }, `${kind}-sessions`, () => ({ agent: kind, source: nativeSessions }))
  }
  registerImportRoutes(app, ctx, { sessions, events }, 'agent-sessions/:agent', (request) => {
    const { agent } = request.params as { agent: string }
    if (!isAcpAgent(agent)) throw agentNotFound(agent)
    const adapter = registry.adapter(agent)
    adapter.cli.assertEnabled()
    const source = adapter.nativeSessions
    if (!source) throw conflict('agent_sessions_unsupported', '{agent} does not list the sessions it keeps, or does not reopen them.', { agent: adapter.label })
    // Held as by a session: a removal would delete the program under the listing.
    const list: NativeSessionSource['list'] = async (...where) => {
      const release = sessions.useCli(agent)
      try { return await source.list(...where) } finally { release() }
    }
    return { agent, source: { ...source, list } }
  })
}

/** `path` is what follows the project's; `sourceOf` tells whose sessions a request asks for. */
function registerImportRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  { sessions, events }: ImportServices,
  path: string,
  sourceOf: (request: FastifyRequest) => { agent: AgentKind; source: NativeSessionSource },
): void {
  const importing = new Set<string>()
  const projectFor = (id: string, userId: string): ProjectRow => requireReadableProject(ctx.db, id, userId, { archived: 'include' })
  // Sessions already behind a conversation, Sillage's own included.
  const linked = (agent: AgentKind) => new Set(ctx.db.select({ id: conversations.agentSessionId }).from(conversations).where(eq(conversations.agent, agent)).all().map((row) => row.id))
  /**
   * The account a per-account CLI lists and adopts on, as the request names it, and its home.
   * Resolved up front: an unknown or foreign account is a 404 before the session is looked at.
   * Other CLIs never read the request's account.
   */
  const accountOf = (request: FastifyRequest, userId: string, { agent, source }: ReturnType<typeof sourceOf>): { account?: string | null; home?: string } => {
    if (!source.perAccount) return {}
    const account = parseQuery(accountQuery, request).account ?? null
    return { account, home: sessions.accountHome(agent, userId, account) }
  }
  /** Project presets first, then the person's, as for a conversation started in the interface. */
  const configFor = (agent: AgentKind, project: ProjectRow, userId: string, account: string | null | undefined): AgentConfig => {
    const defaults = readProjectDefaults(project.defaultConfig)[agent] ?? agentDefaultOf(readUserSettings(ctx.db, userId).agentDefaults, agent)
    // A per-account CLI has `account` in its configuration, which the union type cannot tell.
    return account === undefined ? defaults : { ...defaults, account } as AgentConfig
  }

  app.get(`/api/projects/:id/${path}`, async (request): Promise<ClaudeSessionsDto> => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const project = projectFor(id, user.id)
    const { agent, source } = sourceOf(request)
    const { home } = accountOf(request, user.id, { agent, source })
    const found = await source.list(project.workspacePath, home)
    const attached = linked(agent)
    return { sessions: found.filter((session) => !attached.has(session.sessionId)) }
  })

  app.post(`/api/projects/:id/${path}/:sessionId/import`, async (request, reply) => {
    const user = requireUser(request)
    const { id, sessionId: rawId } = request.params as { id: string; sessionId: string }
    const { agent, source } = sourceOf(request)
    const sessionId = source.sessionId.parse(rawId)
    const project = projectFor(id, user.id)
    const { account, home } = accountOf(request, user.id, { agent, source })
    const adopted = `${agent}/${sessionId}`
    if (linked(agent).has(sessionId) || importing.has(adopted)) throw badRequest('session_already_imported', 'This session already has a conversation.')
    importing.add(adopted)
    try {
      const info = (await source.list(project.workspacePath, home)).find((entry) => entry.sessionId === sessionId)
      if (!info) throw notFound('transcript_not_found', 'No transcript found for this session in the project folder.')
      const config = configFor(agent, project, user.id, account)
      // Announced once its history is in, as Claude's import is, rather than at creation: a tab
      // that listed it early would show a thread still filling.
      const unannounced = { listsChanged: () => {} }
      const row = await createConversation({ db: ctx.db, sessions, events: unannounced }, { projectId: id, userId: user.id, agent, config, worktreeId: null, cardId: null, origin: null, title: info.title })
      ctx.db.update(conversations).set({ agentSessionId: sessionId, titleSetByUser: false }).where(eq(conversations.id, row.id)).run()
      try {
        await sessions.importNativeHistory({ ...row, agentSessionId: sessionId })
        events.listsChanged(conversationChange(row))
        const loaded = ctx.db.select().from(conversations).where(eq(conversations.id, row.id)).get()!
        return reply.status(201).send(conversationToDto(loaded, user.id, 0, null, false))
      } catch (error) {
        // A failed replay must not hold the native ID with a partial journal.
        discardFailedImport(ctx.db, row.id)
        // A status the runner set during the replay (an error, as its CLI died) went to every
        // tab that reads the project, and a tab that did not know the conversation reread its
        // lists on it: those tabs hear that it is gone.
        events.listsChanged(conversationChange(row))
        throw error
      }
    } finally {
      importing.delete(adopted)
    }
  })
}
