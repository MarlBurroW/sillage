import assert from 'node:assert/strict'
import { access, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { conversations, openDatabase, projectFolders, projects, runMigrations, users } from '@sillage/db'
import { AttachmentStore } from '../src/attachments/store.js'
import { browserOutputRoot } from '../src/browser/manager.js'
import { conversationOutputsRoot, ensureConversationOutputsDir, migrateLegacyOutputsRoot, purgeOrphanOutputs } from '../src/conversations/outputs.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerFileRoutes } from '../src/http/routes/files.js'
import { registerFsRoutes } from '../src/http/routes/fs.js'
import type { AppContext } from '../src/http/context.js'
import { instructionsAppendix } from '../src/instructions/store.js'
import { writeAppSettings } from '../src/settings/app-settings.js'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')

/**
 * Two accounts; a private project and a shared one, both owned by `owner`, each with one
 * conversation; an outputs folder holding a screenshot for each conversation.
 */
async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-outputs-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const data = join(dir, 'data')
  const workspace = join(dir, 'workspace')
  await mkdir(workspace, { recursive: true })
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  t.after(() => sqlite.close())
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  for (const id of ['owner', 'member']) {
    db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
  }
  for (const [id, visibility] of [['private', 'private'], ['shared', 'shared']] as const) {
    db.insert(projects).values({ id, name: id, workspacePath: workspace, ownerId: 'owner', visibility, createdAt: 1 }).run()
    db.insert(conversations).values({ id: `${id}-session`, projectId: id, userId: 'owner', title: id, agent: 'claude', config: '{}', status: 'idle', createdAt: 1, updatedAt: 1 }).run()
  }
  const root = conversationOutputsRoot(data)
  const shot = async (conversationId: string, name = 'shot.png', content: Buffer | string = PNG) => {
    const file = join(ensureConversationOutputsDir(root, conversationId), name)
    await writeFile(file, content)
    return file
  }
  const app = Fastify()
  app.addHook('preHandler', async (request) => {
    const id = request.headers['x-user']
    if (id !== 'nobody') request.user = db.select().from(users).where(eq(users.id, String(id ?? 'owner'))).get()
  })
  registerErrorHandler(app)
  registerFileRoutes(app, { db, config: { paths: { data } } } as unknown as AppContext)
  registerFsRoutes(app, { db, config: { paths: { data } } } as unknown as AppContext)
  t.after(() => app.close())
  const raw = (path: string, user = 'owner', scope = '/api/conversations/private-session') =>
    app.inject({ url: `${scope}/file/raw?path=${encodeURIComponent(path)}`, headers: { 'x-user': user } })
  const exists = async (paths: string[], user = 'owner', scope = '/api/conversations/private-session') =>
    (await app.inject({ method: 'POST', url: `${scope}/files/exist`, payload: { paths }, headers: { 'x-user': user } })).json().files as string[]
  const read = (path: string, user = 'owner', scope = '/api/conversations/private-session') =>
    app.inject({ url: `${scope}/file?path=${encodeURIComponent(path)}`, headers: { 'x-user': user } })
  return { dir, data, db, root, workspace, app, shot, raw, read, exists }
}

test('an outputs folder image displays for readers of its conversation, from any scope', async (t) => {
  const h = await harness(t)
  const own = await h.shot('private-session')
  const shared = await h.shot('shared-session')

  assert.deepEqual(await h.exists([own, shared, '/var/tmp/private.png']), [own, shared])
  const response = await h.raw(own)
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.rawPayload, PNG)
  assert.equal(response.headers['content-type'], 'image/png')
  // The path's own conversation decides, not the conversation or project the reader is in: a
  // fork or a handoff quotes its source's images.
  assert.equal((await h.raw(own, 'owner', '/api/conversations/shared-session')).statusCode, 200)
  assert.equal((await h.raw(own, 'owner', '/api/projects/private')).statusCode, 200)
  const download = await h.app.inject({ url: `/api/conversations/private-session/file/download?path=${encodeURIComponent(own)}`, headers: { 'x-user': 'owner' } })
  assert.equal(download.statusCode, 200)
  assert.deepEqual(download.rawPayload, PNG)

  // A member reads the shared project's conversation, never the private one's.
  assert.equal((await h.raw(shared, 'member', '/api/conversations/shared-session')).statusCode, 200)
  assert.equal((await h.raw(own, 'member', '/api/conversations/shared-session')).statusCode, 404)
  assert.deepEqual(await h.exists([own, shared], 'member', '/api/conversations/shared-session'), [shared])
  assert.equal((await h.raw(own, 'nobody')).statusCode, 401)
})

