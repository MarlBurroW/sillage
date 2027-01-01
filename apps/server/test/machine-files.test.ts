import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { eq } from 'drizzle-orm'
import { conversations, worktrees } from '@sillage/db'
import {
  MACHINE_ATTACHMENT_PREFIX, MACHINE_READ_BLOCK, MACHINE_UPLOAD_BLOCK, MAX_ATTACHMENT_BYTES,
  MAX_EDITABLE_BYTES, machineReplies,
} from '@sillage/protocol'
import { matchesFileReply } from '../src/machines/files.js'
import { parseMachineAction } from '../src/machines/service.js'
import { machineFilesPair as pair } from './machine-files-support.js'

const projectId = 'project'
const sessionId = 'session'
const here = { projectId, sessionId, worktreeId: null }
const project = { kind: 'list', source: 'project', path: '', offset: 0 } as const
const read = (path: string) => ({ kind: 'read', source: 'project', path, offset: 0 }) as const

test('entry operations need an explicit grant, stay in the selected tree and reject stale confirmations', async t => {
  const { root, other, file, connect, view, link, call } = await pair(t)
  const create = { kind: 'create', path: 'a.txt', directory: false } as const
  const old = await connect(true, true)
  assert.deepEqual(await file(create, old), { kind: 'error', code: 'forbidden' })
  assert.deepEqual(await file(create, view), { kind: 'error', code: 'forbidden' })
  const limited = await connect(false, true, ['entries', 'preview', 'git', 'terminal'])
  const list = machineReplies.list.parse(await call({ action: 'list', offset: 0 }, limited))
  assert.deepEqual(list.access, ['git'])
  assert.deepEqual(await file(create, limited), { kind: 'error', code: 'forbidden' })
  assert.equal((await file(create)).kind, 'done')
  assert.deepEqual(await file(create), { kind: 'error', code: 'exists' })
  assert.equal((await file({ ...create, path: 'notes', directory: true })).kind, 'done')
  const inspect = async (path: string) => {
    const info = await file({ kind: 'inspect', path })
    assert.ok(info.kind === 'entry')
    return { path, version: info.version }
  }
  const first = await inspect(create.path)
  await writeFile(join(root, create.path), 'the new contents')
  for (const request of [{ kind: 'move', ...first, to: 'b.txt' }, { kind: 'delete', ...first }] as const) {
    assert.deepEqual(await file(request), { kind: 'error', code: 'changed' })
  }
  assert.equal((await file({ kind: 'move', ...await inspect(create.path), to: 'notes' })).kind, 'error')
  assert.equal((await file({ kind: 'move', ...await inspect(create.path), to: 'b.txt' })).kind, 'done')
  assert.equal((await file({ kind: 'move', ...await inspect('b.txt'), to: 'notes/b.txt' })).kind, 'done')
  assert.equal(await readFile(join(root, 'notes/b.txt'), 'utf8'), 'the new contents')
  await symlink(other, join(root, 'outside'), 'dir')
  await symlink(join(other, 'gone'), join(root, 'broken'))
  for (const path of ['outside/f', '.git', 'broken', 'missing/test']) {
    assert.equal((await file({ ...create, path })).kind, 'error')
    assert.equal((await file({ kind: 'move', ...await inspect('notes'), to: path })).kind, 'error')
  }
  assert.deepEqual(await readdir(other), [])
  assert.equal((await file({ kind: 'move', ...await inspect('notes'), to: 'notes/child' })).kind, 'error')
  assert.equal((await file({ kind: 'delete', ...await inspect('notes') })).kind, 'done')
  assert.deepEqual((await readdir(root)).sort(), ['broken', 'outside'])
  assert.equal((await file(create, link, { sessionId: null, worktreeId: 'tree' })).kind, 'done')
  assert.equal(await readFile(join(other, create.path), 'utf8'), '')
  for (const path of ['', '..', 'a//b', '/etc', 'a/../b', 'C:/f']) {
    assert.throws(() => parseMachineAction({ action: 'file', ...here, request: { ...create, path } }))
  }
})

