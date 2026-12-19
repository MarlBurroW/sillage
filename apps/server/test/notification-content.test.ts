import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import multipart from '@fastify/multipart'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { attachments, notificationRecords, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { NOTIFICATION_MAX_ATTACHMENT_BYTES, NOTIFICATION_MAX_MARKDOWN_CHARS, type NotificationRecordRef, type PushPayload } from '@sillage/protocol'
import { AttachmentStore } from '../src/attachments/store.js'
import type { Config } from '../src/config.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerAttachmentRoutes } from '../src/http/routes/attachments.js'
import { NotificationContentError, Notifications, type NotificationFile, type OutgoingNotification } from '../src/notifications/dispatcher.js'
import type { PushService } from '../src/push/push-service.js'

/** The smallest valid PNG: its signature is what marks a file as an image. */
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000' + '1f15c4890000000d49444154789c6300010000000500010d0a2db40000000049454e44ae426082', 'hex')

async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-notification-content-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  for (const id of ['owner', 'other']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'Nimbus', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  const store = new AttachmentStore(db, join(dir, 'attachments'))
  const pushed: PushPayload[] = []
  const records: NotificationRecordRef[] = []
  const notifications = new Notifications(db, { notify: async (_user: string, payload: PushPayload) => { pushed.push(payload); return [] } } as unknown as PushService, {
    attachments: store,
    presence: {
      visibleEndpoints: () => new Set(),
      watchesVisibly: () => false,
      toast: (_userId, _notification, record) => { if (record) records.push(record) },
      decisionsChanged: () => {},
    },
  })
  const app = Fastify()
  await app.register(multipart)
  app.addHook('preHandler', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user'] ?? 'owner'))).get()
  })
  registerErrorHandler(app)
  registerAttachmentRoutes(app, store, { db, config: {} as Config })
  t.after(() => app.close())
  const files = () => db.select().from(attachments).all()
  return { db, store, notifications, pushed, records, app, files }
}

/** A notification as a future producer would write it: its own text, a summary line for the push, files. */
const report = (attachmentsSent: NotificationFile[], tag = 'store-watch', markdown = 'The **extension** is live: [store page](https://example.test/sillage).'): OutgoingNotification => ({
  kind: 'scheduleFailed',
  source: { type: 'schedule', id: 'watch' },
  projectId: 'project',
  markdown,
  attachments: attachmentsSent,
  push: { title: 'Store watch', body: 'The extension is live.', url: '/p/project/schedules/watch', tag, kind: 'scheduleFailed' },
  toast: { kind: 'scheduleFailed', taskId: 'watch', projectId: 'project', taskName: 'Store watch', error: null },
})

test('rich notifications: the text and copies of the files stay with the notification', async (t) => {
  const { notifications, pushed, records, files } = await harness(t)
  await notifications.dispatch('owner', report([
    { filename: 'listing.png', content: PNG },
    { filename: '../../reports/summary.txt', content: Buffer.from('Published at 14:02.\n') },
  ]))

  const [kept] = notifications.list('owner', null).notifications
  assert.equal(kept!.markdown, 'The **extension** is live: [store page](https://example.test/sillage).')
  assert.equal(kept!.body, 'The extension is live.', 'The plain line stays for pushes and toasts')
  assert.deepEqual(kept!.attachments.map((file) => [file.filename, file.mimeType, file.inlineImage]), [
    ['listing.png', 'image/png', true],
    ['summary.txt', 'text/plain', false],
  ], 'A name is shown and downloaded, never a path into someone’s tree')
  for (const row of files()) {
    assert.equal(row.notificationId, kept!.id)
    assert.equal(row.userId, 'owner', 'The recipient’s own copy')
    assert.ok(existsSync(row.storagePath))
  }
  assert.deepEqual(records[0]!.attachments?.map((file) => file.filename), ['listing.png', 'summary.txt'], 'The toast can show the first image')
  assert.equal(JSON.stringify(pushed[0]).includes('listing'), false, 'A push stays plain text')
})

test('rich notifications: over the limits, nothing is kept or sent, and the producer hears why', async (t) => {
  const { notifications, pushed, files } = await harness(t)
  const tooMany = Array.from({ length: 6 }, (_, index) => ({ filename: `f${index}.txt`, content: Buffer.from('x') }))
  await assert.rejects(notifications.dispatch('owner', report(tooMany)), NotificationContentError)
  await assert.rejects(notifications.dispatch('owner', report([{ filename: 'big.bin', content: Buffer.alloc(NOTIFICATION_MAX_ATTACHMENT_BYTES + 1) }])), /larger than 10 MB/)
  await assert.rejects(notifications.dispatch('owner', report([{ filename: 'empty.txt', content: Buffer.alloc(0) }])), /empty/)
  await assert.rejects(notifications.dispatch('owner', report([], 'long', 'x'.repeat(NOTIFICATION_MAX_MARKDOWN_CHARS + 1))), /characters long/)
  assert.equal(notifications.list('owner', null).notifications.length, 0)
  assert.equal(files().length, 0)
  assert.equal(pushed.length, 0)
})