test('an outputs folder opens any file for its readers, and nothing outside itself', async (t) => {
  const h = await harness(t)
  const folder = ensureConversationOutputsDir(h.root, 'private-session')
  const notes = await h.shot('private-session', 'dashboard.json', '{"panels":[]}')
  assert.deepEqual(await h.exists([notes]), [notes])
  assert.equal((await h.raw(notes)).statusCode, 415)
  const opened = await h.read(notes)
  assert.equal(opened.statusCode, 200)
  assert.equal(opened.json().content, '{"panels":[]}')
  // Readers edit it like a workspace file.
  const saved = await h.app.inject({ method: 'PUT', url: '/api/conversations/private-session/file', payload: { path: notes, content: '{}', fingerprint: opened.json().fingerprint }, headers: { 'x-user': 'owner' } })
  assert.equal(saved.statusCode, 200, saved.body)
  assert.equal(await readFile(notes, 'utf8'), '{}')
  // Everyone else learns nothing, whichever scope they ask from.
  assert.equal((await h.read(notes, 'member', '/api/conversations/shared-session')).statusCode, 404)
  assert.deepEqual(await h.exists([notes], 'member', '/api/conversations/shared-session'), [])

  // A link planted in the folder must not lead out of it.
  const outside = join(h.dir, 'outside.png')
  await writeFile(outside, PNG)
  await symlink(outside, join(folder, 'escape.png'))
  assert.equal((await h.raw(join(folder, 'escape.png'))).statusCode, 404)
  assert.deepEqual(await h.exists([join(folder, 'escape.png')]), [])

  // Folders of unknown conversations, and the media root itself, name nothing.
  const ghost = join(ensureConversationOutputsDir(h.root, 'ghost'), 'shot.png')
  await writeFile(ghost, PNG)
  assert.equal((await h.raw(ghost)).statusCode, 404)
  assert.equal((await h.raw(join(h.root, 'shot.png'))).statusCode, 404)
  assert.equal((await h.raw(join(folder, '..', 'ghost', 'shot.png'))).statusCode, 404)
})

test('a workspace that contains the data directory cannot bypass the outputs rule', async (t) => {
  const h = await harness(t)
  const own = await h.shot('private-session')
  h.db.update(projects).set({ workspacePath: h.dir, visibility: 'shared' }).where(eq(projects.id, 'shared')).run()
  assert.equal((await h.raw(own, 'member', '/api/conversations/shared-session')).statusCode, 404)
  assert.equal((await h.raw(own, 'member', '/api/projects/shared')).statusCode, 404)
})

test('outputs folders leave with their conversation', async (t) => {
  const h = await harness(t)
  await h.shot('private-session')
  await h.shot('shared-session')
  const saved = browserOutputRoot(h.data)
  for (const id of ['private-session', 'shared-session']) ensureConversationOutputsDir(saved, id)
  const attachments = new AttachmentStore(h.db, join(h.data, 'attachments'), { outputs: h.root, browserOutput: saved })
  await attachments.removeForConversations(['private-session'])
  await assert.rejects(access(join(h.root, 'private-session')))
  await assert.rejects(access(join(saved, 'private-session')), 'what its agent\'s browser saved too')
  await access(join(h.root, 'shared-session'))
  await access(join(saved, 'shared-session'))

  // A folder whose conversation vanished another way goes at the next sweep.
  ensureConversationOutputsDir(h.root, 'ghost')
  h.db.delete(conversations).where(eq(conversations.id, 'shared-session')).run()
  assert.equal(await purgeOrphanOutputs(h.db, h.root), 2)
  await assert.rejects(access(join(h.root, 'ghost')))
  await assert.rejects(access(join(h.root, 'shared-session')))
  assert.equal(await purgeOrphanOutputs(h.db, join(h.dir, 'absent')), 0)
})

