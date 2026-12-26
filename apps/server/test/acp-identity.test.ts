import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import Fastify from 'fastify'
import { acpAgents, conversations, openDatabase, projects, runMigrations, users } from '@sillage/db'
import {
  AGENT_MARKS,
  DEFAULT_AGENT_DEFAULTS,
  DEFAULT_CONFIGS,
  NO_CAPABILITIES,
  acpConfigSchema,
  agentConfigSchema,
  agentDefaultOf,
  agentKindSchema,
  agentMarkOf,
  agentMarkSchema,
  agentMarkSvg,
  boardLinkSettingsSchema,
  builtinAgentSchema,
  builtinRow,
  cliRelease,
  createApiTokenBodySchema,
  createConversationBodySchema,
  createScheduledTaskBodySchema,
  defaultConfigFor,
  effortOf,
  exportOptionsSchema,
  handoffConversationBodySchema,
  isPermissiveConfig,
  mergeAgentConfig,
  permissionPosture,
  projectAgentDefaultsSchema,
  readProjectDefaults,
  serializeProjectDefaults,
  startWelcomeBodySchema,
  staticCapabilities,
  storedUserSettingsSchema,
  updateApiTokenBodySchema,
  updateProjectBodySchema,
  updateUserSettingsBodySchema,
  type AgentConfig,
  type AgentKind,
  type ConversationDto,
  type ExportDraftDto,
} from '@sillage/protocol'
import type { Config } from '../src/config.js'
import { AppEvents } from '../src/events/app-events.js'
import { EventLog } from '../src/events/event-log.js'
import { registerErrorHandler } from '../src/http/errors.js'
import { registerConversationRoutes } from '../src/http/routes/conversations.js'
import { registerExportRoutes } from '../src/http/routes/exports.js'
import { LifecycleRegistry } from '../src/lifecycle/registry.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import { until } from './opencode-support.js'

/**
 * Agents an administrator adds are values of `agent` of their own (`acp-goose`, docs/ACP-AGENTS.md).
 * The six built-in CLIs must not notice: the snapshot holds what the schemas answered for them, and
 * the bytes their settings were stored as, before `agent` took other values.
 *
 * `UPDATE_SNAPSHOTS=1 pnpm --filter @sillage/server exec tsx --test test/acp-identity.test.ts`
 * rewrites it.
 */

const SNAPSHOT = new URL('./acp-identity.snapshot.json', import.meta.url)
const BUILTIN = builtinAgentSchema.options

interface Schema { safeParse(value: unknown): { success: boolean; error?: { issues: unknown[] } } }
const issuesOf = (schema: Schema, value: unknown) => schema.safeParse(value).error?.issues ?? 'accepted'

/** What the six are refused for: alone, then inside the bodies and rows that hold them. */
function refusals(): Record<string, unknown> {
  const { claude, codex } = DEFAULT_CONFIGS
  const wrong = (config: AgentConfig) => Object.fromEntries(Object.keys(config).map((field) => [field, field === 'agent' ? config.agent : 7]))
  return {
    ...Object.fromEntries([undefined, null, 7, 'claudette', 'acp-', 'acp-Goose', `acp-${'x'.repeat(41)}`]
      .map((value) => [`agent ${JSON.stringify(value)}`, issuesOf(agentKindSchema, value)])),
    ...Object.fromEntries([undefined, null, 7, [], {}, { agent: 'claudette' }, { agent: 'acp-Goose' }]
      .map((value) => [`config ${JSON.stringify(value)}`, issuesOf(agentConfigSchema, value)])),
    ...Object.fromEntries(BUILTIN.flatMap((agent) => [
      [`config of ${agent}, empty`, issuesOf(agentConfigSchema, { agent })],
      [`config of ${agent}, every field wrong`, issuesOf(agentConfigSchema, wrong(DEFAULT_CONFIGS[agent]))],
    ])),
    'conversation, empty': issuesOf(createConversationBodySchema, {}),
    'conversation, wrong': issuesOf(createConversationBodySchema, { agent: 'claudette', config: wrong(claude) }),
    'schedule, wrong': issuesOf(createScheduledTaskBodySchema, { agent: 'claudette', config: { agent: 'claudette' } }),
    'handoff, wrong': issuesOf(handoffConversationBodySchema, { agent: 7, config: wrong(codex) }),
    'welcome, wrong': issuesOf(startWelcomeBodySchema, { agent: 'claudette', title: 'Welcome' }),
    'token, wrong': issuesOf(createApiTokenBodySchema, {
      label: 'x', scopes: ['tasks:read'], agent: 'claudette', config: wrong(claude),
      executionPolicy: { agents: [{ agent: 'claudette', maxBudgetUsd: 1 }, { agent: 'codex', maxBudgetUsd: 1 }] },
    }),
    'token update, wrong': issuesOf(updateApiTokenBodySchema, { executionPolicy: { agents: [{ agent: 'claude' }, { agent: 'claude' }] }, agent: 'claudette', config: {} }),
    // A configuration that does not parse must not also be reported as belonging to another agent.
    'project preset, wrong': issuesOf(updateProjectBodySchema, { defaultConfig: { agent: 'claude', config: wrong(claude) } }),
    'project preset, out of range and of another CLI': issuesOf(updateProjectBodySchema, { defaultConfig: { agent: 'codex', config: { ...claude, maxBudgetUsd: -1 } } }),
    'project preset, of another CLI': issuesOf(updateProjectBodySchema, { defaultConfig: { agent: 'claude', config: codex } }),
    'board, wrong': issuesOf(boardLinkSettingsSchema.innerType().pick({ sessionAgent: true, sessionConfig: true }), { sessionAgent: 'claudette', sessionConfig: wrong(claude) }),
    'account settings, wrong': issuesOf(updateUserSettingsBodySchema, {
      agentDefault: wrong(claude), hiddenAgents: ['claudette'], agentDefaultsOffered: ['claudette'],
      onboarding: { answers: { welcomeAgent: 'claudette' } }, composerLayout: { claude: 7 },
    }),
  }
}

