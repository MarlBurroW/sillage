import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { OAuthMetadataSchema, OAuthProtectedResourceMetadataSchema } from '@modelcontextprotocol/sdk/shared/auth.js'
import { MCP_CONSENT_PATH, MCP_HTTP_PATH, mcpDecisionSchema, mcpPublicOrigin, type McpConsentDto } from '@sillage/protocol'
import { SESSION_COOKIE, sessionTokenHash } from '../auth/sessions.js'
import type { AppContext } from '../context.js'
import { forbidden, notFound } from '../http/errors.js'
import { requireUser } from '../http/require-user.js'
import { INSTANCE_PROFILE } from '../instance/profile.js'
import { publicUrlOf } from '../settings/app-settings.js'
import { Authorizations, callback } from './authorization.js'
import { AUTH_METHODS, GRANTS, authenticateClient, findClient, matchesRedirect, registerClient } from './clients.js'
import { MCP_SCOPE, revokeGrant, rotateGrant } from './grants.js'

const METADATA = '/.well-known/oauth-protected-resource'
const FORM = 'application/x-www-form-urlencoded'

/** Never derive the issuer or the address for the browser handoff from forwarded headers. */
export function mcpIssuer(ctx: AppContext) {
  if (INSTANCE_PROFILE !== 'server') return null
  const configured = publicUrlOf(ctx.db, ctx.config)
  return URL.canParse(configured) ? mcpPublicOrigin(new URL(configured)) : null
}

export function challengeMcp(ctx: AppContext, request: FastifyRequest, reply: FastifyReply) {
  const issuer = mcpIssuer(ctx)
  if (!issuer) return
  const error = request.headers.authorization ? ', error="invalid_token"' : ''
  reply.header('WWW-Authenticate', `Bearer resource_metadata="${issuer}${METADATA}${MCP_HTTP_PATH}", scope="${MCP_SCOPE}"${error}`)
}

function fail(reply: FastifyReply, error: string, status = 400) {
  return reply.code(status).send({ error })
}

function params(request: FastifyRequest) {
  const values = request.method === 'GET' ? new URLSearchParams(request.url.split('?').slice(1).join('?')) : request.body
  if (!(values instanceof URLSearchParams) || new Set(values.keys()).size !== values.size) return null
  return values
}

