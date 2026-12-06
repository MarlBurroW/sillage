import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { openDatabase, runMigrations } from '@sillage/db'
import type { Config } from '../src/config.js'
import { registerWebClient } from '../src/http/app.js'
import { HttpError, registerErrorHandler } from '../src/http/errors.js'
import { DEFAULT_FRAME_POLICY, registerSecurityHeaders } from '../src/http/security-headers.js'
import { PreviewService } from '../src/previews/service.js'

function tempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'sillage-headers-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function assertGuarded(headers: Record<string, unknown>, what: string): void {
  assert.equal(headers['x-content-type-options'], 'nosniff', what)
  assert.equal(headers['referrer-policy'], 'same-origin', what)
  assert.equal(headers['content-security-policy'], DEFAULT_FRAME_POLICY, what)
  assert.equal(headers['x-frame-options'], 'SAMEORIGIN', what)
}

test('security headers: the app, its assets, the API and its errors refuse foreign frames', async (t) => {
  const webRoot = tempDir(t)
  mkdirSync(join(webRoot, 'assets'))
  writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>Sillage</title>')
  writeFileSync(join(webRoot, 'assets', 'index-abc.js'), 'console.log(1)')

  const app = Fastify()
  registerErrorHandler(app)
  registerSecurityHeaders(app)
  app.get('/api/health', async () => ({ ok: true }))
  app.get('/api/broken', async () => { throw new HttpError(403, 'forbidden', 'No.') })
  // A route that already decides who frames it, like exports and benchmark shares.
  app.get('/api/own-policy', async (_request, reply) => reply
    .header('content-security-policy', "default-src 'none'; sandbox").header('referrer-policy', 'no-referrer').send('x'))
  await registerWebClient(app, { config: { paths: { webRoot } } as Config })
  t.after(() => app.close())

  for (const url of ['/', '/conversations/abc', '/assets/index-abc.js', '/api/health', '/api/broken', '/api/missing', '/missing.js']) {
    const response = await app.inject({ url })
    assertGuarded(response.headers, url)
  }
  assert.match((await app.inject({ url: '/' })).headers['content-type'] ?? '', /^text\/html/)

  // The route's own policy stays whole, and no X-Frame-Options overrides it for old browsers.
  const own = await app.inject({ url: '/api/own-policy' })
  assert.equal(own.headers['content-security-policy'], "default-src 'none'; sandbox")
  assert.equal(own.headers['referrer-policy'], 'no-referrer')
  assert.equal(own.headers['x-frame-options'], undefined)
  assert.equal(own.headers['x-content-type-options'], 'nosniff')
})

function get(port: number, host: string, path: string, cookie?: string): Promise<{ status: number; headers: IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, headers: { host, ...(cookie ? { cookie } : {}) } }, (res) => {
      res.resume()
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers }))
    })
    req.on('error', reject)
    req.end()
  })
}

test('security headers: dev-server previews stay embeddable by the Sillage that opened them', async (t) => {
  const data = tempDir(t)
  const { db, sqlite } = openDatabase(join(data, 'sillage.db'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())

  // Like Sillage under test: a framing-averse app, on some of its pages.
  const upstream = createServer((req, res) => {
    const averse = req.url === '/averse' ? { 'content-security-policy': "frame-ancestors 'self'", 'x-frame-options': 'SAMEORIGIN' } : {}
    res.writeHead(200, { 'content-type': 'text/plain', 'x-from-app': 'yes', ...averse })
    res.end('app')
  })
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  t.after(() => upstream.close())
  const appPort = (upstream.address() as AddressInfo).port

  const config = { paths: { data }, server: { host: '127.0.0.1', port: 0 }, previews: { port: 0, domain: 'example.test' } } as unknown as Config
  // Port 0 would mean "Sillage's port + 1": take a free one first.
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  config.previews.port = (probe.address() as AddressInfo).port
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  const previews = new PreviewService(db, config)
  await previews.listen()
  t.after(() => previews.close())

  const opener = 'https://sillage.example.test'
  const opened = new URL(previews.open('user', appPort, false, undefined, opener).url)
  const signIn = await get(previews.listenerPort, opened.host, `${opened.pathname}${opened.search}`)
  assert.equal(signIn.status, 302)
  const cookie = String(signIn.headers['set-cookie']).split(';')[0]!

  const page = await get(previews.listenerPort, opened.host, '/', cookie)
  assert.equal(page.status, 200)
  assert.equal(page.headers['x-from-app'], 'yes')
  // Sillage frames the preview from its own origin: no frame policy may be added on the way.
  assert.equal(page.headers['content-security-policy'], undefined)
  assert.equal(page.headers['x-frame-options'], undefined)
  assert.equal(page.headers['referrer-policy'], undefined)

  // The app's policy stays, the opener joins it: nested frames of the app and the Preview tab load.
  const averse = await get(previews.listenerPort, opened.host, '/averse', cookie)
  assert.equal(averse.headers['content-security-policy'], `frame-ancestors 'self' ${opener}`)
  assert.equal(averse.headers['x-frame-options'], undefined)
})
