import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import Fastify from 'fastify'
import { eq } from 'drizzle-orm'
import { openDatabase, runMigrations, users } from '@sillage/db'
import { slugifyProjectName, type ProjectDto } from '@sillage/protocol'
import type { Config } from '../src/config.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerProjectRoutes } from '../src/http/routes/projects.js'
import { registerUserSettingsRoutes } from '../src/http/routes/user-settings.js'
import { registerFsRoutes } from '../src/http/routes/fs.js'
import type { AttachmentStore } from '../src/attachments/store.js'
import type { CloneJobs, StartCloneParams } from '../src/clone-jobs.js'
import type { TerminalManager } from '../src/terminals/terminal-manager.js'
import { readUserSettings } from '../src/settings/user-settings.js'
import { AppEvents } from '../src/events/app-events.js'

async function harness(t: TestContext, cloneJobs = {} as CloneJobs) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-projects-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'owner', passwordHash: '', isAdmin: false, createdAt: 1 }).run()

  const app = Fastify()
  app.addHook('preHandler', async (request) => {
    request.user = db.select().from(users).where(eq(users.id, 'owner')).get()
  })
  registerErrorHandler(app)
  const ctx = { db, config: { paths: { data: dir, database: join(dir, 'test.sqlite') } } as Config }
  // Exercise project creation only; other collaborators are never invoked.
  registerProjectRoutes(app, ctx, { attachments: {} as AttachmentStore, cloneJobs, terminals: { aliveCount: () => 0 } as unknown as TerminalManager, events: new AppEvents() })
  registerUserSettingsRoutes(app, ctx)
  registerFsRoutes(app, ctx as never)
  t.after(() => app.close())

  const create = (body: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: '/api/projects', payload: body })

  return { dir, db, app, create }
}

test('slug : accents, espaces et ponctuation', () => {
  assert.equal(slugifyProjectName('Mon Projet Été'), 'mon-projet-ete')
  assert.equal(slugifyProjectName('  --Sillage v2 (beta)!  '), 'sillage-v2-beta')
  assert.equal(slugifyProjectName('déjà-vu'), 'deja-vu')
  assert.equal(slugifyProjectName('...'), '')
})

test('création : nouveau dossier créé dans le parent, et parent mémorisé', async (t) => {
  const { dir, db, app, create } = await harness(t)
  const parent = join(dir, 'projects')
  await mkdir(parent)

  const response = await create({ name: 'Mon Projet', parentDir: parent, directory: 'mon-projet' })
  assert.equal(response.statusCode, 201, response.body)
  const project = response.json<ProjectDto>()
  assert.equal(project.workspacePath, join(parent, 'mon-projet'))
  assert.equal((await stat(project.workspacePath)).isDirectory(), true)
  assert.equal(readUserSettings(db, 'owner').projectsDir, parent)

  const settings = await app.inject({ url: '/api/me/settings' })
  assert.equal(settings.json().projectsDir, parent)

  // Another same-named project targets occupied directories: reject without overwriting.
  await mkdir(join(parent, 'mon-projet', 'src'))
  const duplicate = await create({ name: 'Mon Projet', parentDir: parent, directory: 'mon-projet' })
  assert.equal(duplicate.statusCode, 409)

  // Existing empty directories are allowed, like a preliminary mkdir.
  await mkdir(join(parent, 'vide'))
  const empty = await create({ name: 'Vide', parentDir: parent, directory: 'vide' })
  assert.equal(empty.statusCode, 201, empty.body)
})

test('création : un parent qui est déjà un projet n’est pas mémorisé, et le listage le signale', async (t) => {
  const { dir, db, app, create } = await harness(t)
  // The devtools/devtools mistake: the project itself chosen as "Projects folder".
  const project = join(dir, 'devtools')
  await mkdir(project)
  await writeFile(join(project, 'package.json'), '{}')

  const browse = await app.inject({ url: `/api/fs/browse?path=${encodeURIComponent(project)}` })
  assert.equal(browse.json().looksLikeProject, true)
  const plain = await app.inject({ url: `/api/fs/browse?path=${encodeURIComponent(dir)}` })
  assert.equal(plain.json().looksLikeProject, false)
  // One that holds files alone lists no folder, and is not free for all that.
  assert.deepEqual([browse.json().entries.length, browse.json().empty], [0, false])
  await mkdir(join(dir, 'free'))
  assert.equal((await app.inject({ url: `/api/fs/browse?path=${encodeURIComponent(join(dir, 'free'))}` })).json().empty, true)

  const response = await create({ name: 'devtools', parentDir: project, directory: 'devtools' })
  assert.equal(response.statusCode, 201, response.body)
  assert.equal(readUserSettings(db, 'owner').projectsDir, null)
})

