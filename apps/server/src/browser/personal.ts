import { randomBytes } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { WebSocket } from 'ws'
import { z } from 'zod'
import { conversations, personalBrowsers, type Db } from '@sillage/db'
import type { BrowserTabDto, PersonalBrowserPairDto, PersonalBrowserStatusDto } from '@sillage/protocol'
import { conflict, forbidden, HttpError } from '../http/errors.js'

import { cdpSchema, digest, MAX_FRAME, send } from './extension-transport.js'

const PAIR_TTL = 5 * 60_000
const tabsSchema = z.array(z.object({
  targetId: z.string().min(1).max(256), title: z.string().max(2048), url: z.string().max(8192),
})).max(100)
const deviceMessageSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('hello'), token: z.string().min(32).max(128) }),
  z.object({ t: z.literal('state'), paused: z.boolean(), tabs: tabsSchema }),
  z.object({ t: z.literal('cdp'), channel: z.string().max(64), message: cdpSchema }),
  z.object({ t: z.literal('ping') }),
  z.object({ t: z.literal('revoke') }),
])

interface Pairing { conversationId: string; userId: string; expiresAt: number }
interface Connection {
  socket: WebSocket
  conversationId: string
  userId: string
  tabs: BrowserTabDto[]
  paused: boolean
  ready: boolean
  /** Ignore a state sent before the extension acknowledges a server-requested pause. */
  pausePending: boolean
  lastSeen: number
  client: { socket: WebSocket; channel: string } | null
}

/**
 * A personal browser is a revocable grant to one conversation, not a daemon-owned process.
 * The connection never buffers commands: losing the device ends the agent's CDP session.
 */
export class PersonalBrowserManager {
  private readonly pairings = new Map<string, Pairing>()
  private readonly connections = new Map<string, Connection>()
  private readonly pending = new Set<WebSocket>()
  private readonly attempts = new Map<string, { startedAt: number; count: number }>()
  private readonly sweepTimer: NodeJS.Timeout

  constructor(private readonly db: Db, private readonly onPair: (conversationId: string) => Promise<void> = async () => {}) {
    this.sweepTimer = setInterval(() => this.sweep(), 10_000)
    this.sweepTimer.unref()
  }

  owns(conversationId: string, userId: string): boolean {
    return this.db.select({ userId: conversations.userId }).from(conversations)
      .where(eq(conversations.id, conversationId)).get()?.userId === userId
  }

  assertOwner(conversationId: string, userId: string): void {
    if (!this.owns(conversationId, userId)) throw forbidden('personal_browser_owner_only', 'Only the conversation owner can connect a personal browser.')
  }

  hasBinding(conversationId: string): boolean {
    return Boolean(this.db.select({ id: personalBrowsers.conversationId }).from(personalBrowsers)
      .where(eq(personalBrowsers.conversationId, conversationId)).get())
  }

  status(conversationId: string, userId: string): Pick<PersonalBrowserStatusDto, 'eligible' | 'browser'> {
    if (!this.owns(conversationId, userId)) return { eligible: false, browser: null }
    const grant = this.db.select().from(personalBrowsers).where(and(
      eq(personalBrowsers.conversationId, conversationId), eq(personalBrowsers.userId, userId),
    )).get()
    if (!grant) return { eligible: true, browser: null }
    const connection = this.connections.get(conversationId)
    return { eligible: true, browser: {
      conversationId, name: grant.name, connected: Boolean(connection?.ready),
      paused: connection?.paused ?? grant.paused, tabs: connection?.tabs ?? [],
    } }
  }

  createPairing(conversationId: string, userId: string): PersonalBrowserPairDto {
    this.assertOwner(conversationId, userId)
    for (const [hash, pairing] of this.pairings) if (pairing.conversationId === conversationId) this.pairings.delete(hash)
    if (this.pairings.size >= 1000) throw new HttpError(429, 'personal_browser_busy', 'Too many browser connections are being paired. Try again later.')
    const code = randomBytes(24).toString('base64url')
    const expiresAt = Date.now() + PAIR_TTL
    this.pairings.set(digest(code), { conversationId, userId, expiresAt })
    return { code, expiresAt }
  }