test('directories are paged metadata, bound to the selected workspace and a separate file permission', async t => {
  const { root, data, file, link, plain, view, call, other, outputs, db } = await pair(t)
  for (const name of ['src', '.git']) await mkdir(join(root, name))
  await writeFile(join(root, '.git', 'config'), 'private')
  await writeFile(join(root, 'src', 'demo'), 'never in a listing')
  await writeFile(join(other, 'demo'), 'other tree')
  await writeFile(join(outputs, 'result.txt'), 'output')
  await symlink(other, join(root, 'outside'), 'dir')
  await symlink(join(root, '.git'), join(root, 'git'), 'dir')
  await symlink(join(root, 'src'), join(root, 'alias'), 'dir')
  for (let i = 0; i < 260; i++) await writeFile(join(root, String(i)), 'never in a listing')
  const listing = await file(project, view)
  assert.ok(listing.kind === 'list' && listing.entries.length === 250)
  assert.doesNotMatch(JSON.stringify(listing), /never in|\.git|outside|workspace/)
  assert.ok(!listing.entries.some(row => row.name === 'git'))
  const next = await file({ ...project, offset: 250 }, view)
  assert.ok(next.kind === 'list' && next.total === listing.total && next.entries.length === next.total - 250)
  assert.equal(machineReplies.list.parse(await call({ action: 'list', offset: 0 }, view)).files, 1)
  assert.equal(machineReplies.list.parse(await call({ action: 'list', offset: 0 }, plain)).files, undefined)
  await assert.rejects(file(project, plain))
  await assert.rejects(file(project, link, { projectId: 'elsewhere' }))
  await assert.rejects(file(project, view, { sessionId: 'unknown' }))
  await assert.rejects(file(project, link, { worktreeId: 'tree' }))
  for (const path of ['outside/demo', '.git/config', 'git/config', '../other/demo', join(other, 'demo')]) {
    assert.equal((await file(read(path))).kind, 'error')
  }
  assert.equal((await file({ ...read(join(data, 'secret')), source: 'reference' })).kind, 'error')
  const demo = await file(read('alias/demo'), view)
  assert.ok(demo.kind === 'read' && !demo.file.editable)
  const output = await file({ ...read(join(outputs, 'result.txt')), source: 'reference' })
  assert.ok(output.kind === 'read' && output.file.source === 'outputs' && !output.file.editable)
  assert.equal((await file({ ...read(join(outputs, 'result.txt')), source: 'reference' }, view, { sessionId: 'second' })).kind, 'error')
  const draft = await file(read('demo'), link, { sessionId: null, worktreeId: 'tree' })
  assert.ok(draft.kind === 'read' && Buffer.from(draft.data, 'base64').toString() === 'other tree')
  db.update(conversations).set({ worktreeId: 'tree' }).where(eq(conversations.id, sessionId)).run()
  assert.deepEqual(await file(read('demo')), draft)
  db.update(worktrees).set({ removedAt: 10 }).run()
  await assert.rejects(file(read('src/demo')))
})

