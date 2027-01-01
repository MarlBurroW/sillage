import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { networkInterfaces } from 'node:os'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import { once } from 'node:events'
import { WebSocket, WebSocketServer } from 'ws'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { eq } from 'drizzle-orm'
import { projects, worktrees } from '@sillage/db'
import { serialized } from '../src/git-workflow.js'
import { allowedMachineAccess, machineActionSchema, machineReplies, type MachineGitRequest } from '@sillage/protocol'
import { AUTH } from '../src/machines/transport.js'
import { linkedPreview } from '../src/machines/preview-relay.js'
import { PreviewService } from '../src/previews/service.js'
import { CHANNEL_HEADER } from '../src/machines/channels.js'
import { previewListeners } from '../src/platform/listening-ports.js'
import { runGit } from '../src/platform/git-runner.js'
import { processOrigins } from '../src/services/origins.js'
import { serverUnderShell } from './listening-ports-support.js'
import { machineFilesPair } from './machine-files-support.js'

const supportsIPv6 = Object.values(networkInterfaces()).flat().some(row => row?.address === '::1')
const here = { projectId: 'project', sessionId: 'session', worktreeId: null }

async function repository(cwd: string) {
  for (const args of [['init', '-b', 'main'], ['config', 'user.name', 'Test'], ['config', 'user.email', 'test@example.invalid'],
    ['config', 'commit.gpgsign', 'false'], ['config', 'core.hooksPath', '.git/no-hooks']]) {
    const res = await runGit(cwd, args, { mode: 'write', timeout: 5000 })
    assert.equal(res.code, 0)
  }
}

test('a new working tree belongs to the project on its host and needs its own grant', async t => {
  const { call, root, db, data, connect, link, view } = await machineFilesPair(t)
  const draft = async (id: typeof link) => machineReplies.draft.parse(await call({ action: 'draft', projectId: here.projectId }, id))
  const key = await connect(true, false, ['worktrees'])
  const request = { action: 'worktree', projectId: here.projectId, name: 'feat/calendar', baseRef: 'main' } as const
  const create = async (name: string, baseRef = 'main') =>
    machineReplies.worktree.parse(await call({ ...request, name, baseRef }, key)).result
  assert.deepEqual(allowedMachineAccess(['worktrees'], false, true), [])
  for (const id of [link, view, await connect(true, true, ['git', 'organize', 'terminal'])]) {
    await assert.rejects(call(request, id))
  }
  await assert.rejects(call({ ...request, projectId: 'other' }, key))
  for (const bad of [{ name: '.' }, { name: 'feat/../x' }, { name: '-d' }, { name: '.git/config' },
    { baseRef: '--detach' }, { baseRef: 'main:path' }, { path: root }, { hooks: true }]) {
    assert.equal(machineActionSchema.safeParse({ ...request, ...bad }).success, false)
  }
  assert.deepEqual(await create(request.name), { kind: 'error', code: 'noRepo' })
  await repository(root)
  assert.equal((await draft(key)).treeBase, undefined)
  const git = async (...args: string[]) => {
    const result = await runGit(root, args, { mode: 'write', timeout: 5000 })
    assert.equal(result.code, 0)
  }
  await writeFile(join(root, 'calendar'), 'January')
  await git('add', 'calendar')
  await git('commit', '-m', 'Initial')
  await git('branch', 'existing')
  assert.equal((await draft(link)).treeBase, undefined)
  assert.equal((await draft(key)).treeBase, 'main')
  await git('config', 'core.hooksPath', '.hooks')
  await mkdir(join(root, '.hooks'))
  await writeFile(join(root, '.hooks/post-checkout'), '#!/bin/sh\necho ran > host-hook\n', { mode: 0o755 })
  await git('add', '.hooks')
  await git('commit', '-m', 'Checkout hook')
  const result = await create(request.name)
  assert.equal(result.kind, 'created')
  const tree = db.select().from(worktrees).where(eq(worktrees.id, result.id)).get()!
  assert.equal(tree.createdBy, 'one')
  assert.equal(tree.projectId, here.projectId)
  assert.equal(tree.path, join(data, 'worktrees', here.projectId, 'feat__calendar'))
  assert.equal(await readFile(join(tree.path, 'calendar'), 'utf8'), 'January')
  await assert.rejects(readFile(join(tree.path, 'host-hook')), { code: 'ENOENT' })
  assert.equal(JSON.stringify(result).includes(data), false)
  assert.deepEqual((await draft(key)).worktrees.find(row => row.id === result.id), { id: result.id, name: request.name })
  assert.deepEqual(await create(request.name), { kind: 'error', code: 'exists' })
  assert.deepEqual(await create('bad-base', 'unknown'), { kind: 'error', code: 'failed' })
  assert.equal((await draft(key)).worktrees.some(row => row.name === 'bad-base'), false)
  assert.equal((await create('existing')).kind, 'created')
  const nested = join(root, 'part')
  await mkdir(nested)
  db.update(projects).set({ workspacePath: nested }).where(eq(projects.id, here.projectId)).run()
  assert.equal((await draft(key)).treeBase, undefined)
  assert.deepEqual(await create('nested'), { kind: 'error', code: 'noRepo' })
})

