import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { bootRealApp } from './composition-support.js'

test('Desktop requires the configured Serve login and a grant, without creating browser sessions on polls', async t => {
  const { services, app, port } = await bootRealApp(t, 'desktop')
  const { openDesktopSession } = await import('../src/instance/desktop.js')
  const cookie = 'sillage_session=' + await openDesktopSession(services.db)
  const { CLAIM, ACTIVITY, AUTH, CHANNEL } = await import('../src/machines/transport.js')
  const hostname = 'studio.example.ts.net'
  const login = 'user@example.org'
  // The actual Desktop gate and authorization hooks run. The Serve configuration is a fixture.
  const gate = t.mock.method(app.remoteAccess!, 'allowed', () => ({ hostname, login }))
  const base = `http://127.0.0.1:${port}/api/machines`
  const response = await fetch(base + '/invite', {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ label: 'Laptop', projectId: null }),
  })
  assert.equal(response.status, 200)
  const [version, origin, invitation] = (await response.json() as { code: string }).code.split(' ')
  assert.equal(version, 'sillage1')
  assert.equal(origin, 'https://' + hostname)
  const call = (url: string, authorization: string, user = login) => app.inject({
    method: 'POST', url, headers: { host: hostname, 'tailscale-user-login': user, authorization },
    payload: url === CLAIM ? {} : { action: 'list' },
  })
  assert.equal((await call(CLAIM, AUTH + invitation, 'another@example.org')).statusCode, 403)
  assert.equal((await call(ACTIVITY, AUTH + invitation)).statusCode, 401)
  const result = await call(CLAIM, AUTH + invitation)
  assert.equal(result.statusCode, 200)
  assert.equal(result.headers['set-cookie'], undefined)
  assert.equal((await call(CLAIM, AUTH + invitation)).statusCode, 401)
  const access = AUTH + result.json().token
  const list = await call(ACTIVITY, access)
  assert.equal(list.statusCode, 200)
  assert.equal(list.json().writable, false)
  assert.equal(list.headers['set-cookie'], undefined)
  assert.equal(list.headers['cache-control'], 'no-store')
  assert.equal((await call(ACTIVITY, '')).statusCode, 401)
  assert.equal((await call(ACTIVITY, access, 'another@example.org')).statusCode, 403)
  // A file grant on this gate is independent of permission to post messages. The earlier
  // invitation cannot read the same file, even with the same Tailscale identity.
  const workspacePath = await mkdtemp(join(tmpdir(), 'sillage-serve-files-'))
  t.after(() => rm(workspacePath, { recursive: true, force: true }))
  await writeFile(join(workspacePath, 'readme.txt'), 'On the desktop')
  const headers = { cookie, 'content-type': 'application/json' }
  const project = await fetch(new URL('/api/projects', base), { method: 'POST', headers,
    body: JSON.stringify({ name: 'Desktop', visibility: 'private', workspacePath }) })
  assert.equal(project.status, 201)
  const { id: projectId } = await project.json() as { id: string }
  const files = await fetch(base + '/invite', { method: 'POST', headers,
    body: JSON.stringify({ label: 'Reader', projectId, files: true }) })
  assert.equal(files.status, 200)
  const reader = await call(CLAIM, AUTH + (await files.json() as { code: string }).code.split(' ')[2])
  assert.equal(reader.json().files, true)
  assert.equal(reader.json().writable, false)
  const open = (authorization: string, user = login) => app.inject({
    method: 'POST', url: ACTIVITY, headers: { host: hostname, 'tailscale-user-login': user, authorization },
    payload: { action: 'file', projectId, sessionId: null, worktreeId: null,
      request: { kind: 'open', source: 'project', path: 'readme.txt' } },
  })
  const fileAccess = AUTH + reader.json().token
  assert.equal((await open(access)).statusCode, 401)
  assert.equal((await open(fileAccess, 'another@example.org')).statusCode, 403)
  const content = await open(fileAccess)
  assert.equal(content.statusCode, 200)
  assert.equal(content.headers['cache-control'], 'no-store')
  assert.equal(content.headers['set-cookie'], undefined)
  assert.equal(content.json().result.file.editable, false)
  assert.equal(Buffer.from(content.json().result.data, 'base64').toString(), 'On the desktop')
  if (process.platform !== 'win32') {
    // Serve authenticates the upgrade too. Its login never substitutes for
    // consent to start a terminal, even for this Desktop's own browser.
    const { CHANNEL_HEADER } = await import('../src/machines/channels.js')
    const inviteShell = await fetch(base + '/invite', { method: 'POST', headers,
      body: JSON.stringify({ label: 'Terminal', projectId, writable: true, access: ['terminal'] }) })
    assert.equal(inviteShell.status, 200)
    const shell = await call(CLAIM, AUTH + (await inviteShell.json() as { code: string }).code.split(' ')[2])
    const authorization = AUTH + shell.json().token
    const terminal = await app.inject({
      method: 'POST', url: ACTIVITY, headers: { host: hostname, 'tailscale-user-login': login, authorization },
      payload: { action: 'terminal', projectId, sessionId: null, worktreeId: null, request: { kind: 'open' } },
    })
    assert.equal(terminal.statusCode, 200)
    const id = terminal.json().result.opened
    assert.ok(id)
    const connect = (user: string, value: string, origin?: string) => {
      const socket = new WebSocket('ws://127.0.0.1:' + port + CHANNEL, { origin, headers: {
        host: hostname, 'tailscale-user-login': user, authorization: value,
        [CHANNEL_HEADER]: Buffer.from(JSON.stringify({ kind: 'terminal', id })).toString('base64url'),
      } })
      t.after(() => socket.terminate())
      return socket
    }
    const other = connect('another@example.org', authorization)
    await assert.rejects(once(other, 'open'), /403/)
    await Promise.all([connect(login, fileAccess), connect(login, authorization, 'https://' + hostname)].map(async socket => {
      const [code] = await once(socket, 'close', { signal: AbortSignal.timeout(5000) })
      assert.equal(code, 4401)
    }))
    const viewer = connect(login, authorization)
    viewer.on('upgrade', res => assert.equal(res.headers['set-cookie'], undefined))
    const [frame] = await once(viewer, 'message', { signal: AbortSignal.timeout(8000) })
    assert.equal(JSON.parse(frame.toString()).t, 'ready')
    const { grants } = await (await fetch(base, { headers: { cookie } })).json() as { grants: { id: string; label: string }[] }
    const grant = grants.find(entry => entry.label === 'Terminal')
    assert.ok(grant)
    const cut = once(viewer, 'close', { signal: AbortSignal.timeout(5000) })
    assert.equal((await fetch(base + '/grants/' + grant.id, { method: 'DELETE', headers: { cookie } })).status, 204)
    await cut
    assert.equal(services.terminals.find(projectId, id), null)
  }
  gate.mock.restore()
  assert.equal((await open(fileAccess)).statusCode, 403)
  assert.equal((await call(ACTIVITY, access)).statusCode, 403)
})
