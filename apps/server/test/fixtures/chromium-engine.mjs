/**
 * Stands in for Chromium in the orchestration tests, which care about its process and its user data
 * directory rather than its pages. Same flags, lock, port file, command line rewritten as one line,
 * exit codes, messages and time taken to quit as the real one (probed on Chromium 151, 156 and 159,
 * card #253), and just enough DevTools to be opened, read and closed. Cookies live in a file of the
 * directory, written when it quits cleanly.
 *
 * `FAKE_CHROMIUM` lists what goes wrong: `no-sandbox`, `no-library`, `no-pipe`, `confined` away from
 * its data directory, `full-disk`, `stuck` as it starts, `no-version` when asked for it, and
 * `unrecognised` for a process whose command line says nothing. `Page.crash`, `Fake.crash` and
 * `Fake.hang`, sent over DevTools, do it later; only SIGKILL ends one that hangs or is stuck.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { createServer as createSocket, Socket } from 'node:net'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'

const { WebSocketServer } = createRequire(createRequire(import.meta.url).resolve('@fastify/websocket'))('ws')
const args = process.argv.slice(2)
const version = process.env.FAKE_CHROMIUM_VERSION ?? '159.0.8154.6'
const faults = new Set((process.env.FAKE_CHROMIUM ?? '').split(','))
const prefix = `[${process.pid}:${process.pid}:1210/120000.000000`

if (args.includes('--version')) {
  if (!faults.has('no-version')) console.log(`Chromium ${version}`)
  process.exit(0)
}
process.stderr.write(`${prefix}:ERROR:dbus/bus.cc:408] Failed to connect to the bus: Failed to connect to socket /run/dbus/system_bus_socket\n`)
if (faults.has('no-library')) {
  process.stderr.write(`${process.argv[1]}: error while loading shared libraries: libnss3.so: cannot open shared object file: No such file or directory\n`)
  process.exit(127)
}
if (faults.has('no-sandbox')) {
  process.stderr.write(`${prefix}:FATAL:content/browser/zygote_host/zygote_host_impl_linux.cc:129] No usable sandbox! If you are running on Ubuntu 23.10+ see the documentation.\n`)
  process.exit(133)
}
const piped = args.includes('--remote-debugging-pipe')
if (piped && faults.has('no-pipe')) {
  process.stderr.write(`${prefix}:ERROR:chrome/browser/devtools/remote_debugging_server.cc:210] Remote debugging pipe file descriptors are not open.\n`)
  process.exit(13)
}

const dir = args.find((arg) => arg.startsWith('--user-data-dir=')).slice('--user-data-dir='.length)
const lock = join(dir, 'SingletonLock')
if (faults.has('confined')) {
  process.stderr.write(`${prefix}:ERROR:chrome/browser/process_singleton_posix.cc:349] Failed to create ${lock}: Permission denied (13)\n${prefix}:ERROR:chrome/app/chrome_main_delegate.cc:634] Failed to create a ProcessSingleton for your profile directory.\n[1:1:0100/000000.553621:ERROR:content/zygote/zygote_main_linux.cc:197] Failed sending zygote boot message: Broken pipe (32)\n`)
  process.exit(21)
}
if (lstatSync(lock, { throwIfNoEntry: false })) {
  const [, host, pid] = /^(.*)-(\d+)$/.exec(readlinkSync(lock))
  const alive = (() => { try { process.kill(Number(pid), 0); return true } catch { return false } })()
  if (host !== hostname() || alive) {
    process.stderr.write(host === hostname()
      ? `${prefix}:ERROR:chrome/browser/process_singleton_posix.cc:345] Failed to create ${lock}: File exists (17)\n${prefix}:ERROR:chrome/app/chrome_main_delegate.cc:530] Failed to create a ProcessSingleton for your profile directory.\n`
      : `${prefix}:ERROR:chrome/browser/process_singleton_posix.cc:361] The profile appears to be in use by another Chromium process (${pid}) on another computer (${host}).\n`)
    process.exit(21)
  }
  rmSync(lock)
}
symlinkSync(`${hostname()}-${process.pid}`, lock)
process.title = faults.has('unrecognised') ? 'browser' : ['chrome', ...args].join(' ')
// Where a second one started on the directory would reach this one, at a path short enough for a
// socket: left behind when killed, as the real one's, hence the tests' own TMPDIR.
const socketDir = mkdtempSync(join(tmpdir(), 'c-'))
createSocket((connection) => connection.on('error', () => {}).resume()).listen(join(socketDir, 'SingletonSocket'))
rmSync(join(dir, 'SingletonSocket'), { force: true })
symlinkSync(join(socketDir, 'SingletonSocket'), join(dir, 'SingletonSocket'))
writeFileSync(join(dir, 'Last Version'), version)

const cookieFile = join(dir, 'fake-cookies.json')
const cookies = existsSync(cookieFile) ? JSON.parse(readFileSync(cookieFile, 'utf8')) : []
let quitting = false
function quit() {
  if (quitting) return
  quitting = true
  setTimeout(() => {
    writeFileSync(cookieFile, JSON.stringify(cookies))
    for (const path of [lock, join(dir, 'SingletonSocket'), socketDir]) rmSync(path, { recursive: true, force: true })
    process.exit(0)
  }, 200)
}
let hung = faults.has('stuck')
process.on('SIGTERM', () => { if (!hung) process.exit(0) })
// Its launcher gone, the pipe closes. Not read as a file, which keeps Node from exiting meanwhile.
const left = () => { if (!hung) quit() }
if (piped) new Socket({ fd: 3 }).on('end', left).on('error', left).resume()

const tabs = new Map([[randomUUID(), 'about:blank']])
/** The tab each session is attached to, and those whose page crashed: there, input fails and scripts are never answered. */
const sessions = new Map()
const crashed = new Set()
const info = (targetId) => ({ targetId, type: 'page', title: '', url: tabs.get(targetId), attached: false })
const path = `/devtools/browser/${randomUUID()}`
const http = createServer()
const server = new WebSocketServer({ server: http, path })
const tellAll = (method, params) => { for (const client of server.clients) client.send(JSON.stringify({ method, params })) }
/** A page loads in a tab, crashed or not. */
const load = (targetId) => { crashed.delete(targetId); tellAll('Target.targetInfoChanged', { targetInfo: info(targetId) }); return {} }
server.on('connection', (socket) => {
  const emit = (method, params) => socket.send(JSON.stringify({ method, params }))
  const commands = {
    'Browser.getVersion': () => ({ product: `HeadlessChrome/${version}`, userAgent: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/${version.split('.')[0]}.0.0.0 Safari/537.36` }),
    'Browser.close': () => { setImmediate(quit); return {} },
    'Storage.getCookies': () => ({ cookies }),
    'Storage.setCookies': ({ cookies: added }) => { cookies.push(...added.map((cookie) => ({ path: '/', session: !cookie.expires, httpOnly: false, expires: -1, ...cookie }))); return {} },
    'Target.setDiscoverTargets': () => { for (const targetId of tabs.keys()) emit('Target.targetCreated', { targetInfo: info(targetId) }); return {} },
    'Target.getTargets': () => ({ targetInfos: [...tabs.keys()].map(info) }),
    'Target.createTarget': ({ url }) => { const targetId = randomUUID(); tabs.set(targetId, url); tellAll('Target.targetCreated', { targetInfo: info(targetId) }); return { targetId } },
    'Target.closeTarget': ({ targetId }) => { tabs.delete(targetId); tellAll('Target.targetDestroyed', { targetId }); return { success: true } },
    'Target.attachToTarget': ({ targetId }) => { const sessionId = randomUUID(); sessions.set(sessionId, targetId); return { sessionId } },
    'Runtime.evaluate': () => ({ result: {} }),
    'Page.captureScreenshot': (_params, targetId) => ({ data: targetId }),
    'Input.insertText': ({ text }, targetId) => {
      tellAll('Target.targetInfoChanged', { targetInfo: { ...info(targetId), title: text } })
      return {}
    },
    'Page.reload': (_params, targetId) => load(targetId),
    'Page.crash': (_params, targetId) => { crashed.add(targetId); tellAll('Target.targetCrashed', { targetId, status: 'crashed', errorCode: 139 }) },
    // As Chromium 151: resizing a tab whose page crashed ends them all.
    'Emulation.setDeviceMetricsOverride': (_params, targetId) => { if (crashed.has(targetId)) process.kill(process.pid, 'SIGSEGV') },
    'Fake.hang': () => { hung = true; return {} },
    'Fake.crash': () => { process.stderr.write(`${prefix}:FATAL:base/memory/page_allocator.cc:100] Out of memory.\n`); process.kill(process.pid, 'SIGKILL') },
  }
  socket.on('message', (raw) => {
    const { id, method, params = {}, sessionId } = JSON.parse(raw.toString())
    if (hung && method !== 'Fake.crash') return
    const targetId = sessions.get(sessionId)
    if (faults.has('stalled-picture') && method === 'Page.captureScreenshot' && tabs.get(targetId) === 'about:blank') {
      tellAll('Target.targetInfoChanged', { targetInfo: { ...info(targetId), title: 'stalled' } })
      return
    }
    const answer = (outcome) => socket.send(JSON.stringify({ id, ...outcome, ...(sessionId ? { sessionId } : {}) }))
    const result = commands[method]?.(params, targetId) ?? {}
    if (!crashed.has(targetId)) answer({ result })
    else if (/^Input\.|captureScreenshot$/.test(method)) answer({ error: { code: -32603, message: 'Internal error' } })
  })
})
if (!faults.has('stuck')) http.listen(0, '127.0.0.1', () => {
  const portFile = join(dir, 'DevToolsActivePort')
  if (!faults.has('full-disk')) writeFileSync(portFile, `${http.address().port}\n${path}`)
  else process.stderr.write(`${prefix}:ERROR:content/browser/devtools/devtools_http_handler.cc:321] Error writing DevTools active port to file ${portFile}: No space left on device (28)\n`)
})
