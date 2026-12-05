import { createHash } from 'node:crypto'
import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { request as httpRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { join } from 'node:path'

/**
 * Site icons for the browser's tabs, address bar and site lists (card #216), fetched by the daemon
 * and kept on disk. The page's own `<link rel="icon">`, else `/favicon.ico`. Fetched here rather
 * than by the person's browser: an `<img>` of the site would tell it the person's own address, and
 * many sites refuse to be embedded elsewhere.
 *
 * Public addresses only: every address a host resolves to is checked when connecting (DNS
 * rebinding gains nothing), and private, loopback, link-local and shared ranges (a tailnet among
 * them) are refused, so an icon request cannot reach the server's own network. Small responses and
 * short timeouts: it is an icon.
 */

// Two lists: Node checks an IPv4 address against IPv6 rules too, as its mapped form (`::ffff:`).
const BLOCKED_V4 = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) BLOCKED_V4.addSubnet(network, prefix, 'ipv4')
const BLOCKED_V6 = new BlockList()
for (const [network, prefix] of [
  // Unspecified and loopback, NAT64, Teredo and 6to4 (all three can carry a private IPv4),
  // documentation, unique local, link-local, multicast. IPv4-mapped ones are checked as IPv4.
  ['::', 127], ['64:ff9b::', 96], ['2001::', 32], ['2002::', 16], ['2001:db8::', 32],
  ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) BLOCKED_V6.addSubnet(network, prefix, 'ipv6')

export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return !BLOCKED_V4.check(address, 'ipv4')
  if (family !== 6) return false
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)
  if (mapped?.[1]) return isPublicAddress(mapped[1])
  // Any other mapped form (`::ffff:7f00:1`) is refused rather than decoded.
  if (/^::ffff:/i.test(address)) return false
  return !BLOCKED_V6.check(address, 'ipv6')
}

/** DNS lookup that hands the socket public addresses only, so the address checked is the one used. */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) {
      callback(err, '', 0)
      return
    }
    const allowed = (addresses as LookupAddress[]).filter((entry) => isPublicAddress(entry.address))
    const first = allowed[0]
    if (!first) {
      callback(Object.assign(new Error(`${hostname} has no public address`), { code: 'ENOTFOUND' }), '', 0)
      return
    }
    if (options.all) (callback as unknown as (err: null, addresses: LookupAddress[]) => void)(null, allowed)
    else callback(null, first.address, first.family)
  })
}

const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36'
const TIMEOUT_MS = 6000
const MAX_REDIRECTS = 4
const PAGE_BYTES = 512 * 1024
const ICON_BYTES = 256 * 1024
/** Kept this long once found, and an absence this long, before asking the site again. */
const FOUND_TTL_MS = 7 * 86_400_000
const MISSING_TTL_MS = 86_400_000
const CONCURRENT = 4

interface Fetched {
  status: number
  type: string
  body: Buffer
  url: string
}

/** One GET, through public addresses only, redirects followed, the body cut at `maxBytes`. */
async function fetchPublic(address: string, accept: string, maxBytes: number, redirects = MAX_REDIRECTS): Promise<Fetched> {
  const url = new URL(address)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Not a web address')
  // A literal address skips the lookup: check it here.
  const literal = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(literal) && !isPublicAddress(literal)) throw new Error('Private address')
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
      method: 'GET',
      lookup: publicLookup,
      headers: { 'user-agent': USER_AGENT, accept, 'accept-language': 'en' },
      timeout: TIMEOUT_MS,
    }, resolve)
    request.on('timeout', () => request.destroy(new Error('Timed out')))
    request.on('error', reject)
    request.end()
  })
  const status = response.statusCode ?? 0
  const location = response.headers.location
  if (status >= 300 && status < 400 && location) {
    response.resume()
    if (redirects <= 0) throw new Error('Too many redirects')
    return fetchPublic(new URL(location, url).toString(), accept, maxBytes, redirects - 1)
  }
  const chunks: Buffer[] = []
  let size = 0
  const timer = setTimeout(() => response.destroy(new Error('Timed out')), TIMEOUT_MS)
  try {
    for await (const chunk of response) {
      const part = chunk as Buffer
      chunks.push(part)
      size += part.length
      if (size >= maxBytes) {
        response.destroy()
        break
      }
    }
  } finally {
    clearTimeout(timer)
  }
  return { status, type: String(response.headers['content-type'] ?? ''), body: Buffer.concat(chunks).subarray(0, maxBytes), url: url.toString() }
}

/** The image type of icon bytes, from their content (a server's `Content-Type` is often wrong). */
export function imageType(data: Buffer): string | null {
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (data.length >= 6 && data[0] === 0 && data[1] === 0 && (data[2] === 1 || data[2] === 2) && data[3] === 0) return 'image/x-icon'
  if (data.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif'
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  const head = data.subarray(0, 2048).toString('utf8').replace(/^﻿/, '').trimStart().toLowerCase()
  if ((head.startsWith('<svg') || head.startsWith('<?xml') || head.startsWith('<!--') || head.startsWith('<!doctype svg')) && head.includes('<svg')) return 'image/svg+xml'
  return null
}

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag)
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : null
}

/**
 * Icons a page declares, best first for a 16 to 32 pixel display: a scalable or 32-to-64-pixel
 * `icon`, then other sizes, then an `apple-touch-icon`. `mask-icon` (one colour) is left out.
 */
