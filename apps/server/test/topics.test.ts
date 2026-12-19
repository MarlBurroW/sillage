import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { cards, conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import type { CardDto, TopicDto } from '@sillage/protocol'
import { registerCardRoutes } from '../src/http/routes/cards.js'
import { registerTopicRoutes } from '../src/http/routes/topics.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { AppEvents } from '../src/events/app-events.js'
import type { Config } from '../src/config.js'
import type { AttachmentStore } from '../src/attachments/store.js'

// Topics: a project's named groups of sessions and cards, managed by anyone working in it.
async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-topics-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  for (const id of ['owner', 'member', 'outsider']) {
    db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
  }
  // `shared` is open to every account; `private` only to its owner.
  for (const id of ['shared', 'private']) {
    db.insert(projects).values({ id, name: id, workspacePath: dir, ownerId: 'owner', visibility: id === 'shared' ? 'shared' : 'private', createdAt: 1 }).run()
    db.insert(cards).values({ id: `${id}-card`, projectId: id, number: 1, title: 'Ticket', column: 'todo', createdBy: 'owner', createdAt: 1, updatedAt: 1 }).run()
  }
  for (const [id, projectId, userId] of [['owner-session', 'shared', 'owner'], ['member-session', 'shared', 'member'], ['private-session', 'private', 'owner']] as const) {
    db.insert(conversations).values({ id, projectId, userId, title: id, agent: 'claude', config: '{}', status: 'idle', cardId: id === 'owner-session' ? 'shared-card' : null, createdAt: 1, updatedAt: 1 }).run()
  }
  const app = Fastify()
  app.addHook('onRequest', async (request) => {
    const userId = request.headers.authorization
    if (userId) request.user = db.select().from(users).where(eq(users.id, userId)).get()
  })
  registerErrorHandler(app)
  const events = new AppEvents()
  let lists = 0
  events.on('listsChanged', () => { lists += 1 })
  registerCardRoutes(app, { db, config: {} as Config }, {} as AttachmentStore)
  registerTopicRoutes(app, { db, config: {} as Config }, { events })
  t.after(() => app.close())
  const call = async <T>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object, user = 'owner') => {
    const response = await app.inject({ method, url, payload, headers: { authorization: user } })
    return { status: response.statusCode, body: (response.body ? response.json() : null) as T }
  }
  const topicOf = (id: string) => db.select({ topicId: conversations.topicId }).from(conversations).where(eq(conversations.id, id)).get()?.topicId
  return { db, call, topicOf, lists: () => lists }
}

test('topics: case-insensitive names, rotating colours, new ones first, explicit order', async (t) => {
  const { call } = await harness(t)
  const kafka = await call<TopicDto>('POST', '/api/projects/shared/topics', { name: '  Migration   Kafka ' })
  assert.equal(kafka.status, 201)
  assert.equal(kafka.body.name, 'Migration Kafka')
  assert.equal((await call('POST', '/api/projects/shared/topics', { name: 'migration kafka' })).status, 409)
  const postgres = await call<TopicDto>('POST', '/api/projects/shared/topics', { name: 'PostgreSQL' })
  assert.notEqual(kafka.body.color, postgres.body.color)
  // A new topic opens first among the headings, under the sessions without one.
  const listed = await call<TopicDto[]>('GET', '/api/projects/shared/topics')
  assert.deepEqual(listed.body.map((topic) => topic.name), ['PostgreSQL', 'Migration Kafka'])

  const reordered = await call<TopicDto[]>('POST', '/api/projects/shared/topics/order', { ids: [kafka.body.id, postgres.body.id] })
  assert.deepEqual(reordered.body.map((topic) => topic.name), ['Migration Kafka', 'PostgreSQL'])
  // The order lists every topic once: a partial list would leave positions ambiguous.
  assert.equal((await call('POST', '/api/projects/shared/topics/order', { ids: [kafka.body.id] })).status, 400)

  const renamed = await call<TopicDto[]>('PATCH', `/api/topics/${kafka.body.id}`, { name: 'Kafka', color: '#e5665f' })
  assert.deepEqual(renamed.body.map((topic) => [topic.name, topic.color]), [['Kafka', '#E5665F'], ['PostgreSQL', postgres.body.color]])
  assert.equal((await call('PATCH', `/api/topics/${kafka.body.id}`, { name: 'postgresql' })).status, 409)
})

