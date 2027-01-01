import { LAN_NAME, LAN_PORT, lanAddresses, preferredAddress, privateAddress } from './addresses.js'
import { WebSocketServer, type WebSocket } from 'ws'
import type { IncomingHttpHeaders } from 'node:http'
import { CHANNEL, operationTimeout, connectionSignal, peerStream } from './transport.js'
import { advertise } from './discovery.js'
import { LanPairings, PAIR } from './pairing.js'
import { eq } from 'drizzle-orm'
import type { Socket } from 'node:net'
import { createServer, type Server } from 'node:https'
import { X509Certificate } from 'node:crypto'
import type { TLSSocket } from 'node:tls'
import { appSettings, type Db } from '@sillage/db'
import { conflict, DomainError } from '../errors.js'
import { decryptValue, encryptValue, type EncryptedValue } from '../secrets/cipher.js'

const SETTING = 'machineLan'
interface Config {
  address: string | null
  binding?: string
  tls: EncryptedValue
}

export async function identity() {
  const { generate } = await import('selfsigned')
  const keys = await generate([{ name: 'commonName', value: LAN_NAME }], {
    keyType: 'ec', algorithm: 'sha256', notBeforeDate: new Date(Date.now() - 300_000),
    notAfterDate: new Date(Date.now() + 5 * 365 * 86_400_000),
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'subjectAltName', altNames: [{ type: 2, value: LAN_NAME }] },
      { name: 'extKeyUsage', serverAuth: true },
    ],
  })
  return { cert: keys.cert, key: keys.private }
}

// A dedicated listener only for machine requests. No Desktop cookies, assets or launcher.
export class MachineLan {
  readonly name = 'machine-lan'
  readonly pairings = new LanPairings()
  private withdraw?: () => void
  private disconnect?: () => void
  private server?: Server
  private config?: Config
  private pending?: Promise<void>
  private monitor?: NodeJS.Timeout
  private stopped = false
  certificate?: string
  constructor(private readonly db: Db, private readonly key: Buffer, private readonly handle: (path: string, auth: string, payload: unknown, signal: AbortSignal) => unknown,
    private readonly upgrade?: (socket: WebSocket, headers: IncomingHttpHeaders) => void) {
    const row = db.select().from(appSettings).where(eq(appSettings.key, SETTING)).get()
    if (row) this.config = JSON.parse(row.value)
  }

  get address() { return this.config?.address ?? null }
  get active() { return this.server?.listening === true }

  start() {
    this.monitorAddress()
    this.reconcile()
  }

  private monitorAddress() {
    if (this.address && !this.stopped) {
      this.monitor ??= setInterval(() => this.reconcile(), 3000).unref()
    } else {
      clearInterval(this.monitor)
      this.monitor = undefined
    }
  }

  private reconcile() {
    if (this.stopped || this.pending || !this.address) return
    let address: string | undefined
    try { address = preferredAddress({ address: this.address, binding: this.config?.binding }) }
    catch { /* A suspended driver can briefly fail to enumerate its addresses. */ }
    if (!address) {
      // Retain the requested binding for the next wake-up, never fall back to
      // some other available network (or a wildcard listener).
      if (this.active) this.pending = this.close().finally(() => { this.pending = undefined })
      return
    }
    if (this.active && this.address === address) return
    void this.set(address).catch(() => { /* Retry the saved choice after a network change. */ })
  }

  async stop() {
    this.stopped = true
    this.monitorAddress()
    await this.pending?.catch(() => {})
    await this.close()
  }

