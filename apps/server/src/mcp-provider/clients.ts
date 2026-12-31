import { randomUUID, timingSafeEqual } from 'node:crypto'
import { OAuthClientMetadataSchema } from '@modelcontextprotocol/sdk/shared/auth.js'
import { and, count, eq, isNull, lt } from 'drizzle-orm'
import { mcpClients, type Db } from '@sillage/db'
import { digest, MCP_SCOPE, opaque, type Client } from './grants.js'

export const AUTH_METHODS = ['none', 'client_secret_basic', 'client_secret_post'] as const
export const GRANTS = ['authorization_code', 'refresh_token']
const LOOPBACK = new Set(['127.0.0.1', '[::1]', 'localhost'])

function safeRedirect(uri: string) {
  if (uri.length > 2048 || /[\\#\s]/.test(uri)) return false
  const url = new URL(uri)
  if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname)))) return false
  return !['code', 'state', 'error', 'iss'].some((key) => url.searchParams.has(key))
}

/** RFC 8252 allows a native client to bind an ephemeral loopback port. */
export function matchesRedirect(client: Client, uri: string) {
  if (client.redirectUris.includes(uri)) return true
  if (!URL.canParse(uri) || !safeRedirect(uri)) return false
  const url = new URL(uri)
  if (!LOOPBACK.has(url.hostname)) return false
  return client.redirectUris.some((registered) => {
    const candidate = new URL(registered)
    candidate.port = url.port
    return candidate.href === url.href
  })
}

export function registerClient(db: Db, issuer: string, input: unknown) {
  const parsed = OAuthClientMetadataSchema.safeParse(input)
  if (!parsed.success) return { error: 'invalid_client_metadata' }
  const metadata = parsed.data
  const redirects = metadata.redirect_uris
  if (!redirects.length || redirects.length > 10 || !redirects.every(safeRedirect)) return { error: 'invalid_redirect_uri' }
  const method = AUTH_METHODS.find((value) => value === (metadata.token_endpoint_auth_method ?? 'client_secret_basic'))
  const grants = metadata.grant_types ?? ['authorization_code']
  if (!method || !grants.includes('authorization_code') || grants.some((value) => !GRANTS.includes(value))
    || (metadata.response_types && metadata.response_types.join(' ') !== 'code')
    || (metadata.scope && metadata.scope !== MCP_SCOPE)) return { error: 'invalid_client_metadata' }

  // Bound anonymous registrations. ChatGPT reuses its client ID even after the last grant expires.
  const unused = isNull(mcpClients.authorizedAt)
  db.delete(mcpClients).where(and(unused, lt(mcpClients.createdAt, Date.now() - 7 * 86_400_000))).run()
  if (db.select({ n: count() }).from(mcpClients).where(unused).get()!.n >= 1000) return { error: 'temporarily_unavailable' }

  const id = randomUUID()
  const secret = method === 'none' ? null : opaque()
  const createdAt = Date.now()
  db.insert(mcpClients).values({
    id, issuer, createdAt, redirectUris: redirects, authMethod: method,
    secretHash: secret && digest(secret), refresh: grants.includes('refresh_token'),
  }).run()
  return {
    client_id: id, client_id_issued_at: Math.floor(createdAt / 1000),
    ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
    redirect_uris: redirects, token_endpoint_auth_method: method,
    response_types: ['code'], grant_types: grants, scope: MCP_SCOPE,
  }
}

export function findClient(db: Db, issuer: string, id: string) {
  return db.select().from(mcpClients).where(and(eq(mcpClients.id, id), eq(mcpClients.issuer, issuer))).get()
}

export function authenticateClient(db: Db, issuer: string, header: string | undefined, form: URLSearchParams) {
  let id = form.get('client_id')
  let secret = form.get('client_secret')
  if (header !== undefined) {
    if (secret !== null || !/^Basic [a-z0-9+/]+=*$/i.test(header)) return null
    // Both issued credentials are URL-safe, so form encoding leaves them unchanged.
    const decoded = Buffer.from(header.slice(6), 'base64').toString()
    const colon = decoded.indexOf(':')
    if (colon < 1 || (id && id !== decoded.slice(0, colon))) return null
    id = decoded.slice(0, colon)
    secret = decoded.slice(colon + 1)
  }

  const client = id && findClient(db, issuer, id)
  if (!client) return null
  if (client.authMethod === 'none') return secret === null ? client : null
  if ((client.authMethod === 'client_secret_basic') !== !!header || !secret || !client.secretHash) return null
  return timingSafeEqual(Buffer.from(client.secretHash), Buffer.from(digest(secret))) ? client : null
}
