import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { browserProfiles, conversationBrowserProfiles, conversations, openDatabase, runMigrations, users } from '@sillage/db'
import { DEFAULT_CLAUDE_CONFIG } from '@sillage/protocol'
import { eq } from 'drizzle-orm'
import type { AgentRegistry } from '../src/agents/registry.js'
import type { BrowserManager } from '../src/browser/manager.js'
import type { Config } from '../src/config.js'
import { EventLog } from '../src/events/event-log.js'
import { GitAccessRequests } from '../src/git-credentials/access-requests.js'
import { GitCredentialStore } from '../src/git-credentials/store.js'
import { AgentRequests } from '../src/sessions/agent-requests.js'
import type { SessionManager } from '../src/sessions/session-manager.js'

/**
 * A personal discussion has no project, yet its MCP server lists the browser profile and Git
 * access tools: the daemon used to refuse them all with "Select a target project".
 */
async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-personal-tools-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'test.sqlite')
  const { db, sqlite } = openDatabase(dbPath)
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(conversations).values({
    id: 'self', projectId: null, userId: 'owner', title: 'Discussion', agent: 'claude', config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), status: 'idle',
    createdAt: 1, updatedAt: Date.now(),
  }).run()
  db.insert(browserProfiles).values({ id: 'perso', name: 'Perso', ownerId: 'owner', projectId: null, createdAt: 1, updatedAt: 1 }).run()

  const sessions = {
    statusBus: new EventEmitter(),
    async sendMessage() {},
    async releaseRunner() { return true },
    notifyRequest() {},
  } as unknown as SessionManager
  const log = new EventLog(db)
  const requests = new AgentRequests({ db, config: { server: { publicUrl: 'http://sillage.test' } } as Config }, sessions, {} as AgentRegistry, undefined, undefined, undefined, undefined, log)
  // Only what the profile tools touch: the session has its browser tools, and switching drops its connection.
  requests.setBrowsers({ agentToolsGiven: () => true, resetConversation() {}, close: async () => {} } as unknown as BrowserManager)
  requests.setGitAccess(new GitAccessRequests(log, sessions, new GitCredentialStore(db, randomBytes(32)), () => false))

  // Through the real MCP server, started as a personal discussion's.
  const mcp = async (name: string, args: object) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
      env: { ...process.env, SILLAGE_MCP_DB: dbPath, SILLAGE_MCP_PROJECT: '', SILLAGE_MCP_PERSONAL: '1', SILLAGE_MCP_CONVERSATION: 'self', SILLAGE_MCP_MEMORY_ROOT: dir, SILLAGE_MCP_USER: 'owner' },
    })
    let stdout = ''
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) + '\n')
    const deadline = Date.now() + 10000
    while (!stdout.includes('\n') && Date.now() < deadline) {
      await requests.sweep()
      await new Promise((done) => setTimeout(done, 50))
    }
    child.kill()
    return JSON.parse(stdout).result as { content: { text: string }[]; isError?: boolean }
  }
  return { db, mcp }
}

test('a personal discussion lists and uses its owner’s browser profiles', async (t) => {
  const { db, mcp } = await harness(t)
  const listed = await mcp('list_browser_profiles', {})
  assert.equal(listed.isError, undefined, listed.content[0]!.text)
  assert.match(listed.content[0]!.text, /Perso/)

  const used = await mcp('use_browser_profile', { profile: 'Perso' })
  assert.equal(used.isError, undefined, used.content[0]!.text)
  assert.match(used.content[0]!.text, /now act in browser profile “Perso”/)
  assert.equal(db.select().from(conversationBrowserProfiles).where(eq(conversationBrowserProfiles.conversationId, 'self')).get()?.profileId, 'perso')
})

test('a personal discussion asks for Git access', async (t) => {
  const { mcp } = await harness(t)
  const asked = await mcp('request_git_access', { remote: 'https://github.com/example/repo.git' })
  assert.equal(asked.isError, undefined, asked.content[0]!.text)
  assert.doesNotMatch(asked.content[0]!.text, /target project/)
})
