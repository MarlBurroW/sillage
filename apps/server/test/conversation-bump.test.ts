import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { asc, eq } from 'drizzle-orm'
import { conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { bumpConversation } from '../src/conversations/bump.js'

test('writing in a conversation moves it to the top of its own list only', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sillage-bump-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())

  const user = (id: string) => ({ id, username: id, displayName: id, passwordHash: '', isAdmin: false, createdAt: 1 })
  db.insert(users).values([user('owner'), user('other')]).run()
  const project = (id: string) => ({ id, name: id, workspacePath: join(dir, id), ownerId: 'owner', visibility: 'private' as const, createdAt: 1 })
  db.insert(projects).values([project('nimbus'), project('atlas')]).run()
  const conversation = (id: string, projectId: string | null, position: number, userId = 'owner') =>
    ({ id, projectId, userId, title: id, agent: 'claude' as const, config: '{}', status: 'idle' as const, position, createdAt: 1, updatedAt: 1 })
  db.insert(conversations).values([
    conversation('a', 'nimbus', 0),
    conversation('b', 'nimbus', 1),
    conversation('old', 'nimbus', 2),
    conversation('elsewhere', 'atlas', -10),
    conversation('mine', null, 0),
    conversation('theirs', null, -5, 'other'),
  ]).run()

  const row = (id: string) => db.select().from(conversations).where(eq(conversations.id, id)).get()!
  const order = (projectId: string) =>
    db.select({ id: conversations.id }).from(conversations).where(eq(conversations.projectId, projectId))
      .orderBy(asc(conversations.position)).all().map((entry) => entry.id)

  // An old session the user resumes jumps above the current ones; other projects are untouched.
  assert.equal(bumpConversation(db, row('old')), true)
  assert.deepEqual(order('nimbus'), ['old', 'a', 'b'])
  assert.equal(row('elsewhere').position, -10)

  // Already first: nothing changes, so no list refresh is needed.
  assert.equal(bumpConversation(db, row('old')), false)
  assert.deepEqual(order('nimbus'), ['old', 'a', 'b'])

  // A tie for first place is not "first": the bumped row must end up alone on top.
  db.update(conversations).set({ position: -1 }).where(eq(conversations.id, 'a')).run()
  assert.equal(bumpConversation(db, row('a')), true)
  assert.deepEqual(order('nimbus'), ['a', 'old', 'b'])

  // Personal discussions are ranked per owner: another account's lower position does not count.
  assert.equal(bumpConversation(db, row('mine')), false)
})
