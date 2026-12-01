import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { auth, type OAuthClientProvider, type OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js'
import { OAuthError, ServerError } from '@modelcontextprotocol/sdk/server/auth/errors.js'
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js'
import { mcpOAuthConnections, type Db } from '@sillage/db'
import { applySecrets, type McpOAuth, type McpOAuthConnection, type McpServer } from '@sillage/protocol'
import { decryptValue, encryptValue } from '../secrets/cipher.js'
import type { SecretStore } from '../secrets/store.js'

/**
 * OAuth sign-ins to MCP servers, one per account and server.
 *
 * Sillage is the OAuth client rather than the CLIs: none of them can complete a browser flow
 * whose callback lands on a remote host's loopback, and the Claude SDK offers no way to start
 * one. The tokens never reach a CLI either: `proxy.ts` relays its requests and adds the current
 * token, so a session outliving an access token keeps working after a refresh.
 */

/** What the sign-in must keep to refresh unattended, encrypted as one JSON value. */
interface ConnectionRecord {
  redirectUri: string
  client?: OAuthClientInformationMixed
  tokens?: OAuthTokens
  discovery?: OAuthDiscoveryState
  /** When `tokens` arrived, the origin of their relative `expires_in`. */
  obtainedAt?: number
}

interface PendingSignIn {
  serverId: string
  userId: string
  record: ConnectionRecord
  verifier: string
  createdAt: number
}

/** Long enough to read a consent page and sign in to the provider, short enough to forget abandoned flows. */
const PENDING_TTL_MS = 10 * 60_000
/** Refresh slightly ahead so a token does not expire between the check and the upstream call. */
const EXPIRY_MARGIN_MS = 60_000
const OAUTH_REQUEST_TIMEOUT_MS = 20_000

export const MCP_OAUTH_CALLBACK_PATH = '/api/mcp/oauth/callback'

/** The registry entry's sign-in settings, or null for a server that does not use OAuth. */
export function oauthSettings(server: McpServer): McpOAuth | null {
  return server.transport.type !== 'stdio' && server.transport.oauth ? server.transport.oauth : null
}

/** Ends the sign-in with a reason the person can act on; the route turns it into its page. */
export class McpOAuthError extends Error {}

/**
 * The SDK's provider interface backed by one record. The SDK drives discovery, registration,
 * PKCE, exchange and refresh; this only stores what it hands over.
 */
class RecordProvider implements OAuthClientProvider {
  authorizationUrl: URL | null = null

  constructor(
    readonly record: ConnectionRecord,
    private readonly settings: McpOAuth,
    private readonly secret: (value: string) => string,
    private readonly stateValue: string | undefined,
    public verifier = '',
  ) {}

  get redirectUrl(): string {
    return this.record.redirectUri
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'Sillage',
      redirect_uris: [this.record.redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      // A public client: there is no confidential place to keep a secret per account anyway.
      token_endpoint_auth_method: 'none',
      ...(this.settings.scope ? { scope: this.settings.scope } : {}),
    }
  }

  state(): string {
    return this.stateValue ?? ''
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    if (this.settings.clientId) {
      return {
        client_id: this.settings.clientId,
        ...(this.settings.clientSecret ? { client_secret: this.secret(this.settings.clientSecret) } : {}),
      }
    }
    return this.record.client
  }

  saveClientInformation(info: OAuthClientInformationMixed): void {
    this.record.client = info
  }

  tokens(): OAuthTokens | undefined {
    return this.record.tokens
  }

  saveTokens(tokens: OAuthTokens): void {
    // A refresh response may omit the refresh token, meaning the previous one stays valid.
    const refresh = tokens.refresh_token ?? this.record.tokens?.refresh_token
    this.record.tokens = { ...tokens, ...(refresh ? { refresh_token: refresh } : {}) }
    this.record.obtainedAt = Date.now()
  }

  redirectToAuthorization(url: URL): void {
    this.authorizationUrl = url
  }

  saveCodeVerifier(verifier: string): void {
    this.verifier = verifier
  }

  codeVerifier(): string {
    return this.verifier
  }

  saveDiscoveryState(state: OAuthDiscoveryState): void {
    this.record.discovery = state
  }

  discoveryState(): OAuthDiscoveryState | undefined {
    return this.record.discovery
  }

  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): void {
    if (scope === 'all' || scope === 'client') this.record.client = undefined
    if (scope === 'all' || scope === 'tokens') this.record.tokens = undefined
    if (scope === 'all' || scope === 'discovery') this.record.discovery = undefined
  }
}

