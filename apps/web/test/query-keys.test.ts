import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider, hashKey, useQuery, type QueryKey } from '@tanstack/react-query'
import type { ChatStream } from '../src/lib/use-chat-stream'
import { emptyChatState } from '../src/lib/chat-fold'
import './helpers/storage'

// The status socket registers its page listeners when its module loads, and several modules below
// import it: give them a page before loading anything (`localStorage` comes from the helper).
Object.assign(globalThis, {
  window: Object.assign(new EventTarget(), {
    setTimeout, clearTimeout, setInterval, clearInterval,
    // The panel asks for the layout before the first render.
    matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
  }),
  document: Object.assign(new EventTarget(), { visibilityState: 'hidden' }),
})

const { isProjectCommandsOf, queryKeys } = await import('../src/lib/query-keys')
const { useAllConversations, useConversation, useConversations, useHandoff } = await import('../src/lib/conversations')
const { useConversationStats } = await import('../src/lib/conversation-stats')
const { useProjects } = await import('../src/lib/projects')
const { useProjectFolders } = await import('../src/lib/project-folders')
const { useProjectCommands } = await import('../src/lib/commands')
const { useCardNotes, useCards } = await import('../src/lib/cards')
const { useCardTags } = await import('../src/lib/card-tags')
const { useTopics } = await import('../src/lib/topics')
const { useSchedules } = await import('../src/lib/schedules')
const { usePullRequests, usePullRequestProject } = await import('../src/lib/pull-requests')
const { useOpenPullRequests, usePullRequest, usePullRequestFiles, usePullRequestInbox } = await import('../src/lib/pull-request-inbox')
const { useReviewFileDiff, useReviewGuide, useReviewGuides } = await import('../src/lib/review-guides')
const { useActions } = await import('../src/lib/actions')
const { useBenchmarks } = await import('../src/lib/benchmarks')
const { useTerminals } = await import('../src/lib/terminals')
const { useBranches, useWorktrees, worktreeStatusQuery } = await import('../src/lib/worktrees')
const { useCommits } = await import('../src/lib/commits')
const { useFileSearch, useTreeLevel } = await import('../src/lib/tree')
const { agentModelsQuery, useAgentAvailability } = await import('../src/lib/agents')
const { useAgentAccounts } = await import('../src/lib/agent-accounts')
const { usageQuery } = await import('../src/lib/usage')
const { useQuotas } = await import('../src/lib/quotas')
const { useUserSettings } = await import('../src/lib/user-settings')
const { useAppSettings } = await import('../src/lib/app-settings')
const { useSecrets, useStoredSecrets } = await import('../src/lib/secrets')
const { useCurrentUser } = await import('../src/lib/session')
const { useInstance } = await import('../src/lib/instance')
const { useProjectContributors, useReleaseHistory, useUpdateStatus, useVersionInfo } = await import('../src/lib/system')
const { useNews } = await import('../src/lib/news')
const { useDecisions } = await import('../src/lib/decisions')
const { useRestartResumes } = await import('../src/lib/restart-resume')
const { useMachines, useMachineActivity } = await import('../src/lib/machines')
const { usePaletteCatalog, usePaletteFiles } = await import('../src/lib/palette')
const { useConversationActions } = await import('../src/routes/conversation/use-conversation-actions')

const scope = 'project:p1'
const pullRef = { owner: 'acme', name: 'nimbus', number: 42 }

/** Renders `use` once, as a page would: hooks build their queries in `client`'s cache. */
function render<T>(client: QueryClient, use: () => T): T {
  let result: T | undefined
  function Probe() {
    result = use()
    return null
  }
  renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(MemoryRouter, null, createElement(Probe))))
  return result as T
}

/** Keys of the queries an invalidation with `filter` would reach, as TanStack matches them. */
function reached(client: QueryClient, filter: QueryKey | ((query: { queryKey: QueryKey }) => boolean)): string[] {
  const found = typeof filter === 'function' ? client.getQueryCache().findAll({ predicate: filter }) : client.getQueryCache().findAll({ queryKey: filter })
  return found.map((query) => query.queryHash).sort()
}

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

test('every builder starts with its family root, and no two families share one', () => {
  const roots = new Map<string, string>()
  for (const [name, family] of Object.entries(queryKeys)) {
    const [prefix] = family.root()
    assert.equal(roots.get(prefix), undefined, `${name} and ${roots.get(prefix)} share ${prefix}`)
    roots.set(prefix, name)
    for (const [builder, build] of Object.entries(family)) {
      // Placeholders for whatever the builder takes: only the first element is under test.
      const key = (build as (...args: unknown[]) => QueryKey)('a', 'b', 'c', 'd')
      assert.equal(key[0], prefix, `${name}.${builder}`)
    }
  }
})