test('opening a large file is metadata only and revalidating an open file avoids a second download', async t => {
  const { root, outputs, file, view, plain } = await pair(t)
  const open = { kind: 'open', path: 'example.md', source: 'project' } as const
  await writeFile(join(root, open.path), 'bonjour')
  await writeFile(join(outputs, 'résumé.md'), 'réponse')
  const paths = [open.path, 'missing.txt', join(outputs, 'résumé.md'), '../outside', join(root, 'example.md')]
  assert.deepEqual(await file({ kind: 'check', paths }), { kind: 'check', paths: [paths[0], paths[2], paths[4]] })
  await assert.rejects(file({ kind: 'check', paths }, plain))
  const initial = await file(open, view)
  assert.ok(initial.kind === 'read' && !initial.file.editable && initial.data === Buffer.from('bonjour').toString('base64'))
  const version = initial.file.version
  const refresh = { ...open, cachedVersion: version }
  assert.deepEqual(await file(refresh, view), { kind: 'unchanged', version })
  const action = { action: 'file', ...here, request: refresh } as const
  assert.ok(matchesFileReply(action, { ...here, result: initial }))
  assert.ok(!matchesFileReply(action, { ...here, result: { ...initial, offset: 1 } }))
  assert.ok(!matchesFileReply(action, { ...here, result: { kind: 'unchanged', version: 'a'.repeat(64) } }))
  for (const path of ['../main.md', '/tmp/readme', 'C:/file.md', 'a//file.md', 'alias/../test.md']) {
    assert.ok(!machineReplies.file.safeParse({ ...here, result: { ...initial, file: { ...initial.file, path, filename: path.split('/').at(-1) } } }).success)
  }
  for (const bytes of [Buffer.alloc(64), Buffer.alloc(MAX_EDITABLE_BYTES + 2, 97)]) {
    await writeFile(join(root, open.path), bytes)
    const result = await file(refresh, view)
    assert.ok(result.kind === 'download' && !('data' in result))
    assert.equal(result.file.sizeBytes, bytes.length)
    const block = await file({ ...read(open.path), version: result.file.version }, view)
    assert.ok(block.kind === 'read')
    assert.deepEqual(Buffer.from(block.data, 'base64'), bytes.subarray(0, MACHINE_READ_BLOCK))
  }
})

test('search shares names only and a picked mention is resolved by the host, including on retry', async t => {
  const { root, other, file, link, view, plain, call, timeline, picked } = await pair(t)
  await mkdir(join(root, 'src'))
  await writeFile(join(root, 'src', 'main.ts'), 'never copied')
  await writeFile(join(other, 'outside.txt'), 'outside')
  await symlink(join(other, 'outside.txt'), join(root, 'external.txt'))
  const search = { kind: 'search', query: 'main', purpose: 'files' } as const
  const result = await file(search, view)
  assert.ok(result.kind === 'search')
  assert.deepEqual(result.entries, [{ path: 'src/main.ts', isDirectory: false }])
  await assert.rejects(file(search, plain))
  const nested = await file({ ...search, query: 'src/', purpose: 'mention' })
  assert.deepEqual(nested, result)
  assert.doesNotMatch(JSON.stringify(await file({ ...search, query: 'external' })), /external.txt/)
  const { revision } = await timeline()
  assert.ok(revision)
  const post = { action: 'postFiles' as const, message: { action: 'send' as const, id: sessionId, projectId,
    text: 'Read @src/main.ts and @src/', revision, clientMessageId: randomUUID() }, attachments: [], mentions: ['src/main.ts', 'src/'] }
  await assert.rejects(call(post, plain))
  await assert.rejects(call(post, view))
  await assert.rejects(call({ ...post, mentions: ['missing.ts'] }))
  await assert.rejects(call({ ...post, message: { ...post.message, text: '@external.txt' }, mentions: ['external.txt'] }))
  assert.throws(() => parseMachineAction({ ...post, mentions: ['../outside.txt'] }))
  assert.deepEqual(picked, [])
  assert.deepEqual(await call(post, link), { id: sessionId, outcome: 'ok' })
  await rm(join(root, 'src', 'main.ts'))
  assert.deepEqual(await call(post, link), { id: sessionId, outcome: 'ok' })
  assert.deepEqual(picked, [post.mentions])
})

