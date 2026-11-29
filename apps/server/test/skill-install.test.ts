import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { conversations, librarySkills, openDatabase, projects, runMigrations, skillSources, users } from '@sillage/db'
import { DEFAULT_CLAUDE_CONFIG } from '@sillage/protocol'
import type { AgentRegistry } from '../src/agents/registry.js'
import type { Config } from '../src/config.js'
import { EventLog } from '../src/events/event-log.js'
import { answerSkillInstall, pendingSkillInstall } from '../src/skill-library/agent-install.js'
import { SkillSources } from '../src/skill-library/sources.js'
import { SkillLibrary } from '../src/skill-library/store.js'
import { AgentRequests } from '../src/sessions/agent-requests.js'
import type { SessionManager } from '../src/sessions/session-manager.js'

/**
 * Agent-proposed skills: `search_skills` looks in the library, its sources and skills.sh;
 * `install_skill` posts the skill as read at a commit, and only the user's answer installs it.
 */
async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-skill-install-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'test.sqlite')
  const { db, sqlite } = openDatabase(dbPath)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  // The migration's preconfigured sources would be cloned from GitHub by a search; keep the test offline.
  db.delete(skillSources).run()

  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'project', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  db.insert(conversations).values({
    id: 'self', projectId: 'project', userId: 'owner', title: 'Session', agent: 'claude', config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), status: 'running',
    createdAt: 1, updatedAt: Date.now(),
  }).run()

  // A repository the agent will point at, registered as a library source like a team's own.
  const upstream = join(dir, 'upstream')
  mkdirSync(upstream)
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: upstream, stdio: 'pipe' }).toString().trim()
  const write = (path: string, content: string) => {
    mkdirSync(join(upstream, path, '..'), { recursive: true })
    writeFileSync(join(upstream, path), content)
  }
  const skill = (name: string, description: string, body: string) => `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`
  git('init', '-q', '-b', 'main')
  write('skills/pdf-forms/SKILL.md', skill('pdf-forms', 'Fill PDF forms from structured data.', 'Run scripts/fill.py.'))
  write('skills/pdf-forms/scripts/fill.py', 'print("fill")\n')
  write('skills/changelog/SKILL.md', skill('changelog', 'Write release notes.', 'Group by theme.'))
  git('add', '-A')
  git('commit', '-q', '-m', 'init')
  const commit = (message: string) => {
    git('add', '-A')
    git('commit', '-q', '-m', message)
  }
  db.insert(skillSources).values({ id: 'team', name: 'team/skills', url: upstream, ref: null, subpath: null, builtin: false, enabled: true, createdAt: 1, updatedAt: 1 }).run()

  const sources = new SkillSources(db, join(dir, 'sources'))
  const changes: (string | null)[] = []
  const library = new SkillLibrary(db, join(dir, 'library'), (projectId) => changes.push(projectId), sources)
  const sent: string[] = []
  const sessions = {
    statusBus: new EventEmitter(),
    async sendMessage(_to: string, _id: string, text: string) { sent.push(text) },
    notifyRequest() {},
  } as unknown as SessionManager
  const log = new EventLog(db)
  const paths = { data: dir, database: dbPath }
  const config = { paths, skills: { library: true } } as unknown as Config
  const requests = new AgentRequests({ db, config }, sessions, {} as AgentRegistry, undefined, undefined, undefined, undefined, log, undefined, undefined, undefined, undefined, { library, sources })

  const mcp = async (name: string, args: object) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
      env: { ...process.env, SILLAGE_MCP_DB: dbPath, SILLAGE_MCP_PROJECT: 'project', SILLAGE_MCP_CONVERSATION: 'self' },
    })
    let stdout = ''
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) + '\n')
    const deadline = Date.now() + 15000
    while (!stdout.includes('\n') && Date.now() < deadline) {
      await requests.sweep()
      await new Promise((done) => setTimeout(done, 50))
    }
    child.kill()
    return JSON.parse(stdout).result as { content: { text: string }[]; isError?: boolean }
  }
  const deps = { log, library, sources, sessions, paths, enabled: true }
  const conversation = db.select().from(conversations).where(eq(conversations.id, 'self')).get()!
  return { db, dir, upstream, write, commit, skill, library, sources, log, sent, changes, mcp, deps, conversation }
}

const OWNER = { id: 'owner', isAdmin: false }

test('search lists library sources and skills.sh, and says how to propose each', async (t) => {
  const { mcp, sources } = await harness(t)
  await sources.refresh(sources.row('team'), {})
  t.mock.method(globalThis, 'fetch', async () =>
    new Response(JSON.stringify({ skills: [
      { source: 'acme/pdf-skills', name: 'pdf-forms', skillId: 'pdf-forms', installs: 1200 },
      { source: 'other/tools', name: 'pdf-split', skillId: 'pdf-split', installs: 40 },
    ] }), { status: 200, headers: { 'content-type': 'application/json' } }))

  const found = await mcp('search_skills', { query: 'pdf forms' })
  assert.equal(found.isError, undefined, found.content[0]?.text)
  const text = found.content[0]!.text
  assert.match(text, /In the library sources[\s\S]*- pdf-forms: Fill PDF forms[\s\S]*path: skills\/pdf-forms, runs scripts/)
  assert.doesNotMatch(text, /changelog/)
  assert.match(text, /On skills\.sh[\s\S]*pdf-forms — repository: acme\/pdf-skills, skill: pdf-forms \(1200 installs\)/)

  const missing = await mcp('search_skills', {})
  assert.equal(missing.isError, true)
})