/** What is written back for settings that hold no added agent, as the text of the column. */
function stored(): Record<string, string | null> {
  const account = (value: unknown) => {
    const { agentDefaults, composerLayout, hiddenAgents, agentDefaultsOffered, onboarding } = storedUserSettingsSchema.parse(value)
    return JSON.stringify({ agentDefaults, composerLayout, hiddenAgents, agentDefaultsOffered, onboarding })
  }
  const partial = { claude: { ...DEFAULT_CONFIGS.claude, model: 'opus' }, codex: { agent: 'codex' }, later: { agent: 'later' } }
  return {
    'account settings, new': account({}),
    'account settings, unreadable': account(null),
    'account settings, partial': account({
      agentDefaults: partial, composerLayout: { codex: ['permission'], claude: 7, later: ['mode'] },
      hiddenAgents: ['grok'], agentDefaultsOffered: ['claude'], onboarding: { answers: { welcomeAgent: 'codex' } },
    }),
    'project presets, none': serializeProjectDefaults(readProjectDefaults(null)),
    'project presets, unreadable': JSON.stringify(projectAgentDefaultsSchema.parse(7)),
    'project presets, partial': serializeProjectDefaults(readProjectDefaults(JSON.stringify(partial))),
    'project presets, former format': serializeProjectDefaults(readProjectDefaults(JSON.stringify(DEFAULT_CONFIGS.opencode))),
  }
}

/** One line per case, so a review reads a change at a glance. */
function readable(parts: Record<string, Record<string, unknown>>): string {
  const part = (cases: Record<string, unknown>) => Object.entries(cases).map(([name, value]) => `    ${JSON.stringify(name)}: ${JSON.stringify(value)}`).join(',\n')
  return `{\n${Object.entries(parts).map(([name, cases]) => `  ${JSON.stringify(name)}: {\n${part(cases)}\n  }`).join(',\n')}\n}\n`
}

test('the six are refused in the same words, and their settings are stored in the same bytes', () => {
  const actual = JSON.parse(JSON.stringify({ refusals: refusals(), stored: stored() })) as Record<string, Record<string, unknown>>
  if (process.env.UPDATE_SNAPSHOTS === '1') writeFileSync(SNAPSHOT, readable(actual))
  const expected = JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as typeof actual
  for (const part of ['refusals', 'stored']) {
    assert.deepEqual(Object.keys(actual[part]!), Object.keys(expected[part]!), 'cases changed: rerun with UPDATE_SNAPSHOTS=1')
    // As text: an issue's fields travel in an answer, their order included.
    for (const [name, value] of Object.entries(expected[part]!)) assert.equal(JSON.stringify(actual[part]![name]), JSON.stringify(value), name)
  }
})

const GOOSE = 'acp-goose'
const goose = acpConfigSchema.parse({ agent: GOOSE, model: 'gpt-6', options: { thinking: true } })

