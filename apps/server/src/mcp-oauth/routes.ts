import { Readable } from 'node:stream'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import { eq } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { conversations, mcpServers } from '@sillage/db'
import { applySecrets, type McpServer } from '@sillage/protocol'
import { rowToMcpServer } from '../agents/mcp-registry.js'
import type { Config } from '../config.js'
import type { AppContext } from '../context.js'
import { errorBody } from '../http/errors.js'
import { loopbackAuthority } from '../http/loopback.js'
import { lenientQueryText, parseQuery } from '../http/query.js'
import type { SecretStore } from '../secrets/store.js'
import { MCP_OAUTH_CALLBACK_PATH, McpOAuthError, oauthSettings, type McpOAuthService } from './service.js'

/** Authenticated by the conversation's relay token, not a session: the caller is a CLI. */
export const MCP_PROXY_PREFIX = '/api/mcp/proxy/'

/** Request headers of the streamable HTTP transport that the upstream server must see. */
const FORWARDED_REQUEST_HEADERS = ['accept', 'content-type', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id']
/**
 * Response headers Node or the relay already decide. `www-authenticate` is dropped: it points at
 * the upstream authorization server, and a CLI following it would start a sign-in it cannot end.
 */
const DROPPED_RESPONSE_HEADERS = new Set(['content-length', 'content-encoding', 'transfer-encoding', 'connection', 'keep-alive', 'www-authenticate'])
/** MCP messages are JSON-RPC; tool results with images stay well under this. */
const MAX_BODY_BYTES = 32 * 1024 * 1024

/**
 * The entry a conversation's CLI receives for an OAuth server: the relay, with the token that
 * names this conversation. Deterministic, so runners comparing resolved servers do not restart.
 */
export function relayedServer(config: Config, oauth: McpOAuthService, server: McpServer, conversationId: string): McpServer {
  return {
    ...server,
    transport: {
      type: 'http',
      url: `http://${loopbackAuthority(config)}${MCP_PROXY_PREFIX}${conversationId}/${server.id}`,
      headers: { Authorization: `Bearer ${oauth.proxyToken(conversationId, server.id)}` },
    },
  }
}

/**
 * The provider's redirect, never refused: the browser that lands here gets a page saying what went
 * wrong, not a JSON body. A repeated `state` or `code` reads as absent, which ends the sign-in; a
 * repeated `error` still cancels it, its values shown together.
 */
const providerText = z.union([z.string(), z.array(z.string()).transform((values) => values.join(', '))]).optional().catch(undefined)
const callbackQuerySchema = z.object({
  state: lenientQueryText,
  code: lenientQueryText,
  error: providerText,
  error_description: providerText,
})

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)
}

/**
 * The page the provider sends the browser back to. Plain server-rendered text: on Desktop it may
 * open in the system browser, outside the app and its translations, hence the language read
 * from the browser.
 */
function callbackPage(reply: FastifyReply, request: FastifyRequest, ok: boolean, name: string, detail?: string) {
  const french = /^fr\b/i.test(request.headers['accept-language'] ?? '')
  const title = ok
    ? (french ? `Connecté à ${name}` : `Signed in to ${name}`)
    : (french ? `Connexion à ${name} impossible` : `Could not sign in to ${name}`)
  const body = ok
    ? (french ? 'Tu peux fermer cet onglet et revenir à Sillage.' : 'You can close this tab and return to Sillage.')
    : (detail ?? '')
  const html = `<!doctype html><html lang="${french ? 'fr' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>`
    + '<style>body{font:16px/1.5 system-ui,sans-serif;background:#141218;color:#e8e4ee;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:28rem;padding:2rem}h1{font-size:1.25rem;margin:0 0 .5rem}p{color:#a9a3b4;margin:0}</style></head>'
    + `<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(body)}</p></main></body></html>`
  return reply.status(ok ? 200 : 400).type('text/html; charset=utf-8').header('cache-control', 'no-store').send(html)
}

