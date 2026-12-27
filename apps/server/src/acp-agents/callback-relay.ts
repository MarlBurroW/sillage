/**
 * The end of a sign-in opened from another device: the page sends the browser back to a port of the
 * loopback, which is not the server's. The person pastes the address it ended on, and Sillage asks for
 * it here, where the program that signs in is listening.
 */

/** How a browser names the machine it runs on. */
export const LOOPBACK: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** With its port: without one, it would be whatever the machine serves on 80. */
const isLoopback = (address: URL) => address.protocol === 'http:' && LOOPBACK.has(address.hostname) && address.port !== ''

/** Whether the browser sent to `authUrl` comes back to a port of the loopback, with a state to tell this return from another. */
export function returnsToLoopback(authUrl: string): boolean {
  const { searchParams } = new URL(authUrl)
  const back = searchParams.get('redirect_uri')
  return Boolean(searchParams.get('state')) && back !== null && URL.canParse(back) && isLoopback(new URL(back))
}

/**
 * `pasted`, when it is the return from `authUrl`: the exact origin, path and state, with an answer. Null
 * otherwise, so that a pasted address can never turn a route into a general HTTP proxy. Throws on what
 * is no address.
 */
export function callbackTarget(authUrl: string, pasted: string): URL | null {
  const auth = new URL(authUrl)
  const expected = new URL(auth.searchParams.get('redirect_uri') || '')
  const target = new URL(pasted)
  const state = auth.searchParams.get('state')
  const returned = isLoopback(expected) && target.origin === expected.origin && target.pathname === expected.pathname
    && !target.username && !target.password && !target.hash
    && Boolean(state) && target.searchParams.get('state') === state
    && (target.searchParams.has('code') || target.searchParams.has('error'))
  return returned ? target : null
}

/** Whether the program that waits there took it. What it answers is a page for a browser, left unread. */
export async function relayCallback(target: URL): Promise<boolean> {
  const response = await fetch(target, { redirect: 'manual', signal: AbortSignal.timeout(10_000) })
  await response.body?.cancel()
  return response.status < 400
}
