import type { IncomingHttpHeaders } from 'node:http'

/**
 * Lets the Sillage that opened a private preview frame it. Many apps refuse frames out of the box
 * (Django and Spring send `X-Frame-Options: DENY`, Rails, Phoenix and helmet `SAMEORIGIN`, Sillage
 * itself `frame-ancestors 'self'`), and the Preview tab is another origin than the preview host,
 * so the frame stayed blank while a new tab worked.
 *
 * The app's policy is kept and the opener added to it: frames the app nests in its own pages still
 * load (every ancestor is checked, the Preview tab included), and a foreign page still cannot frame
 * it. `X-Frame-Options` cannot name an origin, so it becomes the equivalent `frame-ancestors`;
 * browsers ignore it anyway beside one.
 */
export function allowFramingBy(headers: IncomingHttpHeaders, openers: readonly string[]): void {
  if (!openers.length) return
  const legacy = legacyFramePolicy(headers['x-frame-options'])
  delete headers['x-frame-options']
  let framed = false
  // Node joins repeated CSP headers with commas, which is also how a policy list is serialized.
  const raw = headers['content-security-policy']
  const csp = Array.isArray(raw) ? raw.join(', ') : raw
  if (csp) {
    headers['content-security-policy'] = csp.split(',').map((policy) => policy.split(';').map((directive) => {
      const [name, ...sources] = directive.trim().split(/\s+/)
      if (name?.toLowerCase() !== 'frame-ancestors') return directive
      framed = true
      // 'none' only means something alone: it gives way to the opener.
      const kept = sources.length === 1 && sources[0]!.toLowerCase() === "'none'" ? [] : sources
      return `${/^\s*/.exec(directive)![0]}${[name, ...kept, ...openers.filter((origin) => !kept.includes(origin))].join(' ')}`
    }).join(';')).join(',')
  }
  if (framed || !legacy) return
  const policy = ['frame-ancestors', ...(legacy === 'sameorigin' ? ["'self'"] : []), ...openers].join(' ')
  headers['content-security-policy'] = csp ? `${csp}, ${policy}` : policy
}

/** The HTML standard's reading of `X-Frame-Options`: conflicting values deny, unknown ones do nothing. */
function legacyFramePolicy(value: string | string[] | undefined): 'deny' | 'sameorigin' | null {
  const values = new Set([value ?? []].flat().join(',').split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean))
  if (values.size > 1) return ['deny', 'allowall', 'sameorigin'].some((entry) => values.has(entry)) ? 'deny' : null
  const [only] = values
  return only === 'deny' || only === 'sameorigin' ? only : null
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
