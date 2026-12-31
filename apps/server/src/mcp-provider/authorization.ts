import { verifyChallenge } from 'pkce-challenge'
import { and, eq, inArray } from 'drizzle-orm'
import { projects, users, type Db } from '@sillage/db'
import { defaultConfigFor, unrestrictedAgent, type ApiScope, type McpDecision } from '@sillage/protocol'
import type { NewApiToken } from '../auth/api-tokens.js'
import { readableProjectsFilter } from '../projects/access.js'
import { badRequest, notFound } from '../http/errors.js'
import { digest, opaque, startGrant, type Client } from './grants.js'

interface Authorization {
  client: Client
  redirect: string
  state: string | null
  challenge: string
  session?: string
}

interface Code {
  authorization: Authorization
  identity: Omit<NewApiToken, 'expiresAt'>
}

/** Only short-lived browser handoffs are in memory. A restart means starting consent again. */
class Pending<T> {
  private entries = new Map<string, { value: T; expires: number }>()

  put(value: T, ttl: number) {
    const now = Date.now()
    for (const [key, entry] of this.entries) if (entry.expires <= now) this.entries.delete(key)
    if (this.entries.size >= 1000) return null
    const handle = opaque()
    this.entries.set(digest(handle), { value, expires: now + ttl })
    return handle
  }

  get(handle: string, take = false) {
    const key = digest(handle)
    const entry = this.entries.get(key)
    if (take) this.entries.delete(key)
    return entry && entry.expires > Date.now() ? entry.value : null
  }
}

export function callback(auth: Pick<Authorization, 'client' | 'redirect' | 'state'>, result: { code: string } | { error: string }) {
  const url = new URL(auth.redirect)
  for (const [key, value] of Object.entries(result)) url.searchParams.set(key, value)
  if (auth.state !== null) url.searchParams.set('state', auth.state)
  url.searchParams.set('iss', auth.client.issuer)
  return url.href
}

export class Authorizations {
  private reviews = new Pending<Authorization>()
  private codes = new Pending<Code>()

  constructor(private db: Db) {}

  begin(auth: Authorization) {
    return this.reviews.put(auth, 10 * 60_000)
  }

  review(handle: string, issuer: string, session: string, deciding: boolean) {
    const auth = this.reviews.get(handle)
    if (!auth || auth.client.issuer !== issuer || (deciding || auth.session) && auth.session !== session) {
      throw badRequest('mcp_consent_expired', 'Restart the connection from your MCP client.')
    }
    auth.session = session
    return auth
  }

  decide(handle: string, auth: Authorization, userId: string, decision: McpDecision) {
    if (!decision.allow) {
      this.reviews.get(handle, true)
      return callback(auth, { error: 'access_denied' })
    }
    const projectIds = [...new Set(decision.projectIds)]
    const visible = this.db.select({ id: projects.id }).from(projects).where(and(
      inArray(projects.id, projectIds), readableProjectsFilter(userId, { includeArchived: false }),
    )).all()
    if (visible.length !== projectIds.length) throw notFound('project_not_found', 'Project not found.')
    const scopes: ApiScope[] = ['projects:read']
    const { access } = decision
    // A cached consent page still presents the three original levels.
    if (!Array.isArray(access)) {
      scopes.push('tasks:read')
      if (access !== 'read') scopes.push('tasks:write')
      if (access === 'tools') scopes.push('mcp')
    }
    const launches = Array.isArray(access) ? access.includes('mcp:delegate') : access !== 'read'
    const agent = decision.agent
    const code = this.codes.put({
      authorization: auth,
      identity: {
        label: `OAuth · ${new URL(auth.redirect).host}`, userId, scopes, projectIds,
        mcpPermissions: Array.isArray(access) ? access : undefined,
        agent, config: defaultConfigFor(agent), webhookUrl: null,
        executionPolicy: launches ? { agents: (decision.agents ?? [agent]).map(unrestrictedAgent) } : null,
      },
    }, 60_000)
    this.reviews.get(handle, true)
    return callback(auth, code ? { code } : { error: 'temporarily_unavailable' })
  }

  async exchange(client: Client, form: URLSearchParams) {
    const handle = form.get('code') ?? ''
    const verifier = form.get('code_verifier') ?? ''
    const entry = this.codes.get(handle)
    if (!entry || entry.authorization.client.id !== client.id || entry.authorization.redirect !== form.get('redirect_uri')
      || !/^[a-zA-Z0-9._~-]{43,128}$/.test(verifier) || !await verifyChallenge(verifier, entry.authorization.challenge)) return null

    // Consume after the asynchronous check, before any write. Two concurrent requests cannot both win.
    if (!this.codes.get(handle, true)) return null
    if (!this.db.select({ id: users.id }).from(users).where(eq(users.id, entry.identity.userId)).get()) return null
    return startGrant(this.db, client, entry.identity)
  }
}
