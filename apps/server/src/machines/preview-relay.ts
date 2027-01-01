import { request, validateHeaderValue, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import type { Readable, Writable } from 'node:stream'
import type { WebSocket } from 'ws'
import { z } from 'zod'
import type { Loopback } from '../platform/listening-ports.js'
import { injectPicker } from '../previews/picker.js'
import { allowFramingBy } from '../previews/frame-policy.js'
import type { LinkedPreview } from '../previews/service.js'

// A channel carries one HTTP exchange. A 101 is the only way it becomes a
// bidirectional stream. Neither peer can supply a TCP destination.
const method = z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])
const headers = z.record(z.string().max(128), z.string().max(8192))
const requestHead = z.object({
  method, path: z.string().max(16384).regex(/^\/(?![\\/])[^\x00-\x20\x7f]*$/), upgrade: z.boolean(), headers,
})
const responseHead = z.object({ status: z.number().int().min(100).max(599), headers })
const requestNames = ['accept', 'accept-language', 'content-type', 'range', 'if-none-match', 'if-modified-since', 'last-event-id']
const responseNames = ['content-type', 'content-language', 'content-encoding', 'content-range', 'accept-ranges',
  'content-disposition', 'etag', 'last-modified', 'location', 'content-security-policy', 'x-frame-options']
const requestUpgrade = ['sec-websocket-key', 'sec-websocket-version', 'sec-websocket-protocol', 'sec-websocket-extensions']
const responseUpgrade = ['sec-websocket-accept', 'sec-websocket-protocol', 'sec-websocket-extensions']

// Explicit on both sides. No ambient cookies, Authorization, proxy secrets,
// connection-specific framing, Set-Cookie or clear-site-data reach the other origin.
function pick(source: IncomingHttpHeaders, names: string[]) {
  const values: Record<string, string> = {}
  for (const name of names) {
    const value = source[name]
    if (typeof value !== 'string') continue
    validateHeaderValue(name, value)
    values[name] = value
  }
  return values
}

function send(socket: WebSocket, bytes: Buffer) {
  return new Promise<void>((resolve, reject) => {
    socket.send(bytes, { binary: true }, error => error ? reject(error) : resolve())
  })
}

async function stream(input: Readable, socket: WebSocket, end: 'request' | 'response' | 'upgrade') {
  for await (const chunk of input) {
    // Keep at most one block queued per direction, even for a slow phone.
    for (let at = 0; at < chunk.length; at += 64 * 1024) await send(socket, chunk.subarray(at, at + 64 * 1024))
  }
  if (end === 'request') socket.send('end')
  else socket.close(1000)
}

function write(output: Writable, socket: WebSocket, data: Buffer) {
  if (!output.write(data)) {
    socket.pause()
    output.once('drain', () => socket.resume())
  }
}

/** Host half. Called only after checking a live service in this exact session. */
export function serveMachinePreview(socket: WebSocket, host: Loopback, port: number) {
  const fail = () => socket.terminate()
  const timer = setTimeout(fail, 12_000).unref()
  let sink: Writable | undefined
  let bytes = 0
  let upgraded = false
  let ended = false
  socket.once('close', () => clearTimeout(timer))
  socket.once('message', (raw: Buffer, binary) => {
    try {
      if (binary || raw.length > 64 * 1024) return fail()
      const meta = requestHead.parse(JSON.parse(raw.toString()))
      const out = pick(meta.headers, meta.upgrade ? requestUpgrade : requestNames)
      out.host = 'localhost:' + port
      out['accept-encoding'] = 'identity'
      if (meta.upgrade) {
        if (meta.method !== 'GET' || !out['sec-websocket-key'] || out['sec-websocket-version'] !== '13') return fail()
        out.connection = 'Upgrade'
        out.upgrade = 'websocket'
      }
      if (meta.upgrade || !['HEAD', 'GET'].includes(meta.method)) out.origin = 'http://' + out.host
      const upstream = request({ host, port, agent: false, method: meta.method, path: meta.path, headers: out })
      sink = upstream
      const close = () => upstream.destroy()
      socket.once('close', close)
      upstream.on('error', fail)
      upstream.once('response', reply => {
        if (meta.upgrade || socket.readyState !== socket.OPEN) {
          reply.destroy()
          return fail()
        }
        clearTimeout(timer)
        socket.send(JSON.stringify({ status: reply.statusCode, headers: pick(reply.headers, responseNames) }))
        socket.once('close', () => reply.destroy())
        stream(reply, socket, 'response').catch(fail)
      })
      upstream.once('upgrade', (reply, wire, head) => {
        if (!meta.upgrade || reply.statusCode !== 101 || reply.headers.upgrade?.toLowerCase() !== 'websocket' ||
          !reply.headers['sec-websocket-accept'] || socket.readyState !== socket.OPEN) {
          wire.destroy()
          return fail()
        }
        clearTimeout(timer)
        upgraded = true
        sink = wire
        wire.on('error', fail)
        socket.once('close', () => wire.destroy())
        socket.send(JSON.stringify({ status: 101, headers: pick(reply.headers, responseUpgrade) }))
        if (head.length) socket.send(head)
        stream(wire, socket, 'upgrade').catch(fail)
      })
      if (meta.upgrade) upstream.end()
      socket.on('message', (data: Buffer, isBinary) => {
        if (upgraded) {
          if (!isBinary || !sink) return fail()
          write(sink, socket, data)
          return
        }
        if (meta.upgrade || ended) return fail()
        if (!isBinary) {
          if (data.toString() !== 'end') return fail()
          ended = true
          upstream.end()
        } else {
          bytes += data.length
          if (bytes > 20 * 1024 * 1024 || meta.method === 'GET' || meta.method === 'HEAD') return fail()
          write(upstream, socket, data)
        }
      })
    } catch { fail() }
  })
  socket.send('ready')
}

