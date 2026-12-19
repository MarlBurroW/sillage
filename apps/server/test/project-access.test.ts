import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { canReadConversation } from '../src/conversations/access.js'
import { EventLog } from '../src/events/event-log.js'
import { canReadProject, findReadableProject, readableProjectsFilter, requireReadableProject } from '../src/projects/access.js'
import { searchMessages } from '../src/search/search-messages.js'

/**
 * The project read rule (card 327): its owner, or anyone once it is shared; being an
 * administrator adds nothing. It replaced some thirty hand-written copies that agreed on the rule
 * and differed on archived projects, so each shape is checked here with every archived policy a
 * caller may name.
 */
const USERS = ['owner', 'member', 'admin'] as const

async function harness(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'sillage-project-access-'))
  const { db, sqlite } = openDatabase(join(root, 'test.db'))
  t.after(async () => { sqlite.close(); await rm(root, { recursive: true, force: true }) })
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  for (const id of USERS) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', isAdmin: id === 'admin', createdAt: 1 }).run()
  const project = (id: string, visibility: 'shared' | 'private', archivedAt: number | null = null) =>
    db.insert(projects).values({ id, name: id, ownerId: 'owner', visibility, archivedAt, workspacePath: join(root, id), createdAt: 1 }).run()
  project('shared', 'shared')
  project('private', 'private')
  project('archived-shared', 'shared', 7)
  project('archived-private', 'private', 7)
  return db
}

/** Who reads each project: archiving changes nothing to the rule itself, only to what callers do with it. */
const READERS: Record<string, readonly string[]> = {
  shared: USERS,
  private: ['owner'],
  'archived-shared': USERS,
  'archived-private': ['owner'],
  missing: [],
}

test('every shape of the project read rule answers alike, and each archived policy does what it says', async (t) => {
  const db = await harness(t)
  for (const [id, readers] of Object.entries(READERS)) {
    const row = db.select().from(projects).all().find((project) => project.id === id)
    const archived = row !== undefined && row.archivedAt !== null
    for (const user of USERS) {
      const readable = readers.includes(user)
      const label = `${user} on ${id}`
      if (row) assert.equal(canReadProject(row, user), readable, label)

      assert.equal(findReadableProject(db, id, user, { archived: 'include' })?.id, readable ? id : undefined, label)
      assert.equal(findReadableProject(db, id, user, { archived: 'exclude' })?.id, readable && !archived ? id : undefined, label)

      // Unreadable is missing, whatever the policy: a private project's existence stays hidden.
      if (!readable) {
        for (const policy of ['include', 'exclude', 'refuse'] as const) {
          assert.throws(() => requireReadableProject(db, id, user, { archived: policy }), { statusCode: 404, code: 'project_not_found' }, `${label}, ${policy}`)
        }
        continue
      }
      assert.equal(requireReadableProject(db, id, user, { archived: 'include' }).id, id, label)
      if (archived) {
        assert.throws(() => requireReadableProject(db, id, user, { archived: 'exclude' }), { statusCode: 404, code: 'project_not_found' }, label)
        assert.throws(() => requireReadableProject(db, id, user, { archived: 'refuse' }), { statusCode: 409, code: 'project_archived', params: { name: id } }, label)
      } else {
        assert.equal(requireReadableProject(db, id, user, { archived: 'exclude' }).id, id, label)
        assert.equal(requireReadableProject(db, id, user, { archived: 'refuse' }).id, id, label)
      }
    }
  }

  // The list filter keeps the same projects as the row check.
  for (const user of USERS) {
    for (const includeArchived of [true, false]) {
      const listed = db.select({ id: projects.id }).from(projects).where(readableProjectsFilter(user, { includeArchived })).all().map((row) => row.id).sort()
      const expected = db.select().from(projects).all()
        .filter((project) => canReadProject(project, user) && (includeArchived || project.archivedAt === null))
        .map((project) => project.id).sort()
      assert.deepEqual(listed, expected, `${user}, includeArchived ${includeArchived}`)
    }
  }
  assert.deepEqual(db.select({ id: projects.id }).from(projects).where(readableProjectsFilter('member', { includeArchived: false })).all(), [{ id: 'shared' }])
})

test('message search finds what the conversation read rule lets each account open', async (t) => {
  const db = await harness(t)
  const log = new EventLog(db)
  const conversation = (id: string, projectId: string | null, userId: string) => {
    db.insert(conversations).values({ id, projectId, userId, agent: 'codex', config: '{}', title: id, status: 'idle', createdAt: 1, updatedAt: 1 }).run()
    log.append(id, { type: 'message.completed', messageId: `m-${id}`, role: 'user', parentToolCallId: null, blocks: [{ type: 'text', text: 'lighthouse keeper notes' }] })
  }
  conversation('in-shared', 'shared', 'owner')
  conversation('member-in-shared', 'shared', 'member')
  conversation('in-private', 'private', 'owner')
  // Written while the project was shared: its author loses it with the project.
  conversation('member-in-private', 'private', 'member')
  conversation('in-archived-shared', 'archived-shared', 'owner')
  conversation('owner-personal', null, 'owner')
  conversation('member-personal', null, 'member')

  const all = db.select({ id: conversations.id }).from(conversations).all().map((row) => row.id)
  for (const user of USERS) {
    const found = searchMessages(db, user, 'lighthouse', 50).map((row) => row.conversationId).sort()
    assert.deepEqual(found, all.filter((id) => canReadConversation(db, id, user)).sort(), user)
  }
  assert.deepEqual(searchMessages(db, 'admin', 'lighthouse', 50).map((row) => row.conversationId).sort(), ['in-archived-shared', 'in-shared', 'member-in-shared'])
})
