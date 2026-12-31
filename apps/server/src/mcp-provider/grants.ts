import { createHash, randomBytes } from 'node:crypto'
import { and, eq, gt, inArray, isNotNull, lt, or } from 'drizzle-orm'
import { apiTokens, mcpClients, mcpGrants, mcpRefreshTokens, users, writeTransaction, type Db, type Tx } from '@sillage/db'
import { MCP_GRANT_DAYS } from '@sillage/protocol'
import { activeIdentity, insertApiIdentity, type NewApiToken } from '../auth/api-tokens.js'

export const MCP_SCOPE = 'sillage:mcp'
export const ACCESS_PREFIX = 'sillage_mcp_'
export const ACCESS_SECONDS = 3600
const DAY_MS = 86_400_000
export type Client = typeof mcpClients.$inferSelect

export const digest = (secret: string) => createHash('sha256').update(secret).digest('hex')
export const opaque = () => randomBytes(32).toString('base64url')

/** Access tokens only work on this instance's MCP resource, even across a public URL change. */
export function resolveMcpToken(db: Db, secret: string, issuer: string) {
  const row = db.select({ token: apiTokens, user: users }).from(mcpGrants)
    .innerJoin(mcpClients, eq(mcpClients.id, mcpGrants.clientId))
    .innerJoin(apiTokens, eq(apiTokens.id, mcpGrants.tokenId))
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(and(eq(mcpGrants.accessHash, digest(secret)), gt(mcpGrants.accessExpiresAt, Date.now()), eq(mcpClients.issuer, issuer)))
    .get()
  return activeIdentity(db, row)
}

function issue(tx: Tx, client: Client, tokenId: string, expiresAt: number) {
  const access = ACCESS_PREFIX + opaque()
  const refresh = client.refresh ? 'sillage_refresh_' + opaque() : undefined
  const now = Date.now()
  const accessExpiresAt = Math.min(now + ACCESS_SECONDS * 1000, expiresAt)
  const credentials = { accessHash: digest(access), accessExpiresAt }
  tx.insert(mcpGrants).values({ tokenId, clientId: client.id, ...credentials })
    .onConflictDoUpdate({ target: mcpGrants.tokenId, set: credentials }).run()
  if (refresh) tx.insert(mcpRefreshTokens).values({ hash: digest(refresh), tokenId }).run()
  return {
    access_token: access, token_type: 'Bearer', scope: MCP_SCOPE,
    expires_in: Math.ceil((accessExpiresAt - now) / 1000),
    ...(refresh ? { refresh_token: refresh } : {}),
  }
}

export function startGrant(db: Db, client: Client, input: Omit<NewApiToken, 'expiresAt'>) {
  return writeTransaction(db, (tx) => {
    const expiresAt = Date.now() + (client.refresh ? MCP_GRANT_DAYS * DAY_MS : ACCESS_SECONDS * 1000)
    tx.update(mcpClients).set({ authorizedAt: Date.now() }).where(eq(mcpClients.id, client.id)).run()
    const token = insertApiIdentity(tx, { ...input, expiresAt })
    return issue(tx, client, token.id, expiresAt)
  })
}

function revoke(tx: Tx, id: string) {
  tx.update(apiTokens).set({ revokedAt: Date.now() }).where(eq(apiTokens.id, id)).run()
}

export function rotateGrant(db: Db, client: Client, refresh: string) {
  const hash = digest(refresh)
  return writeTransaction(db, (tx) => {
    const row = tx.select({ id: apiTokens.id, expiresAt: apiTokens.expiresAt, revokedAt: apiTokens.revokedAt, spent: mcpRefreshTokens.spent })
      .from(mcpRefreshTokens)
      .innerJoin(mcpGrants, eq(mcpGrants.tokenId, mcpRefreshTokens.tokenId))
      .innerJoin(apiTokens, eq(apiTokens.id, mcpGrants.tokenId))
      .where(and(eq(mcpRefreshTokens.hash, hash), eq(mcpGrants.clientId, client.id))).get()
    if (!row || row.revokedAt !== null || !row.expiresAt || row.expiresAt <= Date.now()) return null
    if (row.spent) {
      // We cannot tell which party got the replacement. Commit the revocation even on failure.
      revoke(tx, row.id)
      return null
    }
    tx.update(mcpRefreshTokens).set({ spent: true }).where(eq(mcpRefreshTokens.hash, hash)).run()
    return issue(tx, client, row.id, row.expiresAt)
  })
}

/** RFC 7009: either credential closes the whole grant, unknown credentials reveal nothing. */
export function revokeGrant(db: Db, client: Client, secret: string) {
  const hash = digest(secret)
  writeTransaction(db, (tx) => {
    const id = secret.startsWith(ACCESS_PREFIX)
      ? eq(mcpGrants.accessHash, hash)
      : inArray(mcpGrants.tokenId, tx.select({ id: mcpRefreshTokens.tokenId }).from(mcpRefreshTokens).where(eq(mcpRefreshTokens.hash, hash)))
    const row = tx.select().from(mcpGrants).where(and(eq(mcpGrants.clientId, client.id), id)).get()
    if (row) revoke(tx, row.tokenId)
  })
}

/** Keep the audit rows in Settings. Expired grants need no token fingerprints. */
export function purgeGrants(db: Db) {
  db.delete(mcpGrants).where(inArray(mcpGrants.tokenId, db.select({ id: apiTokens.id }).from(apiTokens)
    .where(or(isNotNull(apiTokens.revokedAt), lt(apiTokens.expiresAt, Date.now()))))).run()
}
