import type { FastifyError, FastifyInstance } from 'fastify'
import { ZodError } from 'zod'
import { DomainError } from '../errors.js'
import { redactIssues, redactSensitive } from './redact.js'

// Routes still import these from here; services import `../errors.js` directly.
export { badRequest, conflict, DomainError, forbidden, notFound, unauthorized, type ErrorParams } from '../errors.js'

/**
 * All errors use { error: { code, message } } so the UI needs only one display path.
 */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err: Error, request, reply) => {
    if (err instanceof DomainError) {
      // Without a status, the thrower refused something the caller can correct.
      const status = err.status ?? 400
      // A 5xx describes a failure rather than a client mistake: without this line,
      // failed agent probes left no server trace. The message contains the CLI's
      // explanation (missing binary, unauthenticated, too slow); 502 alone says nothing.
      // Keep 4xx responses silent: they are expected and frequent.
      if (status >= 500) {
        request.log.error({ err, code: err.code, params: err.params }, err.message)
      }
      return reply.status(status).send({
        error: {
          code: err.code,
          message: err.message,
          ...(err.params ? { params: err.params } : {}),
        },
      })
    }

    if (err instanceof ZodError) {
      const detail = err.issues
        .map((i) => `${i.path.join('.') || 'corps'}: ${i.message}`)
        .join(', ')

      // The client response identifies the offending field, never the received value.
      // Without the rejected body in server logs, validation failures cannot be
      // diagnosed: the client's actual input would be unknown. Passwords, tokens and
      // secret values are masked by field name, whatever the route (see redact.ts).
      request.log.warn(
        { issues: redactIssues(err.issues), body: redactSensitive(request.body), query: redactSensitive(request.query) },
        'requête rejetée par la validation',
      )

      // Also pass `detail` as a parameter: the `validation_failed` translation
      // interpolates it; otherwise users see 'Invalid request: {detail}'.
      return reply
        .status(400)
        .send({ error: { code: 'validation_failed', message: detail, params: { detail } } })
    }

    // Fastify's own errors (unsupported media type, body too large…) carry their status.
    const { statusCode, code } = err as FastifyError
    if (statusCode && statusCode < 500) {
      return reply
        .status(statusCode)
        .send({ error: { code: code ?? 'bad_request', message: err.message } })
    }

    request.log.error({ err }, 'unhandled error')
    return reply
      .status(500)
      .send({ error: { code: 'internal_error', message: 'Erreur interne du serveur.' } })
  })
}
