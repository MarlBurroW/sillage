import { randomBytes, randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { WebSocket } from 'ws'
import { z } from 'zod'
import { browserDevices, browserDeviceDestinations, conversations, projects, type Db } from '@sillage/db'
import type { BrowserTabDto, PersonalBrowserPairDto } from '@sillage/protocol'
import { conflict, forbidden, HttpError, notFound } from '../http/errors.js'
import { cdpSchema, digest, MAX_FRAME, send } from './extension-transport.js'

const id = z.string().min(1).max(256)
const tab = z.object({ targetId: id, title: z.string().max(2048), url: z.string().max(8192) })
const frame = z.discriminatedUnion('t', [
  z.object({ t: z.literal('hello'), token: z.string().min(32).max(128) }),
  z.object({ t: z.literal('inventory'), available: z.boolean(), tabs: z.array(tab).max(2000) }),
  z.object({ t: z.literal('claimed'), claimId: id, ok: z.boolean() }),
  z.object({ t: z.literal('ended'), claimId: id }),
  z.object({ t: z.literal('cdp'), claimId: id, channel: id, message: cdpSchema }),
  z.object({ t: z.literal('ping') }),
  z.object({ t: z.literal('revoke') }),
])

interface Device {
  id: string
  name: string
  owner: string
  socket: WebSocket
  available: boolean
  lastSeen: number
  tabs: Map<string, BrowserTabDto>
  claim: Claim | null
}

interface Claim {
  id: string
  conversationId: string
  targetId: string
  device: Device
  ready: boolean
  settle: (ok: boolean) => void
  lastActivity: number
  client: { socket: WebSocket; channel: string } | null
}

/** One visible controller per device. Only the extension can acknowledge that its indicator is live. */
export class BrowserDeviceManager {
  private readonly codes = new Map<string, { owner: string; expiresAt: number }>()
  private readonly online = new Map<string, Device>()
  private readonly claims = new Map<string, Claim>()
  private readonly pending = new Set<WebSocket>()
  private readonly timer: NodeJS.Timeout

  constructor(private readonly db: Db, private readonly enabled: (projectId: string | null) => boolean,
              private readonly stopPrevious: (conversationId: string) => Promise<void>) {
    this.timer = setInterval(() => this.sweep(), 5_000)
    this.timer.unref()
  }

  pair(owner: string): PersonalBrowserPairDto {
    for (const [hash, entry] of this.codes) if (entry.owner === owner) this.codes.delete(hash)
    if (this.codes.size >= 1000) throw new HttpError(429, 'browser_device_busy', 'Too many registration requests.')
    const code = randomBytes(24).toString('base64url')
    const expiresAt = Date.now() + 300_000
    this.codes.set(digest(code), { owner, expiresAt })
    return { code, expiresAt }
  }

  redeem(code: string, name: string) {
    const hash = digest(code)
    const entry = this.codes.get(hash)
    this.codes.delete(hash)
    if (!entry || entry.expiresAt <= Date.now()) throw new HttpError(401, 'personal_browser_pairing_expired', 'Registration link invalid or expired.')
    const deviceId = randomUUID()
    const token = randomBytes(32).toString('base64url')
    this.db.insert(browserDevices).values({ id: deviceId, userId: entry.owner, name, tokenHash: digest(token), createdAt: Date.now() }).run()
    return { deviceId, token, name }
  }

  list(owner: string) {
    return this.db.select({ id: browserDevices.id, name: browserDevices.name }).from(browserDevices)
      .where(eq(browserDevices.userId, owner)).all().map(row => {
        const device = this.online.get(row.id)
        return { ...row, connected: Boolean(device), available: device?.available ?? false }
      })
  }

  forget(owner: string, deviceId: string) {
    const row = this.db.select({ owner: browserDevices.userId }).from(browserDevices).where(eq(browserDevices.id, deviceId)).get()
    if (!row || row.owner !== owner) throw notFound('browser_device_missing', 'Browser not found.')
    this.db.delete(browserDevices).where(eq(browserDevices.id, deviceId)).run()
    const device = this.online.get(deviceId)
    if (device) {
      send(device.socket, { t: 'revoke' })
      this.disconnect(device)
    }
  }

  private context(conversationId: string) {
    const row = this.db.select({ userId: conversations.userId, projectId: conversations.projectId,
      title: conversations.title, benchmarkId: conversations.benchmarkId, agent: conversations.agent, config: conversations.config,
      visibility: projects.visibility, projectOwner: projects.ownerId,
    }).from(conversations).leftJoin(projects, eq(projects.id, conversations.projectId))
      .where(eq(conversations.id, conversationId)).get()
    if (!row?.userId || row.benchmarkId || (row.projectId && (row.visibility !== 'private' || row.projectOwner !== row.userId))) return null
    if (!this.enabled(row.projectId)) return null
    try { if (JSON.parse(row.config).strictMcp) return null } catch { return null }
    return row
  }

  eligible(conversationId: string): boolean { return Boolean(this.context(conversationId)) }

  destination(conversationId: string, userId: string) {
    if (!this.hasDestination(conversationId)) return undefined
    const owner = this.db.select({ userId: conversations.userId }).from(conversations).where(eq(conversations.id, conversationId)).get()
    if (owner?.userId !== userId) return undefined
    const claim = this.claims.get(conversationId)
    if (!claim?.ready || !this.valid(claim)) return { deviceName: null, title: null, active: false }
    return { deviceName: claim.device.name, title: claim.device.tabs.get(claim.targetId)?.title ?? null, active: true }
  }

  listTabs(conversationId: string) {
    const ctx = this.context(conversationId)
    if (!ctx) throw forbidden('browser_device_access_denied', 'Enable personal browser tools in a private conversation.')
    return { devices: [...this.online.values()].filter(d => d.owner === ctx.userId && d.available)
      .map(d => ({ deviceId: d.id, name: d.name, tabs: [...d.tabs.values()] })) }
  }

  hasDestination(conversationId: string): boolean {
    return Boolean(this.db.select({ id: browserDeviceDestinations.conversationId }).from(browserDeviceDestinations)
      .where(eq(browserDeviceDestinations.conversationId, conversationId)).get())
  }

  async claim(conversationId: string, deviceId: string, targetId: string) {
    const ctx = this.context(conversationId)
    const device = this.online.get(deviceId)
    const entry = device?.tabs.get(targetId)
    if (!ctx || !device?.available || device.owner !== ctx.userId || !entry)
      throw notFound('browser_device_tab_missing', 'Tab unavailable. List available browser tabs again.')
    if (device.claim && device.claim.conversationId !== conversationId)
      throw conflict('browser_device_in_use', 'Another agent is using this browser.')
    if (device.claim?.targetId === targetId && device.claim.ready)
      return { deviceId, targetId, title: entry.title }

    // Remember the destination before releasing the previous browser. A subsequent reconnect
    // must not silently open hosted Chromium when the user has switched off their device.
    this.db.insert(browserDeviceDestinations).values({ conversationId }).onConflictDoNothing().run()
    const old = this.claims.get(conversationId)
    if (old) this.end(old)
    let settle!: (ok: boolean) => void
    const acknowledged = new Promise<boolean>(resolve => { settle = resolve })
    const claim: Claim = { id: randomUUID(), conversationId, targetId, ready: false, device, settle, lastActivity: Date.now(), client: null }
    device.claim = claim
    this.claims.set(conversationId, claim)
    const timer = setTimeout(() => this.end(claim), 10_000)
    try {
      await this.stopPrevious(conversationId)
      if (!this.valid(claim)) throw conflict('browser_device_changed', 'The selected tab is no longer available.')
      send(device.socket, { t: 'claim', claimId: claim.id, targetId, agent: ctx.agent, conversationTitle: ctx.title })
      if (!await acknowledged || !this.valid(claim)) throw conflict('browser_device_claim_failed', 'The browser could not show the control indicator.')
      return { deviceId, targetId, title: entry.title }
    } catch (error) {
      this.end(claim)
      throw error
    } finally { clearTimeout(timer) }
  }

  release(conversationId: string) {
    const claim = this.claims.get(conversationId)
    if (claim) this.end(claim)
    this.db.delete(browserDeviceDestinations).where(eq(browserDeviceDestinations.conversationId, conversationId)).run()
  }

  private valid(claim: Claim) {
    const d = claim.device
    return d.claim === claim && d.available && this.online.get(d.id) === d &&
      d.tabs.has(claim.targetId) && this.context(claim.conversationId)?.userId === d.owner
  }

  private end(claim: Claim) {
    if (claim.device.claim !== claim) return
    claim.device.claim = null
    this.claims.delete(claim.conversationId)
    claim.settle(false)
    claim.client?.socket.close(1001, 'personal_tab_released')
    claim.client = null
    send(claim.device.socket, { t: 'release', claimId: claim.id })
  }

  connect(socket: WebSocket) {
    let device: Device | undefined
    this.pending.add(socket)
    const auth = setTimeout(() => socket.close(4401, 'authentication_timeout'), 5000)
    socket.on('message', (raw: Buffer) => {
      if (raw.byteLength > MAX_FRAME) { socket.close(1009, 'message_too_large'); return }
      let m: z.infer<typeof frame>
      try { m = frame.parse(JSON.parse(raw.toString())) } catch { socket.close(1008, 'invalid_message'); return }
      if (!device) {
        if (m.t !== 'hello') { socket.close(4401, 'unauthorized'); return }
        const row = this.db.select().from(browserDevices).where(eq(browserDevices.tokenHash, digest(m.token))).get()
        if (!row) { socket.close(4401, 'unauthorized'); return }
        clearTimeout(auth)
        this.pending.delete(socket)
        const old = this.online.get(row.id)
        if (old) this.disconnect(old)
        device = { id: row.id, name: row.name, owner: row.userId, socket, available: false, tabs: new Map(), claim: null, lastSeen: Date.now() }
        this.online.set(row.id, device)
        send(socket, { t: 'device', deviceId: row.id, name: row.name })
        return
      }
      if (this.online.get(device.id) !== device) return
      device.lastSeen = Date.now()
      const claim = device.claim
      if (m.t === 'revoke') { this.forget(device.owner, device.id); return }
      if (m.t === 'ping') { send(socket, { t: 'pong' }); return }
      if (m.t === 'inventory') {
        device.available = m.available
        device.tabs.clear()
        if (m.available) for (const item of m.tabs) {
          const url = URL.parse(item.url)
          if (url && ['https:', 'http:'].includes(url.protocol)) device.tabs.set(item.targetId, { ...item, url: url.origin })
        }
        if (claim && !this.valid(claim)) this.end(claim)
        return
      }
      if (m.t === 'hello') { socket.close(1008, 'already_authenticated'); return }
      if (!claim || m.claimId !== claim.id) return
      if (!this.valid(claim) || m.t === 'ended' || (m.t === 'claimed' && !m.ok)) { this.end(claim); return }
      if (m.t === 'claimed') { claim.ready = true; claim.settle(true) }
      if (m.t === 'cdp' && claim.ready && m.channel === claim.client?.channel) send(claim.client.socket, m.message)
    })
    socket.on('error', () => socket.close())
    socket.on('close', () => {
      clearTimeout(auth)
      this.pending.delete(socket)
      if (device) this.disconnect(device)
    })
  }

  attachAgent(conversationId: string, socket: WebSocket) {
    const claim = this.claims.get(conversationId)
    if (!claim?.ready || !this.valid(claim)) { socket.close(1011, 'Select an available personal browser tab first.'); return }
    if (claim.client) { socket.close(1013, 'Personal tab already controlled.'); return }
    const client = { socket, channel: randomUUID() }
    claim.client = client
    send(claim.device.socket, { t: 'reset', claimId: claim.id, channel: client.channel })
    socket.on('message', (raw: Buffer) => {
      if (claim.client !== client) return
      claim.lastActivity = Date.now()
      if (!this.valid(claim)) { this.end(claim); socket.close(1001, 'control_ended'); return }
      if (raw.byteLength > MAX_FRAME) { socket.close(1009, 'message_too_large'); return }
      try {
        const message = cdpSchema.parse(JSON.parse(raw.toString()))
        if (message.id === undefined || !message.method) throw new Error('invalid command')
        send(claim.device.socket, { t: 'cdp', claimId: claim.id, channel: client.channel, message })
      } catch { socket.close(1008, 'invalid_cdp_command') }
    })
    socket.on('error', () => socket.close())
    socket.on('close', () => {
      if (claim.client !== client) return
      this.end(claim)
    })
  }

  private disconnect(d: Device) {
    if (this.online.get(d.id) !== d) return
    this.online.delete(d.id)
    if (d.claim) this.end(d.claim)
    d.tabs.clear()
    d.socket.close(1001, 'browser_disconnected')
  }

  private sweep() {
    const now = Date.now()
    for (const [key, p] of this.codes) if (p.expiresAt <= now) this.codes.delete(key)
    for (const d of this.online.values()) {
      if (now - d.lastSeen > 60_000) this.disconnect(d)
      else if (d.claim && (now - d.claim.lastActivity > 600_000 || !this.valid(d.claim))) this.end(d.claim)
    }
  }

  shutdown() {
    clearInterval(this.timer)
    for (const d of this.online.values()) this.disconnect(d)
    for (const socket of this.pending) socket.close(1001, 'server_shutdown')
    this.pending.clear()
    this.codes.clear()
  }
}