const timedFetch: typeof fetch = (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(OAUTH_REQUEST_TIMEOUT_MS) })

function expiryOf(record: ConnectionRecord): number | null {
  const seconds = record.tokens?.expires_in
  return seconds && record.obtainedAt ? record.obtainedAt + seconds * 1000 : null
}

export class McpOAuthService {
  private readonly pending = new Map<string, PendingSignIn>()
  /** One refresh at a time per sign-in: concurrent requests of a session share its result. */
  private readonly refreshing = new Map<string, Promise<string | null>>()
  private readonly proxyKey: Buffer

  constructor(
    private readonly db: Db,
    private readonly key: Buffer,
    private readonly secrets: SecretStore,
    private readonly fetchFn: typeof fetch = timedFetch,
  ) {
    // Derived rather than a new key file: relay tokens must survive daemon restarts, like the
    // CLIs holding them, and the secrets key already has the right lifetime and permissions.
    this.proxyKey = createHmac('sha256', key).update('sillage:mcp-oauth-proxy').digest()
  }

  /** Token a conversation's CLI presents to the relay for one server. */
  proxyToken(conversationId: string, serverId: string): string {
    return createHmac('sha256', this.proxyKey).update(`${conversationId}\n${serverId}`).digest('hex')
  }

  verifyProxyToken(conversationId: string, serverId: string, token: string): boolean {
    const expected = Buffer.from(this.proxyToken(conversationId, serverId))
    const given = Buffer.from(token)
    return expected.length === given.length && timingSafeEqual(expected, given)
  }

  /** Returns the provider page the browser opens; the flow ends at `complete`. */
  async start(server: McpServer, userId: string, redirectUri: string): Promise<string> {
    const settings = oauthSettings(server)
    if (!settings || server.transport.type !== 'http') throw new McpOAuthError('This server does not use OAuth over HTTP.')
    this.forgetExpired()

    // Reuse a registration made for the same callback; a changed public address needs a new one.
    const previous = this.read(server.id, userId)
    const record: ConnectionRecord = {
      redirectUri,
      ...(previous?.redirectUri === redirectUri && previous.client ? { client: previous.client } : {}),
    }
    const state = randomBytes(32).toString('base64url')
    const provider = new RecordProvider(record, settings, (value) => this.secret(value), state)
    const result = await auth(provider, { serverUrl: server.transport.url, fetchFn: this.fetchFn, ...(settings.scope ? { scope: settings.scope } : {}) })
    if (result !== 'REDIRECT' || !provider.authorizationUrl) {
      throw new McpOAuthError('The server did not ask for a sign-in.')
    }
    this.pending.set(state, { serverId: server.id, userId, record, verifier: provider.verifier, createdAt: Date.now() })
    return provider.authorizationUrl.toString()
  }

  /**
   * Who started a pending flow, without consuming it. The state is the flow's only credential:
   * the callback may open in a browser without the Sillage session (Desktop's system browser).
   */
  pendingFor(state: string): { serverId: string; userId: string } | null {
    this.forgetExpired()
    const pending = this.pending.get(state)
    return pending ? { serverId: pending.serverId, userId: pending.userId } : null
  }

  /** The provider reported a refusal: the flow cannot be resumed. */
  cancel(state: string): void {
    this.pending.delete(state)
  }

  async complete(state: string, code: string, server: McpServer): Promise<void> {
    const pending = this.pending.get(state)
    // Single use: a replayed callback URL must not mint a second sign-in.
    this.pending.delete(state)
    const settings = oauthSettings(server)
    if (!pending || pending.serverId !== server.id || !settings || server.transport.type !== 'http') {
      throw new McpOAuthError('This sign-in is no longer pending.')
    }
    const provider = new RecordProvider(pending.record, settings, (value) => this.secret(value), state, pending.verifier)
    await auth(provider, { serverUrl: server.transport.url, authorizationCode: code, fetchFn: this.fetchFn })
    this.write(server.id, pending.userId, pending.record, null, true)
  }

  /** The account's sign-ins, for lists that must not decrypt anything. */
  connections(userId: string): Record<string, McpOAuthConnection> {
    const rows = this.db.select().from(mcpOAuthConnections).where(eq(mcpOAuthConnections.userId, userId)).all()
    return Object.fromEntries(rows.map((row) => [row.serverId, { connectedAt: row.createdAt, expiresAt: row.expiresAt ?? null, error: row.error ?? null }]))
  }

