import { connect } from 'node:tls'
import { and, eq } from 'drizzle-orm'
import { machineLinks, users, type Db } from '@sillage/db'
import { machineReplies, type MachineActivity } from '@sillage/protocol'
import { conflict, DomainError, notFound } from '../errors.js'
import { decryptValue, encryptValue } from '../secrets/cipher.js'
import { lanOrigin, LAN_PORT, localHost, privateAddress } from './addresses.js'
import { discover } from './discovery.js'
import { ACTIVITY, peerTarget, type PeerRequest } from './transport.js'

type Link = typeof machineLinks.$inferSelect
export type Credentials = { token: string; certificate?: string; origin: string }
const catalog = { action: 'list', catalog: true, offset: 0 } as const
const offline = () => conflict('machine_offline', 'Cannot reach the machine.')

// No grant token or HTTP request during discovery. Reuse the original trust
// policy, including the exact certificate, when making the subsequent request.
async function matches(origin: string, certificate: string) {
  const { address, identity } = await peerTarget(origin, ACTIVITY, certificate)
  return new Promise<boolean>(resolve => {
    const socket = connect({ ...identity, host: address.address, port: LAN_PORT, rejectUnauthorized: true })
    const timeout = setTimeout(() => socket.destroy(), 1500).unref()
    socket.once('error', () => resolve(false))
    socket.once('close', () => { clearTimeout(timeout); resolve(false) })
    socket.once('secureConnect', () => {
      resolve(socket.authorized)
      socket.destroy()
    })
  })
}

export class LanRelocation {
  private discovery?: { until: number; candidates: ReturnType<typeof discover> }
  private pending = new Map<string, Promise<MachineActivity>>()

  constructor(private readonly db: Db, private readonly key: Buffer, private readonly peer: PeerRequest) {}

  /** Confirm with a directory read only. Never retry a failed command,
   * change an HTTPS name or discover on behalf of an account without LAN discovery. */
  async recover(link: Link, credentials: Credentials, error: unknown) {
    if (!(error instanceof DomainError) || error.code !== 'machine_offline' || !credentials.certificate ||
        !this.db.select({ admin: users.isAdmin }).from(users).where(eq(users.id, link.userId)).get()?.admin) throw error
    const running = this.pending.get(link.id)
    if (running) return running
    const lookup = this.find(link, credentials, credentials.certificate)
    this.pending.set(link.id, lookup)
    try { return await lookup }
    finally { this.pending.delete(link.id) }
  }

  private async find(link: Link, credentials: Credentials, certificate: string) {
    if (!this.discovery || this.discovery.until <= Date.now()) {
      this.discovery = { until: Date.now() + 5000, candidates: discover().catch(() => []) }
    }
    const candidates = await this.discovery.candidates
    const nearby = candidates.filter(entry => entry.name === link.name && privateAddress(entry.address) &&
      lanOrigin(entry.address) !== link.origin).slice(0, 8)
    const origins = await Promise.all(nearby.map(async ({ address }) => {
      const origin = lanOrigin(address)
      return await matches(origin, certificate).catch(() => false) ? origin : null
    }))
    const found = origins.filter(origin => origin !== null)
    if (found.length !== 1) throw offline()
    return this.confirm(link, credentials, found[0]!)
  }

  async change(userId: string, id: string, address: string) {
    const link = this.db.select().from(machineLinks).where(and(eq(machineLinks.id, id), eq(machineLinks.userId, userId))).get()
    if (!link) throw notFound('machine_missing', 'No such machine.')
    const credentials = JSON.parse(decryptValue(this.key, link)) as Credentials
    if (!credentials.certificate || credentials.origin !== link.origin) throw offline()
    const origin = lanOrigin(await localHost(address))
    if (!await matches(origin, credentials.certificate).catch(() => false)) throw offline()
    await this.confirm(link, credentials, origin)
  }

  private async confirm(link: Link, credentials: Credentials, origin: string) {
    const unchanged = and(eq(machineLinks.id, link.id), eq(machineLinks.userId, link.userId),
      eq(machineLinks.origin, link.origin), eq(machineLinks.ciphertext, link.ciphertext))
    if (!this.db.select({ id: machineLinks.id }).from(machineLinks).where(unchanged).get()) throw offline()
    const reply = machineReplies.list.safeParse(await this.peer(origin, ACTIVITY, credentials.token, credentials.certificate, catalog))
    if (!reply.success) throw conflict('machine_version', 'Incompatible machine.')
    // Compare and swap both copies together. A removed or replaced link must
    // stay removed even if a late discovery succeeds.
    const encrypted = encryptValue(this.key, JSON.stringify({ ...credentials, origin }))
    if (!this.db.update(machineLinks).set({ origin, ...encrypted }).where(unchanged).run().changes) throw offline()
    return reply.data
  }
}
