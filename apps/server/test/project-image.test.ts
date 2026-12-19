import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import { eq } from 'drizzle-orm'
import { agentRequests, conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import type { ProjectDto } from '@sillage/protocol'
import type { AgentRegistry } from '../src/agents/registry.js'
import { liveSessionContext } from '../src/agents/overview.js'
import type { AttachmentStore } from '../src/attachments/store.js'
import type { CloneJobs } from '../src/clone-jobs.js'
import type { Config } from '../src/config.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerProjectRoutes } from '../src/http/routes/projects.js'
import { AgentRequests } from '../src/sessions/agent-requests.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import type { TerminalManager } from '../src/terminals/terminal-manager.js'
import { AppEvents, type ListsChange } from '../src/events/app-events.js'

const SVG = '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8"/></svg>'
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])

async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-project-image-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'test.sqlite')
  const { db, sqlite } = openDatabase(dbPath)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  for (const id of ['owner', 'member']) db.insert(users).values({ id, username: id, displayName: id, passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'project', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  // The image tool acts for the session's account, which must own the project.
  db.insert(conversations).values({
    id: 'c', projectId: 'project', userId: 'owner', agent: 'claude', title: 'c', status: 'idle', config: '{}', createdAt: 1, updatedAt: 1,
  } as typeof conversations.$inferInsert).run()

  const app = Fastify()
  await app.register(multipart)
  app.addHook('preHandler', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, 'owner')).get()
  })
  registerErrorHandler(app)
  const ctx = { db, config: { paths: { data: dir } } as Config }
  const events = new AppEvents()
  const announced: ListsChange[] = []
  events.on('listsChanged', (change) => announced.push(change))
  registerProjectRoutes(app, ctx, { attachments: {} as AttachmentStore, cloneJobs: {} as CloneJobs, terminals: { aliveCount: () => 0 } as unknown as TerminalManager, events })
  t.after(() => app.close())

  const upload = (content: Buffer | string) => {
    const boundary = 'sillage-test'
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="logo"\r\ncontent-type: application/octet-stream\r\n\r\n`),
      Buffer.from(content),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ])
    return app.inject({
      method: 'PUT', url: '/api/projects/project/image', payload,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    })
  }
  const listed = async () => (await app.inject({ url: '/api/projects' })).json<ProjectDto[]>()[0]!

  // The daemon writes what the tool asks for: sweep its requests while the MCP server waits.
  const requests = new AgentRequests(ctx, { sessions: {} as SessionManager, registry: {} as AgentRegistry, events })
  const mcp = async (args: object) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
      env: { ...process.env, SILLAGE_MCP_DB: dbPath, SILLAGE_MCP_PROJECT: 'project', SILLAGE_MCP_CONVERSATION: 'c' },
      cwd: dir,
    })
    let stdout = ''
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'set_project_image', arguments: args } }) + '\n')
    const deadline = Date.now() + 10_000
    while (!stdout.includes('\n') && Date.now() < deadline) {
      await requests.sweep()
      await new Promise((done) => setTimeout(done, 50))
    }
    child.kill()
    return JSON.parse(stdout).result as { content: { text: string }[]; isError?: boolean }
  }
  /** A request filed as if by a session's MCP server, settled by one sweep. */
  const request = async (conversationId: string, payload: object) => {
    const id = `request-${Math.random()}`
    db.insert(agentRequests).values({ id, projectId: 'project', conversationId, kind: 'set_project_image', payload: JSON.stringify(payload), createdAt: Date.now() }).run()
    await requests.sweep()
    return db.select().from(agentRequests).where(eq(agentRequests.id, id)).get()!
  }
  const overview = (sillageMcp = true) =>
    liveSessionContext(db, { projectId: 'project', conversationId: 'c', sillageMcp, activity: sillageMcp })

  return { db, dir, app, upload, listed, mcp, request, overview, announced }
}

test('image envoyée par une personne : servie, versionnée, puis retirée', async (t) => {
  const { app, upload, listed, announced } = await harness(t)
  assert.equal((await listed()).image, null)

  assert.equal((await upload('pas une image')).statusCode, 400)
  assert.equal((await upload(Buffer.alloc(1024 * 1024 + 1, 1))).statusCode, 400)
  assert.deepEqual(announced, [])

  const response = await upload(SVG)
  assert.equal(response.statusCode, 200, response.body)
  // Other tabs show the new image in their project lists.
  assert.deepEqual(announced, [{ reach: 'shared', kinds: ['projects'] }])
  const image = (await listed()).image
  assert.ok(image)
  assert.equal(image.provisional, false)

  const served = await app.inject({ url: image.url })
  assert.equal(served.statusCode, 200)
  assert.equal(served.headers['content-type'], 'image/svg+xml')
  assert.match(String(served.headers['content-security-policy']), /sandbox/)
  assert.equal(served.body, SVG)

  assert.equal((await app.inject({ method: 'DELETE', url: '/api/projects/project/image' })).statusCode, 204)
  assert.equal((await listed()).image, null)
  assert.equal((await app.inject({ url: image.url })).statusCode, 404)
  assert.equal(announced.length, 2)
  // Nothing left to remove: nothing to announce.
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/projects/project/image' })).statusCode, 204)
  assert.equal(announced.length, 2)
})

test("rappel aux agents : absent, puis provisoire, puis plus rien", async (t) => {
  const { dir, upload, listed, mcp, overview, announced } = await harness(t)

  assert.match(overview() ?? '', /has no image/)
  // Without actionable tools, reminders add only noise.
  assert.equal(overview(false), null)

  await writeFile(join(dir, 'notes.txt'), 'rien à voir')
  assert.match((await mcp({ path: join(dir, 'notes.txt') })).content[0]!.text, /not a recognized image/)
  assert.match((await mcp({ path: join(dir, 'absent.png') })).content[0]!.text, /Cannot read/)
  await writeFile(join(dir, 'huge.png'), Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]))
  assert.match((await mcp({ path: join(dir, 'huge.png') })).content[0]!.text, /too large/)
  assert.match(overview() ?? '', /has no image/)
  assert.deepEqual(announced, [])

  await writeFile(join(dir, 'draft.svg'), SVG)
  assert.equal((await mcp({ path: join(dir, 'draft.svg'), provisional: true })).isError, undefined)
  assert.equal((await listed()).image?.provisional, true)
  assert.match(overview() ?? '', /provisional/)
  // Set by the daemon, so other tabs hear of it like an upload.
  assert.deepEqual(announced, [{ reach: 'shared', kinds: ['projects'] }])

  // A relative path names a file of the session's directory, not of the daemon's.
  await writeFile(join(dir, 'logo.png'), PNG)
  assert.equal((await mcp({ path: 'logo.png' })).isError, undefined)
  assert.equal((await listed()).image?.provisional, false)
  assert.doesNotMatch(overview() ?? '', /has no image|provisional/)

  // User-selected images replace agent images and are never provisional.
  await mcp({ path: join(dir, 'draft.svg'), provisional: true })
  assert.equal((await upload(PNG)).statusCode, 200)
  assert.doesNotMatch(overview() ?? '', /has no image|provisional/)
})

test('the daemon holds the image rule itself, whatever an MCP server let through', async (t) => {
  const { db, dir, request, listed, announced } = await harness(t)
  db.insert(conversations).values({
    id: 'c-member', projectId: 'project', userId: 'member', agent: 'claude', title: 'c', status: 'idle', config: '{}', createdAt: 1, updatedAt: 1,
  } as typeof conversations.$inferInsert).run()
  db.update(projects).set({ visibility: 'shared' }).where(eq(projects.id, 'project')).run()
  await writeFile(join(dir, 'logo.svg'), SVG)

  const refused = await request('c-member', { path: join(dir, 'logo.svg') })
  assert.equal(refused.isError, true)
  assert.match(refused.result ?? '', /belongs to its owner/)
  // The daemon does not share the session's directory: a path it would resolve against its own is refused.
  assert.match((await request('c', { path: 'logo.svg' })).result ?? '', /not an absolute path/)
  assert.equal((await listed()).image, null)
  assert.deepEqual(announced, [])
})
