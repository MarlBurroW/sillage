import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { appSettings, conversations, openDatabase, projects, runMigrations, userSettings, users } from '@sillage/db'
import { DEFAULT_CLAUDE_CONFIG, disabledSillageTools, resolveAgentTools } from '@sillage/protocol'
import { builtinMcpServer } from '../src/agents/mcp-builtin.js'

type Reply = { id: number; result: { tools?: { name: string }[]; isError?: boolean; content?: { text: string }[] } }

/** Runs the built-in server over stdio with these JSON-RPC calls, as a CLI would. */
function callServer(env: Record<string, string>, calls: { name: string; arguments?: Record<string, unknown> }[]): Reply[] {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('../src/mcp/sillage-mcp.mjs', import.meta.url))], {
    env: { ...process.env, ...env }, encoding: 'utf8', timeout: 10000,
    input: [
      { jsonrpc: '2.0', id: 0, method: 'tools/list', params: {} },
      ...calls.map((call, index) => ({ jsonrpc: '2.0', id: index + 1, method: 'tools/call', params: call })),
    ].map((message) => JSON.stringify(message)).join('\n') + '\n',
  })
  assert.equal(run.status, 0, run.stderr)
  return run.stdout.trim().split('\n').map((line) => JSON.parse(line) as Reply).sort((a, b) => a.id - b.id)
}

test('agents search and read the bundled user guide, with this instance’s addresses', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-guide-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'test.sqlite')
  const { db, sqlite } = openDatabase(dbPath)
  t.after(() => sqlite.close())
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'u', username: 'u', displayName: 'u', passwordHash: '', isAdmin: false, createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'p', workspacePath: dir, ownerId: 'u', visibility: 'private', createdAt: 1 }).run()
  db.insert(conversations).values({ id: 'c', projectId: 'project', userId: 'u', agent: 'claude', title: 't', status: 'idle', config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), createdAt: 1, updatedAt: 1 } as typeof conversations.$inferInsert).run()
  db.insert(appSettings).values({ key: 'publicUrl', value: JSON.stringify('https://sillage.example.com/'), updatedAt: 1 }).run()

  // Every optional family off: the guide stays, like the session title.
  const off = Object.fromEntries(Object.keys(resolveAgentTools({}, null)).map((family) => [family, false])) as ReturnType<typeof resolveAgentTools>
  const server = builtinMcpServer({ enabled: true, config: DEFAULT_CLAUDE_CONFIG, databasePath: dbPath, projectId: 'project', conversationId: 'c', memoryDir: null, disabledTools: disabledSillageTools(off) })
  const env = server?.transport.type === 'stdio' ? server.transport.env : {}
  const [list, search, page, french, index, missing] = callServer(env, [
    { name: 'search_guide', arguments: { query: 'declare an MCP server with OAuth' } },
    { name: 'read_guide', arguments: { page: 'mcp-servers' } },
    { name: 'read_guide', arguments: { page: 'mcp-servers', language: 'fr' } },
    { name: 'read_guide', arguments: {} },
    { name: 'read_guide', arguments: { page: 'no-such-page' } },
  ])

  const names = list!.result.tools!.map((tool) => tool.name)
  assert.ok(names.includes('search_guide') && names.includes('read_guide'))
  assert.ok(!names.includes('list_cards'))

  const found = search!.result.content![0]!.text
  assert.match(found.split('\n\n')[1]!, /^- mcp-servers: /)
  assert.match(found, /Where: Settings › MCP servers \(https:\/\/sillage\.example\.com\/settings\/mcp\)/)

  const english = page!.result.content![0]!.text
  assert.match(english, /^# Connect MCP servers/)
  // The current project fills in the page's addresses.
  assert.match(english, /https:\/\/sillage\.example\.com\/p\/project\?section=mcp/)
  assert.match(french!.result.content![0]!.text, /Réglages › Serveurs MCP/)
  assert.match(index!.result.content![0]!.text, /- mcp-servers: /)
  assert.equal(missing!.result.isError, true)
})

test('the guide answers in the language of the account’s interface unless asked otherwise', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-guide-lang-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'test.sqlite')
  const { db, sqlite } = openDatabase(dbPath)
  t.after(() => sqlite.close())
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  db.insert(users).values({ id: 'u', username: 'u', displayName: 'u', passwordHash: '', isAdmin: false, createdAt: 1 }).run()
  db.insert(projects).values({ id: 'project', name: 'p', workspacePath: dir, ownerId: 'u', visibility: 'private', createdAt: 1 }).run()
  db.insert(conversations).values({ id: 'c', projectId: 'project', userId: 'u', agent: 'claude', title: 't', status: 'idle', config: JSON.stringify(DEFAULT_CLAUDE_CONFIG), createdAt: 1, updatedAt: 1 } as typeof conversations.$inferInsert).run()
  // What the web records once a browser shows Sillage in French.
  db.insert(userSettings).values({ userId: 'u', data: JSON.stringify({ interfaceLanguage: 'fr' }) }).run()

  const server = builtinMcpServer({ enabled: true, config: DEFAULT_CLAUDE_CONFIG, databasePath: dbPath, projectId: 'project', conversationId: 'c', memoryDir: null, disabledTools: [] })
  const env = server?.transport.type === 'stdio' ? server.transport.env : {}
  const [, search, page, english] = callServer(env, [
    { name: 'search_guide', arguments: { query: 'declare an MCP server with OAuth' } },
    { name: 'read_guide', arguments: { page: 'mcp-servers' } },
    { name: 'read_guide', arguments: { page: 'mcp-servers', language: 'en' } },
  ])
  assert.match(search!.result.content![0]!.text, /Where: Réglages › Serveurs MCP/)
  assert.match(page!.result.content![0]!.text, /Réglages › Serveurs MCP/)
  assert.match(english!.result.content![0]!.text, /^# Connect MCP servers/, 'an explicit language still wins')
})