test('an added agent is known by the form of its key, and starts by deciding everything itself', () => {
  for (const key of ['acp-goose', 'acp-0', `acp-${'x'.repeat(40)}`]) assert.equal(agentKindSchema.parse(key), key)
  assert.deepEqual(agentConfigSchema.parse({ agent: GOOSE }), {
    agent: GOOSE, model: '', effort: '', mode: '', options: {}, additionalDirectories: [], mcpServers: [], sillageMcp: true, skillLibrary: true,
  })
  assert.deepEqual(defaultConfigFor(GOOSE), agentConfigSchema.parse({ agent: GOOSE }))
  assert.equal(agentConfigSchema.safeParse({ ...goose, model: 7 }).success, false)
  assert.equal(createConversationBodySchema.safeParse({ agent: GOOSE, config: goose }).success, true)
  assert.equal(updateProjectBodySchema.safeParse({ defaultConfig: { agent: 'acp-other', config: goose } }).success, false, 'a preset of another agent')
})

test('what a table of the six says of an added agent is the neutral answer, never a row of theirs', () => {
  assert.deepEqual([builtinRow({ claude: 1 }, 'claude'), builtinRow({ claude: 1 }, 'codex'), builtinRow({ claude: 1 }, GOOSE)], [1, undefined, undefined])
  // A CLI a newer server names, and a name every object inherits.
  for (const unknown of ['later', 'constructor'] as unknown as AgentKind[]) assert.equal(builtinRow(DEFAULT_CONFIGS, unknown), undefined)

  assert.deepEqual(staticCapabilities(GOOSE), NO_CAPABILITIES)
  assert.deepEqual(Object.keys(NO_CAPABILITIES), Object.keys(staticCapabilities('claude')))
  assert.equal(cliRelease(GOOSE), null)
  assert.equal(effortOf({ ...goose, effort: 'high' }), 'high')
  // Sillage does not know what its modes allow: it counts as running without safeguards.
  for (const mode of ['', 'plan', 'manual']) {
    assert.equal(permissionPosture({ ...goose, mode }), 'unknown')
    assert.equal(isPermissiveConfig({ ...goose, mode }), true)
  }
  assert.deepEqual(mergeAgentConfig(goose, { model: 'other', effort: 'low' }), { config: { ...goose, model: 'other', effort: 'low' }, rejected: [] })
  assert.deepEqual(mergeAgentConfig(goose, { model: 'other', mode: 'auto', options: {} }).rejected, ['mode', 'options'])
})

test('account settings keep an added agent, and lose a broken entry alone', () => {
  const written = {
    agentDefaults: { claude: DEFAULT_CONFIGS.claude, [GOOSE]: goose, 'acp-broken': { agent: 'acp-broken', model: 7 }, 'acp-moved': goose },
    composerLayout: { claude: ['permission'], [GOOSE]: ['mode'], 'acp-broken': 7 },
    agentDefaultsOffered: ['claude', GOOSE, 'acp-Broken'], hiddenAgents: ['grok'], onboarding: { answers: { welcomeAgent: GOOSE } },
  }
  const read = storedUserSettingsSchema.parse(written)
  assert.deepEqual(read.agentDefaults, { ...DEFAULT_AGENT_DEFAULTS, [GOOSE]: goose }, 'an entry filed under another key would start that one')
  assert.deepEqual([read.composerLayout.claude, read.composerLayout[GOOSE], 'acp-broken' in read.composerLayout], [['permission'], ['mode'], false])
  assert.deepEqual(read.agentDefaultsOffered, ['claude', GOOSE])
  assert.deepEqual(storedUserSettingsSchema.parse(JSON.parse(JSON.stringify(read))), read)
  assert.deepEqual([agentDefaultOf(read.agentDefaults, GOOSE), agentDefaultOf(read.agentDefaults, 'acp-new')], [goose, defaultConfigFor('acp-new')])
  // Hiding a missing CLI and the first run's welcome conversation concern the six.
  assert.equal(read.onboarding.answers.welcomeAgent, null)
  assert.equal(updateUserSettingsBodySchema.safeParse({ hiddenAgents: [GOOSE] }).success, false)
  assert.equal(updateUserSettingsBodySchema.safeParse({ agentDefault: goose, composerLayout: read.composerLayout }).success, true)
})