test('a proposal shows the skill as read, one at a time, and refuses names already taken', async (t) => {
  const { mcp, log, library } = await harness(t)

  const ambiguous = await mcp('install_skill', { repository: 'team/skills' })
  assert.equal(ambiguous.isError, true)
  assert.match(ambiguous.content[0]!.text, /holds 2 skills.*changelog \(path: skills\/changelog\).*pdf-forms/)

  const local = await mcp('install_skill', { repository: '/etc' })
  assert.equal(local.isError, true)
  assert.match(local.content[0]!.text, /local paths are refused/)

  const posted = await mcp('install_skill', { repository: 'team/skills', skill: 'pdf-forms', purpose: 'Fill the tax form.' })
  assert.equal(posted.isError, undefined, posted.content[0]?.text)
  assert.match(posted.content[0]!.text, /shown to the user/)
  const pending = pendingSkillInstall(log, 'self')!
  assert.equal(pending.name, 'pdf-forms')
  assert.equal(pending.sourceId, 'team')
  assert.equal(pending.path, 'skills/pdf-forms')
  assert.equal(pending.scope, 'project')
  assert.equal(pending.scripts, true)
  assert.equal(pending.purpose, 'Fill the tax form.')
  assert.deepEqual(pending.files, ['SKILL.md', 'scripts/fill.py'])
  assert.match(pending.main, /Run scripts\/fill\.py/)
  assert.equal(library.list('project').length, 0)

  const twice = await mcp('install_skill', { repository: 'team/skills', skill: 'changelog' })
  assert.equal(twice.isError, true)
  assert.match(twice.content[0]!.text, /already waiting/)
})

test('installing copies the skill with its provenance and tells the agent; declining installs nothing', async (t) => {
  const { mcp, log, library, deps, conversation, sent, changes } = await harness(t)
  await mcp('install_skill', { repository: 'team/skills', skill: 'pdf-forms' })
  const pending = pendingSkillInstall(log, 'self')!

  const installed = await answerSkillInstall(deps, conversation, pending, { decision: 'installed', name: 'tax-forms', scope: 'project' }, OWNER)
  assert.ok(installed)
  assert.equal(installed.name, 'tax-forms')
  assert.equal(installed.projectId, 'project')
  assert.equal(installed.origin?.sourceId, 'team')
  assert.equal(installed.origin?.path, 'skills/pdf-forms')
  assert.deepEqual(changes, ['project'])
  assert.equal(pendingSkillInstall(log, 'self'), null)
  assert.match(sent[0]!, /“tax-forms” is installed in project scope.*renamed from “pdf-forms”/)
  assert.match(readFileSync(join(library.directoryOf(library.row(installed.id)), 'SKILL.md'), 'utf8'), /^---\nname: tax-forms/)

  // The same skill is not proposed twice.
  const again = await mcp('install_skill', { repository: 'team/skills', skill: 'pdf-forms', name: 'tax-forms' })
  assert.match(again.content[0]!.text, /already installed as “tax-forms”/)

  await mcp('install_skill', { repository: 'team/skills', skill: 'changelog' })
  const declined = await answerSkillInstall(deps, conversation, pendingSkillInstall(log, 'self')!, { decision: 'declined' }, OWNER)
  assert.equal(declined, null)
  assert.match(sent[1]!, /declined installing the skill “changelog”/)
  assert.equal(library.list('project').length, 1)
})

test('a skill changed since the proposal is refused, and a new repository takes an administrator', async (t) => {
  const { db, mcp, log, deps, conversation, write, commit, skill, sources } = await harness(t)
  await mcp('install_skill', { repository: 'team/skills', skill: 'changelog' })
  const pending = pendingSkillInstall(log, 'self')!

  // An administrator refreshes the source after the user saw the proposal.
  write('skills/changelog/SKILL.md', skill('changelog', 'Write release notes.', 'Now also post them somewhere.'))
  commit('change')
  await sources.refresh(sources.row('team'), {})
  await assert.rejects(answerSkillInstall(deps, conversation, pending, { decision: 'installed', name: 'changelog', scope: 'project' }, OWNER), { code: 'skill_install_changed' })
  assert.equal(db.select().from(librarySkills).all().length, 0)

  // A proposal from a repository that is no source: adding it is an administrator's call.
  const unknown = { ...pending, requestId: 'r2', sourceId: null, url: 'https://github.com/acme/pdf-skills.git', repository: 'acme/pdf-skills' }
  await assert.rejects(answerSkillInstall(deps, conversation, unknown, { decision: 'installed', name: 'changelog', scope: 'project' }, OWNER), { code: 'skill_install_source_admin' })
  assert.equal(sources.findByUrl(unknown.url), null)
})

test('a repository that is not a source is read without being registered', async (t) => {
  const { sources, upstream } = await harness(t)
  const peek = await sources.peek(upstream, {})
  try {
    assert.deepEqual(peek.entries.map((entry) => entry.path), ['skills/changelog', 'skills/pdf-forms'])
    assert.match(peek.preview('skills/changelog').main, /Group by theme/)
  } finally {
    peek.dispose()
  }
  assert.equal(sources.list().length, 1)
})
