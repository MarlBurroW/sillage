import type { IncomingHttpHeaders } from 'node:http'
import { cspFramableBy } from '@sillage/protocol/frame-policy'

/** Applies `cspFramableBy` to a relayed response of a preview opened from Sillage. */
export function allowFramingBy(headers: IncomingHttpHeaders, openers: readonly string[]): void {
  if (!openers.length) return
  // Node joins most repeated headers with commas, which is also how a CSP policy list is serialized.
  const joined = (value: string | string[] | undefined) => (Array.isArray(value) ? value.join(', ') : value)
  const csp = cspFramableBy(joined(headers['content-security-policy']), joined(headers['x-frame-options']), openers)
  delete headers['x-frame-options']
  if (csp !== undefined) headers['content-security-policy'] = csp
}

/** The page asking to open a preview, as a CSP source; anything but an http(s) origin is ignored. */
export function frameOpener(origin: string | undefined): string | null {
  if (!origin) return null
  try {
    const url = new URL(origin)
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === origin ? origin : null
  } catch {
    return null
  }
}
