import type { FastifyRequest } from 'fastify'

export const EXTENSION_REDEEM_PATH = '/api/browser-extension/redeem'
export const EXTENSION_CONNECT_PATH = '/api/browser-extension/connect'

export const DEVICE_REDEEM_PATH = '/api/browser-extension/devices/redeem'
export const DEVICE_CONNECT_PATH = '/api/browser-extension/devices/connect'

/** These routes authenticate a one-use code or device token, never ambient cookies. */
export function isExtensionTransport(request: Pick<FastifyRequest, 'url' | 'method' | 'headers'>): boolean {
  const path = request.url.split('?')[0]
  return ((path === EXTENSION_REDEEM_PATH || path === DEVICE_REDEEM_PATH) && (request.method === 'POST' || request.method === 'OPTIONS')) ||
    ((path === EXTENSION_CONNECT_PATH || path === DEVICE_CONNECT_PATH) && request.method === 'GET' && request.headers.upgrade?.toLowerCase() === 'websocket')
}

/** Host/rebinding checks still run; only the token-based transport accepts extension origins. */
export function isExtensionOriginRequest(request: Pick<FastifyRequest, 'url' | 'method' | 'headers'>): boolean {
  return isExtensionTransport(request) && /^chrome-extension:\/\/[a-p]{32}$/.test(request.headers.origin ?? '')
}