test('création : garde-fous sur le nom de dossier et le parent', async (t) => {
  const { dir, create } = await harness(t)
  const parent = join(dir, 'projects')
  await mkdir(parent)

  for (const directory of ['../evasion', 'a/b', '.hidden']) {
    const response = await create({ name: 'X', parentDir: parent, directory })
    assert.equal(response.statusCode, 400, `${directory}: ${response.body}`)
  }
  // A missing parent is created one level deep (the proposed ~/projects on a fresh machine), never more.
  const missing = await create({ name: 'X', parentDir: join(dir, 'absent', 'plus-loin'), directory: 'x' })
  assert.equal(missing.statusCode, 400)
  assert.equal(existsSync(join(dir, 'absent')), false)
  const fresh = await create({ name: 'Neuf', parentDir: join(dir, 'neuf'), directory: 'neuf' })
  assert.equal(fresh.statusCode, 201, fresh.body)
  assert.ok(existsSync(join(dir, 'neuf', 'neuf')))
  const relative = await create({ name: 'X', parentDir: 'relative', directory: 'x' })
  assert.equal(relative.statusCode, 400)
})

test('création : le chemin libre existant fonctionne toujours, sans toucher au dossier mémorisé', async (t) => {
  const { dir, db, create } = await harness(t)
  const elsewhere = join(dir, 'ailleurs', 'repo')
  await mkdir(elsewhere, { recursive: true })

  const response = await create({ name: 'Ailleurs', workspacePath: elsewhere })
  assert.equal(response.statusCode, 201, response.body)
  assert.equal(response.json<ProjectDto>().workspacePath, elsewhere)
  assert.equal(readUserSettings(db, 'owner').projectsDir, null)

  const missing = await create({ name: 'Absent', workspacePath: join(dir, 'nope') })
  assert.equal(missing.statusCode, 400)
})

test('réglages : projectsDir se pose et se retire par PATCH', async (t) => {
  const { dir, app } = await harness(t)
  const set = await app.inject({ method: 'PATCH', url: '/api/me/settings', payload: { projectsDir: dir } })
  assert.equal(set.statusCode, 200)
  assert.equal(set.json().projectsDir, dir)
  const clear = await app.inject({ method: 'PATCH', url: '/api/me/settings', payload: { projectsDir: null } })
  assert.equal(clear.json().projectsDir, null)
})

test('épingle : personnelle, idempotente, et reflétée dans la liste', async (t) => {
  const { dir, app, create } = await harness(t)
  const parent = join(dir, 'projects')
  await mkdir(parent)
  const project = (await create({ name: 'Épinglé', parentDir: parent, directory: 'epingle' })).json<ProjectDto>()
  assert.equal(project.pinned, false)

  for (let i = 0; i < 2; i++) {
    const pin = await app.inject({ method: 'PUT', url: `/api/projects/${project.id}/pin` })
    assert.equal(pin.statusCode, 200, pin.body)
  }
  let list = (await app.inject({ method: 'GET', url: '/api/projects' })).json<ProjectDto[]>()
  assert.equal(list.find((entry) => entry.id === project.id)?.pinned, true)

  const unpin = await app.inject({ method: 'DELETE', url: `/api/projects/${project.id}/pin` })
  assert.equal(unpin.statusCode, 200, unpin.body)
  list = (await app.inject({ method: 'GET', url: '/api/projects' })).json<ProjectDto[]>()
  assert.equal(list.find((entry) => entry.id === project.id)?.pinned, false)

  const missing = await app.inject({ method: 'PUT', url: '/api/projects/nope/pin' })
  assert.equal(missing.statusCode, 404)
})

test('sample and clone creation keep the selected folders independent of their new repository', async (t) => {
  let pendingClone: StartCloneParams | undefined
  const cloneJobs = {
    start(params: StartCloneParams) {
      pendingClone = params
      return { id: 'job', status: 'running' }
    },
  } as unknown as CloneJobs
  const { app, dir } = await harness(t, cloneJobs)
  const path = join(dir, 'experiment')
  await mkdir(path)
  const folders = async (id: string) => (await app.inject(`/api/projects/${id}/folders`)).json()
  const sample = await app.inject({
    method: 'POST', url: '/api/projects/sample', payload: { parentDir: dir, folderPaths: [path] },
  })
  assert.equal(sample.statusCode, 201, sample.body)
  assert.equal((await folders(sample.json().id))[0]?.path, path)

  const clone = await app.inject({
    method: 'POST', url: '/api/projects/clone',
    payload: { url: 'https://github.com/example/repo.git', name: 'Clone', parentDir: dir, directory: 'repo', folderPaths: [path] },
  })
  assert.equal(clone.statusCode, 202, clone.body)
  assert.ok(pendingClone)
  await mkdir(pendingClone.destination)
  const created = await pendingClone.createProject()
  assert.equal((await folders(created))[0]?.path, path)
})
