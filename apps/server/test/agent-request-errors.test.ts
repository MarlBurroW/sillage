import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { agentRequests, cards, conversations, openDatabase, projects, runMigrations, userSettings, users } from '@sillage/db'
import type { AgentRegistry } from '../src/agents/registry.js'
import type { BrowserManager } from '../src/browser/manager.js'
import { BrowserSigninRefusal } from '../src/browser/signin-requests.js'
import type { Config } from '../src/config.js'
import { DecisionRefusal, type DecisionService } from '../src/decisions/service.js'
import { EventLog } from '../src/events/event-log.js'
import { FeatureProposalRefusal, type FeatureProposals } from '../src/features/proposals.js'
import { GitAccessRefusal, type GitAccessRequests } from '../src/git-credentials/access-requests.js'
import { conflict } from '../src/http/errors.js'
import { NotificationContentError, type Notifications } from '../src/notifications/dispatcher.js'
import { AgentRequests } from '../src/sessions/agent-requests.js'
import type { SessionManager } from '../src/sessions/session-manager.js'
import { UserBrowserOfferRefusal, type UserBrowserOffers } from '../src/user-browser/offers.js'
import type { WelcomeConversations } from '../src/welcome/cards.js'

/**
 * What an agent reads when Sillage refuses its request. Every refusal class reaches AgentRequests
 * and is settled with its message, word for word. These texts were recorded while AgentRequests
 * still translated each service's refusal class into its own, before they became `Refusal`s it
 * catches as one `DomainError`, and must not move: a refusal holding `{word}` stays as written,
 * and a service error's `{param}` is filled from its params.
 */

async function harness(t: TestContext, dispatchError?: Error) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-agent-request-errors-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { db, sqlite } = openDatabase(join(dir, 'test.sqlite'))
  runMigrations(db, fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)))
  t.after(() => sqlite.close())

  db.insert(users).values({ id: 'owner', username: 'owner', displayName: 'Owner', passwordHash: '', createdAt: 1 }).run()
  db.insert(userSettings).values({ userId: 'owner', data: JSON.stringify({ features: { userBrowser: true } }) }).run()
  db.insert(projects).values({ id: 'project', name: 'project', workspacePath: dir, ownerId: 'owner', visibility: 'private', createdAt: 1 }).run()
  const conversation = (id: string, projectId: string | null, welcome = false) => db.insert(conversations).values({
    id, projectId, userId: 'owner', title: id, agent: 'claude', config: '{}', status: 'running', welcome, createdAt: 1, updatedAt: 1,
  }).run()
  conversation('session', 'project')
  conversation('personal', null)
  conversation('welcome', null, true)
  db.insert(cards).values({
    id: 'card', projectId: 'project', number: 7, title: 'Bug', description: '', column: 'todo', position: 1, createdBy: 'owner', createdAt: 1, updatedAt: 1,
  }).run()

  const sessions = { statusBus: new EventEmitter(), notifyRequest() {} } as unknown as SessionManager
  const config = { paths: { data: join(dir, 'data'), database: join(dir, 'test.sqlite'), memory: join(dir, 'memory') }, server: { publicUrl: 'http://localhost:7317' }, skills: { library: false } } as unknown as Config
  const decisions = {
    sourceOf: () => ({ userId: 'owner', taskId: null, label: 'Board', kind: 'board' }),
    request: async () => { throw new DecisionRefusal('`question` is limited to {max} characters.') },
    withdraw: () => { throw new DecisionRefusal('No open decision to withdraw.') },
  } as unknown as DecisionService
  const notifications = {
    dispatch: async () => { if (dispatchError) throw dispatchError },
  } as unknown as Notifications
  const requests = new AgentRequests(
    { db, config }, sessions, {} as AgentRegistry, undefined, undefined, undefined, decisions, new EventLog(db),
    undefined, undefined, undefined, undefined, {} as never, notifications,
  )
  requests.setFeatureProposals({ propose: () => { throw new FeatureProposalRefusal('No feature named “{feature}”.') } } as unknown as FeatureProposals)
  requests.setGitAccess({ request: () => { throw new GitAccessRefusal('`remote` is an SSH address: ask for an https one.') } } as unknown as GitAccessRequests)
  requests.setUserBrowserOffers({ offer: () => { throw new UserBrowserOfferRefusal('An offer is already waiting for the person.') } } as unknown as UserBrowserOffers)
  requests.setWelcome({ post: () => '' } as unknown as WelcomeConversations)
  requests.setBrowsers({
    agentToolsGiven: () => true,
    signins: { request: async () => { throw new BrowserSigninRefusal('`url` must be an http or https address.') } },
  } as unknown as BrowserManager)

  let next = 0
  const ask = async (conversationId: string, kind: string, payload: Record<string, unknown>, projectId: string | null = 'project') => {
    const id = `request-${++next}`
    db.insert(agentRequests).values({
      id, projectId, conversationId, kind: kind as typeof agentRequests.$inferInsert.kind, payload: JSON.stringify(payload), createdAt: Date.now(),
    }).run()
    await requests.sweep()
    const row = db.select().from(agentRequests).where(eq(agentRequests.id, id)).get()!
    assert.equal(row.isError, true, `${kind} should be refused: ${row.result}`)
    return row.result ?? ''
  }
  return { ask }
}