test('an edit is atomic, preserves permissions, checks every version and never overwrites a concurrent save', async t => {
  const { root, file, view, link, host } = await pair(t)
  const dest = join(root, 'code.ts')
  const original = 'a'.repeat(MACHINE_READ_BLOCK) + 'é'
  await writeFile(dest, original)
  await chmod(dest, 0o750)
  const start = await file(read('code.ts'))
  assert.ok(start.kind === 'read' && start.file.editable)
  const { version } = start.file
  const end = await file({ ...read('code.ts'), version, offset: MACHINE_READ_BLOCK })
  assert.ok(end.kind === 'read')
  assert.equal(Buffer.from(start.data + end.data, 'base64').toString(), original)
  const first = { kind: 'write', path: 'code.ts', transferId: randomUUID(), total: MACHINE_UPLOAD_BLOCK + 3, version,
    data: Buffer.alloc(MACHINE_UPLOAD_BLOCK, 98).toString('base64'), offset: 0 } as const
  assert.deepEqual(await file(first, view), { kind: 'error', code: 'forbidden' })
  assert.equal((await file(first)).kind, 'part')
  assert.equal(await readFile(dest, 'utf8'), original)
  const last = { ...first, offset: MACHINE_UPLOAD_BLOCK, data: Buffer.from('€').toString('base64') }
  assert.equal((await file({ ...last, path: 'other.ts' })).kind, 'error')
  const saved = await file(last)
  assert.ok(saved.kind === 'written' && saved.file.version !== version)
  assert.equal(await readFile(dest, 'utf8'), 'b'.repeat(MACHINE_UPLOAD_BLOCK) + '€')
  assert.equal((await stat(dest)).mode & 0o777, 0o750)
  assert.deepEqual(await file({ ...read('code.ts'), offset: 1, version }), { kind: 'error', code: 'changed' })
  const fresh = { ...first, transferId: randomUUID(), version: saved.file.version }
  assert.equal((await file(fresh)).kind, 'part')
  await writeFile(dest, 'Agent')
  assert.deepEqual(await file({ ...last, version: fresh.version, transferId: fresh.transferId }), { kind: 'error', code: 'changed' })
  assert.equal(await readFile(dest, 'utf8'), 'Agent')
  assert.deepEqual(await readdir(root), ['code.ts'])
  assert.throws(() => parseMachineAction({ action: 'file', ...here, request: { ...first, total: MAX_EDITABLE_BYTES + 1 } }))
  assert.equal((await file(first)).kind, 'part')
  host.remove('one', 'grants', host.list('one', null).grants[0]!.id)
  await assert.rejects(file(last, link))
  assert.equal(await readFile(dest, 'utf8'), 'Agent')
})