test('a tree waiting for Git rechecks the grant before creating a branch', async t => {
  const { call, host, root, connect, db } = await machineFilesPair(t)
  const key = await connect(true, false, ['worktrees'])
  const grant = host.list('one', null).grants.find(row => row.access?.includes('worktrees'))!
  let release!: () => void
  const lock = new Promise<void>(resolve => { release = resolve })
  const pending = serialized(root, () => lock)
  const creating = call({ action: 'worktree', projectId: here.projectId, name: 'held', baseRef: 'main' }, key)
  const rejected = assert.rejects(creating)
  try {
    await delay(20)
    host.remove('one', 'grants', grant.id)
  } finally {
    release()
  }
  await pending
  await rejected
  assert.equal(db.select().from(worktrees).where(eq(worktrees.name, 'held')).get(), undefined)
})

test('a Git grant is independent of files and names exactly one staged path and one index revision', async t => {
  const { call, link, connect, root, other, db } = await machineFilesPair(t)
  const read = await connect(false, false, ['git'])
  const write = await connect(true, false, ['git'])
  const git = async (request: MachineGitRequest, grant = write) =>
    machineReplies.git.parse(await call({ action: 'git', ...here, request }, grant)).result
  const status = async () => {
    const s = await git({ kind: 'status' }, read)
    assert.equal(s.kind, 'status')
    return s
  }
  await assert.rejects(git({ kind: 'status' }, link))
  assert.deepEqual(await git({ kind: 'status' }), { kind: 'error', code: 'noRepo' })
  await repository(root)
  await writeFile(join(root, 'a.txt'), 'Hello\n')
  const literal = process.platform === 'win32' ? 'b[1].txt' : '*.txt'
  await writeFile(join(root, literal), 'one\n')
  const initial = await status()
  assert.equal(initial.unstaged.length, 2)
  assert.equal(initial.branch, 'main')
  const diff = await git({ kind: 'diff', area: 'untracked', path: literal }, read)
  assert.equal(diff.kind, 'patch')
  assert.match(diff.patch, /\+one/)
  const stage = { kind: 'stage', path: literal, revision: initial.revision } as const
  await assert.rejects(git(stage, read))
  assert.equal((await git(stage)).kind, 'updated')
  const pending = await status()
  assert.deepEqual(pending.staged.map(item => item.path), [literal])
  const patch = await git({ kind: 'diff', path: literal, area: 'staged' })
  assert.equal(patch.kind, 'patch')
  assert.doesNotMatch(patch.patch, /a\.txt/)
  const save = { kind: 'commit', revision: pending.revision, message: 'Save the literal file' } as const
  await assert.rejects(git(save, read))
  assert.equal((await git({ ...stage, kind: 'unstage', revision: pending.revision })).kind, 'updated')
  assert.equal(await readFile(join(root, literal), 'utf8'), 'one\n')
  await writeFile(join(root, literal), 'two\n')
  assert.equal((await git(stage)).kind, 'updated')
  assert.deepEqual(await git(save), { kind: 'error', code: 'changed' })
  const confirmed = await status()
  const ref = (name: string) => runGit(root, ['symbolic-ref', 'HEAD', 'refs/heads/' + name], { mode: 'write', timeout: 5000 })
  assert.equal((await ref('alternate')).code, 0)
  assert.deepEqual(await git({ ...save, revision: confirmed.revision }), { kind: 'error', code: 'changed' })
  assert.equal((await ref('main')).code, 0)
  const updated = await git({ ...save, revision: confirmed.revision })
  assert.equal(updated.kind, 'updated')
  const history = await git({ kind: 'history', skip: 0 }, read)
  assert.equal(history.kind, 'history')
  assert.equal(history.commits.length, 1)
  assert.equal(history.commits[0]?.shortHash, updated.shortHash)
  const show = await git({ kind: 'show', hash: history.commits[0]!.hash }, read)
  assert.equal(show.kind, 'patch')
  assert.match(show.patch, /\+two/)
  assert.equal((await status()).unstaged[0]?.path, 'a.txt')
  assert.equal((await git(save)).kind, 'error')
  await assert.rejects(call({ action: 'git', ...here, worktreeId: 'tree', request: { kind: 'status' } }, write))
  await repository(other)
  await writeFile(join(other, 'tree.txt'), 'tree\n')
  const { result } = machineReplies.git.parse(await call({ action: 'git', ...here, sessionId: null, worktreeId: 'tree',
    request: { kind: 'status' } }, write))
  assert.equal(result.kind, 'status')
  assert.deepEqual(result.unstaged.map(item => item.path), ['tree.txt'])
  const child = join(root, 'unrelated')
  await mkdir(child)
  db.update(projects).set({ workspacePath: child }).where(eq(projects.id, here.projectId)).run()
  assert.deepEqual(await git({ kind: 'status' }), { kind: 'error', code: 'noRepo' })
  for (const path of ['.git/config', '../outside', '/absolute', 'folder/../sensitive']) {
    assert.equal(machineActionSchema.safeParse({ action: 'git', ...here, request: { ...stage, path } }).success, false)
  }
})

