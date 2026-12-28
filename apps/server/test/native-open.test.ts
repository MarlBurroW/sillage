import assert from 'node:assert/strict'
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { isNativeOpenPath } from '@sillage/protocol'
import { canReveal, isLocalRequest, openCommand, parseAppList } from '../src/native-open.js'
import { localImages } from './fixtures/local-images.js'

test('isLocalRequest accepts a browser on this machine', () => {
  assert.equal(isLocalRequest('127.0.0.1', { host: 'localhost:5173' }), true)
  assert.equal(isLocalRequest('::1', { host: '[::1]:4317' }), true)
  assert.equal(isLocalRequest('::ffff:127.0.0.1', { host: '127.0.0.1:4317' }), true)
})

test('isLocalRequest refuses remote browsers, including through a local proxy', () => {
  assert.equal(isLocalRequest('192.168.1.20', { host: 'localhost:4317' }), false)
  assert.equal(isLocalRequest(undefined, { host: 'localhost' }), false)
  // Tailscale Serve or a reverse proxy connects from loopback with the public name.
  assert.equal(isLocalRequest('127.0.0.1', { host: 'machine.tailnet.ts.net' }), false)
  assert.equal(isLocalRequest('127.0.0.1', { host: 'localhost', 'x-forwarded-for': '100.64.0.2' }), false)
  assert.equal(isLocalRequest('127.0.0.1', { host: 'localhost', forwarded: 'for=100.64.0.2' }), false)
  assert.equal(isLocalRequest('127.0.0.1', {}), false)
})

test('parseAppList puts the default application first and drops duplicates', () => {
  const apps = parseAppList(JSON.stringify({
    fallback: '/Applications/Microsoft Word.app',
    apps: [
      { path: '/Applications/Pages.app', name: 'Pages.app' },
      { path: '/Applications/Microsoft Word.app', name: 'Microsoft Word' },
      { path: '/Applications/Pages.app', name: 'Pages' },
    ],
  }))
  assert.deepEqual(apps, [
    { path: '/Applications/Microsoft Word.app', name: 'Microsoft Word', isDefault: true },
    { path: '/Applications/Pages.app', name: 'Pages', isDefault: false },
  ])
})

test('openCommand builds the platform command', () => {
  assert.deepEqual(openCommand('/w/a.pdf', {}, 'darwin'), { command: 'open', args: ['/w/a.pdf'] })
  assert.deepEqual(openCommand('/w/a.pdf', { app: '/Applications/Preview.app' }, 'darwin'), { command: 'open', args: ['-a', '/Applications/Preview.app', '/w/a.pdf'] })
  assert.deepEqual(openCommand('/w/a.pdf', { reveal: true }, 'darwin'), { command: 'open', args: ['-R', '/w/a.pdf'] })
  assert.deepEqual(openCommand('/w/a.pdf', {}, 'linux'), { command: 'xdg-open', args: ['/w/a.pdf'] })
  assert.equal(openCommand('/w/a.pdf', { reveal: true }, 'linux'), null)
  assert.equal(openCommand('C:\\w\\a.pdf', { app: 'x' }, 'win32'), null)
  assert.equal(canReveal('linux'), false)
  assert.equal(canReveal('darwin'), true)
})

test('isNativeOpenPath covers office documents and PDFs only', () => {
  for (const path of ['report.pdf', 'out/Deck.PPTX', 'a/b/letter.docx', 'sheet.xlsx', 'old.doc']) assert.equal(isNativeOpenPath(path), true, path)
  for (const path of ['src/app.ts', 'README.md', 'pdf', '.docx', 'image.png']) assert.equal(isNativeOpenPath(path), false, path)
})