  /** Whether the relay can serve this account: signed in, and not known to need a new sign-in. */
  connected(serverId: string, userId: string): boolean {
    const row = this.row(serverId, userId)
    return row !== undefined && row.error === null
  }

  disconnect(serverId: string, userId: string): boolean {
    const result = this.db.delete(mcpOAuthConnections).where(and(eq(mcpOAuthConnections.serverId, serverId), eq(mcpOAuthConnections.userId, userId))).run()
    return result.changes > 0
  }

  /**
   * A usable access token, refreshed when close to expiry or when `force` reports that the
   * server rejected the current one. Null when the account must sign in again.
   */
  async accessToken(server: McpServer, userId: string, force = false): Promise<string | null> {
    const key = `${server.id}\n${userId}`
    const running = this.refreshing.get(key)
    if (running) return running

    const record = this.read(server.id, userId)
    const row = this.row(server.id, userId)
    if (!record?.tokens || !row || row.error !== null) return null
    const expiry = expiryOf(record)
    const fresh = expiry === null || expiry - Date.now() > EXPIRY_MARGIN_MS
    if (fresh && !force) return record.tokens.access_token

    const refresh = this.refresh(server, userId, record).finally(() => this.refreshing.delete(key))
    this.refreshing.set(key, refresh)
    return refresh
  }

  private async refresh(server: McpServer, userId: string, record: ConnectionRecord): Promise<string | null> {
    const settings = oauthSettings(server)
    if (!settings || server.transport.type !== 'http') return null
    if (!record.tokens?.refresh_token) {
      this.markExpired(server.id, userId, record)
      return null
    }
    const provider = new RecordProvider(record, settings, (value) => this.secret(value), undefined)
    try {
      const result = await auth(provider, { serverUrl: server.transport.url, fetchFn: this.fetchFn })
      if (result === 'AUTHORIZED' && record.tokens) {
        this.write(server.id, userId, record, null)
        return record.tokens.access_token
      }
    } catch (err) {
      // An unreachable or failing authorization server says nothing about the sign-in: keep it
      // and let the next request try again. A refused grant does.
      if (!(err instanceof OAuthError) || err instanceof ServerError) throw err
    }
    this.markExpired(server.id, userId, record)
    return null
  }

  private markExpired(serverId: string, userId: string, record: ConnectionRecord): void {
    this.write(serverId, userId, record, 'Sign-in expired: sign in again.')
  }

  private row(serverId: string, userId: string) {
    return this.db.select().from(mcpOAuthConnections).where(and(eq(mcpOAuthConnections.serverId, serverId), eq(mcpOAuthConnections.userId, userId))).get()
  }

  private read(serverId: string, userId: string): ConnectionRecord | null {
    const row = this.row(serverId, userId)
    if (!row) return null
    try {
      return JSON.parse(decryptValue(this.key, row)) as ConnectionRecord
    } catch {
      // Another data directory's key, or an altered row: unusable, so a new sign-in replaces it.
      return null
    }
  }

  /** `signedIn`: a completed sign-in restarts the connection's age; a refresh keeps it. */
  private write(serverId: string, userId: string, record: ConnectionRecord, error: string | null, signedIn = false): void {
    const encrypted = encryptValue(this.key, JSON.stringify(record))
    const now = Date.now()
    const values = { ...encrypted, expiresAt: expiryOf(record), error, updatedAt: now }
    this.db
      .insert(mcpOAuthConnections)
      .values({ serverId, userId, ...values, createdAt: now })
      .onConflictDoUpdate({
        target: [mcpOAuthConnections.serverId, mcpOAuthConnections.userId],
        set: signedIn ? { ...values, createdAt: now } : values,
      })
      .run()
  }

  /** A `{{secret.NOM}}` client secret, resolved only when the provider needs it. */
  private secret(value: string): string {
    const applied = applySecrets(value, (name) => this.secrets.resolve(name))
    if (applied.missing.length > 0) throw new McpOAuthError(`Missing secret: ${applied.missing.join(', ')}`)
    return applied.text
  }

  private forgetExpired(): void {
    const limit = Date.now() - PENDING_TTL_MS
    for (const [state, pending] of this.pending) if (pending.createdAt < limit) this.pending.delete(state)
  }
}