test('only shells opened by this grant can stream, reconnect, receive input and be closed', {
  timeout: 15_000, skip: process.platform === 'win32',
}, async t => {
  const { host, terminals, root } = await machineFilesPair(t)
  const { projectId } = here
  const existing = terminals.open(projectId, root)
  const invite = (label: string, write = true) => host.claim(host.invite('one', 'https://mac.example.ts.net', projectId,
    label, write, false, false, ['terminal']).code.split(' ')[2]!).token
  const token = invite('viewer')
  const other = invite('second')
  const read = invite('read', false)
  const send = async (token: string, kind: string, id?: string, sessionId = here.sessionId) =>
    machineReplies.terminal.parse(await host.feed(token, { action: 'terminal', ...here, sessionId, request: { kind, id } })).result
  assert.deepEqual(await send(token, 'list'), { kind: 'terminals', items: [], opened: undefined })
  await assert.rejects(send(read, 'open'))
  const opened = await send(token, 'open')
  assert.equal(opened.kind, 'terminals')
  const id = opened.opened!
  assert.ok(id && id !== existing.id)
  assert.equal(opened.items.length, 1)
  assert.equal(terminals.find(projectId, id)?.cwd, root)
  assert.deepEqual(await send(token, 'close', existing.id), { kind: 'error', code: 'missing' })
  assert.deepEqual(await send(other, 'close', id), { kind: 'error', code: 'missing' })
  assert.deepEqual(await send(token, 'close', id, 'second'), { kind: 'error', code: 'missing' })

  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  t.after(() => {
    for (const socket of server.clients) socket.terminate()
    server.close()
  })
  server.on('connection', (ws, req) => host.acceptChannel(ws, req.headers))
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const view = (token: string, id: string, origin?: string) =>
    new WebSocket('ws://127.0.0.1:' + address.port, { origin, headers: {
      authorization: AUTH + token, [CHANNEL_HEADER]: Buffer.from(JSON.stringify({ kind: 'terminal', id })).toString('base64url'),
    } })
  await Promise.all([view(token, existing.id), view(other, id), view(token, id, 'https://other.invalid')].map(async rejected => {
    const [code] = await once(rejected, 'close')
    assert.equal(code, 4401)
  }))
  const viewer = view(token, id)
  const [snapshot] = await once(viewer, 'message')
  assert.equal(JSON.parse(snapshot.toString()).t, 'ready')
  const received = new Promise<void>(resolve => {
    let output = ''
    viewer.on('message', data => {
      const message = JSON.parse(data.toString())
      if (message.t === 'output') output += message.data
      if (output.includes('verified-388')) resolve()
    })
  })
  viewer.send(JSON.stringify({ t: 'resize', cols: 81, rows: 22 }))
  viewer.send(JSON.stringify({ t: 'input', data: "printf 'verified-%s\\n' 388\r" }))
  await received
  viewer.close()
  await once(viewer, 'close')
  const replace = view(token, id)
  const [next] = await once(replace, 'message')
  const replay = JSON.parse(next.toString())
  assert.equal(replay.cols, 81)
  assert.match(replay.replay, /verified-388/)
  const closed = once(replace, 'close')
  const grant = host.list('one', null, false).grants.find(item => item.label === 'viewer')!
  host.remove('one', 'grants', grant.id)
  await closed
  assert.equal(terminals.find(projectId, id), null)
  assert.ok(terminals.find(projectId, existing.id))
})