/** Public wire endpoints are outside /api. Only the two consent actions use the account cookie. */
export async function registerMcpProvider(app: FastifyInstance, ctx: AppContext) {
  const { db } = ctx
  const pending = new Authorizations(db)

  await app.register(async (router) => {
    router.addContentTypeParser(FORM, { parseAs: 'string' }, (_request, body, done) => done(null, new URLSearchParams(String(body))))
    const attempts = new Map<string, number>()
    let reset = 0
    router.addHook('onRequest', async (request, reply) => {
      reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
      if (!mcpIssuer(ctx)) throw notFound('oauth_unavailable', 'Configure a public HTTPS URL to enable MCP OAuth.')
      if (request.url.length > 8192) return fail(reply, 'invalid_request')
      if (Date.now() >= reset) {
        reset = Date.now() + 60_000
        attempts.clear()
      }
      const path = request.routeOptions.url
      const key = `${path}:${request.ip}`
      const count = (attempts.get(key) ?? 0) + 1
      if (attempts.size >= 10000 || count > (path === '/oauth/register' ? 20 : 120)) {
        reply.header('Retry-After', Math.ceil((reset - Date.now()) / 1000))
        return fail(reply, 'temporarily_unavailable', 429)
      }
      attempts.set(key, count)
    })

    for (const path of [METADATA, METADATA + MCP_HTTP_PATH]) router.get(path, async () => {
      const issuer = mcpIssuer(ctx)!
      return OAuthProtectedResourceMetadataSchema.parse({
        resource: issuer + MCP_HTTP_PATH, authorization_servers: [issuer],
        scopes_supported: [MCP_SCOPE], bearer_methods_supported: ['header'], resource_name: 'Sillage',
      })
    })
    router.get('/.well-known/oauth-authorization-server', async () => {
      const issuer = mcpIssuer(ctx)!
      return OAuthMetadataSchema.parse({
        issuer, authorization_endpoint: issuer + '/oauth/authorize', token_endpoint: issuer + '/oauth/token',
        registration_endpoint: issuer + '/oauth/register', revocation_endpoint: issuer + '/oauth/revoke',
        response_types_supported: ['code'], grant_types_supported: GRANTS,
        code_challenge_methods_supported: ['S256'], scopes_supported: [MCP_SCOPE],
        token_endpoint_auth_methods_supported: AUTH_METHODS, revocation_endpoint_auth_methods_supported: AUTH_METHODS,
        authorization_response_iss_parameter_supported: true,
      })
    })
    router.post('/oauth/register', { bodyLimit: 16384 }, async (request, reply) => {
      const response = registerClient(db, mcpIssuer(ctx)!, request.body)
      if (response.error) return fail(reply, response.error, response.error === 'temporarily_unavailable' ? 503 : 400)
      return reply.code(201).send(response)
    })
    router.route({
      method: ['GET', 'POST'], url: '/oauth/authorize', bodyLimit: 8192,
      handler: async (request, reply) => {
        const issuer = mcpIssuer(ctx)!
        const form = params(request)
        if (!form) return fail(reply, 'invalid_request')
        const client = findClient(db, issuer, form.get('client_id') ?? '')
        const redirect = form.get('redirect_uri')
        if (!client || !redirect || !matchesRedirect(client, redirect)) return fail(reply, 'invalid_request')
        const auth = { client, redirect, state: form.get('state'), challenge: form.get('code_challenge') ?? '' }
        const reject = (error: string) => reply.redirect(callback(auth, { error }), 303)
        if (form.get('response_type') !== 'code') return reject('unsupported_response_type')
        if (form.get('resource') !== issuer + MCP_HTTP_PATH) return reject('invalid_target')
        if (form.get('scope') && form.get('scope') !== MCP_SCOPE) return reject('invalid_scope')
        if (form.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(auth.challenge)) return reject('invalid_request')
        const handle = pending.begin(auth)
        if (!handle) return reject('temporarily_unavailable')
        return reply.redirect(`${issuer}${MCP_CONSENT_PATH}#${handle}`, 303)
      },
    })

    for (const route of ['token', 'revoke']) router.post(`/oauth/${route}`, { bodyLimit: 8192 }, async (request, reply) => {
      const issuer = mcpIssuer(ctx)!
      const form = params(request)
      if (!form) return fail(reply, 'invalid_request')
      const client = authenticateClient(db, issuer, request.headers.authorization, form)
      if (!client) {
        if (request.headers.authorization) reply.header('WWW-Authenticate', 'Basic realm="Sillage"')
        return fail(reply, 'invalid_client', request.headers.authorization ? 401 : 400)
      }
      if (route === 'revoke') {
        const token = form.get('token')
        if (!token) return fail(reply, 'invalid_request')
        revokeGrant(db, client, token)
        return reply.code(200).send()
      }
      const grant = form.get('grant_type')
      if (!grant || !GRANTS.includes(grant)) return fail(reply, 'unsupported_grant_type')
      if ((grant === 'authorization_code' || form.has('resource')) && form.get('resource') !== issuer + MCP_HTTP_PATH) return fail(reply, 'invalid_target')
      if (form.get('scope') && form.get('scope') !== MCP_SCOPE) return fail(reply, 'invalid_scope')
      const tokens = grant === 'authorization_code'
        ? await pending.exchange(client, form)
        : rotateGrant(db, client, form.get('refresh_token') ?? '')
      return tokens ?? fail(reply, 'invalid_grant')
    })

    for (const action of ['review', 'decide']) router.post(`/api/mcp-access/${action}`, { bodyLimit: 32768 }, async (request, reply) => {
      const user = requireUser(request)
      const session = request.cookies[SESSION_COOKIE]
      const issuer = mcpIssuer(ctx)!
      if (!session || request.apiToken || request.headers.origin !== issuer) throw forbidden('forbidden_origin', 'Sign in on this instance.')
      const { handle, decision } = (request.body ?? {}) as { handle?: unknown; decision?: unknown }
      if (typeof handle !== 'string') return fail(reply, 'invalid_request')
      const auth = pending.review(handle, issuer, sessionTokenHash(session), action === 'decide')
      if (action === 'review') {
        // A DCR name is self-asserted. Show the real recipient, including any non-standard port.
        return { origin: new URL(auth.redirect).origin, refresh: auth.client.refresh, account: user.username } satisfies McpConsentDto
      }
      const parsed = mcpDecisionSchema.safeParse(decision)
      if (!parsed.success) return fail(reply, 'invalid_request')
      return { redirect: pending.decide(handle, auth, user.id, parsed.data) }
    })
  })
}
