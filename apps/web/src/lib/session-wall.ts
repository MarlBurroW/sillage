import { useQueries } from '@tanstack/react-query'
import { useMemo, useSyncExternalStore } from 'react'
import { parseSessionQuery, worktreeDisplayState, type ConversationDto, type ConversationStatus, type ProjectDto, type SessionFacts, type SessionState, type WorktreeStatusListDto } from '@sillage/protocol'
import { remoteState, type RemoteSession } from './machine-activity'
import type { ActivitySession } from './activity'
import { useAllConversations } from './conversations'
import { liveActivityAt, liveBackground, liveSeq, liveStatus, subscribeStatus } from './conversation-status'
import { useProjects } from './projects'
import { queryKeys } from './query-keys'
import { isUnread } from './reads'
import { useAnswered } from './use-answered'
import { conversationWorktree, worktreeStatusQuery } from './worktrees'

/**
 * Most tiles the wall opens at once. Each tile loads a thread page and follows its journal live:
 * an empty query over hundreds of sessions must not open hundreds of streams.
 */
export const MAX_WALL_TILES = 16

/**
 * The states the query knows, from the pushed status and running background work. Same split as
 * the Activity list (`useActivity`): a session stopped on an error does not wait on the user, so
 * it has a state of its own instead of joining « needs input ».
 */
function sessionState(status: ConversationStatus, background: boolean): SessionState {
  if (status === 'awaiting_input') return 'attention'
  if (status === 'running' || background) return 'running'
  return status === 'error' ? 'error' : 'idle'
}

interface WallSources {
  facts: SessionFacts[]
  conversations: Map<string, ActivitySession>
  projects: Map<string, ProjectDto>
  /** The server has not told yet: a list kept on the device (lib/local-store.ts) has no session at work. */
  loading: boolean
}

/**
 * Everything the query can test, per session: the REST list overlaid with pushed statuses, read
 * cursors and worktree states. Archived sessions only count while they still work, as in the
 * activity overview.
 */
export function useWallSources(now: number, linked: RemoteSession[], queries: string[]): WallSources {
  const { data: list } = useAllConversations()
  const loading = !useAnswered(queryKeys.conversations.visible())
  const { data: projectList } = useProjects()
  const conversations = list ?? EMPTY

  // One primitive snapshot rather than one subscription per row, as in the activity overview:
  // rendering follows status changes, not every token.
  const snapshot = () => conversations.map((entry) => [
    liveStatus(entry.id) ?? entry.status,
    liveBackground(entry.id) > 0 ? 1 : 0,
    isUnread(entry, liveSeq(entry.id)) ? 1 : 0,
    liveActivityAt(entry.id),
  ].join(':')).join('|')
  const live = useSyncExternalStore(subscribeStatus, snapshot, snapshot)

  const sources = useMemo(() => {
    const projects = new Map((projectList ?? []).map((project) => [project.id, project]))
    const states = live ? live.split('|') : []
    const facts: SessionFacts[] = []
    conversations.forEach((conversation, index) => {
      const [status, background, unread, pushedAt] = (states[index] ?? '').split(':')
      const state = sessionState((status ?? conversation.status) as ConversationStatus, background === '1')
      // Stopped, cleanly or on an error: nothing is going on in it any more.
      const stopped = state === 'idle' || state === 'error'
      if (conversation.archivedAt && stopped) return
      const projectName = conversation.projectId ? projects.get(conversation.projectId)?.name ?? null : null
      facts.push({
        id: conversation.id,
        title: conversation.title,
        projectName,
        agent: conversation.agent,
        state,
        unread: unread === '1',
        favorite: conversation.favorite,
        worktree: conversation.projectId ? undefined : null,
        // A session working right now is active now, even inside a long silent tool call.
        activityAt: stopped ? Math.max(conversation.updatedAt, Number(pushedAt) || 0) : now,
        createdAt: conversation.createdAt,
      })
    })
    const rows = new Map<string, ActivitySession>(conversations.map(entry => [entry.id, entry]))
    for (const row of linked) {
      rows.set(row.id, row)
      const { awaiting, running, unread } = remoteState(row)
      facts.push({
        id: row.id, title: row.title, projectName: row.project?.name ?? null, agent: row.agent,
        state: sessionState(row.status, row.background), unread, favorite: row.favorite,
        worktree: row.tree?.state === 'unknown' ? undefined : row.tree?.state ?? null, activityAt: awaiting || running ? now : row.updatedAt,
        createdAt: row.createdAt,
      })
    }
    return { facts, conversations: rows, projects, loading }
  }, [conversations, projectList, live, now, loading, linked])
  const facts = useWorktreeFacts(sources.facts, sources.conversations, queries)
  return { ...sources, facts }
}
const EMPTY: ConversationDto[] = []

/** A tile reads its own tree. Only worktree filters (including other tabs' counts
 * and a view being composed) need the rest of the projects on the wall. */
export function useWorktreeFacts(facts: SessionFacts[], conversations: ReadonlyMap<string, ActivitySession>, queries: string[]): SessionFacts[] {
  const needed = queries.some((query) => parseSessionQuery(query).some((token) => token.key === 'worktree' && !token.problem))
  const projectIds = useMemo(() => {
    if (!needed) return []
    const ids = new Set<string>()
    for (const fact of facts) {
      if (fact.worktree !== undefined) continue
      // A linked project's id can also exist here. Only its host knows its Git state.
      const session = conversations.get(fact.id)
      if (session?.projectId && !('remote' in session)) ids.add(session.projectId)
    }
    return [...ids]
  }, [needed, facts, conversations])
  // The same query as the sidebar rows, so both share one cache per project.
  const trees = useQueries({ queries: projectIds.map((id) => worktreeStatusQuery(id)) })
  // Query results are new arrays each render: key the map on when each one last changed.
  const treesVersion = trees.map((query) => query.dataUpdatedAt).join(',')
  const treesByProject = useMemo(() => {
    const map = new Map<string, WorktreeStatusListDto>()
    trees.forEach((query, index) => { if (query.data) map.set(projectIds[index]!, query.data) })
    return map
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectIds, treesVersion])

  return useMemo(() => {
    if (!treesByProject.size) return facts
    return facts.map((fact) => {
      const session = conversations.get(fact.id)
      if (!session?.projectId || 'remote' in session) return fact
      const data = treesByProject.get(session.projectId)
      if (!data) return fact
      const tree = conversationWorktree(data, session.id, session.worktreeId)
      return { ...fact, worktree: tree ? worktreeDisplayState(tree) : null }
    })
  }, [facts, conversations, treesByProject])
}
