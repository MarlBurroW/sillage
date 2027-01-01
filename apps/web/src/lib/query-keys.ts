import type { QueryKey } from '@tanstack/react-query'
import type { AgentKind, PullRequestRef } from '@sillage/protocol'
import type { ExtraAccountAgent } from './agent-accounts'
import type { WorkspaceScope } from './workspace-scope'

/**
 * Query keys that more than one module reads, writes or invalidates.
 *
 * A key typed as a literal in two files drifts without a sound: an invalidation that no longer
 * matches its query raises no error, the view just stays stale until something else rereads it.
 * Here each family is built from its root, so a builder cannot start with another family's name
 * (`family` rejects it at compile time), and the queries themselves are keyed with these builders,
 * so an invalidation written with them reaches them. Keys that a single module uses stay in it.
 *
 * TanStack matches a filter key as a prefix: `root()` reaches every query of the family, a longer
 * key only the queries under it. Builders keep the exact shapes the literals had: a different shape
 * would be a different cache entry.
 */

type Key<P extends string> = readonly [P, ...unknown[]]

function family<const P extends string, B extends Record<string, (...args: never[]) => Key<P>>>(
  prefix: P,
  builders: (root: readonly [P]) => B,
): { root: () => readonly [P] } & B {
  const root = [prefix] as const
  return { root: () => root, ...builders(root) }
}

