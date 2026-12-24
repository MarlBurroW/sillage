import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { eq } from 'drizzle-orm'
import { conversations } from '@sillage/db'
import {
  gitHostSchema,
  putGitCredentialBodySchema,
  resolveGitAccessBodySchema,
  type GitCredentialListDto,
  type GitRepoListDto,
} from '@sillage/protocol'
import { pendingGitAccess, type GitAccessRequests } from '../../git-credentials/access-requests.js'
import { GITHUB_HOST, GitHubError, type GitHubRepoCatalog } from '../../git-credentials/github.js'
import type { GitCredentialStore } from '../../git-credentials/store.js'
import type { EventLog } from '../../events/event-log.js'
import type { AppContext } from '../context.js'
import { DomainError, badRequest, forbidden, notFound } from '../errors.js'
import { parseQuery } from '../query.js'
import { requireUser } from '../require-user.js'
import { canReadConversation } from '../../conversations/access.js'
import { readStoredConfig } from '../../conversations/stored-config.js'

const reposQuerySchema = z.object({ q: z.string().optional() })

/**
 * Current user's git forge access.
 *
 * Per account rather than instance, unlike secrets: cloning private repositories
 * is a user action. Everyone sees and edits only their own credentials, including
 * administrators, who have no reason to borrow another user's token.
 *
 * No route returns tokens. Correcting typos requires replacing them, as with secrets.
 */
export function registerGitCredentialRoutes(
  app: FastifyInstance,
  credentials: GitCredentialStore,
  catalog: GitHubRepoCatalog,
): void {
  app.get('/api/git-credentials', async (request): Promise<GitCredentialListDto> => {
    const user = requireUser(request)
    return { credentials: credentials.list(user.id) }
  })

  /**
   * `PUT` rather than `POST`: token writes are idempotent, and replacing expired
   * tokens is the ordinary operation rather than an exception.
   */
  app.put('/api/git-credentials', async (request, reply) => {
    const user = requireUser(request)
    const body = putGitCredentialBodySchema.parse(request.body)

    credentials.put(user.id, body.host, body.username, body.token)
    // The cached catalog used the previous token, which may have granted access
    // to a different set of repositories.
    catalog.forget(user.id)

    reply.status(204)
  })

  app.delete('/api/git-credentials/:host', async (request, reply) => {
    const user = requireUser(request)
    const { host } = request.params as { host: string }

    // Validate before reaching the database: the host comes from the URL, and a
    // pattern rejected on writes has no reason to be accepted on deletion.
    if (!credentials.delete(user.id, gitHostSchema.parse(host))) {
      throw notFound('git_credential_not_found', 'No credential for this host.')
    }
    catalog.forget(user.id)

    reply.status(204)
  })

  /**
   * Repositories accessible with the token, for the project creation combobox.
   *
   * GitHub only for now: every forge has its own listing API, and the interface
   * does not depend on this shortcut. Pasting a URL remains universal.
   */
  app.get('/api/git-credentials/:host/repos', async (request): Promise<GitRepoListDto> => {
    const user = requireUser(request)
    const { host } = request.params as { host: string }
    const { q } = parseQuery(reposQuerySchema, request)

    if (gitHostSchema.parse(host) !== GITHUB_HOST) {
      throw badRequest(
        'git_repo_listing_unsupported',
        'Repository listing is only available for {host}.',
        { host: GITHUB_HOST },
      )
    }

    const credential = credentials.resolve(user.id, GITHUB_HOST)
    if (!credential) {
      throw notFound('git_credential_not_found', 'No credential for this host.')
    }

    try {
      return await catalog.search(user.id, credential.token, q ?? '')
    } catch (err) {
      // A rejected token or exhausted quota is not a Sillage failure: distinct codes
      // let the interface explain what needs correcting.
      if (err instanceof GitHubError) {
        throw new DomainError(err.code, err.message, { status: 502, params: err.params })
      }
      throw err
    }
  })
}

/**
 * The person answers an agent's `request_git_access` from its card: the token goes into their own
 * Git access for the requested host, then the agent is told. Only the conversation's owner, whose
 * Git access the session's git reads; Git access stays personal, as in the settings.
 */
export function registerGitAccessRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  { log, requests, credentials, catalog }: { log: EventLog; requests: GitAccessRequests; credentials: GitCredentialStore; catalog: GitHubRepoCatalog },
): void {
  app.post<{ Params: { id: string; requestId: string } }>('/api/conversations/:id/git-access/:requestId', async (request, reply) => {
    const user = requireUser(request)
    const body = resolveGitAccessBodySchema.parse(request.body)
    if (!canReadConversation(ctx.db, request.params.id, user.id)) throw notFound('conversation_not_found', 'Conversation not found.')
    const conversation = ctx.db.select({ userId: conversations.userId, agent: conversations.agent, config: conversations.config }).from(conversations).where(eq(conversations.id, request.params.id)).get()
    if (!conversation || conversation.userId !== user.id) throw forbidden('conversation_write_forbidden', 'Only the conversation owner can write to it.')
    readStoredConfig('conversation', conversation.config)
    const pending = pendingGitAccess(log, request.params.id)
    if (!pending || pending.requestId !== request.params.requestId) throw notFound('git_access_not_found', 'This request is no longer open.')
    if (body.outcome === 'added') {
      credentials.put(user.id, pending.host, body.username, body.token)
      // As for a token saved from the settings: the cached repository list used the previous one.
      catalog.forget(user.id)
    }
    if (!(await requests.resolve({ id: request.params.id, agent: conversation.agent }, pending.requestId, body.outcome))) {
      throw notFound('git_access_not_found', 'This request is no longer open.')
    }
    return reply.status(204).send()
  })
}