  /** Rate limiting is keyed by peer address, never by the one-use secret. */
  rateLimit(peer: string): void {
    const now = Date.now()
    let attempt = this.attempts.get(peer)
    if (!attempt || now - attempt.startedAt > 60_000) {
      if (this.attempts.size > 2000) throw new HttpError(429, 'personal_browser_rate_limit', 'Too many browser connection attempts. Try again shortly.')
      attempt = { startedAt: now, count: 0 }
      this.attempts.set(peer, attempt)
    }
    if (++attempt.count > 30) throw new HttpError(429, 'personal_browser_rate_limit', 'Too many browser connection attempts. Try again shortly.')
  }

  async redeem(code: string, name: string): Promise<{ token: string; conversationId: string; conversationTitle: string; projectId: string | null }> {
    const hash = digest(code)
    const pairing = this.pairings.get(hash)
    if (!pairing || pairing.expiresAt <= Date.now() || !this.owns(pairing.conversationId, pairing.userId)) {
      throw new HttpError(401, 'personal_browser_pairing_expired', 'This connection code is invalid or expired. Create another one in Sillage.')
    }
    this.pairings.delete(hash)
    this.revoke(pairing.conversationId)
    const token = randomBytes(32).toString('base64url')
    this.db.insert(personalBrowsers).values({
      conversationId: pairing.conversationId, userId: pairing.userId, name,
      tokenHash: digest(token), paused: true, createdAt: Date.now(),
    }).run()
    // Existing headless MCP connections must end before the personal browser becomes reachable.
    await this.onPair(pairing.conversationId)
    const conversation = this.db.select({ title: conversations.title, projectId: conversations.projectId }).from(conversations)
      .where(eq(conversations.id, pairing.conversationId)).get()
    return { token, conversationId: pairing.conversationId, conversationTitle: conversation?.title ?? '', projectId: conversation?.projectId ?? null }
  }

  revoke(conversationId: string): void {
    for (const [hash, pairing] of this.pairings) if (pairing.conversationId === conversationId) this.pairings.delete(hash)
    this.db.delete(personalBrowsers).where(eq(personalBrowsers.conversationId, conversationId)).run()
    const connection = this.connections.get(conversationId)
    if (!connection) return
    send(connection.socket, { t: 'revoke' })
    this.disconnect(connection, 'browser_revoked')
  }

  pause(conversationId: string, paused: boolean): void {
    if (!this.hasBinding(conversationId)) throw conflict('personal_browser_missing', 'Connect a personal browser first.')
    const connection = this.connections.get(conversationId)
    if (!paused && !connection?.ready) throw conflict('personal_browser_offline', 'Open your browser and connect its Sillage extension first.')
    this.db.update(personalBrowsers).set({ paused }).where(eq(personalBrowsers.conversationId, conversationId)).run()
    if (!connection) return
    connection.paused = paused
    connection.pausePending = paused
    if (paused) this.detachClient(connection, 'browser_paused')
    send(connection.socket, { t: 'pause', paused })
  }

  /** Authentication happens in the first frame; the token never enters access logs or URLs. */
  connect(socket: WebSocket): void {
    let connection: Connection | null = null
    this.pending.add(socket)
    const authTimer = setTimeout(() => socket.close(4401, 'authentication_timeout'), 5000)
    authTimer.unref()
    socket.on('message', (raw: Buffer) => {
      if (raw.byteLength > MAX_FRAME) { socket.close(1009, 'message_too_large'); return }
      let message: z.infer<typeof deviceMessageSchema>
      try { message = deviceMessageSchema.parse(JSON.parse(raw.toString())) }
      catch { socket.close(1008, 'invalid_message'); return }
      if (!connection) {
        if (message.t !== 'hello') { socket.close(4401, 'unauthorized'); return }
        const grant = this.db.select().from(personalBrowsers).where(eq(personalBrowsers.tokenHash, digest(message.token))).get()
        if (!grant || !this.owns(grant.conversationId, grant.userId)) { socket.close(4401, 'unauthorized'); return }
        clearTimeout(authTimer)
        this.pending.delete(socket)
        const previous = this.connections.get(grant.conversationId)
        if (previous) this.disconnect(previous, 'browser_replaced')
        connection = { socket, conversationId: grant.conversationId, userId: grant.userId, tabs: [], paused: grant.paused, ready: false, pausePending: grant.paused, lastSeen: Date.now(), client: null }
        this.connections.set(grant.conversationId, connection)
        const conversation = this.db.select({ title: conversations.title, projectId: conversations.projectId }).from(conversations).where(eq(conversations.id, grant.conversationId)).get()
        send(socket, { t: 'session', conversationId: grant.conversationId, conversationTitle: conversation?.title ?? '', projectId: conversation?.projectId ?? null })
        if (grant.paused) send(socket, { t: 'pause', paused: true })
        return
      }
      if (!this.valid(connection)) { this.disconnect(connection, 'browser_revoked'); return }
      connection.lastSeen = Date.now()
      if (message.t === 'ping') { send(socket, { t: 'pong' }); return }
      if (message.t === 'revoke') { this.revoke(connection.conversationId); return }
      if (message.t === 'state') {
        connection.tabs = message.tabs
        if (message.paused) connection.pausePending = false
        connection.paused = message.paused || connection.pausePending
        connection.ready = true
        this.db.update(personalBrowsers).set({ paused: connection.paused }).where(eq(personalBrowsers.conversationId, connection.conversationId)).run()
        if (connection.paused || message.tabs.length === 0) this.detachClient(connection, 'browser_paused')
        return
      }
      if (message.t === 'cdp' && connection.client?.channel === message.channel) send(connection.client.socket, message.message)
      else if (message.t === 'hello') socket.close(1008, 'already_authenticated')
    })
    socket.on('close', () => {
      clearTimeout(authTimer)
      this.pending.delete(socket)
      if (connection) this.disconnect(connection, 'browser_offline')
    })
    socket.on('error', () => socket.close())
  }