export const queryKeys = {
  machines: family('machines', (root) => ({
    list: () => [...root, 'list'] as const,
    activity: (id: string) => [...root, 'activity', id] as const,
  })),
  /** Conversation lists; `root()` rereads all of them, the sidebar's and each project's. */
  conversations: family('conversations', (root) => ({
    /** Every conversation the user can read (`GET /api/conversations`): sidebar, activity wall. */
    visible: () => [...root, 'all'] as const,
    /**
     * One project's list. No project (`undefined`) and a personal discussion (`null`) both take the
     * empty id the project query is keyed with while it has no project: an invalidation passing
     * `null` used to build `['conversations', null]`, which no query has.
     */
    ofProject: (projectId: string | null | undefined) => [...root, projectId ?? ''] as const,
  })),
  /** One conversation's row, and what is read alongside it. */
  conversation: family('conversation', (root) => ({
    detail: (conversationId: string | undefined) => [...root, conversationId] as const,
    /** Nested under `detail`: invalidating the row also rereads the handoff context. */
    handoff: (conversationId: string | undefined) => [...root, conversationId, 'handoff'] as const,
    goal: (conversationId: string, threadId: string) => [...root, conversationId, 'goal', threadId] as const,
  })),
  conversationStats: family('conversation-stats', (root) => ({
    ofConversation: (conversationId: string) => [...root, conversationId] as const,
  })),
  conversationShares: family('conversation-shares', (root) => ({
    ofConversation: (conversationId: string) => [...root, conversationId] as const,
  })),
  projects: family('projects', () => ({})),
  projectFolders: family('project-folders', (root) => ({
    ofProject: (projectId: string | null | undefined) => [...root, projectId] as const,
  })),
  /** Slash commands a CLI offers in a project; see `isProjectCommandsOf` for one CLI's entries. */
  projectCommands: family('project-commands', (root) => ({
    list: (projectId: string | undefined, agent: AgentKind, worktreeId: string | null, account: string | null) =>
      [...root, projectId, agent, worktreeId, account] as const,
  })),
  cards: family('cards', (root) => ({
    ofProject: (projectId: string) => [...root, projectId] as const,
  })),
  cardTags: family('card-tags', (root) => ({
    ofProject: (projectId: string) => [...root, projectId] as const,
  })),
  cardNotes: family('card-notes', (root) => ({
    ofCard: (cardId: string) => [...root, cardId] as const,
  })),
  topics: family('topics', (root) => ({
    ofProject: (projectId: string) => [...root, projectId] as const,
  })),
  schedules: family('schedules', (root) => ({
    /** The runs of a task before the ones it comes with. */
    runs: (taskId: string) => [...root, 'runs', taskId] as const,
  })),
  pullRequestWatches: family('pr-watches', (root) => ({
    list: (filter: { projectId?: string; conversationId?: string }) => [...root, filter] as const,
  })),
  /** Pull requests the account reads itself, as opposed to the watches sessions have. */
  pullRequestInbox: family('pulls', (root) => ({
    waiting: () => [...root, 'waiting'] as const,
    open: (projectId: string | null) => [...root, 'open', projectId] as const,
    detail: (ref: PullRequestRef | null) => [...root, 'detail', ref] as const,
    files: (ref: PullRequestRef, head: string | undefined) => [...root, 'files', ref, head] as const,
    links: (ref: PullRequestRef) => [...root, 'links', ref] as const,
  })),
  pullRequestPolicies: family('pr-watch-settings', (root) => ({
    ofProject: (id: string) => [...root, id] as const,
  })),
  /** Apart from the guides, whose announcements would reread it: a snapshot never changes. */
  reviewFileDiffs: family('review-file-diffs', (root) => ({
    file: (guideId: string, path: string) => [...root, guideId, path] as const,
  })),
  reviewGuides: family('review-guides', (root) => ({
    ofConversation: (id: string) => [...root, 'list', id] as const,
    ofPull: ({ owner, name, number }: PullRequestRef) => [...root, 'pull', owner, name, number] as const,
    detail: (id: string) => [...root, 'detail', id] as const,
  })),
  actions: family('actions', () => ({})),
  benchmarks: family('benchmarks', () => ({})),
  terminals: family('terminals', (root) => ({
    ofProject: (projectId: string) => [...root, projectId] as const,
  })),
  worktrees: family('worktrees', (root) => ({
    ofProject: (projectId: string) => [...root, projectId] as const,
  })),
  worktreeStatus: family('worktree-status', (root) => ({
    ofProject: (projectId: string) => [...root, projectId] as const,
  })),
  branches: family('branches', (root) => ({
    ofProject: (projectId: string | null | undefined) => [...root, projectId] as const,
  })),
  services: family('services', () => ({})),
  commits: family('commits', (root) => ({
    ofScope: (scope: WorkspaceScope) => [...root, scope] as const,
    list: (scope: WorkspaceScope, limit: number, all: boolean) => [...root, scope, limit, all] as const,
  })),
  tree: family('tree', (root) => ({
    ofScope: (scope: WorkspaceScope) => [...root, scope] as const,
    /** `''` is the root directory. */
    directory: (scope: WorkspaceScope, path: string) => [...root, scope, path] as const,
  })),
  treeSearch: family('tree-search', (root) => ({
    ofScope: (scope: WorkspaceScope) => [...root, scope] as const,
    query: (scope: WorkspaceScope, text: string) => [...root, scope, text] as const,
  })),
  /** What Sillage knows of each CLI: installation, then models per account. */
  agents: family('agents', (root) => ({
    availability: () => [...root, 'availability'] as const,
    ofAgent: (agent: AgentKind) => [...root, agent] as const,
    /** Every account's model list for one CLI. */
    modelsOf: (agent: AgentKind) => [...root, agent, 'models'] as const,
    models: (agent: AgentKind, account: string | null) => [...root, agent, 'models', account] as const,
  })),
  /** One CLI's additional accounts; `null` reads nothing (see `useAgentAccounts`). */
  agentAccounts: family('agent-accounts', (root) => ({
    ofAgent: (agent: ExtraAccountAgent | null) => [...root, agent] as const,
  })),
  usage: family('usage', (root) => ({
    ofAgent: (agent: AgentKind) => [...root, agent] as const,
    /** `account` identifies an additional account, null for the CLI's own login. */
    ofAccount: (agent: AgentKind, account: string | null) => [...root, agent, account] as const,
  })),
  quotas: family('quotas', () => ({})),
  userSettings: family('user-settings', () => ({})),
  appSettings: family('app-settings', () => ({})),
  secrets: family('secrets', (root) => ({
    /** Under the list on purpose: a write that rereads the list rereads which names are stored. */
    stored: (sortedNames: string[]) => [...root, 'check', sortedNames] as const,
  })),
  /** Signing out keeps this family only: see `useLogout`. */
  auth: family('auth', (root) => ({
    me: () => [...root, 'me'] as const,
  })),
  system: family('system', (root) => ({
    instance: () => [...root, 'instance'] as const,
    version: () => [...root, 'version'] as const,
    update: () => [...root, 'update'] as const,
    releases: () => [...root, 'releases'] as const,
    contributors: () => [...root, 'contributors'] as const,
  })),
  news: family('news', () => ({})),
  decisions: family('decisions', (root) => ({
    byStatus: (status: 'pending' | 'all') => [...root, status] as const,
  })),
  restartResumes: family('restart-resumes', (root) => ({ mine: () => [...root, 'mine'] as const })),
  palette: family('palette', (root) => ({
    catalog: () => [...root, 'catalog'] as const,
    files: (query: string, conversationId: string | null, scopeId: string | null) =>
      [...root, 'files', query, conversationId, scopeId] as const,
  })),
}

/**
 * Every project's commands for one CLI, whatever the project, worktree or account. A predicate
 * because the agent is not a prefix: it sits after the project id in `projectCommands.list`.
 */
export function isProjectCommandsOf(agent: AgentKind): (query: { queryKey: QueryKey }) => boolean {
  const [prefix] = queryKeys.projectCommands.root()
  return (query) => query.queryKey[0] === prefix && query.queryKey[2] === agent
}

/** Only the lightweight directory and session lists. Never restart a live journal
 * or download a file in response to a machine wake-up or a pull to refresh. */
export function machineListFilters(id?: string, includeDirectory = true) {
  return {
    queryKey: id ? queryKeys.machines.activity(id) : queryKeys.machines.root(),
    type: 'active' as const,
    predicate: ({ queryKey: key }: { queryKey: QueryKey }) => key[1] === 'list' ||
      (key[1] === 'activity' && (['catalog', 'sessions', 'archives', 'topics', 'follow'].includes(String(key[3])) || (includeDirectory && key[3] === 'directory'))),
  }
}
