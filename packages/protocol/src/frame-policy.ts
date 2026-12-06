// No imports: the desktop app bundles this module and nothing else of the protocol package.

/**
 * Lets Sillage frame a dev-server preview whatever framing policy the app sends. Many apps refuse
 * frames out of the box (Django and Spring send `X-Frame-Options: DENY`, Rails, Phoenix and helmet
 * `SAMEORIGIN`, Sillage itself `frame-ancestors 'self'`), and the Preview tab is another origin
 * than the app, so the frame stayed blank while a new tab worked. Server's preview listener and
 * Desktop's window both apply it.
 *
 * Takes the response's `Content-Security-Policy` and `X-Frame-Options` (repeated headers joined
 * with commas) and returns the CSP to send instead, `undefined` for none; the caller drops
 * `X-Frame-Options`. The app's policy is kept and the openers added to it: frames the app nests in
 * its own pages still load (every ancestor is checked, the Preview tab included), and a foreign
 * page still cannot frame it. `X-Frame-Options` cannot name an origin, so it becomes the
 * equivalent `frame-ancestors`; browsers ignore it anyway beside one.
 */
export function cspFramableBy(csp: string | undefined, xFrameOptions: string | undefined, openers: readonly string[]): string | undefined {
  let framed = false
  // Commas separate the policies of a list, semicolons the directives of a policy.
  const rewritten = csp?.split(',').map((policy) => policy.split(';').map((directive) => {
    const [name, ...sources] = directive.trim().split(/\s+/)
    if (name?.toLowerCase() !== 'frame-ancestors') return directive
    framed = true
    // 'none' only means something alone: it gives way to the openers.
    const kept = sources.length === 1 && sources[0]!.toLowerCase() === "'none'" ? [] : sources
    return `${/^\s*/.exec(directive)![0]}${[name, ...kept, ...openers.filter((origin) => !kept.includes(origin))].join(' ')}`
  }).join(';')).join(',')
  const legacy = legacyFramePolicy(xFrameOptions)
  if (framed || !legacy) return rewritten
  const policy = ['frame-ancestors', ...(legacy === 'sameorigin' ? ["'self'"] : []), ...openers].join(' ')
  return rewritten ? `${rewritten}, ${policy}` : policy
}

/** The HTML standard's reading of `X-Frame-Options`: conflicting values deny, unknown ones do nothing. */
function legacyFramePolicy(value: string | undefined): 'deny' | 'sameorigin' | null {
  const values = new Set((value ?? '').split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean))
  if (values.size > 1) return ['deny', 'allowall', 'sameorigin'].some((entry) => values.has(entry)) ? 'deny' : null
  const [only] = values
  return only === 'deny' || only === 'sameorigin' ? only : null
}
