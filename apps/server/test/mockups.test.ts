import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { AttachmentStore } from '../src/attachments/store.js'
import { conversationOutputsRoot, ensureConversationOutputsDir } from '../src/conversations/outputs.js'
import { EventLog } from '../src/events/event-log.js'
import type { AppContext } from '../src/http/context.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerFileRoutes } from '../src/http/routes/files.js'
import { mockupPage } from '../src/mockups/page.js'
import { messageFileTargets } from '../src/mockups/markdown.js'
import { MessageFileStore, mockupsRoot } from '../src/mockups/store.js'

/** One private and one shared project of `owner`, a conversation in each, and the journal freezing what messages show. */
async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-mockups-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const data = join(dir, 'data')
  const workspace = join(dir, 'workspace')
  await mkdir(workspace, { recursive: true })
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  t.after(() => sqlite.close())
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  for (const id of ['owner', 'member']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
  for (const id of ['private', 'shared'] as const) {
    db.insert(projects).values({ id, name: id, workspacePath: workspace, ownerId: 'owner', visibility: id, createdAt: 1 }).run()
    db.insert(conversations).values({ id: `${id}-session`, projectId: id, userId: 'owner', title: id, agent: 'claude', config: '{}', status: 'idle', createdAt: 1, updatedAt: 1 }).run()
  }
  const root = conversationOutputsRoot(data)
  const write = async (conversationId: string, name: string, html: string) => {
    const file = join(ensureConversationOutputsDir(root, conversationId), name)
    await writeFile(file, html)
    return file
  }
  const log = new EventLog(db)
  const store = new MessageFileStore(db, data)
  log.subscribeAll((entry) => store.observe(entry))
  const say = (conversationId: string, messageId: string, text: string, role: 'assistant' | 'user' = 'assistant') =>
    log.append(conversationId, { type: 'message.completed', messageId, role, blocks: [{ type: 'text', text }], parentToolCallId: null })
  const app = Fastify()
  app.addHook('preHandler', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, String(request.headers['x-user'] ?? 'owner'))).get()
  })
  registerErrorHandler(app)
  registerFileRoutes(app, { db, config: { paths: { data } } } as unknown as AppContext)
  t.after(() => app.close())
  const show = (path: string, message?: string, { user = 'owner', conversation = 'private-session', scheme = 'light' } = {}) =>
    app.inject({ url: `/api/conversations/${conversation}/mockup?${new URLSearchParams({ path, scheme, ...(message ? { message } : {}) })}`, headers: { 'x-user': user } })
  const image = (path: string, message: string, user: string, conversation: string) =>
    app.inject({ url: `/api/conversations/${conversation}/file/raw?${new URLSearchParams({ path, message })}`, headers: { 'x-user': user } })
  return { dir, data, workspace, db, root, write, say, show, image }
}

test('only local images and mockups displayed by Markdown are copied', () => {
  assert.deepEqual(messageFileTargets('![A](</out/my button.html>)\n![B](/out/b.htm) ![C](</out/%C3%A9.html> "title") ![shot](</out/a.png>) [link](/out/d.html) ![far](https://example.com/e.html) ![A](</out/my button.html>)'),
    ['/out/my button.html', '/out/b.htm', '/out/é.html', '/out/a.png'])
})

test('Markdown paths match the renderer for file URLs, references and escaped spaces', () => {
  assert.deepEqual(messageFileTargets([
    '![A](file:///tmp/HA%20Deck.PNG) ![B][ref] ![C](https://example.com/remote.png)',
    '', '[ref]: <./img/a (1).webp>', '', '`![not displayed](example.png)`', '', '~~~', '![code](code.svg)', '~~~',
  ].join('\n')), ['/tmp/HA Deck.PNG', 'img/a (1).webp'])
})

test('only readers of the source conversation can see its image copies in a fork', async (t) => {
  const h = await harness(t)
  const secret = await h.write('private-session', 'secret.png', 'first')
  h.say('private-session', 'm1', `![S](<${secret}>)`)
  h.db.update(projects).set({ workspacePath: h.dir }).where(eq(projects.id, 'shared')).run()
  h.say('shared-session', 'm1', `![S](<${secret}>)`)
  await unlink(secret)
  assert.equal((await h.image(secret, 'm1', 'member', 'private-session')).statusCode, 404)
  assert.equal((await h.image(secret, 'm1', 'member', 'shared-session')).statusCode, 404)
  assert.equal((await h.image(secret, 'm1', 'owner', 'shared-session')).body, 'first')
  const outside = join(h.dir, 'elsewhere.png')
  await writeFile(outside, 'outside')
  await symlink(outside, join(h.workspace, 'linked.png'))
  h.say('private-session', 'm2', '![L](linked.png)')
  assert.equal((await h.image('linked.png', 'm2', 'owner', 'private-session')).statusCode, 404)
})

test('a message keeps the mockup it showed, edited or deleted since', async (t) => {
  const h = await harness(t)
  const file = await h.write('private-session', 'button.html', '<p>first</p>')
  h.say('private-session', 'm1', `![A](<${file}>)`)
  await writeFile(file, '<p>second</p>')
  h.say('private-session', 'm2', `![A](<${file}>)`)
  await unlink(file)
  const first = await h.show(file, 'm1')
  assert.equal(first.statusCode, 200)
  assert.match(first.body, /<p>first<\/p>/)
  assert.match(first.body, /"sgState":"frozen"/)
  assert.match((await h.show(file, 'm2')).body, /<p>second<\/p>/)
  const gone = await h.show(file, 'm3')
  assert.equal(gone.statusCode, 404)
  assert.match(gone.body, /"missing"/)
  // Without a copy, the file as it is.
  await writeFile(file, '<p>third</p>')
  const live = await h.show(file, 'm3')
  assert.match(live.body, /<p>third<\/p>/)
  assert.match(live.body, /"sgState":"current"/)
})

