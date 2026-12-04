import type { FastifyRequest } from 'fastify'
import { USER_BROWSER_EXTENSION_ORIGINS, USER_BROWSER_EXTENSION_PATH } from '@sillage/protocol'

/**
 * The Sillage extension opening its WebSocket: the only request whose Origin is not the instance
 * itself that the origin guards let through. Its handshake proves the device secret, and a web
 * page cannot claim a `chrome-extension://` origin. Host and tailnet identity checks still apply.
 */
export function isExtensionHandshake(request: FastifyRequest): boolean {
  return request.method === 'GET'
    && USER_BROWSER_EXTENSION_ORIGINS.includes(request.headers.origin ?? '')
    && (request.url.split('?')[0] ?? '') === USER_BROWSER_EXTENSION_PATH
}
