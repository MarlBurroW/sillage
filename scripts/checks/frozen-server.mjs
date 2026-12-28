import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { connect } from 'node:net'
import { extname, join, normalize } from 'node:path'

/**
 * One server and its data behind any number of web builds, for checks that compare two of them.
 *
 *   const answers = frozenAnswers('http://localhost:18840')
 *   const front = await serveBuild({ dist: '/path/to/dist', answers })
 *   const context = await browser.newContext({ baseURL: answers.base, proxy: front.proxy })
 *
 * Every page keeps the address of the server itself, so an address written on screen is the same
 * whichever build draws it: each build stands behind a proxy of its own rather than on a port of its
 * own. A question put to the API is asked once and its answer kept for the whole run: both builds
 * draw the same data, even when the server goes on living behind them. Nothing is written: a
 * request that would change something is answered 204 and never sent. The live connection goes
 * through, since what a page says on it changes nothing.
 */

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.map': 'application/json',
}
/** POST that only read. */
const READS = [/^\/api\/auth\//, /\/search(\?|$)/, /\/resolve(\?|$)/, /\/preview(\?|$)/]

export function frozenAnswers(base, { change = {} } = {}) {
  const target = new URL(base)
  const kept = new Map()
  const ask = (method, path, headers, body) => new Promise((resolve, reject) => {
    const out = request({ host: '127.0.0.1', port: target.port, method, path, headers: { ...headers, host: target.host } }, async (response) => {
      const chunks = []
      for await (const chunk of response) chunks.push(chunk)
      const { connection, 'transfer-encoding': coding, 'content-length': length, etag, ...rest } = response.headers
      resolve({ status: response.statusCode, headers: rest, body: Buffer.concat(chunks) })
    })
    out.on('error', reject)
    out.end(body)
  })
  return {
    base: target.origin,
    target,
    /** What was refused, once each: a check can say what it did not let through. */
    refused: new Set(),
    async answer(method, path, headers, body, hint) {
      const read = method === 'GET' || method === 'HEAD' || READS.some((pattern) => pattern.test(path))
      if (!read) {
        this.refused.add(`${method} ${path.split('?')[0]}`)
        return { status: 204, headers: {}, body: '' }
      }
      const key = `${method} ${path} ${body}`
      const { 'accept-encoding': encoding, 'if-none-match': tag, 'proxy-connection': proxy, connection, ...asked } = headers
      if (!kept.has(key)) kept.set(key, ask(method, path, asked, body).catch((error) => { kept.delete(key); throw error }))
      const answer = await kept.get(key)
      const edit = change[path.split('?')[0]]
      if (!edit || answer.status !== 200) return answer
      return { ...answer, body: JSON.stringify(edit(JSON.parse(answer.body), hint)) }
    },
  }
}

/** Every build says when it was made: the same moment for all, or each would differ from the others. */
const BUILT_AT = '2026-01-01T12:00:00.000Z'

export async function serveBuild({ dist, answers, hint = {} }) {
  const files = new Map()
  const built = await readFile(join(dist, 'version.json'), 'utf8').then((text) => JSON.parse(text).builtAt, () => null)
  const read = async (path) => {
    const content = await readFile(join(dist, normalize(path))).catch(() => null)
    return content && built && /\.(js|json)$/.test(path) && content.includes(built) ? Buffer.from(content.toString().replaceAll(built, BUILT_AT)) : content
  }
  const file = async (path) => {
    if (!files.has(path)) files.set(path, read(path))
    return files.get(path)
  }
  /** Requests not answered yet: a page is only still once there is none. */
  let waiting = 0
  let last = Date.now()
  const server = createServer(async (incoming, outgoing) => {
    waiting += 1
    outgoing.on('close', () => { waiting -= 1; last = Date.now() })
    try {
      const url = new URL(incoming.url, answers.base)
      const path = url.pathname + url.search
      if (url.origin !== answers.base) return outgoing.writeHead(502).end()
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/mockups/')) {
        const chunks = []
        for await (const chunk of incoming) chunks.push(chunk)
        const { status, headers, body } = await answers.answer(incoming.method, path, incoming.headers, Buffer.concat(chunks).toString(), hint)
        return outgoing.writeHead(status, headers).end(body)
      }
      const content = url.pathname === '/' ? null : await file(decodeURIComponent(url.pathname))
      if (content === null && extname(url.pathname)) return outgoing.writeHead(404).end()
      outgoing.writeHead(200, {
        'content-type': content === null ? TYPES['.html'] : TYPES[extname(url.pathname)] ?? 'application/octet-stream',
        'cache-control': url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      })
      outgoing.end(content ?? await file('index.html'))
    } catch (error) {
      if (!outgoing.headersSent) outgoing.writeHead(502)
      outgoing.end(String(error))
    }
  })
  // The browser opens its live connection through a tunnel, which ends in this same server.
  server.on('connect', (incoming, socket) => {
    socket.write('HTTP/1.1 200 OK\r\n\r\n')
    server.emit('connection', socket)
  })
  server.on('upgrade', (incoming, socket, head) => {
    const upstream = connect(answers.target.port, '127.0.0.1', () => {
      const headers = Object.entries({ ...incoming.headers, host: answers.target.host, origin: answers.base })
      upstream.write(`GET ${new URL(incoming.url, answers.base).pathname} HTTP/1.1\r\n${headers.map(([name, value]) => `${name}: ${value}`).join('\r\n')}\r\n\r\n`)
      upstream.write(head)
      upstream.pipe(socket).pipe(upstream)
    })
    const close = () => { upstream.destroy(); socket.destroy() }
    upstream.on('error', close).on('close', close)
    socket.on('error', close).on('close', close)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    // Chromium sends nothing addressed to this machine through a proxy unless told to.
    proxy: { server: `http://127.0.0.1:${server.address().port}`, bypass: '<-loopback>' },
    /** Milliseconds since the last answer, 0 while one is awaited. */
    quiet: () => (waiting > 0 ? 0 : Date.now() - last),
    close: () => { server.closeAllConnections(); server.close() },
  }
}