test('attachments stay on the host, bound to grant and destination, including on receipt retries', async t => {
  const { file, link, view, call, sent, attachments, connect, timeline, plain, root } = await pair(t)
  const first = { kind: 'upload', filename: 'photo.png', transferId: randomUUID(), total: MACHINE_UPLOAD_BLOCK + 1,
    data: Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(MACHINE_UPLOAD_BLOCK - 8)]).toString('base64'), offset: 0 } as const
  assert.deepEqual(await file(first, view), { kind: 'error', code: 'forbidden' })
  assert.equal((await file(first)).kind, 'part')
  const last = { ...first, offset: MACHINE_UPLOAD_BLOCK, data: 'YQ==' }
  assert.equal((await file(last, link, { sessionId: 'second' })).kind, 'error')
  const uploaded = await file(last)
  assert.ok(uploaded.kind === 'attached' && uploaded.attachment.inlineImage)
  const photo = uploaded.attachment
  const get = { ...read(photo.id), source: 'attachment' } as const
  assert.equal((await file(get)).kind, 'error')
  const filename = 'Pièce jointe.md'
  await writeFile(join(root, filename), 'original')
  const copy = await file({ kind: 'attach', source: 'project', path: filename })
  assert.ok(copy.kind === 'attached')
  await writeFile(join(root, filename), 'edited')
  const { revision } = await timeline()
  assert.ok(revision)
  const post = { action: 'postFiles' as const, message: { action: 'send' as const, id: sessionId, projectId, text: '',
    revision, clientMessageId: randomUUID() }, attachments: [copy.attachment, photo] }
  await assert.rejects(call(post, await connect(true, true)))
  await assert.rejects(call({ ...post, attachments: [photo, photo] }))
  await assert.rejects(call({ ...post, message: { ...post.message, id: 'second' } }))
  await assert.rejects(call({ ...post, attachments: [{ ...photo, proof: 'a'.repeat(64) }] }))
  assert.equal(sent.length, 0)
  assert.deepEqual(await call(post), { id: sessionId, outcome: 'ok' })
  assert.deepEqual(await call(post), { id: sessionId, outcome: 'ok' })
  await assert.rejects(call({ ...post, attachments: [photo] }))
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0]!.map(row => row.filename), [filename, 'photo.png'])
  assert.equal(await readFile(sent[0]![0]!.path, 'utf8'), 'original')
  const received = await file(get, view)
  assert.ok(received.kind === 'read' && !received.file.editable && received.data === first.data + last.data)
  assert.equal((await file(get, link, { sessionId: 'second' })).kind, 'error')
  for (const key of [view, link]) {
    const rows = JSON.stringify((await timeline(key)).page?.items)
    assert.ok(rows.includes(MACHINE_ATTACHMENT_PREFIX + photo.id))
    assert.ok(rows.includes(filename))
    assert.doesNotMatch(rows, /\/api\/|sillage-linked-files|proof/)
  }
  assert.ok(!JSON.stringify(await timeline(plain)).includes(photo.id))
  assert.ok(!JSON.stringify(await timeline(link, false)).includes(photo.id))
  await file({ kind: 'discard', attachment: photo })
  assert.equal(attachments.get(photo.id)?.conversationId, sessionId)
})

test('interrupted transfers can be cancelled, invalid encodings, oversized files and binary edits are refused', async t => {
  const { file, root, attachments, view } = await pair(t)
  const upload = { kind: 'upload', filename: 'large.dat', total: MAX_ATTACHMENT_BYTES, transferId: randomUUID(),
    data: Buffer.alloc(MACHINE_UPLOAD_BLOCK).toString('base64'), offset: 0 } as const
  assert.equal((await file(upload)).kind, 'part')
  assert.equal((await file({ ...upload, offset: upload.total, data: '' })).kind, 'error')
  await file({ kind: 'cancel', transferId: upload.transferId })
  assert.equal((await file({ ...upload, offset: MACHINE_UPLOAD_BLOCK })).kind, 'error')
  assert.throws(() => parseMachineAction({ action: 'file', ...here, request: { ...upload, total: MAX_ATTACHMENT_BYTES + 1 } }))
  assert.throws(() => parseMachineAction({ action: 'file', ...here, request: { ...upload, filename: '../../a' } }))
  assert.equal((await file({ ...upload, total: 1, data: 'AB==' })).kind, 'error')
  const empty = await file({ ...upload, total: 0, data: '' })
  assert.ok(empty.kind === 'attached')
  assert.ok(attachments.get(empty.attachment.id))
  assert.equal((await file({ kind: 'discard', attachment: empty.attachment }, view)).kind, 'error')
  await file({ kind: 'discard', attachment: empty.attachment })
  assert.equal(attachments.get(empty.attachment.id), undefined)
  for (const bytes of [Buffer.alloc(64), Buffer.of(0xff), Buffer.alloc(MAX_EDITABLE_BYTES + 1, 97)]) {
    await writeFile(join(root, 'binary'), bytes)
    const result = await file(read('binary'))
    assert.ok(result.kind === 'read')
    assert.equal((await file({ kind: 'write', path: 'binary', version: result.file.version, offset: 0,
      total: 0, transferId: randomUUID(), data: '' })).kind, 'error')
    assert.equal((await stat(join(root, 'binary'))).size, bytes.length)
  }
})
