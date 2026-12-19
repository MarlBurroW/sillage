import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { canReadConversation, readableConversation } from '../src/conversations/access.js'

/**
 * `canReadConversation` (WebSocket hub, browser, previews…) used to live in the conversations
 * route beside `readableConversation` (the routes' 404). Card 327 kept both shapes over one
 * filter: this matrix pins that they answer alike, and that archiving and the admin flag change
 * nothing.
 */
test('the yes-or-no read check and the loading read check agree on every case', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'sillage-conversation-access-'))
  const { db, sqlite } = openDatabase(join(root, 'test.db'))
  t.after(async () => { sqlite.close(); await rm(root, { recursive: true, force: true }) })
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  for (const id of ['owner', 'member', 'admin']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', isAdmin: id === 'admin', createdAt: 1 }).run()
  for (const [id, visibility] of [['shared', 'shared'], ['private', 'private']] as const) {
    db.insert(projects).values({ id, name: id, ownerId: 'owner', visibility, workspacePath: join(root, id), instructionsMode: 'repo', memoryMode: 'native', turnCheckpoints: false, createdAt: 1 }).run()
  }
  const conversation = (id: string, projectId: string | null, userId: string, archivedAt: number | null = null) =>
    db.insert(conversations).values({ id, projectId, userId, agent: 'codex', config: '{}', title: id, status: 'idle', archivedAt, createdAt: 1, updatedAt: 1 }).run()
  conversation('in-shared', 'shared', 'owner')
  conversation('member-in-shared', 'shared', 'member', 7)
  conversation('in-private', 'private', 'owner')
  conversation('archived-in-private', 'private', 'owner', 7)
  // Written while the project was shared: its author loses it with the project.
  conversation('member-in-private', 'private', 'member')
  conversation('personal', null, 'owner')

  const expected: Record<string, string[]> = {
    'in-shared': ['owner', 'member', 'admin'],
    'member-in-shared': ['owner', 'member', 'admin'],
    'in-private': ['owner'],
    'archived-in-private': ['owner'],
    'member-in-private': ['owner'],
    personal: ['owner'],
    missing: [],
  }
  for (const [id, readers] of Object.entries(expected)) {
    for (const user of ['owner', 'member', 'admin']) {
      const allowed = readers.includes(user)
      assert.equal(canReadConversation(db, id, user), allowed, `${user} on ${id}`)
      if (allowed) assert.equal(readableConversation(db, id, user).id, id)
      else assert.throws(() => readableConversation(db, id, user), { statusCode: 404, code: 'conversation_not_found' }, `${user} on ${id}`)
    }
  }
})
