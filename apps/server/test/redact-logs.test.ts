import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import cookie from '@fastify/cookie'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { openDatabase, runMigrations, users } from '@sillage/db'
import { createClaudeAccountBodySchema, createMcpServerBodySchema, putGitCredentialBodySchema } from '@sillage/protocol'
import type { Config } from '../src/config.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { REDACTED, redactIssues, redactSensitive, redactUrl, serializeRequest } from '../src/http/redact.js'
import { registerAuthRoutes } from '../src/http/routes/auth.js'
import { registerSecretRoutes } from '../src/http/routes/secrets.js'
import { SecretStore } from '../src/secrets/store.js'

/** The real error handler and logger configuration, with every log line captured. */
async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-redact-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  const config = {
    paths: { data: dir },
    server: { publicUrl: '' },
    retention: { autoArchiveDays: 0, autoArchiveSchedule: '0 4 * * *' },
    limits: { maxConcurrentSessions: 4 },
  } as unknown as Config
  const ctx = { db, config }

  const lines: string[] = []
  const stream = new Writable({ write(chunk, _encoding, done) { lines.push(String(chunk)); done() } })
  const app = Fastify({ logger: { level: 'info', stream, serializers: { req: serializeRequest } } })
  await app.register(cookie)
  app.addHook('preHandler', async (request) => {
    const id = request.headers['x-user']
    if (typeof id === 'string') request.user = db.select().from(users).where(eq(users.id, id)).get()
  })
  registerErrorHandler(app)
  registerAuthRoutes(app, ctx)
  registerSecretRoutes(app, ctx as never, new SecretStore(db, randomBytes(32)))
  // Forms that take a credential, parsed with their real schemas.
  app.post('/probe/git', async (request) => putGitCredentialBodySchema.parse(request.body))
  app.post('/probe/claude', async (request) => createClaudeAccountBodySchema.parse(request.body))
  app.post('/probe/mcp', async (request) => createMcpServerBodySchema.parse(request.body))
  app.get('/probe/cdp', async () => ({}))
  t.after(() => app.close())
  return { app, log: () => lines.join('') }
}

test('a refused request logs the route and failing field, never the secret values', async (t) => {
  const { app, log } = await harness(t)

  // First account refused: password too short (the card's reproduction).
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'admin', displayName: 'Admin', password: 'zq7' } })
  assert.equal(setup.statusCode, 400)

  const admin = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'admin', displayName: 'Admin', password: 'correct horse battery' } })
  assert.equal(admin.statusCode, 201, admin.body)
  const adminId = admin.json<{ id: string }>().id

  // Malformed secret: the name fails, the value must not be written.
  const secret = await app.inject({ method: 'PUT', url: '/api/secrets', headers: { 'x-user': adminId }, payload: { name: 'bad name!', value: 'vault-value-4815' } })
  assert.equal(secret.statusCode, 400)
  // Invalid Claude secret: the field itself fails, its value is the API key.
  const claude = await app.inject({ method: 'POST', url: '/probe/claude', payload: { label: '', token: 'sk-ant-api03-WRONGLYPASTED' } })
  assert.equal(claude.statusCode, 400)
  const git = await app.inject({ method: 'POST', url: '/probe/git', payload: { host: 'not a host', token: 'ghp_gitToken162342' } })
  assert.equal(git.statusCode, 400)
  const mcp = await app.inject({
    method: 'POST',
    url: '/probe/mcp',
    payload: { name: '', transport: { type: 'stdio', command: 'npx', args: ['--api-key', 'sk-live-ABCDEFGHIJKLMNOP'], env: { OPENAI_API_KEY: 'env-secret-998877' } } },
  })
  assert.equal(mcp.statusCode, 400)
  // Tokens in the query string are logged with every request, refused or not.
  await app.inject({ method: 'GET', url: '/probe/cdp?token=cdp-token-5566&view=1' })

  const written = log()
  for (const value of ['zq7', 'vault-value-4815', 'sk-ant-api03-WRONGLYPASTED', 'ghp_gitToken162342', 'sk-live-ABCDEFGHIJKLMNOP', 'env-secret-998877', 'cdp-token-5566']) {
    assert.ok(!written.includes(value), `${value} must not reach the log`)
  }

  // Still useful: route, field names and reasons, harmless values.
  const rejected = written.split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>).filter((entry) => entry.msg === 'requête rejetée par la validation')
  assert.equal(rejected.length, 5)
  const first = rejected[0] as { reqId: string; issues: { path: string[] }[]; body: Record<string, unknown> }
  assert.deepEqual(first.issues.map((issue) => issue.path.join('.')), ['password'])
  assert.deepEqual(first.body, { username: 'admin', displayName: 'Admin', password: REDACTED })
  assert.ok(written.includes('"url":"/api/auth/setup"'))
  assert.ok(written.includes('"name":"bad name!"'))
  assert.ok(written.includes('/probe/cdp?token=%5Bredacted%5D&view=1'))
})

test('redaction keeps the shape and cuts what only weighs', () => {
  assert.deepEqual(redactSensitive({ currentPassword: 'a', newPassword: 'b', apiKey: 'c', headers: { Authorization: 'x' }, keys: { auth: 'y' }, empty: '', n: 3 }), {
    currentPassword: REDACTED, newPassword: REDACTED, apiKey: REDACTED, headers: REDACTED, keys: REDACTED, empty: '', n: 3,
  })
  const long = redactSensitive({ excluded: Array.from({ length: 50 }, (_, i) => `k${i}`), title: 'x'.repeat(500) }) as { excluded: string[]; title: string }
  assert.equal(long.excluded.length, 21)
  assert.equal(long.excluded.at(-1), '… [+30 items]')
  assert.ok(long.title.endsWith('… [+300 chars]'))
  assert.equal(redactUrl('/api/mcp-oauth/callback?state=s1&code=abc'), '/api/mcp-oauth/callback?state=s1&code=%5Bredacted%5D')
  assert.equal(redactUrl('/api/search?q=hello'), '/api/search?q=hello')
  // An enum message quotes the rejected value; a sensitive path hides it.
  const issues = redactIssues([{ code: 'invalid_enum_value', path: ['token'], message: "Invalid enum value. Expected 'a', received 'leak'", received: 'leak', options: ['a'] }])
  assert.deepEqual(issues, [{ path: ['token'], code: 'invalid_enum_value', message: REDACTED }])
})