type Destination = { response: ServerResponse; openers: string[] } | { wire: Socket; head: Buffer }

/** Viewer half, behind the ordinary preview sign-in, never on Sillage's own origin. */
export function linkedPreview(key: string, linkId: string, connect: () => Promise<WebSocket>): LinkedPreview {
  async function relay(req: IncomingMessage, destination: Destination) {
    const upgrade = 'wire' in destination
    const output = upgrade ? destination.wire : destination.response
    let peer: WebSocket | undefined
    let started = false
    // Keep only the start of HTML, even for an indefinitely streamed document. A
    // Latin-1 round trip preserves the original bytes at split UTF-8 characters.
    let prefix: Buffer[] | undefined
    let size = 0
    const withPicker = () => {
      const body = Buffer.concat(prefix!)
      prefix = undefined
      return Buffer.from(injectPicker(body.toString('latin1')), 'latin1')
    }
    const fail = () => {
      if (!upgrade && !started && !destination.response.headersSent && !output.destroyed) {
        destination.response.writeHead(502, { 'cache-control': 'no-store' }).end()
      } else output.destroy()
      peer?.terminate()
    }
    output.once('error', fail)
    output.once('close', () => peer?.terminate())
    try {
      const meta = requestHead.parse({
        method: req.method, path: req.url, upgrade, headers: pick(req.headers, upgrade ? requestUpgrade : requestNames),
      })
      if ((upgrade || !['GET', 'HEAD'].includes(meta.method)) && req.headers.origin &&
        req.headers.origin !== 'https://' + req.headers.host && req.headers.origin !== 'http://' + req.headers.host) return fail()
      const socket = await connect()
      peer = socket
      if (output.destroyed) return fail()
      let ready = false
      socket.once('close', code => {
        if (output.destroyed || output.writableEnded) return
        if (!started || code !== 1000) return fail()
        if (prefix?.length) output.write(withPicker())
        output.end()
      })
      socket.on('message', (raw: Buffer, binary) => {
        try {
          if (!ready) {
            if (binary || raw.toString() !== 'ready') return fail()
            ready = true
            socket.send(JSON.stringify(meta))
            if (!upgrade) stream(req, socket, 'request').catch(fail)
            return
          }
          if (started) {
            if (!binary) return fail()
            if (prefix) {
              prefix.push(raw)
              size += raw.length
              if (size >= 32 * 1024 || /<(?:head|body)\b[^>]*>/i.test(raw.toString('latin1'))) write(output, socket, withPicker())
            } else write(output, socket, raw)
            return
          }
          if (binary || raw.length > 64 * 1024) return fail()
          const { status, headers } = responseHead.parse(JSON.parse(raw.toString()))
          if (upgrade) {
            if (status !== 101) return fail()
            const values = pick(headers, responseUpgrade)
            if (!values['sec-websocket-accept']) return fail()
            const lines = ['HTTP/1.1 101 Switching Protocols', 'Connection: Upgrade', 'Upgrade: websocket',
              ...Object.entries(values).map(([name, value]) => name + ': ' + value)]
            destination.wire.write(lines.join('\r\n') + '\r\n\r\n')
            if (destination.head.length) socket.send(destination.head)
            stream(destination.wire, socket, 'upgrade').catch(fail)
          } else {
            if (status < 200) return fail()
            const values = pick(headers, responseNames)
            if (values.location) {
              const next = values.location.replace(/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):\d+(?=\/|$)/i, '') || '/'
              if (/^(?:[/\\]{2}|[a-z][a-z0-9+.-]*:)/i.test(next)) return fail()
              values.location = next
            }
            if (status === 200 && meta.method === 'GET' && /^text\/html\b/i.test(values['content-type'] ?? '') &&
              !values['content-encoding'] && !values['content-disposition']) prefix = []
            allowFramingBy(values, destination.openers)
            destination.response.writeHead(status, { ...values, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
          }
          started = true
        } catch { fail() }
      })
    } catch { fail() }
  }
  return {
    key, linkId,
    serve: (req, response, openers) => { relay(req, { response, openers }).catch(() => response.destroy()) },
    upgrade: (req, wire, head) => { relay(req, { wire, head }).catch(() => wire.destroy()) },
  }
}
