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
import { effectiveSettings, readEnv, type Config } from '../src/config.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { REDACTED, redactIssues, redactSensitive, redactUrl } from '../src/http/redact.js'
import { registerAuthRoutes } from '../src/http/routes/auth.js'
import { registerSecretRoutes } from '../src/http/routes/secrets.js'
import { createRootLogger } from '../src/logging/logger.js'
import { SecretStore } from '../src/secrets/store.js'

/** The daemon's root logger, as `main.ts` builds it, writing into an array. */
function capturedRoot() {
  const lines: string[] = []
  const stream = new Writable({ write(chunk, _encoding, done) { lines.push(String(chunk)); done() } })
  const logger = createRootLogger({ level: 'info', pretty: false, destination: stream })
  return { logger, written: () => lines.join(''), entries: () => lines.join('').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>) }
}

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

  // The redaction lives in the root logger's serializers; Fastify gets a child of it, as in `buildApp`.
  const root = capturedRoot()
  const app = Fastify({ loggerInstance: root.logger.child({ subsystem: 'http' }) })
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
  return { app, root, log: root.written }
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
  const rejected = written.split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>).filter((entry) => entry.msg === 'request rejected by validation')
  assert.equal(rejected.length, 5)
  const first = rejected[0] as { reqId: string; issues: { path: string[] }[]; body: Record<string, unknown> }
  assert.deepEqual(first.issues.map((issue) => issue.path.join('.')), ['password'])
  assert.deepEqual(first.body, { username: 'admin', displayName: 'Admin', password: REDACTED })
  assert.ok(written.includes('"url":"/api/auth/setup"'))
  assert.ok(written.includes('"name":"bad name!"'))
  assert.ok(written.includes('/probe/cdp?token=%5Bredacted%5D&view=1'))
  // Every line names the part of the daemon that wrote it.
  assert.ok(written.split('\n').filter(Boolean).every((line) => (JSON.parse(line) as { subsystem?: string }).subsystem === 'http'))
})

test('a request or a reply logged by another subsystem goes through the same serializers', async (t) => {
  const { app, root } = await harness(t)
  const elsewhere = root.logger.child({ subsystem: 'webhooks' })
  app.get('/probe/elsewhere', async (request, reply) => {
    void reply.header('set-cookie', 'sillage_session=cookie-secret-7788')
    elsewhere.warn({ req: request, res: reply, err: new Error('upstream refused') }, 'delivery failed')
    return {}
  })
  await app.inject({
    method: 'GET',
    url: '/probe/elsewhere?token=query-secret-3344',
    headers: { authorization: 'Bearer header-secret-1122', cookie: 'sillage_session=cookie-secret-5566' },
  })
  const written = root.written()
  for (const value of ['query-secret-3344', 'header-secret-1122', 'cookie-secret-5566', 'cookie-secret-7788']) {
    assert.ok(!written.includes(value), `${value} must not reach the log`)
  }
  const line = root.entries().find((entry) => entry.msg === 'delivery failed') as { subsystem: string; req: { url: string; headers?: unknown }; res: Record<string, unknown>; err: { message: string; stack: string } }
  assert.equal(line.subsystem, 'webhooks')
  assert.equal(line.req.url, '/probe/elsewhere?token=%5Bredacted%5D')
  assert.equal(line.req.headers, undefined)
  // A reply gives its status only: its headers carry the session cookie.
  assert.deepEqual(Object.keys(line.res), ['statusCode'])
  assert.equal(line.err.message, 'upstream refused')
  assert.ok(line.err.stack)
})

