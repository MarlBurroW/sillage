import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isNativeOpenPath } from '@sillage/protocol'
import { canReveal, isLocalRequest, openCommand, parseAppList } from '../src/native-open.js'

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