export function declaredIcons(html: string, base: string): string[] {
  const head = html.slice(0, PAGE_BYTES)
  const found: Array<{ href: string; score: number }> = []
  for (const [tag] of head.matchAll(/<link\b[^>]*>/gi)) {
    const rel = (attribute(tag, 'rel') ?? '').toLowerCase().split(/\s+/)
    const href = attribute(tag, 'href')
    if (!href || rel.includes('mask-icon') || !(rel.includes('icon') || rel.includes('apple-touch-icon') || rel.includes('apple-touch-icon-precomposed'))) continue
    let resolved: string
    try {
      resolved = new URL(href.trim(), base).toString()
    } catch {
      continue
    }
    const type = (attribute(tag, 'type') ?? '').toLowerCase()
    const sizes = (attribute(tag, 'sizes') ?? '').toLowerCase()
    const largest = Math.max(0, ...[...sizes.matchAll(/(\d+)x(\d+)/g)].map((size) => Number(size[1])))
    let score = rel.includes('icon') ? 100 : 50
    if (type.includes('svg') || /\.svg(\?|$)/i.test(resolved) || sizes === 'any') score += 30
    else if (largest >= 32 && largest <= 64) score += 40
    else if (largest >= 16 && largest < 32) score += 20
    else if (largest > 64) score += 10
    if (type.includes('png') || /\.png(\?|$)/i.test(resolved)) score += 5
    found.push({ href: resolved, score })
  }
  return found.sort((a, b) => b.score - a.score).map((entry) => entry.href)
}

/** An icon inlined in the page (`data:image/...`). */
function decodeDataUrl(address: string): Buffer | null {
  const match = /^data:image\/[a-z0-9.+-]+(;charset=[^;,]+)?(;base64)?,(.*)$/is.exec(address)
  if (!match) return null
  const payload = match[3] ?? ''
  try {
    return match[2] ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload), 'utf8')
  } catch {
    return null
  }
}

export interface Favicon {
  type: string
  data: Buffer
}

/** Hosts as the address bar shows them: lowercase name or address, an optional port. */
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{1,63}(?::\d{1,5})?$|^\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?$/

export function validFaviconHost(host: string): boolean {
  return host.length <= 260 && HOST.test(host)
}

export class FaviconStore {
  private readonly pending = new Map<string, Promise<Favicon | null>>()
  private active = 0
  private readonly queue: Array<() => void> = []

  constructor(private readonly root: string) {}

  /** The host's icon, from the disk cache or fetched now; null when it has none worth showing. */
  get(host: string): Promise<Favicon | null> {
    const key = host.toLowerCase()
    const running = this.pending.get(key)
    if (running) return running
    const work = this.load(key).finally(() => this.pending.delete(key))
    this.pending.set(key, work)
    return work
  }

  private paths(host: string) {
    const name = createHash('sha256').update(host).digest('hex').slice(0, 32)
    return { meta: join(this.root, `${name}.json`), data: join(this.root, `${name}.icon`) }
  }

  private async load(host: string): Promise<Favicon | null> {
    const paths = this.paths(host)
    const meta = await readFile(paths.meta, 'utf8').then((text) => JSON.parse(text) as { type: string | null; fetchedAt: number }).catch(() => null)
    if (meta && Date.now() - meta.fetchedAt < (meta.type ? FOUND_TTL_MS : MISSING_TTL_MS)) {
      if (!meta.type) return null
      const data = await readFile(paths.data).catch(() => null)
      if (data) return { type: meta.type, data }
    }
    const icon = await this.limited(() => this.fetchIcon(host)).catch(() => null)
    // The cache is a saving, not a requirement: a data directory that refuses writes still serves.
    try {
      await mkdir(this.root, { recursive: true, mode: 0o700 })
      if (icon) await writeAtomic(paths.data, icon.data)
      await writeAtomic(paths.meta, Buffer.from(JSON.stringify({ type: icon?.type ?? null, fetchedAt: Date.now() })))
    } catch {
      // Fetched again next time.
    }
    return icon
  }

  /** A few fetches at a time: a long history listed at once must not open a hundred connections. */
  private async limited<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= CONCURRENT) await new Promise<void>((resolve) => this.queue.push(resolve))
    this.active++
    try {
      return await task()
    } finally {
      this.active--
      this.queue.shift()?.()
    }
  }

  private async fetchIcon(host: string): Promise<Favicon | null> {
    const candidates: string[] = []
    let origin = `https://${host}`
    const page = await fetchPublic(`https://${host}/`, 'text/html,application/xhtml+xml', PAGE_BYTES).catch(() => null)
    if (page && page.status < 400 && /html/i.test(page.type)) {
      origin = new URL(page.url).origin
      candidates.push(...declaredIcons(page.body.toString('utf8'), page.url).slice(0, 2))
    }
    candidates.push(`${origin}/favicon.ico`)
    if (origin !== `https://${host}`) candidates.push(`https://${host}/favicon.ico`)
    for (const candidate of candidates) {
      const data = candidate.startsWith('data:')
        ? decodeDataUrl(candidate)
        : await fetchPublic(candidate, 'image/avif,image/webp,image/svg+xml,image/*;q=0.8,*/*;q=0.5', ICON_BYTES)
          .then((response) => (response.status < 400 && response.body.length < ICON_BYTES ? response.body : null))
          .catch(() => null)
      const type = data && data.length > 0 ? imageType(data) : null
      if (data && type) return { type, data }
    }
    return null
  }
}

async function writeAtomic(path: string, data: Buffer): Promise<void> {
  const temporary = `${path}.${process.pid}.tmp`
  await writeFile(temporary, data, { mode: 0o600 })
  await rename(temporary, path)
}