export async function registerMcpOAuthRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  oauth: McpOAuthService,
  secrets: SecretStore,
  serverChanged: (serverId: string) => void,
): Promise<void> {
  const serverById = (id: string): McpServer | null => {
    const row = ctx.db.select().from(mcpServers).where(eq(mcpServers.id, id)).get()
    return row ? rowToMcpServer(row) : null
  }

  /**
   * Public: the state, single-use and short-lived, identifies who started the flow. On Desktop the
   * provider may hand the browser back to the system browser, which has no Sillage session.
   */
  app.get(MCP_OAUTH_CALLBACK_PATH, async (request, reply) => {
    const query = parseQuery(callbackQuerySchema, request)
    const pending = query.state ? oauth.pendingFor(query.state) : null
    const server = pending ? serverById(pending.serverId) : null
    if (!pending || !server || !query.state) return callbackPage(reply, request, false, 'MCP', 'This sign-in is no longer pending. Start it again from Sillage.')
    if (query.error || !query.code) {
      oauth.cancel(query.state)
      return callbackPage(reply, request, false, server.name, query.error_description ?? query.error ?? 'The provider returned no authorization code.')
    }
    try {
      await oauth.complete(query.state, query.code, server)
    } catch (err) {
      request.log.warn({ err, server: server.name }, 'MCP OAuth exchange failed')
      return callbackPage(reply, request, false, server.name, err instanceof McpOAuthError ? err.message : `The provider refused the sign-in: ${err instanceof Error ? err.message : String(err)}`)
    }
    // Open sessions using the server had it excluded: now they can receive it.
    serverChanged(server.id)
    return callbackPage(reply, request, true, server.name)
  })

  // Raw bodies and no compression: the relay forwards bytes and must stream SSE responses as they come.
  // Its own refusals use the standard error body. Their reader is the CLI's MCP client, which
  // goes by the status and shows the body as text, so each message is complete without params.
  await app.register(async (scope) => {
    scope.removeAllContentTypeParsers()
    scope.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: MAX_BODY_BYTES }, (_request, body, done) => done(null, body))

    scope.route({
      method: ['GET', 'POST', 'DELETE'],
      url: `${MCP_PROXY_PREFIX}:conversationId/:serverId`,
      compress: false,
      handler: async (request, reply) => {
        const { conversationId, serverId } = request.params as { conversationId: string; serverId: string }
        const given = /^Bearer\s+(.+)$/i.exec(request.headers.authorization ?? '')?.[1] ?? ''
        if (!oauth.verifyProxyToken(conversationId, serverId, given)) {
          return reply.status(401).send(errorBody('invalid_relay_token', 'Invalid relay token.'))
        }
        const conversation = ctx.db.select({ userId: conversations.userId, projectId: conversations.projectId }).from(conversations).where(eq(conversations.id, conversationId)).get()
        const server = serverById(serverId)
        // The same scope check as resolution: a stale token must not reach another project's server.
        if (!conversation || !server || !server.enabled || (server.projectId !== null && server.projectId !== conversation.projectId)
          || server.transport.type !== 'http' || !oauthSettings(server)) {
          return reply.status(404).send(errorBody('mcp_server_not_found', 'Unknown MCP server.'))
        }
        const transport = server.transport

        const headers: Record<string, string> = {}
        for (const [key, value] of Object.entries(transport.headers)) {
          const applied = applySecrets(value, (name) => secrets.resolve(name))
          if (applied.missing.length > 0) {
            const missing = applied.missing.join(', ')
            return reply.status(502).send(errorBody('missing_secret', `Missing secrets for ${server.name}: ${missing}.`, { missing }))
          }
          headers[key] = applied.text
        }
        for (const name of FORWARDED_REQUEST_HEADERS) {
          const value = request.headers[name]
          if (typeof value === 'string') headers[name] = value
        }

        const controller = new AbortController()
        // `close` on the response, not the request: the request closes once its body is read.
        reply.raw.on('close', () => { if (!reply.raw.writableFinished) controller.abort() })
        const body = request.method === 'POST' && Buffer.isBuffer(request.body) ? request.body : undefined
        const send = (token: string) => fetch(transport.url, {
          method: request.method,
          headers: { ...headers, Authorization: `Bearer ${token}` },
          body,
          signal: controller.signal,
          redirect: 'manual',
        })

        let upstream: Response
        try {
          // Inside the try: a refresh against an unreachable authorization server fails like the call.
          let token = await oauth.accessToken(server, conversation.userId)
          if (!token) return reply.status(401).send(errorBody('mcp_oauth_sign_in_required', `Sign in to ${server.name} from Sillage's MCP servers.`))
          upstream = await send(token)
          if (upstream.status === 401) {
            // Revoked or expired early: one refresh, then the answer stands.
            const renewed = await oauth.accessToken(server, conversation.userId, true)
            if (renewed && renewed !== token) {
              await upstream.body?.cancel()
              token = renewed
              upstream = await send(token)
            }
          }
        } catch (err) {
          if (controller.signal.aborted) return reply
          request.log.warn({ err, server: server.name }, 'MCP relay request failed')
          return reply.status(502).send(errorBody('mcp_upstream_unreachable', err instanceof Error ? err.message : String(err)))
        }

        reply.status(upstream.status)
        upstream.headers.forEach((value, key) => {
          if (!DROPPED_RESPONSE_HEADERS.has(key)) reply.header(key, value)
        })
        if (!upstream.body) return reply.send()
        return reply.send(Readable.fromWeb(upstream.body as WebReadableStream))
      },
    })
  })
}