  attachAgent(conversationId: string, socket: WebSocket): void {
    const connection = this.connections.get(conversationId)
    if (!connection?.ready || !this.valid(connection)) { socket.close(1011, 'Personal browser disconnected. Open its Sillage extension.'); return }
    if (connection.paused || connection.tabs.length === 0) { socket.close(1011, 'Personal browser paused. Select tabs and resume in the extension.'); return }
    if (connection.client) { socket.close(1013, 'This personal browser is already controlled by this session.'); return }
    const client = { socket, channel: randomBytes(16).toString('hex') }
    connection.client = client
    send(connection.socket, { t: 'reset', channel: client.channel })
    socket.on('message', (raw: Buffer) => {
      if (connection.client !== client || !this.valid(connection) || connection.paused) { socket.close(1011, 'Personal browser control ended.'); return }
      if (raw.byteLength > MAX_FRAME) { socket.close(1009, 'message_too_large'); return }
      let message: z.infer<typeof cdpSchema>
      try { message = cdpSchema.parse(JSON.parse(raw.toString())) }
      catch { socket.close(1008, 'invalid_cdp_message'); return }
      if (message.id === undefined || !message.method) { socket.close(1008, 'invalid_cdp_command'); return }
      send(connection.socket, { t: 'cdp', channel: client.channel, message })
    })
    socket.on('close', () => {
      if (connection.client !== client) return
      connection.client = null
      send(connection.socket, { t: 'reset', channel: null })
    })
    socket.on('error', () => socket.close())
  }

  releaseClient(conversationId: string): void {
    const connection = this.connections.get(conversationId)
    if (connection) this.detachClient(connection, 'browser_destination_changed')
  }

  shutdown(): void {
    clearInterval(this.sweepTimer)
    for (const connection of this.connections.values()) this.disconnect(connection, 'server_shutdown')
    for (const socket of this.pending) socket.close(1001, 'server_shutdown')
    this.pending.clear()
    this.pairings.clear()
    this.attempts.clear()
  }

  private valid(connection: Connection): boolean {
    return this.connections.get(connection.conversationId) === connection && this.hasBinding(connection.conversationId) && this.owns(connection.conversationId, connection.userId)
  }

  private detachClient(connection: Connection, reason: string): void {
    const client = connection.client
    connection.client = null
    client?.socket.close(1011, reason)
    send(connection.socket, { t: 'reset', channel: null })
  }

  private disconnect(connection: Connection, reason: string): void {
    if (this.connections.get(connection.conversationId) === connection) this.connections.delete(connection.conversationId)
    this.detachClient(connection, reason)
    connection.socket.close(1001, reason)
  }

  private sweep(): void {
    const now = Date.now()
    for (const [hash, pair] of this.pairings) if (pair.expiresAt <= now) this.pairings.delete(hash)
    for (const [peer, attempt] of this.attempts) if (now - attempt.startedAt > 60_000) this.attempts.delete(peer)
    for (const connection of this.connections.values()) {
      if (now - connection.lastSeen > 60_000 || !this.valid(connection)) this.disconnect(connection, 'browser_offline')
    }
  }
}