test('the queries are keyed with the builders other modules invalidate them with', () => {
  const client = new QueryClient()
  render(client, () => {
    useAllConversations()
    useConversations('p1')
    useConversations(undefined)
    useConversation('c1')
    useHandoff('c1', true)
    useConversationStats('c1')
    useProjects()
    useProjectFolders('p1')
    useProjectCommands('p1', 'codex', null, true)
    useCards('p1')
    useCardTags('p1')
    useCardNotes('n1')
    useTopics('p1')
    useSchedules()
    usePullRequests({})
    usePullRequests({ conversationId: 'c1' })
    usePullRequestProject('p1')
    usePullRequestInbox()
    useOpenPullRequests('p1')
    usePullRequest(pullRef)
    usePullRequestFiles(pullRef, 'abc')
    useReviewGuides({ id: 'c1', projectId: 'p1' })
    useReviewGuide('g1')
    useReviewFileDiff('g1', 'a.ts')
    useActions()
    useBenchmarks()
    useTerminals('p1', true)
    useWorktrees('p1')
    useQuery(worktreeStatusQuery('p1'))
    useBranches('p1')
    useCommits(scope, 30)
    useTreeLevel(scope, '', true)
    useFileSearch(scope, 'readme')
    useAgentAvailability()
    useQuery(agentModelsQuery('antigravity'))
    useQuery(agentModelsQuery('opencode', true, 'work'))
    useAgentAccounts('codex')
    useQuery(usageQuery('antigravity', null))
    useQuotas()
    useUserSettings()
    useAppSettings()
    useSecrets(true)
    useStoredSecrets(['b', 'a'], true)
    useCurrentUser()
    useInstance()
    useVersionInfo()
    useUpdateStatus(true)
    useReleaseHistory()
    useProjectContributors()
    useNews()
    useDecisions('pending')
    useRestartResumes()
    useMachines(false)
    useMachineActivity('desk', 'p1', 0, false)
    useMachineActivity('desk', 'p1', 0, false, true)
    useMachineActivity('studio', 'p1', 0, false)
    usePaletteCatalog(true)
    usePaletteFiles('ab', null, null)
  })

  // Each filter another module invalidates with, and the queries it must reach, written out as
  // the literals the app used before the builders: an invalidation that reaches nothing stays
  // silent, so this is where a drift shows.
  const expectations: [string, QueryKey | ((query: { queryKey: QueryKey }) => boolean), QueryKey[]][] = [
    ['the linked machines', queryKeys.machines.list(), [['machines', 'list']]],
    ['one machine including its archives', queryKeys.machines.activity('desk'), [
      ['machines', 'activity', 'desk', 'sessions', { projectId: 'p1', offset: 0 }],
      ['machines', 'activity', 'desk', 'archives', 'p1', 0],
    ]],
    ['every conversation list', queryKeys.conversations.root(), [['conversations', 'all'], ['conversations', 'p1'], ['conversations', '']]],
    ['the sidebar list', queryKeys.conversations.visible(), [['conversations', 'all']]],
    ['a project list', queryKeys.conversations.ofProject('p1'), [['conversations', 'p1']]],
    ['a conversation row and its handoff', queryKeys.conversation.detail('c1'), [['conversation', 'c1'], ['conversation', 'c1', 'handoff']]],
    ['every open conversation', queryKeys.conversation.root(), [['conversation', 'c1'], ['conversation', 'c1', 'handoff']]],
    ['conversation stats', queryKeys.conversationStats.ofConversation('c1'), [['conversation-stats', 'c1']]],
    ['projects', queryKeys.projects.root(), [['projects']]],
    ['project folders', queryKeys.projectFolders.root(), [['project-folders', 'p1']]],
    ['one CLI’s commands', isProjectCommandsOf('codex'), [['project-commands', 'p1', 'codex', null, null]]],
    ['cards', queryKeys.cards.root(), [['cards', 'p1']]],
    ['a project’s cards', queryKeys.cards.ofProject('p1'), [['cards', 'p1']]],
    ['tags', queryKeys.cardTags.root(), [['card-tags', 'p1']]],
    ['a project’s tags', queryKeys.cardTags.ofProject('p1'), [['card-tags', 'p1']]],
    ['card notes', queryKeys.cardNotes.root(), [['card-notes', 'n1']]],
    ['topics', queryKeys.topics.root(), [['topics', 'p1']]],
    ['schedules', queryKeys.schedules.root(), [['schedules']]],
    ['all PR watches', queryKeys.pullRequestWatches.root(), [['pr-watches', {}], ['pr-watches', { conversationId: 'c1' }]]],
    ['this conversation’s watches', queryKeys.pullRequestWatches.list({ conversationId: 'c1' }), [['pr-watches', { conversationId: 'c1' }]]],
    ['PR settings', queryKeys.pullRequestPolicies.ofProject('p1'), [['pr-watch-settings', 'p1']]],
    ['pull requests to read', queryKeys.pullRequestInbox.root(), [['pulls', 'waiting'], ['pulls', 'open', 'p1'], ['pulls', 'detail', pullRef], ['pulls', 'files', pullRef, 'abc']]],
    ['guided reviews', queryKeys.reviewGuides.root(), [['review-guides', 'list', 'c1'], ['review-guides', 'detail', 'g1']]],
    ['a guide’s diffs', queryKeys.reviewFileDiffs.root(), [['review-file-diffs', 'g1', 'a.ts']]],
    ['actions', queryKeys.actions.root(), [['actions']]],
    ['benchmarks', queryKeys.benchmarks.root(), [['benchmarks']]],
    ['a project’s terminals', queryKeys.terminals.ofProject('p1'), [['terminals', 'p1']]],
    ['worktrees', queryKeys.worktrees.root(), [['worktrees', 'p1']]],
    ['worktree states', queryKeys.worktreeStatus.root(), [['worktree-status', 'p1']]],
    ['branches', queryKeys.branches.root(), [['branches', 'p1']]],
    ['a scope’s commits', queryKeys.commits.ofScope(scope), [['commits', scope, 30, false]]],
    ['a scope’s tree', queryKeys.tree.ofScope(scope), [['tree', scope, '']]],
    ['the root directory', queryKeys.tree.directory(scope, ''), [['tree', scope, '']]],
    ['a scope’s file search', queryKeys.treeSearch.ofScope(scope), [['tree-search', scope, 'readme']]],
    ['one CLI after its sign-in changes', queryKeys.agents.ofAgent('antigravity'), [['agents', 'antigravity', 'models', null]]],
    ['OpenCode’s models, every account', queryKeys.agents.modelsOf('opencode'), [['agents', 'opencode', 'models', 'work']]],
    ['CLI availability', queryKeys.agents.availability(), [['agents', 'availability']]],
    ['one CLI’s accounts', queryKeys.agentAccounts.ofAgent('codex'), [['agent-accounts', 'codex']]],
    ['every usage', queryKeys.usage.root(), [['usage', 'antigravity', null]]],
    ['one CLI’s usage', queryKeys.usage.ofAgent('antigravity'), [['usage', 'antigravity', null]]],
    ['quotas', queryKeys.quotas.root(), [['quotas']]],
    ['user settings', queryKeys.userSettings.root(), [['user-settings']]],
    ['app settings', queryKeys.appSettings.root(), [['app-settings']]],
    ['secrets and which are stored', queryKeys.secrets.root(), [['secrets'], ['secrets', 'check', ['a', 'b']]]],
    ['the signed-in account', queryKeys.auth.me(), [['auth', 'me']]],
    ['the instance', queryKeys.system.instance(), [['system', 'instance']]],
    ['version, update, releases, contributors', queryKeys.system.root(), [['system', 'instance'], ['system', 'version'], ['system', 'update'], ['system', 'releases'], ['system', 'contributors']]],
    ['news', queryKeys.news.root(), [['news']]],
    ['decisions', queryKeys.decisions.root(), [['decisions', 'pending']]],
    ['sessions a restart cut', queryKeys.restartResumes.root(), [['restart-resumes', 'mine']]],
    ['the palette catalog', queryKeys.palette.catalog(), [['palette', 'catalog']]],
    ['palette files', queryKeys.palette.root(), [['palette', 'catalog'], ['palette', 'files', 'ab', null, null]]],
  ]
  for (const [what, filter, expected] of expectations) {
    assert.deepEqual(reached(client, filter), expected.map((key) => hashKey(key)).sort(), what)
  }

  // Families whose only query is declared inside a component, out of reach of a hook render.
  const declaredInComponents = new Set(['conversationShares', 'services'])
  const covered = new Set(expectations.map(([, filter]) => typeof filter === 'function' ? 'projectCommands' : filterFamily(filter)))
  for (const name of Object.keys(queryKeys)) {
    if (!declaredInComponents.has(name)) assert.ok(covered.has(name), `no query checked for ${name}`)
  }
  client.clear()
})

function filterFamily(filter: QueryKey): string | undefined {
  return Object.entries(queryKeys).find(([, family]) => family.root()[0] === filter[0])?.[0]
}

test('sending in a personal discussion invalidates the list keyed the way the query is', async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch

  const stream = { state: emptyChatState(), status: 'idle' } as ChatStream
  const send = async (projectId: string | null) => {
    const client = new QueryClient()
    const actions = render(client, () => {
      // No project: the query the conversation page's worktree board reads keys itself this way.
      useConversations(projectId ?? undefined)
      return useConversationActions({ conversationId: 'c1', projectId, stream, knownSeq: 0, flushConfig: async () => undefined })
    })
    await actions.send('hello', [], [], [], 'm1')
    // The outbox delivers behind: the composer does not wait for it.
    await new Promise((resolve) => setTimeout(resolve, 20))
    const list = client.getQueryCache().find({ queryKey: queryKeys.conversations.ofProject(projectId), exact: true })
    const invalidated = list?.state.isInvalidated
    client.clear()
    return invalidated
  }

  // `null` used to build ['conversations', null], which no query has: the send changed nothing.
  assert.equal(await send(null), true)
  assert.equal(await send('p1'), true)
})
