import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { and, asc, eq, lt } from 'drizzle-orm'
import { apiIdempotency, apiTokens, users, type ApiTokenRow, type Db, type Tx, type UserRow } from '@sillage/db'
import {
  API_TOKEN_PREFIX,
  type AgentKind,
  type ApiExecutionPolicy,
  apiExecutionPolicySchema,
  impliedExecutionPolicy,
  mcpPermissionsSchema,
  type McpPermission,
  type ApiScope,
  type ApiTokenDto,
  tryParseAgentConfig,
} from '@sillage/protocol'
import { forbidden } from '../errors.js'

/** Secrets contain 32 random bytes: enough entropy for SHA-256 where passwords need Argon2, following the session-token rationale. */
const SECRET_BYTES = 32
/** Enough to distinguish listed tokens, too little to help guess them. */
const HINT_LENGTH = 6
/** Writing last-use dates on every request would add a pointless write per call. */
const LAST_USED_THROTTLE_MS = 60 * 1000
/** Duration for which idempotency keys prevent duplicate requests. */
const KEY_TTL_MS = 7 * 24 * 60 * 60 * 1000

function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}

export interface ApiTokenIdentity {
  token: ApiTokenRow
  user: UserRow
}

export function isMcpGrant(token: ApiTokenRow): boolean {
  return token.tokenHash === `oauth:${token.id}`
}

/** Older grants keep exactly their original API scopes, including after a refresh. */
export function mcpPermissions(token: ApiTokenRow): McpPermission[] | undefined {
  if (!isMcpGrant(token)) return undefined
  const scopes = JSON.parse(token.scopes) as string[]
  const permissions = scopes.filter((scope) => scope.startsWith('mcp:'))
  if (!permissions.length) return undefined
  const result = mcpPermissionsSchema.safeParse(permissions)
  if (!result.success) throw forbidden('token_unreadable', 'This token was saved by a newer version of Sillage.')
  return result.data
}

/**
 * Internal routes behind an authorized tool. Never persist these broad scopes: a daemon without
 * per-tool checks must not give an OAuth client more access after a downgrade.
 */
export function operationScopes(token: ApiTokenRow): ApiScope[] {
  const permissions = mcpPermissions(token)
  if (!permissions) return JSON.parse(token.scopes) as ApiScope[]
  const scopes: ApiScope[] = ['projects:read', 'mcp']
  if (permissions.includes('mcp:delegate') || permissions.includes('mcp:history')) scopes.push('tasks:read')
  if (permissions.includes('mcp:delegate')) scopes.push('tasks:write')
  if (permissions.includes('mcp:autonomous')) scopes.push('tasks:autonomous')
  return scopes
}

/** Present older connections in the editor without silently migrating them on a CLI-only edit. */
export function editableMcpPermissions(token: ApiTokenRow): McpPermission[] | undefined {
  if (!isMcpGrant(token)) return undefined
  const permissions = mcpPermissions(token)
  if (permissions) return permissions
  const scopes = operationScopes(token)
  const legacy: McpPermission[] = ['mcp:history']
  if (scopes.includes('tasks:write')) legacy.push('mcp:delegate', 'mcp:control', 'mcp:approve')
  if (scopes.includes('mcp')) legacy.push('mcp:history:project', 'mcp:context', 'mcp:board:read', 'mcp:board:create',
    'mcp:board:write', 'mcp:memory:write', 'mcp:instructions:write', 'mcp:schedules')
  return legacy
}

/**
 * Through the schema, so `/api/v1/access` shows the defaults a launch would apply, like the other
 * discovery calls. A row the schema refuses is shown as stored rather than thrown: the owner's
 * token list would otherwise fail whole, and no key of it could be revoked there.
 */
function tokenConfig(stored: string): unknown {
  const config = tryParseAgentConfig(stored)
  if (config) return config
  try {
    return JSON.parse(stored)
  } catch {
    return stored
  }
}

/** Whether this version understands both what the token may launch and what it launches by default. */
function isTokenReadable(token: Pick<ApiTokenRow, 'config' | 'executionPolicy'>): boolean {
  try {
    savedExecutionPolicy(token)
  } catch {
    return false
  }
  return tryParseAgentConfig(token.config) !== null
}

/** Checked before every call a token makes and every edit of its limits: a policy nobody can read must not pass for none. */
export function assertTokenReadable(token: Pick<ApiTokenRow, 'config' | 'executionPolicy'>): void {
  if (!isTokenReadable(token)) throw forbidden('token_unreadable', 'This token was saved by a newer version of Sillage.')
}

export function apiTokenToDto(row: ApiTokenRow): ApiTokenDto {
  let readable = isTokenReadable(row)
  let permissions: McpPermission[] | undefined
  try {
    permissions = editableMcpPermissions(row)
  } catch {
    readable = false
  }
  return {
    id: row.id,
    label: row.label,
    hint: row.hint,
    scopes: (JSON.parse(row.scopes) as ApiScope[]).filter((scope) => !scope.startsWith('mcp:')),
    ...(permissions ? { mcpPermissions: permissions } : {}),
    projectIds: JSON.parse(row.projectIds) as string[],
    agent: row.agent,
    config: tokenConfig(row.config),
    executionPolicy: readable ? savedExecutionPolicy(row) : null,
    ...(readable ? {} : { unreadable: true }),
    webhookUrl: row.webhookUrl,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
  }
}