test('threads written before the rename still reach their files, and the old root moves once', async (t) => {
  const h = await harness(t)
  const legacy = join(h.data, 'conversation-media')
  await mkdir(join(legacy, 'private-session'), { recursive: true })
  const old = join(legacy, 'private-session', 'shot.png')
  await writeFile(old, PNG)
  // The migration reports failures only.
  const fail = (message: string) => { throw new Error(message) }
  migrateLegacyOutputsRoot(h.data, fail)
  await access(join(h.root, 'private-session', 'shot.png'))
  assert.ok((await lstat(legacy)).isSymbolicLink())
  // Cited by its former path, the file answers from the new root.
  assert.deepEqual(await h.exists([old]), [old])
  assert.equal((await h.raw(old)).statusCode, 200)
  assert.equal((await h.raw(old, 'member', '/api/conversations/shared-session')).statusCode, 404)
  // Nothing moves a second time.
  migrateLegacyOutputsRoot(h.data, fail)
  await access(join(h.root, 'private-session', 'shot.png'))
})

test('files outside projects open while the admin setting is on, and refusals name it', async (t) => {
  const h = await harness(t)
  const elsewhere = join(h.dir, 'elsewhere')
  const attached = join(h.dir, 'attached')
  await mkdir(elsewhere)
  await mkdir(attached)
  const conf = join(elsewhere, 'grafana.json')
  const linked = join(attached, 'notes.md')
  await writeFile(conf, '{}')
  await writeFile(linked, '# notes')
  h.db.insert(projectFolders).values({ id: 'folder', projectId: 'private', path: attached }).run()
  const output = await h.shot('private-session', 'report.md', '# report')
  const openFolder = () => h.app.inject({ method: 'POST', url: '/api/explorer-folders', payload: { path: elsewhere }, headers: { 'x-user': 'owner' } })

  // On by default: the explorer already opened any folder before the setting existed.
  assert.deepEqual(await h.exists([conf, linked, output]), [conf, linked, output])
  assert.equal((await h.read(conf)).json().content, '{}')
  assert.equal((await openFolder()).statusCode, 200)
  // The kernel's pseudo-filesystems stay out either way.
  assert.equal((await h.read('/proc/self/status')).statusCode, 403)

  writeAppSettings(h.db, { outsideFiles: false })
  assert.deepEqual(await h.exists([conf, linked, output]), [linked, output])
  const refused = await h.read(conf)
  assert.equal(refused.statusCode, 403)
  assert.equal(refused.json().error.code, 'outside_files_disabled')
  assert.equal((await h.read(linked)).json().content, '# notes')
  assert.equal((await h.read(output)).json().content, '# report')
  assert.equal((await openFolder()).json().error.code, 'outside_files_disabled')
  // Relative paths keep the workspace's own answer.
  assert.equal((await h.read('../elsewhere/grafana.json')).json().error.code, 'path_outside_workspace')
})

test('agents are told where to put the files they make, and how far links reach', async (t) => {
  const h = await harness(t)
  const dir = ensureConversationOutputsDir(h.root, 'private-session')
  const appendix = instructionsAppendix(h.db, { projectId: 'private', userId: null, mode: 'repo', sillageMcp: false, outputsDir: dir }) ?? ''
  assert.ok(appendix.includes(`\`${dir}\``), appendix)
  assert.match(appendix, /\$SILLAGE_OUTPUT_DIR/)
  assert.match(appendix, /cite its path instead of pasting its content/)
  assert.match(appendix, /anywhere else|wherever the file is/)
  writeAppSettings(h.db, { outsideFiles: false })
  const closed = instructionsAppendix(h.db, { projectId: 'private', userId: null, mode: 'repo', sillageMcp: false, outputsDir: dir }) ?? ''
  assert.match(closed, /"Files outside projects" \(Settings › Files\)/)
  assert.match(closed, /copy it to the outputs folder/)
  // Angle brackets every time, on the real folder: a bare path ends at its first space.
  assert.ok(appendix.includes(`![description](<${join(dir, 'screenshot.png')}>)`), appendix)
  assert.doesNotMatch(closed, /copy it into your working directory/)
  // Without a folder (probes), copies go to the working directory.
  assert.match(instructionsAppendix(h.db, { projectId: 'private', userId: null, mode: 'repo', sillageMcp: false }) ?? '', /copy it into your working directory/)
})