test('project presets lose a broken entry alone too', () => {
  const written = { claude: DEFAULT_CONFIGS.claude, [GOOSE]: goose, 'acp-off': null, 'acp-broken': { agent: 'acp-broken', model: 7 }, 'acp-moved': goose }
  assert.deepEqual(readProjectDefaults(JSON.stringify(written)), { ...readProjectDefaults(null), claude: DEFAULT_CONFIGS.claude, [GOOSE]: goose, 'acp-off': null })
})

test('a token rule may name an added agent, which has no dollar cap; no policy is not an empty one', () => {
  const token = { label: 'x', scopes: ['tasks:write'], agent: GOOSE, config: goose }
  const rule = (fields: object) => createApiTokenBodySchema.safeParse({ ...token, executionPolicy: { agents: [{ agent: GOOSE, ...fields }] } })
  assert.equal(createApiTokenBodySchema.parse(token).executionPolicy, null)
  assert.equal(createApiTokenBodySchema.parse({ ...token, executionPolicy: null }).executionPolicy, null)
  assert.equal(createApiTokenBodySchema.safeParse({ ...token, executionPolicy: { agents: [] } }).success, false)
  assert.deepEqual(rule({ models: ['gpt-6'] }).data?.executionPolicy, { agents: [{ agent: GOOSE, models: ['gpt-6'], efforts: null, maxBudgetUsd: null }] })
  assert.equal(rule({ maxBudgetUsd: 1 }).success, false)
})

test('a mark is drawing data only: every built-in one passes, markup does not', () => {
  for (const agent of BUILTIN) {
    assert.deepEqual(agentMarkSchema.parse(AGENT_MARKS[agent]), AGENT_MARKS[agent], agent)
    assert.equal(agentMarkOf(agent), AGENT_MARKS[agent])
  }
  const mark = { viewBox: '0 0 24 24', color: '#0af', paths: [{ d: 'M0 0h4' }] }
  assert.deepEqual(agentMarkSchema.parse(mark), mark)
  const path = 'M0 0' + 'h1'.repeat(2_000)
  for (const wrong of [
    { ...mark, viewBox: '0 0 24' }, { ...mark, viewBox: '0 0 24 24" onload="x' }, { ...mark, color: 'red' }, { ...mark, color: 'url(#a)' },
    { ...mark, paths: [] }, { ...mark, paths: [{ d: 'M0 0"/><script>' }] }, { ...mark, paths: [{ d: 'M0 0', strokeWidth: 0 }] },
    { ...mark, paths: Array.from({ length: 201 }, () => ({ d: 'M0 0' })) }, { ...mark, paths: Array.from({ length: 20 }, () => ({ d: path })) },
  ]) assert.equal(agentMarkSchema.safeParse(wrong).success, false, JSON.stringify(wrong).slice(0, 80))

  // Some logos of the registry are drawn with lines rather than shapes.
  const drawn = agentMarkSvg(agentMarkSchema.parse({ ...mark, paths: [{ d: 'M0 0h4', strokeWidth: 1.5 }, { d: 'M1 1z', fillRule: 'evenodd' }] }), 16)
  assert.ok(drawn.includes('<path d="M0 0h4" fill="none" stroke="#0af" stroke-width="1.5"/><path d="M1 1z" fill-rule="evenodd"/>'), drawn)
  assert.equal(agentMarkSchema.safeParse(agentMarkOf(GOOSE)).success, true)
})

const MIGRATIONS = fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url))