export interface NewApiToken {
  userId: string
  label: string
  scopes: ApiScope[]
  mcpPermissions?: McpPermission[]
  projectIds: string[]
  agent: AgentKind
  config: unknown
  executionPolicy?: ApiExecutionPolicy | null
  expiresAt: number | null
  webhookUrl: string | null
}

/** Returns plaintext authentication secrets, unavailable anywhere afterward. Always generate webhook secrets even without URLs: tasks may add URLs later and need a secret already known to callers. */
export function createApiToken(db: Db, input: NewApiToken): { row: ApiTokenRow; secret: string } {
  const random = randomBytes(SECRET_BYTES).toString('base64url')
  const secret = `${API_TOKEN_PREFIX}${random}`
  const webhookSecret = `whsec_${randomBytes(SECRET_BYTES).toString('base64url')}`

  const row = insertApiIdentity(db, input, { tokenHash: hashSecret(secret), hint: random.slice(0, HINT_LENGTH), webhookSecret })
  return { row, secret }
}

/** OAuth permissions have no personal access secret. A non-digest can never match a PAT lookup. */
export function insertApiIdentity(db: Db | Tx, input: NewApiToken, credentials?: Pick<ApiTokenRow, 'tokenHash' | 'hint' | 'webhookSecret'>): ApiTokenRow {
  const id = randomUUID()
  const row: ApiTokenRow = {
    id,
    ...(credentials ?? { tokenHash: `oauth:${id}`, hint: '', webhookSecret: null }),
    label: input.label,
    userId: input.userId,
    scopes: JSON.stringify([...input.scopes, ...(input.mcpPermissions ?? [])]),
    projectIds: JSON.stringify(input.projectIds),
    agent: input.agent,
    config: JSON.stringify(input.config),
    executionPolicy: input.executionPolicy ? JSON.stringify(input.executionPolicy) : null,
    webhookUrl: input.webhookUrl,
    createdAt: Date.now(),
    lastUsedAt: null,
    expiresAt: input.expiresAt,
    revokedAt: null,
  }
  db.insert(apiTokens).values(row).run()

  return row
}

/** Resolves `Authorization: Bearer` into tokens and users. Revoked, expired and unknown tokens receive identical responses, revealing nothing to probing callers. */
export function resolveApiToken(db: Db, secret: string): ApiTokenIdentity | null {
  if (!secret.startsWith(API_TOKEN_PREFIX)) return null

  const row = db
    .select({ token: apiTokens, user: users })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(eq(apiTokens.tokenHash, hashSecret(secret)))
    .get()

  return activeIdentity(db, row)
}

export function tokenActive(token: ApiTokenRow): boolean {
  return token.revokedAt === null && (token.expiresAt === null || token.expiresAt > Date.now())
}

export function activeIdentity(db: Db, row: ApiTokenIdentity | undefined): ApiTokenIdentity | null {
  if (!row || !tokenActive(row.token)) return null

  const now = Date.now()

  if (row.token.lastUsedAt === null || now - row.token.lastUsedAt > LAST_USED_THROTTLE_MS) {
    db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, row.token.id)).run()
  }

  return { token: row.token, user: row.user }
}

/** Secrets arrive as `Authorization: Bearer <secret>`; header casing is irrelevant. */
export function bearerSecret(header: string | undefined): string | null {
  if (!header) return null
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim())
  return match?.[1] ?? null
}

export function listApiTokens(db: Db, userId: string): ApiTokenRow[] {
  return db
    .select()
    .from(apiTokens)
    .where(eq(apiTokens.userId, userId))
    .orderBy(asc(apiTokens.createdAt))
    .all()
}

/** Deletes idempotency keys too old to help. After a week, retries are no longer relevant and keys only inflate storage. Also remove reservations without conversations so interrupted creation cannot leave keys permanently 'creating'. */
export function purgeIdempotencyKeys(db: Db): void {
  db.delete(apiIdempotency).where(lt(apiIdempotency.createdAt, Date.now() - KEY_TTL_MS)).run()
}

export function findApiToken(db: Db, id: string, userId: string): ApiTokenRow | undefined {
  return db
    .select()
    .from(apiTokens)
    .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, userId)))
    .get()
}

/** As its owner saved it, null without one: what the API tells. Validated too: corrupted restrictions must fail closed. */
export function savedExecutionPolicy(token: Pick<ApiTokenRow, 'executionPolicy'>): ApiExecutionPolicy | null {
  return token.executionPolicy ? apiExecutionPolicySchema.parse(JSON.parse(token.executionPolicy)) : null
}

/** What the token may launch, for every check: a token without a policy has limits too. */
export function readExecutionPolicy(token: Pick<ApiTokenRow, 'agent' | 'executionPolicy'>): ApiExecutionPolicy {
  return savedExecutionPolicy(token) ?? impliedExecutionPolicy(token.agent)
}