test('a host without session discovery never grants a shell implicitly or offers an unusable preview', () => {
  assert.deepEqual(allowedMachineAccess(['preview'], true, false), ['preview'])
  assert.deepEqual(allowedMachineAccess(['preview'], true, false, true), [])
  assert.deepEqual(allowedMachineAccess(['preview', 'git'], true, false, true), ['git'])
  assert.deepEqual(allowedMachineAccess(['terminal', 'preview'], true, false, true), ['terminal', 'preview'])
  assert.deepEqual(allowedMachineAccess(['terminal', 'preview'], false, true, true), [])
})

test('a preview-only link finds a Linux agent server but not a sibling session or an unassigned command', {
  timeout: 15_000, skip: process.platform !== 'linux',
}, async t => {
  const { data, call, connect } = await machineFilesPair(t)
  const { projectId, sessionId } = here
  const viewer = await connect(true, false, ['preview'])
  const origins = processOrigins(data)
  const [ours, sibling] = await Promise.all([
    serverUnderShell(t, origins.environment(projectId, sessionId)),
    serverUnderShell(t, origins.environment(projectId, 'second')),
    serverUnderShell(t, origins.environment(projectId, null)),
  ])
  const list = async (id: string) => machineReplies.preview.parse(await call({ action: 'preview', projectId, sessionId: id }, viewer))
  const first = await list(sessionId)
  assert.equal(first.discovery, true)
  assert.deepEqual(first.items.map(item => [item.from, item.port]), [['session', ours.port]])
  assert.deepEqual((await list('second')).items.map(item => item.port), [sibling.port])
  await assert.rejects(call({ action: 'terminal', ...here, request: { kind: 'open' } }, viewer))
})