test('a conversation of an added agent is stored, listed and exported', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sillage-acp-identity-'))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, MIGRATIONS)
  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'Owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(projects).values({ id: 'p', name: 'Project', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  db.insert(conversations).values({
    id: 'c', projectId: 'p', userId: 'owner', title: 'With an added agent', agent: 'acp-x', config: JSON.stringify(defaultConfigFor('acp-x')),
    status: 'idle', createdAt: 1, updatedAt: 1,
  }).run()

  const ctx = { db, config: { server: { publicUrl: 'https://sillage.example' }, paths: { data: dir } } as Config }
  const log = new EventLog(db)
  const app = Fastify()
  app.addHook('onRequest', async (request) => { request.user = db.select().from(users).get() })
  registerErrorHandler(app)
  const sessions = { isWarm: () => false, backgroundCount: () => 0, loopCount: () => 0, appliedConfig: () => null } as unknown as SessionManager
  registerConversationRoutes(app, ctx, { log, sessions, events: new AppEvents(), registry: {} as never, attachments: {} as never, webhooks: {} as never })
  const lifecycle = new LifecycleRegistry(app.log)
  const exports = registerExportRoutes(app, ctx, log, lifecycle)
  t.after(async () => {
    await app.close()
    await lifecycle.stop()
    log.thread.stop()
    sqlite.close()
    rmSync(dir, { recursive: true, force: true })
  })

  for (const url of ['/api/conversations', '/api/projects/p/conversations']) {
    const list = await app.inject(url)
    assert.deepEqual(list.json<ConversationDto[]>().map(({ id, agent }) => [id, agent]), [['c', 'acp-x']], url)
    assert.equal(list.headers['x-sillage-unreadable'], undefined, url)
  }
  assert.deepEqual((await app.inject('/api/conversations/c')).json<ConversationDto>().config, defaultConfigFor('acp-x'))

  log.append('c', { type: 'message.completed', messageId: 'm', role: 'assistant', blocks: [{ type: 'text', text: 'Hello from Goose' }], parentToolCallId: null })
  const at = async (id: string, status: ExportDraftDto['status']) => {
    await until(() => ['failed', status].includes(exports.get(id, 'owner', true).status))
    const draft = exports.get(id, 'owner', true)
    assert.equal(draft.status, status, draft.error ?? '')
    return draft
  }
  const { id, options } = await at(exports.create('c', 'owner', 'en').id, 'ready')
  exports.analyze(id, 'owner', exportOptionsSchema.parse(options))
  exports.render(id, 'owner', { revision: (await at(id, 'review')).revision, kept: [], manual: [], reviewedImages: [] })
  const { revision } = await at(id, 'complete')
  const page = await readFile(exports.artifact(id, 'owner', revision).file, 'utf8')
  assert.ok(page.includes('Hello from Goose') && page.includes('<span class="agent">acp-x</span>') && !page.includes('undefined'))
})

test('the migration only adds to a database that has every earlier one', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sillage-acp-migration-'))
  const earlier = join(dir, 'migrations')
  cpSync(MIGRATIONS, earlier, { recursive: true })
  const journalPath = join(earlier, 'meta/_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] }
  const added = journal.entries.findIndex(({ tag }) => readFileSync(join(MIGRATIONS, `${tag}.sql`), 'utf8').includes('CREATE TABLE `acp_agents`'))
  // Up to the last migration of that work: a later one may well rebuild a table of its own.
  const through = journal.entries.findLastIndex(({ tag }) => /acp_agents|instructions_sent/.test(readFileSync(join(MIGRATIONS, `${tag}.sql`), 'utf8')))
  const upTo = (count: number) => writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, count) }))
  upTo(added)

  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  t.after(() => { sqlite.close(); rmSync(dir, { recursive: true, force: true }) })
  runMigrations(db, earlier)
  sqlite.exec(`
    INSERT INTO users(id, username, display_name, password_hash, created_at) VALUES('u', 'u', 'u', '', 1);
    INSERT INTO conversations(id, user_id, title, agent, config, status, agent_session_id, created_at, updated_at) VALUES('c', 'u', 'c', 'codex', '{}', 'idle', 'native', 1, 1);
    INSERT INTO restart_resumes(id, conversation_id, status, created_at) VALUES('r', 'c', 'offered', 1);
  `)
  const tables = () => sqlite.prepare("SELECT name, sql FROM sqlite_master WHERE type IN ('table', 'index') ORDER BY name").all() as { name: string; sql: string | null }[]
  const rows = (table: string) => sqlite.prepare(`SELECT * FROM ${table}`).all()
  const before = { tables: tables(), conversations: rows('conversations') as object[], resumes: rows('restart_resumes') }
  assert.ok(before.tables.some(({ name }) => name === 'restart_resumes') && !before.tables.some(({ name }) => name === 'acp_agents'))

  upTo(through + 1)
  runMigrations(db, earlier)
  const after = new Map(tables().map(({ name, sql }) => [name, sql]))
  for (const { name, sql } of before.tables) if (name !== 'conversations') assert.equal(after.get(name), sql, name)
  assert.deepEqual(rows('restart_resumes'), before.resumes)
  assert.deepEqual(rows('conversations'), before.conversations.map((row) => ({ ...row, instructions_sent: null })))
  assert.deepEqual(sqlite.pragma('foreign_key_check'), [])

  db.insert(acpAgents).values({ key: GOOSE, name: 'Goose', source: 'command', launch: '{}', createdAt: 1, updatedAt: 1 }).run()
  const row = db.select().from(acpAgents).where(eq(acpAgents.key, GOOSE)).get()!
  assert.deepEqual([row.enabled, row.revision, row.removedAt], [true, 1, null])
})
