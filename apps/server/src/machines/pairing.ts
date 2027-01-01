import { randomBytes, randomUUID } from 'node:crypto'
import { request } from 'node:https'
import type { TLSSocket } from 'node:tls'
import { MACHINE_PAIR_MINUTES, type MachinePair } from '@sillage/protocol'
import { sessionTokenHash } from '../auth/sessions.js'
import { conflict } from '../errors.js'
import { LAN_NAME, lanOrigin, localHost } from './addresses.js'

export const PAIR = '/api/machine/v1/pair'
const LIMIT = 12
const lifetime = MACHINE_PAIR_MINUTES * 60_000
const busy = () => conflict('machine_busy', 'Too many requests. Try again.')
const expired = () => conflict('machine_expired', 'Start the association again.')
const offline = () => conflict('machine_offline', 'Cannot reach the machine.')

// RFC 9266. Both screens derive the same short comparison string from one TLS 1.3
// connection. Neither end accepts the string from the network or uses it as a credential.
function comparison(socket: TLSSocket) {
  const binding = socket.exportKeyingMaterial(32, 'EXPORTER-Channel-Binding', Buffer.alloc(0))
  return binding.toString('hex', 0, 6).toUpperCase().match(/.{4}/g)!.join(' ')
}

interface Incoming { pair: MachinePair; tokenHash: string }
interface Outgoing { pair: MachinePair; userId: string; token: string; certificate: string }

function prune(items: Map<string, { pair: MachinePair }>) {
  for (const [id, { pair }] of items) if (pair.expiresAt <= Date.now()) items.delete(id)
}

function pair(address: string, verification: string): MachinePair {
  return { id: randomUUID(), address, verification, expiresAt: Date.now() + lifetime }
}

export class LanPairings {
  private incoming = new Map<string, Incoming>()
  private outgoing = new Map<string, Outgoing>()

  clearIncoming() { this.incoming.clear() }

  receive(address: string, socket: TLSSocket) {
    prune(this.incoming)
    if (this.incoming.size >= LIMIT || [...this.incoming.values()].some(entry => entry.pair.address === address &&
      entry.pair.expiresAt > Date.now() + lifetime - 5000)) throw busy()
    const token = randomBytes(32).toString('base64url')
    const item = pair(address, comparison(socket))
    this.incoming.set(item.id, { pair: item, tokenHash: sessionTokenHash(token) })
    return { token }
  }

  requests() {
    prune(this.incoming)
    return Array.from(this.incoming.values(), entry => entry.pair)
  }

  take(id: string) {
    prune(this.incoming)
    const entry = this.incoming.get(id)
    if (!entry || !this.incoming.delete(id)) throw expired()
    return entry
  }

  async begin(userId: string, host: string) {
    prune(this.outgoing)
    if (this.outgoing.size >= LIMIT) throw busy()
    const address = await localHost(host)
    const { verification, certificate, token } = await requestPair(address)
    if (this.outgoing.size >= LIMIT) throw busy()
    const item = pair(address, verification)
    this.outgoing.set(item.id, { pair: item, userId, token, certificate })
    return item
  }

  outgoingFor(userId: string, id: string) {
    prune(this.outgoing)
    const entry = this.outgoing.get(id)
    if (!entry || entry.userId !== userId) throw expired()
    return entry
  }

  forget(id: string) { this.outgoing.delete(id) }
}

function requestPair(address: string) {
  return new Promise<{ verification: string; certificate: string; token: string }>((resolve, reject) => {
    // First contact has no trusted certificate yet. This one empty request carries no
    // credentials or user data. It grants nothing. The offer is bound to the peer's
    // exact certificate and both people must check the comparison before the claim.
    const req = request(lanOrigin(address) + PAIR, {
      method: 'POST', agent: false, signal: AbortSignal.timeout(6000),
      minVersion: 'TLSv1.3', servername: LAN_NAME, rejectUnauthorized: false,
      headers: { 'content-length': 0 },
    }, res => {
      res.on('error', () => reject(offline()))
      if (res.statusCode !== 200) {
        res.destroy()
        return reject(res.statusCode === 409 ? busy() : offline())
      }
      let verification: string
      let certificate: string
      try {
        const socket = res.socket as TLSSocket
        const raw = socket.getPeerCertificate().raw
        if (!raw || raw.length > 3000) throw offline()
        verification = comparison(socket)
        certificate = raw.toString('base64url')
      } catch {
        // A peer can disconnect before Node exposes its certificate or channel binding.
        res.destroy()
        return reject(offline())
      }
      let body = ''
      res.setEncoding('utf8')
      res.on('data', chunk => {
        body += chunk
        if (body.length > 256) { reject(offline()); res.destroy() }
      })
      res.on('end', () => {
        try {
          const { token } = JSON.parse(body)
          if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw offline()
          resolve({ verification, certificate, token })
        } catch { reject(offline()) }
      })
    })
    req.on('error', () => reject(offline()))
    req.end()
  })
}
