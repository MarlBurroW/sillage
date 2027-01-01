import { lookup } from 'node:dns/promises'
import ipaddr from 'ipaddr.js'

export function isPublicAddress(address: string): boolean {
  try { return ipaddr.process(address).range() === 'unicast' } catch { return false }
}

/** Callers connect to this exact address. A second lookup could return a different destination. */
export async function checkedAddress(hostname: string, allowed: (address: string) => boolean, family: 0 | 4 = 0) {
  const host = hostname.replace(/^\[|\]$/g, '')
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const addresses = await Promise.race([
      lookup(host, { all: true, family }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('DNS timeout')), 4000) }),
    ])
    if (addresses.some(({ address }) => !allowed(address))) return null
    return addresses[0] ?? null
  } finally { clearTimeout(timer) }
}