test('a project file cited by a relative path is kept too', async (t) => {
  const h = await harness(t)
  await writeFile(join(h.workspace, 'demo.html'), '<p>first</p>')
  h.say('private-session', 'm1', '![Demo](demo.html)')
  await writeFile(join(h.workspace, 'demo.html'), '<p>second</p>')
  assert.match((await h.show('demo.html', 'm1')).body, /<p>first<\/p>/)
})

test('every answer is sealed off: opaque origin, a few CDNs, nothing to fetch', async (t) => {
  const h = await harness(t)
  const file = await h.write('private-session', 'a.html', '<p>a</p>')
  for (const response of [await h.show(file), await h.show(join(h.workspace, 'absent.html'))]) {
    const policy = String(response.headers['content-security-policy'])
    assert.match(policy, /^sandbox allow-scripts allow-forms;/)
    assert.doesNotMatch(policy, /allow-same-origin|allow-popups|allow-top-navigation/)
    assert.match(policy, /default-src 'none'/)
    assert.match(policy, /connect-src 'none'/)
    assert.match(policy, /script-src [^;]*https:\/\/cdn\.tailwindcss\.com/)
    assert.equal(response.headers['referrer-policy'], 'no-referrer')
  }
  assert.equal((await h.show(join(h.workspace, 'notes.md'))).statusCode, 415)
})

test('a copy never shows more than its readers could open', async (t) => {
  const h = await harness(t)
  const secret = await h.write('private-session', 'secret.html', '<p>secret</p>')
  h.say('private-session', 'm1', `![S](<${secret}>)`)
  assert.equal((await h.show(secret, 'm1', { user: 'member' })).statusCode, 404)
  // A shared conversation citing a private one's file, even from a workspace holding both.
  h.db.update(projects).set({ workspacePath: h.dir }).where(eq(projects.id, 'shared')).run()
  h.say('shared-session', 'm1', `![S](<${secret}>)`)
  assert.equal((await h.show(secret, 'm1', { user: 'member', conversation: 'shared-session' })).statusCode, 404)
  // Its owner reads both, so a fork repeating the message finds the source's copy.
  await writeFile(secret, '<p>changed</p>')
  assert.match((await h.show(secret, 'm1', { conversation: 'shared-session' })).body, /<p>secret<\/p>/)
  // A link out of the folder is not followed.
  const outside = join(h.dir, 'elsewhere.html')
  await writeFile(outside, '<p>outside</p>')
  const link = join(h.root, 'private-session', 'link.html')
  await symlink(outside, link)
  h.say('private-session', 'm2', `![L](<${link}>)`)
  assert.equal((await h.show(link, 'm2')).statusCode, 404)
  // Nor does what the user writes freeze anything.
  h.say('private-session', 'u1', `![S](<${secret}>)`, 'user')
  await unlink(secret)
  assert.equal((await h.show(secret, 'u1')).statusCode, 404)
})

test('copies leave with their conversation', async (t) => {
  const h = await harness(t)
  const file = await h.write('private-session', 'a.html', '<p>a</p>')
  h.say('private-session', 'm1', `![A](<${file}>)`)
  await access(join(mockupsRoot(h.data), 'private-session'))
  const attachments = new AttachmentStore(h.db, join(h.data, 'attachments'), { outputs: h.root, mockups: mockupsRoot(h.data) })
  await attachments.removeForConversations(['private-session'])
  await assert.rejects(access(join(mockupsRoot(h.data), 'private-session')))
  await mkdir(join(mockupsRoot(h.data), 'ghost'))
  assert.equal(await attachments.purgeOrphanOutputs(), 1)
})

test('Sillage’s part comes first in the head, and a bare fragment gets a doctype', () => {
  const options = { state: 'frozen', scheme: 'dark' } as const
  const page = mockupPage('<!doctype html><html><head lang="fr"><style>p{}</style></head><body></body></html>', options)
  assert.match(page, /<head lang="fr"><style>html\{padding/)
  assert.ok(page.indexOf('"sgScheme":"dark"') < page.indexOf('p{}'))
  assert.match(mockupPage('<button>Go</button>', options), /^<!doctype html><meta charset="utf-8">/)
})

test('a <header> is not the head: the page’s own script is left whole', () => {
  const options = { state: 'frozen', scheme: 'dark' } as const
  const script = '<script>app.innerHTML=`<header>Title</header>`</script>'
  const page = mockupPage(`<!doctype html><html><meta charset="utf-8"><div id="app"></div>${script}</html>`, options)
  assert.match(page, /^<!doctype html><html><style>html\{padding/)
  assert.ok(page.endsWith(`<meta charset="utf-8"><div id="app"></div>${script}</html>`))
  assert.match(mockupPage('<!doctype html><header>Title</header>', options), /^<!doctype html><style>html\{padding.*<header>Title<\/header>$/s)
  assert.ok(mockupPage(`<div id="app"></div>${script}`, options).endsWith(`<div id="app"></div>${script}`))
})
