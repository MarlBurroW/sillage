import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { cardIssues, cards, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { parseCardReferences } from '@sillage/protocol'
import { migrateCardReferenceSyntax, rewrite } from '../src/board/card-reference-syntax.js'

test('card references are written card:12; a bare #12 is a pull request or an issue', () => {
  assert.deepEqual(parseCardReferences('card:3, la PR #14, card:3 again, scorecard:5, https://x.test/card:6, #7'), [3])
})

test('the rewrite keeps code, unknown numbers and colors', () => {
  const known = new Set([2, 3])
  assert.equal(
    rewrite('Voir #2 et #9, `#3`, #3.\n```\n#2\n```\ncouleur #222 et (#3)', known),
    'Voir card:2 et #9, `#3`, card:3.\n```\n#2\n```\ncouleur #222 et (card:3)',
  )
})

test('old descriptions move to card:n once, GitHub-tracked cards keep #n', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-card-refs-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  t.after(() => sqlite.close())
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'Owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'p', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  const card = (number: number, description: string) =>
    db.insert(cards).values({ id: `c${number}`, projectId: 'p', number, title: `T${number}`, description, column: 'todo', createdBy: 'owner', createdAt: 1, updatedAt: 1 }).run()
  card(1, 'Dépend de #2')
  card(2, 'Issue body: see #1')
  db.insert(cardIssues).values({ cardId: 'c2', projectId: 'p', repo: 'acme/app', number: 8, url: 'https://github.com/acme/app/issues/8', title: 'T2', state: 'open', remoteUpdatedAt: new Date().toISOString() }).run()

  assert.equal(migrateCardReferenceSyntax(db), 1)
  const description = (id: string) => db.select().from(cards).where(eq(cards.id, id)).get()!.description
  assert.equal(description('c1'), 'Dépend de card:2')
  assert.equal(description('c2'), 'Issue body: see #1')

  // Later #n were written on purpose: the pass never runs again.
  db.update(cards).set({ description: 'PR #2' }).where(eq(cards.id, 'c1')).run()
  assert.equal(migrateCardReferenceSyntax(db), 0)
  assert.equal(description('c1'), 'PR #2')
})