test('topics: sessions and cards are filed, then freed when their topic goes', async (t) => {
  const { db, call, topicOf, lists } = await harness(t)
  const topic = (await call<TopicDto>('POST', '/api/projects/shared/topics', { name: 'Astreinte' })).body
  const foreign = (await call<TopicDto>('POST', '/api/projects/private/topics', { name: 'Ailleurs' })).body

  assert.equal((await call('PUT', '/api/conversations/owner-session/topic', { topicId: topic.id })).status, 204)
  assert.equal(topicOf('owner-session'), topic.id)
  // A topic of another project is refused and leaves the session where it was.
  assert.equal((await call('PUT', '/api/conversations/owner-session/topic', { topicId: foreign.id })).status, 404)
  assert.equal(topicOf('owner-session'), topic.id)

  const card = await call<CardDto>('PATCH', '/api/cards/shared-card', { topicId: topic.id })
  assert.equal(card.body.topicId, topic.id)
  // The card's sessions carry their own topic, which may differ from the card's.
  assert.equal(card.body.conversations[0]?.topicId, topic.id)
  assert.equal((await call('PATCH', '/api/cards/shared-card', { topicId: foreign.id })).status, 404)
  const created = await call<CardDto>('POST', '/api/projects/shared/cards', { title: 'Alerte disque', topicId: topic.id })
  assert.equal(created.body.topicId, topic.id)

  const before = lists()
  await call('DELETE', `/api/topics/${topic.id}`)
  assert.ok(lists() > before, 'other members are told to refresh')
  assert.equal(topicOf('owner-session'), null)
  assert.deepEqual(db.select({ topicId: cards.topicId }).from(cards).where(eq(cards.projectId, 'shared')).all().map((row) => row.topicId), [null, null])
  assert.equal((await call('PUT', '/api/conversations/owner-session/topic', { topicId: null })).status, 204)
})

test('topics: members of a shared project manage them and file any session; outsiders see nothing', async (t) => {
  const { call, topicOf } = await harness(t)
  // Organising work is not configuration: the owner-only rule does not apply, as for card tags.
  const made = await call<TopicDto>('POST', '/api/projects/shared/topics', { name: 'Kafka' }, 'member')
  assert.equal(made.status, 201)
  assert.equal((await call('PATCH', `/api/topics/${made.body.id}`, { name: 'Kafka v2' }, 'member')).status, 200)
  // A member files the owner's session too, as anyone reorders the shared list.
  assert.equal((await call('PUT', '/api/conversations/owner-session/topic', { topicId: made.body.id }, 'member')).status, 204)
  assert.equal(topicOf('owner-session'), made.body.id)

  for (const [method, url, payload] of [
    ['GET', '/api/projects/private/topics', undefined],
    ['POST', '/api/projects/private/topics', { name: 'Intrus' }],
    ['PUT', '/api/conversations/private-session/topic', { topicId: null }],
  ] as const) {
    assert.equal((await call(method, url, payload, 'member')).status, 404, `${method} ${url}`)
  }
  const secret = (await call<TopicDto>('POST', '/api/projects/private/topics', { name: 'Privé' })).body
  assert.equal((await call('PATCH', `/api/topics/${secret.id}`, { name: 'Vu' }, 'outsider')).status, 404)
  assert.equal((await call('DELETE', `/api/topics/${secret.id}`, undefined, 'outsider')).status, 404)
  assert.equal((await call('DELETE', `/api/topics/${made.body.id}`, undefined, 'member')).status, 200)
})