test('a session preview serves a large asset, POST and WebSocket on a signed-in separate origin', {
  timeout: 25_000, skip: process.platform === 'win32',
}, async t => {
  const { host, terminals, root, config, db } = await machineFilesPair(t)
  const { projectId, sessionId } = here
  const invite = (label: string) => host.claim(host.invite('one', 'https://mac.example.ts.net', projectId,
    label, true, false, false, ['terminal', 'preview']).code.split(' ')[2]!).token
  const token = invite('viewer')
  const other = invite('second')
  const open = machineReplies.terminal.parse(await host.feed(token, { action: 'terminal', ...here, request: { kind: 'open' } })).result
  assert.ok(open.kind === 'terminals' && open.opened)
  const ws = createRequire(import.meta.url).resolve('ws')
  await writeFile(join(root, 'server.cjs'), [
    'const { WebSocketServer } = require(' + JSON.stringify(ws) + ')',
    "const server = require('node:http').createServer(async (req, res) => {",
    "  res.setHeader('Set-Cookie','session=secret')",
    "  res.setHeader('X-Frame-Options','DENY')",
    "  if (req.url === '/large') { res.end(Buffer.alloc(3 * 1024 * 1024, 17)); return }",
    "  if (req.url === '/restart') { const port = server.address().port; res.end('OK'); server.close(() => server.listen(port, '127.0.0.1')); return }",
    "  if (req.url === '/page') { res.setHeader('content-type','text/html'); res.write('<!doctype html><he'); res.end('ad></head><body>Échéance ✓</body>'); return }",
    "  if (req.url === '/away') { res.writeHead(302,{ location: 'https://outside.example/path' }); res.end(); return }",
    "  if (req.url === '/stay') { res.writeHead(307,{ location: 'http://localhost:' + server.address().port + '/home' }); res.end(); return }",
    "  let text = ''; for await (const chunk of req) text += chunk",
    "  res.end(JSON.stringify({ headers: req.headers, text, method: req.method, url: req.url }))",
    "})",
    "new WebSocketServer({ server }).on('connection', socket => socket.on('message', data => socket.send('echo:' + data)))",
    "server.listen(0, '127.0.0.1', () => require('node:fs').writeFileSync('ready', String(server.address().port)))",
  ].join('\n'))
  terminals.write(projectId, open.opened, 'exec "' + process.execPath + '" server.cjs\r')
  const ready = join(root, 'ready')
  let port = 0
  for (let i = 0; i < 200 && !port; i++) {
    await delay(30)
    port = Number(await readFile(ready, 'utf8').catch(() => 0))
  }
  assert.ok(port)
  const list = async (viewer: string, sessionId: string) =>
    machineReplies.preview.parse(await host.feed(viewer, { action: 'preview', projectId, sessionId }))
  const item = (await list(token, sessionId)).items.find(item => item.port === port)
  assert.ok(item)
  assert.equal(item.from, 'terminal')
  assert.deepEqual((await list(token, 'second')).items, [])
  assert.deepEqual((await list(other, sessionId)).items, [])
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  const previews = new PreviewService(db, config, true)
  t.after(async () => {
    for (const socket of server.clients) socket.terminate()
    server.close()
    await previews.close()
  })
  server.on('connection', (ws, req) => host.acceptChannel(ws, req.headers))
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const connect = (requested = port, viewer = token, from: 'terminal' | 'session' | null = 'terminal') => {
    const target = { kind: 'preview', port: requested, identity: item.identity, projectId, sessionId, from: from ?? undefined }
    const socket = new WebSocket('ws://127.0.0.1:' + address.port, {
      headers: { authorization: AUTH + viewer, [CHANNEL_HEADER]: Buffer.from(JSON.stringify(target)).toString('base64url') },
    })
    socket.on('error', () => {})
    return socket
  }
  const rejected = await once(connect(port + 1), 'close')
  assert.equal(rejected[0], 4404)
  assert.equal((await once(connect(port, other), 'close'))[0], 4404)
  assert.equal((await once(connect(port, token, 'session'), 'close'))[0], 4404)
  const legacy = connect(port, token, null)
  assert.equal((await once(legacy, 'message'))[0].toString(), 'ready')
  legacy.close()
  await previews.listen()
  const url = new URL(previews.open('two', port, false, '/start', 'https://sillage.test',
    linkedPreview('preview', 'link', async () => connect())).url)
  assert.equal(url.host.endsWith('.localhost:' + previews.listenerPort), true)
  function load(path: string, cookie?: string, text?: string, origin = url.origin) {
    return new Promise<{ status: number; body: Buffer; headers: import('node:http').IncomingHttpHeaders }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: previews.listenerPort, path, method: text ? 'POST' : 'GET',
        headers: { host: url.host, origin, authorization: 'Bearer private', ...(cookie ? { cookie } : {}) },
      }, res => {
        const parts: Buffer[] = []
        res.on('data', chunk => parts.push(chunk))
        res.on('error', reject)
        res.on('end', () => resolve({ status: res.statusCode!, body: Buffer.concat(parts), headers: res.headers }))
      })
      req.on('error', reject)
      req.end(text)
    })
  }
  assert.equal((await load('/')).status, 401)
  const login = await load(url.pathname + url.search)
  assert.equal(login.status, 302)
  assert.equal(login.headers.location, '/start')
  const cookie = login.headers['set-cookie']![0]!.split(';')[0]! + '; private=one'
  const page = (await load('/page', cookie)).body.toString()
  assert.match(page, /<head><script src="\/__sillage\/picker.js"><\/script><\/head>/)
  assert.match(page, /Échéance ✓/)
  assert.equal((await load('/__sillage/picker.js')).status, 401)
  assert.match((await load('/__sillage/picker.js', cookie)).body.toString(), /sillage-picker-ready/)
  assert.equal((await load('/stay', cookie)).headers.location, '/home')
  assert.equal((await load('/away', cookie)).status, 502)
  assert.equal((await load('/form', cookie, 'wrong site', 'https://outside.example')).status, 502)
  const reply = await load('/form?name=a', cookie, 'form body')
  assert.equal(reply.status, 200)
  const form = JSON.parse(reply.body.toString())
  assert.equal(form.url, '/form?name=a')
  assert.equal(form.method, 'POST')
  assert.equal(form.text, 'form body')
  assert.equal(form.headers.cookie, undefined)
  assert.equal(form.headers.authorization, undefined)
  assert.equal(reply.headers['set-cookie'], undefined)
  assert.equal(reply.headers['x-frame-options'], undefined)
  assert.match(String(reply.headers['content-security-policy']), /https:\/\/sillage.test/)
  assert.ok((await load('/large', cookie)).body.equals(Buffer.alloc(3 * 1024 * 1024, 17)))
  const socket = new WebSocket('ws://127.0.0.1:' + previews.listenerPort + '/hmr', {
    headers: { host: url.host, cookie, origin: url.origin },
  })
  await once(socket, 'open')
  socket.send('reload')
  assert.equal((await once(socket, 'message'))[0].toString(), 'echo:reload')
  socket.close()
  await once(socket, 'close')
  if (process.platform === 'linux' && supportsIPv6) {
    // Same port on another interface must not let an old frame choose a different service.
    const unrelated = createServer((_, res) => res.end('private'))
    unrelated.listen({ host: '::1', port, ipv6Only: true })
    await once(unrelated, 'listening')
    try {
      assert.equal((await load('/', cookie)).status, 502)
      assert.deepEqual((await list(token, sessionId)).items, [])
    } finally { unrelated.close() }
  }
  if (process.platform === 'linux') {
    // Even the same child can replace its listener. A frame's old cookie must
    // not follow a replacement on exactly the same address, port and PID.
    assert.equal((await load('/restart', cookie, 'restart')).status, 200)
    let replaced = false
    for (let i = 0; i < 20 && !replaced; i++) {
      const current = (await list(token, sessionId)).items.find(row => row.port === port)
      replaced = !!current && current.identity !== item.identity
      if (!replaced) await delay(30)
    }
    assert.ok(replaced)
    assert.equal((await load('/form', cookie)).status, 502)
  }
  await host.feed(token, { action: 'terminal', ...here, request: { kind: 'close', id: open.opened } })
  assert.equal((await load('/form', cookie)).status, 502)
  previews.forgetLink('link')
  assert.equal((await load('/', cookie)).status, 404)
})


test('linked previews use the actual IPv6 listener and stop trusting a reused Linux port', {
  skip: !supportsIPv6 || process.platform !== 'linux',
}, async t => {
  const app = createServer()
  t.after(() => app.close())
  app.listen({ host: '::1', port: 0, ipv6Only: true })
  await once(app, 'listening')
  const address = app.address()
  assert.ok(address && typeof address !== 'string')
  const first = (await previewListeners([process.pid])).listeners.get(address.port)
  assert.equal(first?.host, '::1')
  await new Promise<void>(resolve => app.close(() => resolve()))
  app.listen({ host: '::1', port: address.port, ipv6Only: true })
  await once(app, 'listening')
  const next = (await previewListeners([process.pid])).listeners.get(address.port)
  assert.equal(next?.host, '::1')
  assert.notEqual(first?.owner, next?.owner)
})