test('both native routes require a local signed-in reader and check the actual document', async (t) => {
  const fixture = await localImages()
  t.after(fixture.close)
  const { app, root } = fixture
  const base = '/api/conversations/session/files'
  const headers = { host: 'localhost:5173' }
  const proxy = { ...headers, 'x-forwarded-host': 'remote.example' }
  const list = (path: string, extra = {}) => app.inject({
    method: 'GET', url: base + '/native-apps', query: { path }, headers: { ...headers, ...extra }, remoteAddress: '127.0.0.1',
  })
  const open = (path: string, extra = {}, application?: string) => app.inject({
    method: 'POST', url: base + '/open-native', payload: { path, app: application }, headers: { ...headers, ...extra }, remoteAddress: '127.0.0.1',
  })
  await writeFile(join(root, 'report.pdf'), 'report')
  await mkdir(join(root, 'folder.pdf'))
  assert.equal((await list('report.pdf', { 'x-test-user': 'stranger' })).statusCode, 401)
  assert.equal((await open('report.pdf', { 'x-test-user': 'stranger' })).statusCode, 401)
  assert.equal((await list('report.pdf', proxy)).json().available, false)
  assert.equal((await open('report.pdf', proxy)).statusCode, 403)
  assert.equal((await open('report.pdf', {}, '/unknown.app')).statusCode, 400)
  for (const path of ['missing.pdf', 'folder.pdf']) {
    assert.equal((await list(path)).statusCode, 404)
    assert.equal((await open(path)).statusCode, 404)
  }
  if (process.platform !== 'win32') {
    await writeFile(join(root, 'notes.txt'), 'notes')
    await symlink('notes.txt', join(root, 'notes.pdf'))
    assert.equal((await list('notes.pdf')).statusCode, 415)
    assert.equal((await open('notes.pdf')).statusCode, 415)
  }
})

test('Linux opens a document as one argument and reports launcher failures', { skip: process.platform !== 'linux' }, async (t) => {
  const fixture = await localImages()
  t.after(fixture.close)
  const { app, directory, root } = fixture
  const env = process.env
  process.env = { ...env, PATH: directory, DISPLAY: ':0' }
  t.after(() => { process.env = env })
  const path = 'Q1 & Q2.pdf'
  await writeFile(join(root, path), 'report')
  const base = '/api/projects/project/files'
  const local = { headers: { host: 'localhost' }, remoteAddress: '127.0.0.1' }
  const list = () => app.inject({ ...local, method: 'GET', url: base + '/native-apps', query: { path } })
  const open = () => app.inject({ ...local, method: 'POST', url: base + '/open-native', payload: { path } })
  assert.equal((await list()).json().available, false)
  const launcher = join(directory, 'xdg-open')
  await writeFile(launcher, `#!${process.execPath}
require('node:fs').writeFileSync(__dirname + '/args', JSON.stringify(process.argv.slice(2)))
`, { mode: 0o755 })
  assert.deepEqual((await list()).json(), { available: true, apps: [], canReveal: false })
  assert.equal((await open()).statusCode, 204)
  assert.deepEqual(JSON.parse(await readFile(join(directory, 'args'), 'utf8')), [join(root, path)])
  await writeFile(launcher, `#!${process.execPath}\nprocess.exit(1)\n`)
  assert.equal((await open()).json().error.code, 'native_open_failed')
})

test('Desktop resolves files, folders and aliases without granting an HTTP launch or a remote lookup', async (t) => {
  const fixture = await localImages()
  t.after(fixture.close)
  const { app, root } = fixture
  const base = '/api/conversations/session/files'
  const headers = { host: '127.0.0.1:4317' }
  const proxy = { 'x-forwarded-host': 'remote.example' }
  const target = (path: string, extra = {}) => app.inject({
    method: 'GET', url: base + '/native-target', query: { path }, headers: { ...headers, ...extra }, remoteAddress: '127.0.0.1',
  })
  const folder = join(root, 'plugin démo')
  const name = 'Luma.streamDeckPlugin'
  const path = join(folder, name)
  await mkdir(folder)
  await writeFile(path, Buffer.from([80, 75, 0]))
  const links = (desktop: boolean, extra = {}) => app.inject({
    method: 'POST', url: base + '/exist', payload: { paths: [path, folder], desktop },
    headers: { ...headers, ...extra }, remoteAddress: '127.0.0.1',
  })
  assert.deepEqual((await links(true)).json(), { files: [path], directories: [folder], aliases: [[path, 'plugin démo/' + name]] })
  assert.deepEqual((await links(false)).json(), { files: [path] })
  assert.deepEqual((await links(true, proxy)).json(), { files: [path] })
  assert.equal((await target(path, proxy)).statusCode, 403)
  assert.equal((await target(path, { 'x-test-user': 'stranger' })).statusCode, 401)
  assert.equal((await target('../linked/.preview/image.txt')).statusCode, 400)
  assert.equal((await target('missing')).statusCode, 404)
  assert.equal((await target('plugin démo/' + name)).json().path, path)
  assert.equal((await target(folder)).json().path, folder)
  assert.equal((await target('.')).json().path, root)
  const launch = await app.inject({
    method: 'POST', url: base + '/open-native', payload: { path }, headers, remoteAddress: '127.0.0.1',
  })
  assert.equal(launch.statusCode, 415)
})
