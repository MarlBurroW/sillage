import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { browserProfileHistory, browserProfiles, browserProfileSites, openDatabase, runMigrations, users } from '@sillage/db'
import { BrowserHistory, historyEntry } from '../src/browser/history.js'

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-browser-history-'))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'u', username: 'u', displayName: 'u', passwordHash: '', isAdmin: false, createdAt: 1 }).run()
  db.insert(browserProfiles).values({ id: 'p', name: 'Perso', ownerId: 'u', projectId: null, createdAt: 1, updatedAt: 1 }).run()
  return { db, history: new BrowserHistory(db), close: async () => { sqlite.close(); await rm(dir, { recursive: true, force: true }) } }
}

test('the history keeps web pages without their fragment, never an address carrying a secret', () => {
  assert.deepEqual(historyEntry('https://GitHub.com/sillage/app#readme'), { url: 'https://github.com/sillage/app', host: 'github.com' })
  assert.equal(historyEntry('about:blank'), null)
  assert.equal(historyEntry('chrome://settings'), null)
  assert.equal(historyEntry('https://github.com/login/oauth/callback?code=abc&state=x'), null)
  assert.equal(historyEntry('https://example.com/magic?token=abc'), null)
  assert.deepEqual(historyEntry('https://www.google.com/search?q=sillage'), { url: 'https://www.google.com/search?q=sillage', host: 'www.google.com' })
})

test('visits are counted per address, and titles arrive after the address', async (t) => {
  const { db, history, close } = await setup()
  t.after(close)
  history.record('p', 'https://github.com/', 'https://github.com/', 1000)
  history.record('p', 'https://github.com/#top', '', 2000)
  history.retitle('p', 'https://github.com/', 'GitHub')
  const rows = db.select().from(browserProfileHistory).all()
  assert.equal(rows.length, 1)
  assert.deepEqual([rows[0]?.visitCount, rows[0]?.title, rows[0]?.lastVisitAt], [2, 'GitHub', 2000])
})

test('suggestions: followed sites and hosts starting with the text first, then pages containing it', async (t) => {
  const { db, history, close } = await setup()
  t.after(close)
  const now = Date.now()
  db.insert(browserProfileSites).values({ id: 's', profileId: 'p', domain: 'linkedin.com', url: 'https://linkedin.com/', createdAt: 1, updatedAt: 1 }).run()
  history.record('p', 'https://www.linkedin.com/feed/', 'Feed | LinkedIn', now)
  history.record('p', 'https://github.com/sillage/app', 'Sillage app', now)
  history.record('p', 'https://github.com/', 'GitHub', now)
  history.record('p', 'https://news.ycombinator.com/item?id=1', 'GitHub is down', now)

  const git = history.suggest('p', 'git', now)
  assert.deepEqual(git.map((entry) => entry.url), ['https://github.com/', 'https://github.com/sillage/app', 'https://news.ycombinator.com/item?id=1'])
  assert.equal(git[0]?.title, 'GitHub')
  // The followed site stands for its host, `www.` or not: no second LinkedIn home.
  const lin = history.suggest('p', 'www.lin', now)
  assert.deepEqual(lin.map((entry) => [entry.kind, entry.url]), [['site', 'https://linkedin.com/'], ['history', 'https://www.linkedin.com/feed/']])
  // Nothing typed: followed sites, then the most visited hosts.
  assert.equal(history.suggest('p', '', now)[0]?.kind, 'site')
  // LIKE wildcards are text.
  assert.deepEqual(history.suggest('p', '%', now), [])
})

test('pruning drops old entries and keeps the most recent per profile', async (t) => {
  const { db, history, close } = await setup()
  t.after(close)
  const now = Date.now()
  history.record('p', 'https://old.example.com/', '', now - 100 * 86_400_000)
  for (let index = 0; index < 2005; index++) history.record('p', `https://example.com/${index}`, '', now - 2005 + index)
  history.prune(now)
  const urls = db.select({ url: browserProfileHistory.url }).from(browserProfileHistory).all().map((row) => row.url)
  assert.equal(urls.length, 2000)
  assert.ok(!urls.includes('https://old.example.com/'))
  assert.ok(!urls.includes('https://example.com/0') && urls.includes('https://example.com/2004'))
  assert.equal(history.clear('p'), 2000)
  assert.equal(history.count('p'), 0)
})
