import { createHash } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { isIPv4 } from 'node:net'
import ipaddr from 'ipaddr.js'
import { badRequest } from '../errors.js'
import { checkedAddress } from '../net/checked-address.js'

export const LAN_PORT = 17319
export const LAN_NAME = 'sillage-peer.invalid'

export function privateAddress(host: string) {
  return isIPv4(host) && ipaddr.IPv4.parse(host).range() === 'private'
}

/** A manually entered local name is just a shortcut for the same private IPv4 pairing flow. */
export async function localHost(host: string, resolve = checkedAddress) {
  if (privateAddress(host)) return host
  const name = host.toLowerCase().replace(/\.$/, '')
  if (name.length <= 253 && /[a-z]/.test(name) &&
      name.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) {
    const result = await resolve(name, privateAddress, 4).catch(() => null)
    if (result && privateAddress(result.address)) return result.address
  }
  throw badRequest('machine_host', 'Enter a local host name or a private IPv4 address.')
}

type Interface = { address: string; internal: boolean; cidr: string | null; mac: string }
export interface LanAddress { address: string; binding?: string }

/** Follow a DHCP renewal on the chosen adapter and subnet only. The adapter's
 * hardware address is neither saved in the settings nor sent to peers. */
export function lanAddresses(interfaces: Record<string, Interface[] | undefined> = networkInterfaces()) {
  const found = new Map<string, LanAddress>()
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const { address, internal, cidr, mac } of entries ?? []) {
      if (internal || !privateAddress(address)) continue
      let binding: string | undefined
      if (!found.has(address) && cidr && ipaddr.IPv4.isValidCIDR(cidr) && mac && !/^0+$/u.test(mac.replace(/[:-]/g, ''))) {
        const network = ipaddr.IPv4.networkAddressFromCIDR(cidr).toString()
        binding = createHash('sha256').update(JSON.stringify([name, mac, network, cidr.split('/')[1]])).digest('hex')
      }
      found.set(address, { address, binding })
    }
  }
  return [...found.values()]
}

export function localAddresses() {
  return lanAddresses().map(entry => entry.address)
}

export function preferredAddress(assigned: LanAddress, choices = lanAddresses()): string | undefined {
  const matches = assigned.binding ? choices.filter(entry => entry.binding === assigned.binding) : choices
  if (matches.some(entry => entry.address === assigned.address)) return assigned.address
  if (assigned.binding && matches.length === 1) return matches[0]!.address
}

export function lanOrigin(host: string) {
  return 'https://' + host + ':' + LAN_PORT
}
