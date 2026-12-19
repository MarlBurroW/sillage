import type { FastifyRequest } from 'fastify'
import { z } from 'zod'

/**
 * Reads a route's query string through a zod schema, the way routes read their bodies: a value
 * the schema refuses throws its ZodError, which the error handler answers with the same 400
 * `validation_failed` body, naming the parameter.
 *
 * Fastify hands over a string per parameter, and an array of them when the key is repeated
 * (`?q=a&q=b`). A cast to `{ q?: string }` let that array through to code calling `.trim()` on
 * it, which answered 500.
 */
export function parseQuery<T extends z.ZodTypeAny>(schema: T, request: FastifyRequest): z.output<T> {
  return schema.parse(request.query)
}

/**
 * An option that `?name=1` turns on. Any other value, a repeated key included, leaves it off
 * instead of refusing the request: routes have always read their flags with `=== '1'`, so
 * `?refresh=true` has always meant no refresh rather than a 400.
 */
export const queryFlag = z.unknown().transform((value) => value === '1')

/**
 * A text parameter the route falls back from when it is unusable (a cursor, a page size): a
 * repeated key reads as absent, so the route answers with its default rather than a 400.
 */
export const lenientQueryText = z.string().optional().catch(undefined)