test('every refusal reaches the agent with the same words', async (t) => {
  const { ask } = await harness(t)

  // Refusal, thrown by AgentRequests and its collaborators.
  assert.equal(await ask('session', 'set_topic', {}), 'The `topic` parameter is required: a topic name, or `@none`.')
  assert.equal(await ask('session', 'update_card', {}), 'The card number is required.')
  assert.equal(await ask('personal', 'set_topic', {}, null), 'This tool files your own project session only; personal discussions have no topics.')
  // FeatureProposalRefusal: the braces are the agent's to read, never interpolated.
  assert.equal(await ask('session', 'propose_feature', { feature: 'x' }), 'No feature named “{feature}”.')
  // BrowserProfileRefusal, from the real `useBrowserProfile`.
  assert.equal(await ask('session', 'use_browser_profile', {}),
    'The `profile` parameter is required: a profile name or id from list_browser_profiles, or `none` for your own browser.')
  // BrowserSigninRefusal.
  assert.equal(await ask('session', 'request_browser_signin', { url: 'ftp://x' }), '`url` must be an http or https address.')
  // GitAccessRefusal.
  assert.equal(await ask('session', 'request_git_access', {}), '`remote` is an SSH address: ask for an https one.')
  // McpInstallRefusal, from the real `proposeMcpInstall`.
  assert.equal(await ask('session', 'install_mcp_server', {}),
    '`name` is required: 1 to 64 letters, digits, hyphens or underscores. The CLI prefixes the server tools with it.')
  // UserBrowserOfferRefusal.
  assert.equal(await ask('session', 'offer_user_browser', {}), 'An offer is already waiting for the person.')
  // SkillInstallRefusal, from the real `searchSkills` on an instance without the library.
  assert.equal(await ask('session', 'search_skills', { query: 'pdf' }), 'The Sillage skill library is disabled on this instance.')
  // WelcomeRefusal, from the real `applyUserSetting`.
  assert.match(await ask('welcome', 'apply_user_setting', { setting: 'nothing' }, null), /^`setting` must be one of: .+\.$/)
  // DecisionRefusal, braces kept.
  assert.equal(await ask('session', 'request_decision', {}), '`question` is limited to {max} characters.')
  assert.equal(await ask('session', 'withdraw_decision', {}), 'No open decision to withdraw.')
  // TagRefusal, from the real `resolveAgentTags`.
  assert.equal(await ask('session', 'update_card', { number: 7, tags: 'bug' }), '`tags` is a list of tag names.')
  // NoticeContentError, from the real `noticeText`.
  assert.equal(await ask('session', 'notify_user', {}), 'The `title` parameter is required.')
})

test('a notification over the limits reaches the agent with the same words', async (t) => {
  const { ask } = await harness(t, new NotificationContentError('The text is 30001 characters long; the limit is 30000.'))
  assert.equal(await ask('session', 'notify_user', { title: 'Done', body: 'Report' }), 'The text is 30001 characters long; the limit is 30000.')
})

test('a service error with params reaches the agent interpolated', async (t) => {
  // Like a shared route error thrown under an agent request: `{name}` is filled from its params.
  const { ask } = await harness(t, conflict('worktree_exists', 'Worktree {name} already exists.', { name: 'fix-login' }))
  assert.equal(await ask('session', 'notify_user', { title: 'Done', body: 'Report' }), 'Worktree fix-login already exists.')
})

test('a payload that fails its schema is described field by field', async (t) => {
  const { ask } = await harness(t)
  // It used to reach the agent as the issues' raw JSON.
  assert.equal(await ask('session', 'rename_session', { title: 42 }), 'Invalid parameters — `title`: Expected string, received number')
})
