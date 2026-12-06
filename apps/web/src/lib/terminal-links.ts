/**
 * Where a link printed in a terminal leads. A dev server announces `http://localhost:5173`, an
 * address that means the machine running Sillage, which the browser usually is not: such links open
 * in the Preview tab, which reaches that port. Every other link opens in a new browser tab.
 */

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '[::1]'])

export interface LoopbackTarget {
  port: number
  /** Path, query and fragment, `/` at least. */
  path: string
}

export function loopbackTarget(uri: string): LoopbackTarget | null {
  let url: URL
  try {
    url = new URL(uri)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  const host = url.hostname.toLowerCase()
  if (!LOOPBACK_HOSTS.has(host) && !host.endsWith('.localhost')) return null
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80
  return { port, path: `${url.pathname || '/'}${url.search}${url.hash}` }
}

/** Only web addresses open from a terminal: a `javascript:` or `file:` link printed by a program must not. */
export function isWebLink(uri: string): boolean {
  try {
    const { protocol } = new URL(uri)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}