test('the settings logged at startup mask credentials and say which values were not taken', () => {
  const { env, issues } = readEnv({
    SILLAGE_LOG_LEVEL: 'WARN',
    SILLAGE_PROFILE: 'laptop',
    SILLAGE_HANDSHAKE_FD: '1',
    SILLAGE_HEAP_MB: '1.5',
    SILLAGE_UPDATE_CHANNEL: 'nightly',
    SILLAGE_GITHUB_API_URL: 'https://user:ghp_abcdefghijklmnopqrstuvwxyz0123@ghe.example.test/api/v3/',
  })
  // A level in capitals is the same level; the others fall back to what an unset variable gives.
  assert.equal(env.logLevel, 'warn')
  assert.equal(env.profile, 'server')
  assert.equal(env.handshakeFd, null)
  assert.equal(env.heapMb, null)
  assert.equal(env.updateChannel, null)
  // Kept, as before: GitHub Enterprise sits behind such an address, credentials and all.
  assert.equal(env.githubApiUrl, 'https://user:ghp_abcdefghijklmnopqrstuvwxyz0123@ghe.example.test/api/v3')
  assert.deepEqual(issues.map((issue) => [issue.variable, issue.fatal ?? false]), [
    ['SILLAGE_PROFILE', false], ['SILLAGE_HANDSHAKE_FD', false], ['SILLAGE_HEAP_MB', false], ['SILLAGE_UPDATE_CHANNEL', false],
  ])

  const config = { server: { host: '0.0.0.0', port: 7317 }, previews: { port: 0 }, paths: { config: '/c.toml', data: '/d', webRoot: '/w' }, env } as unknown as Config
  const { logger, written } = capturedRoot()
  logger.child({ subsystem: 'daemon' }).info(effectiveSettings(config), 'starting')
  assert.ok(!written().includes('ghp_abcdefghijklmnopqrstuvwxyz0123'), 'the token in the address never reaches the log')
  assert.ok(!written().includes('user:'))
  const line = JSON.parse(written()) as { githubApiUrl: string; logLevel: string; previewPort: number; subsystem: string }
  assert.equal(line.githubApiUrl, 'https://[redacted]@ghe.example.test/api/v3')
  assert.equal(line.subsystem, 'daemon')
  assert.equal(line.logLevel, 'warn')
  // The port the preview listener takes, not the setting's 0.
  assert.equal(line.previewPort, 7318)

  // An unknown level crashed pino before; it still stops the daemon, now with the variable named.
  const refused = readEnv({ SILLAGE_LOG_LEVEL: 'verbose' }).issues
  assert.deepEqual(refused.map((issue) => [issue.variable, issue.fatal]), [['SILLAGE_LOG_LEVEL', true]])
  // Empty is unset, everywhere.
  const empty = readEnv({ SILLAGE_LOG_LEVEL: '', SILLAGE_PROFILE: '', SILLAGE_HANDSHAKE_FD: '', SILLAGE_GITHUB_API_URL: '' })
  assert.deepEqual(empty.issues, [])
  assert.equal(empty.env.logLevel, 'info')
  assert.equal(empty.env.githubApiUrl, 'https://api.github.com')
  assert.equal(readEnv({ SILLAGE_HANDSHAKE_FD: '3', SILLAGE_HEAP_MB: '2048' }).env.handshakeFd, 3)
  assert.equal(readEnv({ SILLAGE_HEAP_MB: '2048' }).env.heapMb, 2048)
})

test('redaction keeps the shape and cuts what only weighs', () => {
  assert.deepEqual(redactSensitive({ currentPassword: 'a', newPassword: 'b', apiKey: 'c', headers: { Authorization: 'x' }, keys: { auth: 'y' }, empty: '', n: 3 }), {
    currentPassword: REDACTED, newPassword: REDACTED, apiKey: REDACTED, headers: REDACTED, keys: REDACTED, empty: '', n: 3,
  })
  const long = redactSensitive({ excluded: Array.from({ length: 50 }, (_, i) => `k${i}`), title: 'x'.repeat(500) }) as { excluded: string[]; title: string }
  assert.equal(long.excluded.length, 21)
  assert.equal(long.excluded.at(-1), '… [+30 items]')
  assert.ok(long.title.endsWith('… [+300 chars]'))
  assert.equal(redactUrl('/api/mcp-oauth/callback?state=s1&code=abc'), '/api/mcp-oauth/callback?state=%5Bredacted%5D&code=%5Bredacted%5D')
  assert.deepEqual(redactSensitive({ code_verifier: 'proof', handle: 'consent' }), { code_verifier: REDACTED, handle: REDACTED })
  for (const prefix of ['sillage_mcp_', 'sillage_refresh_', 'sillage_pat_']) assert.equal(redactSensitive(prefix + 'x'.repeat(43)), REDACTED)
  assert.equal(redactUrl('/api/search?q=hello'), '/api/search?q=hello')
  // What someone types to sign in, and the address their browser ended on.
  assert.deepEqual(redactSensitive({ data: 'word\r', url: 'http://127.0.0.1:4567/callback?state=s1&code=abc', columns: 80 }), {
    data: REDACTED, url: 'http://127.0.0.1:4567/callback?state=%5Bredacted%5D&code=%5Bredacted%5D', columns: 80,
  })
  // Anybody can send two megabytes of them, and nothing else runs meanwhile.
  const parameters = Array.from({ length: 100_000 }, (_, index) => `token${index}=a`).join('&')
  const started = performance.now()
  assert.equal(redactSensitive(`/?${parameters}`), `/?${[...Array(21).keys()].map((index) => `token${index}=%5Bredacted%5D`).join('&')}… [+${parameters.length + 2 - 200} chars]`)
  assert.ok(performance.now() - started < 1_000)
  // An enum message quotes the rejected value; a sensitive path hides it.
  const issues = redactIssues([{ code: 'invalid_enum_value', path: ['token'], message: "Invalid enum value. Expected 'a', received 'leak'", received: 'leak', options: ['a'] }])
  assert.deepEqual(issues, [{ path: ['token'], code: 'invalid_enum_value', message: REDACTED }])
})