test('rich notifications: a repeat replaces the files it merges into', async (t) => {
  const { notifications, files } = await harness(t)
  await notifications.dispatch('owner', report([{ filename: 'first.txt', content: Buffer.from('1') }]))
  const before = files()
  await notifications.dispatch('owner', report([{ filename: 'second.txt', content: Buffer.from('2') }]))
  assert.equal(notifications.list('owner', null).notifications.length, 1)
  assert.deepEqual(files().map((row) => row.filename), ['second.txt'])
  assert.equal(existsSync(before[0]!.storagePath), false, 'The replaced copy leaves the disk')
})

test('rich notifications: only the recipient reads the files, and nobody deletes them from the history', async (t) => {
  const { notifications, app, store } = await harness(t)
  await notifications.dispatch('owner', report([{ filename: 'summary.txt', content: Buffer.from('Published.\n') }]))
  const [file] = notifications.list('owner', null).notifications[0]!.attachments
  const read = await app.inject({ url: `/api/attachments/${file!.id}` })
  assert.equal(read.statusCode, 200)
  assert.equal(read.body, 'Published.\n')
  assert.equal((await app.inject({ url: `/api/attachments/${file!.id}`, headers: { 'x-user': 'other' } })).statusCode, 403)
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/attachments/${file!.id}` })).statusCode, 400)
  assert.deepEqual(store.listClaimable('owner', [file!.id]), [], 'A message cannot claim a notification’s file')
})

test('rich notifications: files leave the disk with their notification, purged or deleted with its project', async (t) => {
  const { db, notifications, store, files } = await harness(t)
  await notifications.dispatch('owner', report([{ filename: 'old.txt', content: Buffer.from('old') }], 'old'))
  const [kept] = files()
  // Ninety-one days later.
  const old = Date.now() - 91 * 86_400_000
  db.update(notificationRecords).set({ updatedAt: old }).run()
  db.update(attachments).set({ createdAt: old }).run()
  assert.equal(await store.purgeOrphans(), 0, 'Still a notification’s file: no orphan')
  assert.equal(notifications.purge(), 1)
  assert.equal(files()[0]!.notificationId, null, 'The purge leaves the file to the orphan collection')
  assert.equal(await store.purgeOrphans(), 1)
  assert.equal(existsSync(kept!.storagePath), false)

  await notifications.dispatch('owner', report([{ filename: 'new.txt', content: Buffer.from('new') }], 'new'))
  db.delete(projects).where(eq(projects.id, 'project')).run()
  assert.equal(db.select().from(notificationRecords).all().length, 0)
  assert.equal(files()[0]!.notificationId, null, 'Deleting the project frees the file for collection rather than failing on it')
})

test('rich notifications: a message sent again keeps its files, and deleting it removes them', async (t) => {
  const { notifications, pushed, records, files } = await harness(t)
  const sent = () => [{ filename: 'listing.png', content: PNG }]
  // A check repeating itself: each run its own tag, the same text and files.
  await notifications.dispatch('owner', report(sent(), 'notice-check-1'))
  const [first] = files()
  await notifications.dispatch('owner', report(sent(), 'notice-check-2'))
  const [kept] = notifications.list('owner', null).notifications
  assert.equal(kept!.repeatCount, 2)
  assert.deepEqual(files().map((row) => row.id), [first!.id], 'The repeat costs no copy')
  assert.deepEqual(records.map((record) => record.attachments?.map((file) => file.id)), [[first!.id], [first!.id]], 'Its toast shows the files already kept')
  assert.equal(pushed[1]!.tag, 'notice-check-1')

  // Another file is another message, whatever the text.
  await notifications.dispatch('owner', report([{ filename: 'listing.png', content: Buffer.concat([PNG, Buffer.from('more')]) }], 'notice-check-3'))
  assert.equal(notifications.list('owner', null).notifications.length, 2)
  const paths = files().map((row) => row.storagePath)
  assert.equal(paths.length, 2)

  assert.equal(await notifications.delete('owner', { source: { type: 'schedule', id: 'watch' } }), 2)
  assert.equal(files().length, 0, 'Their files go with them')
  for (const path of paths) assert.equal(existsSync(path), false, path)
})

