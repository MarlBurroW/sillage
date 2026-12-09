import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import { DEFAULT_CLAUDE_CONFIG } from '@sillage/protocol'
import type { AgentRegistry } from '../src/agents/registry.js'
import type { Config } from '../src/config.js'
import { EventLog } from '../src/events/event-log.js'
import { GitAccessRequests, pendingGitAccess, remoteHost, GitAccessRefusal } from '../src/git-credentials/access-requests.js'
import { GitCredentialStore } from '../src/git-credentials/store.js'
import { AgentRequests } from '../src/sessions/agent-requests.js'
import type { SessionManager } from '../src/sessions/session-manager.js'

/**
 * `request_git_access`: an agent whose git command failed for want of a token posts a card; the
 * answer stores the token in the owner's Git access and tells the agent to retry.
 */
async function harness(t: TestContext, { ghGetsToken = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-git-access-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'test.sqlite')
  const { db, sqlite } = openDatabase(dbPath)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'project', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  db.insert(conversations).values({
    id: 'self', projectId: 'project', userId: 'owner', title: 'Session', agent: 'claude', config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), status: 'idle',
    createdAt: 1, updatedAt: Date.now(),
  }).run()

  const sent: string[] = []
  const released: string[] = []
  const sessions = {
    statusBus: new EventEmitter(),
    async sendMessage(_to: string, _id: string, text: string) { sent.push(text) },
    async releaseRunner(id: string) { released.push(id); return true },
    notifyRequest() {},
  } as unknown as SessionManager
  const log = new EventLog(db)
  const credentials = new GitCredentialStore(db, randomBytes(32))
  const access = new GitAccessRequests(log, sessions, credentials, () => ghGetsToken)
  const requests = new AgentRequests({ db, config: {} as Config }, sessions, {} as AgentRegistry, undefined, undefined, undefined, undefined, log)
  requests.setGitAccess(access)

  // Through the real MCP server, as an agent calls it.
  const mcp = async (args: object) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
      env: { ...process.env, SILLAGE_MCP_DB: dbPath, SILLAGE_MCP_PROJECT: 'project', SILLAGE_MCP_CONVERSATION: 'self' },
    })
    let stdout = ''
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'request_git_access', arguments: args } }) + '\n')
    const deadline = Date.now() + 10000
    while (!stdout.includes('\n') && Date.now() < deadline) {
      await requests.sweep()
      await new Promise((done) => setTimeout(done, 50))
    }
    child.kill()
    return JSON.parse(stdout).result as { content: { text: string }[]; isError?: boolean }
  }
  return { log, credentials, access, sent, released, mcp }
}

test('a token serves https remotes only: ssh remotes are refused with the reason', () => {
  assert.equal(remoteHost('https://github.com/MarlBurroW/sillage.git'), 'github.com')
  assert.equal(remoteHost('https://oauth2@GitLab.Example.com:8443/team/app.git'), 'gitlab.example.com')
  assert.throws(() => remoteHost('git@github.com:MarlBurroW/sillage.git'), (err: Error) => err instanceof GitAccessRefusal && /SSH/.test(err.message))
  assert.throws(() => remoteHost('ssh://git@github.com/MarlBurroW/sillage.git'), GitAccessRefusal)
  assert.throws(() => remoteHost('not a remote'), GitAccessRefusal)
})

test('the agent posts one card at a time, from a host or a remote, and is told to end its turn', async (t) => {
  const { log, mcp } = await harness(t)
  const missing = await mcp({})
  assert.equal(missing.isError, true)
  assert.match(missing.content[0]!.text, /`host`.*`remote`/)
  assert.equal((await mcp({ host: 'https://github.com/x' })).isError, true, 'a URL is not a host')

  const posted = await mcp({ remote: 'https://github.com/MarlBurroW/sillage.git', reason: 'git push refusé : aucun jeton' })
  assert.equal(posted.isError, undefined, posted.content[0]?.text)
  assert.match(posted.content[0]!.text, /add an access token for github\.com.*End your turn/)
  const pending = pendingGitAccess(log, 'self')
  assert.deepEqual({ host: pending?.host, reason: pending?.reason, replace: pending?.replace }, { host: 'github.com', reason: 'git push refusé : aucun jeton', replace: false })

  const twice = await mcp({ host: 'gitlab.com' })
  assert.equal(twice.isError, true)
  assert.match(twice.content[0]!.text, /already asked/)
})

test('a host that already has a token asks to replace it', async (t) => {
  const { log, credentials, access } = await harness(t)
  credentials.put('owner', 'github.com', 'x-access-token', 'ghp_old')
  access.request({ id: 'self', userId: 'owner' }, { host: 'GitHub.com', reason: 'refusing to allow a Personal Access Token to create or update workflow' })
  assert.equal(pendingGitAccess(log, 'self')?.replace, true)
  assert.equal(pendingGitAccess(log, 'self')?.host, 'github.com')
})

test('the answer closes the card and tells the agent; gh gets the token by a restart only when Sillage gives it', async (t) => {
  for (const ghGetsToken of [false, true]) {
    const { log, access, sent, released } = await harness(t, { ghGetsToken })
    access.request({ id: 'self', userId: 'owner' }, { host: 'github.com' })
    const { requestId } = pendingGitAccess(log, 'self')!
    assert.equal(await access.resolve({ id: 'self', agent: 'claude' }, 'other-request', 'added'), false)
    assert.equal(await access.resolve({ id: 'self', agent: 'claude' }, requestId, 'added'), true)
    assert.equal(pendingGitAccess(log, 'self'), null)
    assert.equal(await access.resolve({ id: 'self', agent: 'claude' }, requestId, 'added'), false, 'answered once')
    assert.match(sent[0]!, /git access added[\s\S]*Retry what failed/)
    assert.deepEqual(released, ghGetsToken ? ['self'] : [])
    assert.equal(/`gh` receives it too/.test(sent[0]!), ghGetsToken)
  }
  const { log, access, sent, released } = await harness(t, { ghGetsToken: true })
  access.request({ id: 'self', userId: 'owner' }, { host: 'gitlab.example.com' })
  await access.resolve({ id: 'self', agent: 'claude' }, pendingGitAccess(log, 'self')!.requestId, 'dismissed')
  assert.match(sent[0]!, /git access declined[\s\S]*Do not ask again/)
  assert.deepEqual(released, [])
})
