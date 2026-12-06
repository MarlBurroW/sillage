import type { FastifyInstance } from 'fastify'

/** Clickjacking guard for documents that bring no policy of their own. */
export const DEFAULT_FRAME_POLICY = "frame-ancestors 'self'"

/**
 * Headers every response of Sillage's own listener carries, unless its route chose stricter ones.
 *
 * - `nosniff`: a file served as text never runs as a script or stylesheet.
 * - `Referrer-Policy: same-origin`: links to GitHub, a dev-server preview or a provider never
 *   learn the instance's address and paths. The YouTube radio, whose player refuses to start
 *   without a referrer, asks for one on its own frame.
 * - `frame-ancestors 'self'`: a foreign page cannot frame Sillage and lure a click onto "Allow"
 *   or "Run". Sillage still frames its own raw files, exports and benchmark productions.
 *   `X-Frame-Options` repeats it for browsers without CSP level 2; it is sent only beside our own
 *   frame policy, since it would otherwise override a route's (a production nested in a sandboxed
 *   frame has an opaque ancestor that SAMEORIGIN refuses).
 *
 * A route that set its own `Content-Security-Policy` (exports, shares, file views, sandboxed
 * media) keeps it whole: those already decide who may frame them. No script policy for the app:
 * the inline boot script of `index.html` would need a hash kept in step with every edit.
 *
 * Dev-server previews never pass here: their listener (`previews/service.ts`) is a separate
 * server that relays the user's app with its own headers, only adding Sillage to the origins its
 * frame policy accepts (`previews/frame-policy.ts`), so Sillage can frame it from another origin.
 * HSTS belongs to the HTTPS proxy in front, which knows whether TLS is in use.
 */
export function registerSecurityHeaders(app: FastifyInstance): void {
  app.addHook('onSend', async (_request, reply, payload) => {
    if (!reply.hasHeader('x-content-type-options')) reply.header('x-content-type-options', 'nosniff')
    if (!reply.hasHeader('referrer-policy')) reply.header('referrer-policy', 'same-origin')
    if (!reply.hasHeader('content-security-policy')) {
      reply.header('content-security-policy', DEFAULT_FRAME_POLICY)
      reply.header('x-frame-options', 'SAMEORIGIN')
    }
    return payload
  })
}