  private async close() {
    this.pairings.clearIncoming()
    this.withdraw?.()
    this.withdraw = undefined
    this.disconnect?.()
    this.disconnect = undefined
    const server = this.server
    this.server = undefined
    this.certificate = undefined
    if (!server) return
    await new Promise<void>(resolve => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }

  async set(address: string | null) {
    if (this.stopped || this.pending) throw conflict('machine_busy', 'The network is changing. Try again.')
    try {
      this.pending = this.configure(address)
      await this.pending
    } catch {
      throw conflict('machine_lan', 'Cannot listen on this address. Check the network and port.')
    } finally { this.pending = undefined; this.monitorAddress() }
  }

  private async configure(address: string | null) {
    const adapter = address && lanAddresses().find(entry => entry.address === address)
    if (address && !adapter) throw new Error('No such interface')
    await this.close()
    if (!this.config && !address) return
    if (!address && this.config) {
      this.save({ address: null, tls: this.config.tls })
      return
    }
    const tls: { cert: string; key: string } = this.config ? JSON.parse(decryptValue(this.key, this.config.tls)) : await identity()
    if (address) {
      // Only a completed, authenticated read or block transfer allows another of the same kind.
      // No pipelining, mixed grants, commands or pairing on the same socket.
      const readers = new WeakMap<Socket, { auth: string; stream: string } | false>()
      const server = createServer({ ...tls, minVersion: 'TLSv1.3', handshakeTimeout: 5000, requestTimeout: 6000, headersTimeout: 5000 }, async (req, res) => {
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Content-Type', 'application/json')
        const reusable = res.shouldKeepAlive
        res.shouldKeepAlive = false
        const previous = readers.get(req.socket)
        readers.set(req.socket, false)
        const remote = req.socket.remoteAddress
        if (req.method !== 'POST' || req.headers.origin !== undefined || !remote || !privateAddress(remote)
          || previous === false || (previous && (previous.auth !== req.headers.authorization || req.url === PAIR))) {
          res.writeHead(403).end()
          return
        }
        try {
          if (req.url === PAIR && req.headers['content-length'] === '0') {
            res.end(JSON.stringify(this.pairings.receive(remote, req.socket as TLSSocket)))
            return
          }
          let bytes = 0
          const parts: Buffer[] = []
          for await (const part of req) {
            bytes += part.length
            if (bytes > 220_000) { res.writeHead(413).end(); return }
            parts.push(part)
          }
          const payload: unknown = JSON.parse(Buffer.concat(parts).toString('utf8'))
          const stream = peerStream(req.url ?? '', payload)
          if (previous && previous.stream !== stream) { res.writeHead(403).end(); return }
          const timeout = operationTimeout(payload)
          if (timeout) res.setTimeout(timeout)
          const result = await this.handle(req.url ?? '', req.headers.authorization ?? '', payload, connectionSignal(res))
          if (stream && reusable && req.headers.authorization && !res.destroyed) {
            readers.set(req.socket, { auth: req.headers.authorization, stream })
            res.shouldKeepAlive = true
          }
          res.end(JSON.stringify(result))
        } catch (error) {
          res.writeHead(error instanceof DomainError && error.status === 401 ? 401 : 409).end()
        }
      })
      server.maxConnections = 32
      if (this.upgrade) {
        const channels = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024, perMessageDeflate: false })
        server.on('upgrade', (req, stream, head) => {
          const remote = req.socket.remoteAddress
          if (req.url !== CHANNEL || req.headers.origin !== undefined || !remote || !privateAddress(remote) || readers.has(req.socket)) {
            stream.destroy()
            return
          }
          channels.handleUpgrade(req, stream, head, socket => this.upgrade!(socket, req.headers))
        })
        this.disconnect = () => {
          for (const socket of channels.clients) socket.terminate()
          channels.close()
        }
      }
      server.maxRequestsPerSocket = 128
      server.setTimeout(8000)
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(LAN_PORT, address, resolve)
      })
      this.server = server
      try { this.withdraw = advertise(address) } catch { /* Optional on networks blocking multicast. */ }
      this.certificate = new X509Certificate(tls.cert).raw.toString('base64url')
    }
    try {
      this.save({ address, binding: adapter ? adapter.binding : undefined, tls: encryptValue(this.key, JSON.stringify(tls)) })
    } catch (error) {
      await this.close()
      throw error
    }
  }

  private save(config: Config) {
    const value = JSON.stringify(config)
    const updatedAt = Date.now()
    this.db.insert(appSettings).values({ key: SETTING, value, updatedAt })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt } }).run()
    this.config = config
  }
}
