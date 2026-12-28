import assert from 'node:assert/strict'
import { symlink, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { eq } from 'drizzle-orm'
import { conversationPaths, worktrees } from '@sillage/db'
import { MAX_ATTACHMENT_BYTES } from '@sillage/protocol'
import { writeAppSettings } from '../src/settings/app-settings.js'
import { EventLog } from '../src/events/event-log.js'
import { MessageFileStore } from '../src/mockups/store.js'
import { localImages } from './fixtures/local-images.js'

test('conversation images resolve linked worktrees without changing cwd or granting other file access', async (t) => {
  const h = await localImages()
  t.after(h.close)
  const raw = (path: string, base = '/api/conversations/session') => h.app.inject({ url: `${base}/file/raw?path=${encodeURIComponent(path)}` })
  const exists = (paths: string[]) => h.app.inject({ method: 'POST', url: '/api/conversations/session/files/exist', payload: { paths } })
  const relative = '.preview/image.png'
  const absolute = join(h.linked, relative)
  // With files outside projects on, any absolute path opens; the worktree boundary is what is left
  // when an admin turns them off.
  assert.equal((await raw(join(h.other, relative))).statusCode, 200)
  writeAppSettings(h.db, { outsideFiles: false })
  assert.deepEqual((await exists([relative, absolute, join(h.other, relative), '/var/tmp/private.png'])).json().files, [relative, absolute])
  for (const path of [relative, absolute]) {
    const response = await raw(path)
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.rawPayload, h.png)
  }
  assert.equal((await raw(relative, '/api/projects/project')).statusCode, 404)
  // Refused, and the refusal names the setting so the user knows where to change it.
  const refused = await raw(join(h.other, relative))
  assert.equal(refused.statusCode, 403)
  assert.equal(refused.json().error.code, 'outside_files_disabled')
  assert.equal((await raw('../other/' + relative)).statusCode, 404)
  await symlink(join(h.other, relative), join(h.linked, 'escape.png'))
  assert.equal((await raw('escape.png')).statusCode, 404)
  assert.deepEqual((await exists(['escape.png'])).json().files, [])
  assert.equal((await h.app.inject({ url: `/api/conversations/session/file/raw?path=${encodeURIComponent(absolute)}`, headers: { 'x-test-user': 'stranger' } })).statusCode, 401)
  // Two linked trees must not silently pick different screenshots with the same name.
  h.db.insert(conversationPaths).values({ conversationId: 'session', path: h.other, lastTs: 2 }).run()
  assert.equal((await raw(relative)).statusCode, 404)
  assert.equal((await raw(absolute)).statusCode, 200)
  await writeFile(join(h.root, relative), h.png)
  assert.equal((await raw(relative)).statusCode, 200)
  h.db.update(worktrees).set({ removedAt: 3 }).where(eq(worktrees.id, 'linked')).run()
  assert.equal((await raw(absolute)).statusCode, 403)
})

test('message images outlive overwrites and linked worktrees without changing live reads', async (t) => {
  const h = await localImages()
  t.after(h.close)
  const log = new EventLog(h.db)
  t.after(() => log.thread.stop())
  const store = new MessageFileStore(h.db, h.directory)
  log.subscribeAll(entry => store.observe(entry))
  const say = (messageId: string, text: string) => log.append('session', {
    type: 'message.completed', messageId, role: 'assistant', blocks: [{ type: 'text', text }], parentToolCallId: null,
  })
  const raw = (path: string, message: string, headers = {}) => h.app.inject({
    url: '/api/conversations/session/file/raw?' + new URLSearchParams({ path, message }), headers,
  })
  const relative = '.preview/image.png'
  const file = join(h.root, 'HA Deck.svg')
  const markup = '![logo](<./HA Deck.svg>)\n\n![linked](.preview/image.png)'
  await writeFile(file, '<svg>H</svg>')
  say('one', markup)
  await writeFile(file, '<svg>X</svg>')
  say('one', markup) // another block under the same id cannot replace its first copy
  say('two', markup)
  await writeFile(file, '<svg>Y</svg>')
  const first = await raw('HA Deck.svg', 'one')
  assert.equal(first.body, '<svg>H</svg>')
  assert.match(String(first.headers['content-security-policy']), /default-src 'none'/)
  assert.equal(first.headers['x-content-type-options'], 'nosniff')
  assert.equal((await raw('HA Deck.svg', 'two')).body, '<svg>X</svg>')
  assert.equal((await raw('HA Deck.svg', 'legacy')).body, '<svg>Y</svg>')
  assert.equal((await h.app.inject({ url: '/api/projects/project/file/raw?path=HA%20Deck.svg&message=one' })).body, '<svg>Y</svg>')
  h.db.update(worktrees).set({ removedAt: 3 }).where(eq(worktrees.id, 'linked')).run()
  assert.equal((await raw(relative, 'legacy')).statusCode, 404)
  assert.deepEqual((await raw(relative, 'one')).rawPayload, h.png)
  const range = await raw(relative, 'two', { range: 'bytes=0-7' })
  assert.equal(range.statusCode, 206)
  assert.deepEqual(range.rawPayload, h.png.subarray(0, 8))
  assert.equal((await raw(relative, 'one', { 'x-test-user': 'stranger' })).statusCode, 401)
})

test('large and outside files stay live and cannot bypass changes to the admin setting', async (t) => {
  const h = await localImages()
  t.after(h.close)
  const large = join(h.root, 'large.png')
  await writeFile(large, '')
  await truncate(large, MAX_ATTACHMENT_BYTES + 1)
  const outside = join(h.other, '.preview/image.png')
  const store = new MessageFileStore(h.db, h.directory)
  store.observe({ conversationId: 'session', seq: 1, ts: Date.now(), event: {
    type: 'message.completed', messageId: 'msg', role: 'assistant', parentToolCallId: null,
    blocks: [{ type: 'text', text: `![A](large.png) ![B](<${outside}>)` }],
  } })
  await writeFile(large, 'new')
  const read = (path: string) => h.app.inject({
    url: '/api/conversations/session/file/raw?' + new URLSearchParams({ path, message: 'msg' }),
  })
  assert.equal((await read('large.png')).body, 'new')
  assert.equal((await read(outside)).statusCode, 200)
  writeAppSettings(h.db, { outsideFiles: false })
  assert.equal((await read(outside)).statusCode, 403)
})
