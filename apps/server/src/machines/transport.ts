import type { LookupFunction } from 'node:net'
import { X509Certificate } from 'node:crypto'
import { LAN_NAME, lanOrigin, privateAddress } from './addresses.js'
import type { ServerResponse } from 'node:http'
import { Agent, request, type AgentOptions } from 'node:https'
import { checkServerIdentity, type PeerCertificate } from 'node:tls'
import ipaddr from 'ipaddr.js'
import { sessionTokenHash } from '../auth/sessions.js'
import { badRequest, conflict } from '../errors.js'
import { checkedAddress, isPublicAddress } from '../net/checked-address.js'

export const CLAIM = '/api/machine/v1/claim'
export const ACTIVITY = '/api/machine/v1/activity'
export const CHANNEL = '/api/machine/v1/channel'
export const AUTH = 'SillageMachine '
export const MAX_PEER_REPLY_BYTES = 2 * 1024 * 1024

export function machineOrigin(value: string): string | null {
  // HTTPS on its standard port, with an explicit DNS name. No paths or credentials.
  if (!/^https:\/\/(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}$/.test(value) || value.length > 261) return null
  return value
}

export function acceptsAddress(host: string, address: string): boolean {
  if (!host.endsWith('.ts.net')) return isPublicAddress(address)
  const ip = ipaddr.process(address)
  return ip instanceof ipaddr.IPv4
    ? ip.match(ipaddr.IPv4.parse('100.64.0.0'), 10)
    : ip.match(ipaddr.IPv6.parse('fd7a:115c:a1e0::'), 48)
}

/** Closing a tab should release both the peer socket and its journal subscription. */
export function connectionSignal(response: ServerResponse) {
  const controller = new AbortController()
  if (response.destroyed) controller.abort()
  else response.once('close', () => controller.abort())
  return controller.signal
}

// The host may need time to start a CLI or check out a large repository. Never
// enlarge the timeout of pairing, directory reads or idle stream connections.
export function operationTimeout(payload: unknown) {
  if (!payload || typeof payload !== 'object' || !('action' in payload)) return
  if (payload.action === 'worktree' || payload.action === 'fork' || payload.action === 'handoff') return 150_000
  if (payload.action === 'aside') return 120_000
  if (payload.action === 'commands') return 30_000
  if (payload.action === 'control' && 'command' in payload && payload.command && typeof payload.command === 'object'
    && 'kind' in payload.command && payload.command.kind === 'compact') return 60_000
}

export function peerStream(endpoint: string, payload: unknown) {
  if (endpoint !== ACTIVITY || !payload || typeof payload !== 'object' || !('action' in payload)) return
  if (payload.action === 'timeline') return 'timeline'
  if (payload.action === 'follow') return 'follow'
  if (payload.action !== 'file' || !('request' in payload) || !payload.request || typeof payload.request !== 'object') return
  const part = payload.request
  if ('kind' in part && (part.kind === 'read' || part.kind === 'upload' || part.kind === 'write')) return part.kind
}

// Repeating the TCP and TLS handshakes for every patch makes the thread jump.
// Each reader owns a single trust policy for all its sockets. A change of grant,
// pinned certificate or checked IP always takes a fresh agent.
const readers = new Map<string, { agent: Agent; release: NodeJS.Timeout }>()
const REQUEST_TIMEOUT = 12_000

function streamAgent(scope: string, identity: AgentOptions) {
  const known = readers.get(scope)
  if (known) {
    known.release.refresh()
    return known.agent
  }
  const agent = new Agent({ ...identity, keepAlive: true, maxFreeSockets: 1, timeout: 5000, maxCachedSessions: 0 })
  const release = setTimeout(() => {
    readers.delete(scope)
    agent.destroy()
  }, REQUEST_TIMEOUT + 5000).unref()
  readers.set(scope, { agent, release })
  return agent
}

export type PeerRequest = (origin: string, endpoint: typeof CLAIM | typeof ACTIVITY, token: string, certificate?: string, payload?: unknown, signal?: AbortSignal) => Promise<unknown>

/** JSON and streaming requests pin the exact same host, address and certificate. */
export async function peerTarget(origin: string, endpoint: typeof CLAIM | typeof ACTIVITY | typeof CHANNEL, certificate?: string) {
  const local = certificate && /^https:\/\/([0-9.]+):[0-9]+$/.exec(origin)?.[1]
  if (certificate ? !local || !privateAddress(local) || origin !== lanOrigin(local) : !machineOrigin(origin)) throw badRequest('machine_code', 'Invalid invitation.')
  const url = new URL(endpoint, origin)
  const offline = () => conflict('machine_offline', 'Cannot reach the machine.')
  const address = local ? { address: local, family: 4 } : await checkedAddress(url.hostname, (ip) => acceptsAddress(url.hostname, ip)).catch(() => null)
  if (!address) throw offline()
  let ca: string | undefined
  if (certificate) {
    try { ca = new X509Certificate(Buffer.from(certificate, 'base64url')).toString() }
    catch { throw badRequest('machine_code', 'Invalid invitation.') }
  }
  const checkPin = (name: string, cert: PeerCertificate) => {
    if (cert.raw.toString('base64url') !== certificate) return new Error('Different machine certificate')
    return checkServerIdentity(name, cert)
  }
  const identity = ca ? { ca, servername: LAN_NAME, checkServerIdentity: checkPin, minVersion: 'TLSv1.3' as const } : {}
  const lookup: LookupFunction = (_host, options, cb) => {
    if (options.all) cb(null, [address])
    else cb(null, address.address, address.family)
  }
  return { url, address, identity, lookup, offline }
}

export const requestPeer: PeerRequest = async (origin, endpoint, token, certificate, payload, signal) => {
  const { url, address, identity, lookup, offline } = await peerTarget(origin, endpoint, certificate)
  return new Promise((resolve, reject) => {
    // Pairing, claims and commands always use fresh connections. No browser
    // cookies, ambient proxy or redirection to another origin.
    const stream = peerStream(endpoint, payload)
    // An idle poll returns after 3.5 s, a projection waits at most another 0.7 s.
    const directory = certificate && endpoint === ACTIVITY && payload && typeof payload === 'object' &&
      'action' in payload && payload.action === 'list' && 'catalog' in payload && payload.catalog
    const timeout = AbortSignal.timeout(directory ? 3500 : stream === 'timeline' ? 7000 : operationTimeout(payload) ?? REQUEST_TIMEOUT)
    const req = request(url, {
      ...(stream
        ? { agent: streamAgent(sessionTokenHash(JSON.stringify([stream, origin, address.address, certificate, token])), identity) }
        : { ...identity, agent: false }),
      method: 'POST', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { authorization: AUTH + token, accept: 'application/json', 'content-type': 'application/json' },
      lookup,
    }, (res) => {
      res.on('error', () => reject(offline()))
      if (res.statusCode !== 200) {
        res.destroy()
        if (res.statusCode === 400 || res.statusCode === 409) return reject(conflict('machine_refused', 'Request refused on the other machine.'))
        return reject(res.statusCode === 401 || res.statusCode === 403
          ? conflict('machine_denied', 'The machine refused access.')
          : offline())
      }
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > MAX_PEER_REPLY_BYTES) { reject(offline()); res.destroy() }
        else chunks.push(chunk)
      })
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) }
        catch { reject(offline()) }
      })
    })
    req.on('error', () => reject(offline()))
    req.end(JSON.stringify(payload ?? {}))
  })
}
