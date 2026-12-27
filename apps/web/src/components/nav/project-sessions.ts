import type { ConversationDto, ProjectDto } from '@sillage/protocol'
import { useMemo } from 'react'
import { useAllConversations } from '../../lib/conversations'
import { useViewMemory } from '../../lib/view-memory'
import { useWorktreeStatuses, worktreeCounts } from '../../lib/worktrees'
import { useFeatures } from '../../lib/features'
import { usePullRequestInbox } from '../../lib/pull-request-inbox'
import { useSchedules } from '../../lib/schedules'

/** A project's sessions, and the part of them its list shows: what the filter keeps, the archives once open. */
export function useProjectSessions(projectId: string) {
  const { data, isPending, refetch } = useAllConversations()
  const conversations = useMemo(() => (data ?? []).filter((entry) => entry.projectId === projectId), [data, projectId])
  // Scheduled runs live beneath their task on the scheduling page, not among followed sessions.
  const active = useMemo(() => conversations.filter((entry) => !entry.archivedAt && !entry.scheduleId), [conversations])
  const archived = useMemo(() => conversations.filter((entry) => entry.archivedAt && !entry.scheduleId), [conversations])
  // Another project's list is a glance away: this one is found again as it was left.
  const [view, setView] = useViewMemory(`project:${projectId}`, { archiveOpen: false as boolean, filterOpen: false as boolean, filter: '' })
  const { data: treeStatus } = useWorktreeStatuses(projectId)
  const query = view.filter.trim().toLocaleLowerCase()
  const matching = active.filter((entry) => !query || entry.title.toLocaleLowerCase().includes(query)
    || treeStatus?.worktrees.some((tree) => tree.conversations.some((link) => link.id === entry.id) && `${tree.name} ${tree.branch ?? ''}`.toLocaleLowerCase().includes(query)))
  const matchingIds = new Set(matching.map((entry) => entry.id))
  return {
    known: data !== undefined, isPending, refetch, active, archived, view, setView,
    filtering: Boolean(query),
    /** Nothing answers the filter. */
    none: Boolean(query) && active.length > 0 && matching.length === 0,
    matches: (entry: ConversationDto) => matchingIds.has(entry.id),
  }
}

/** What the views of a project have to say before one opens them. */
export function useProjectFigures(project: ProjectDto) {
  const features = useFeatures()
  const { data: trees } = useWorktreeStatuses(project.id)
  const { data: schedules, isPending: schedulesPending } = useSchedules()
  const { data: inbox } = usePullRequestInbox(features('pullRequests'))
  const review = project.cardCounts.review ?? 0
  return {
    features,
    review,
    open: (project.cardCounts.todo ?? 0) + (project.cardCounts.in_progress ?? 0) + review,
    // Trees appear only once the project has extra ones: the view matters through its counts.
    trees: trees && trees.worktrees.length > 0 && features('worktrees') ? worktreeCounts(trees) : null,
    // Pull requests awaiting the account's review. Only where the project's origin is on GitHub: elsewhere the view would always be empty.
    toReview: features('pullRequests') && inbox?.projects.includes(project.id) ? inbox.toReview.filter((pull) => pull.projectId === project.id).length : null,
    tasks: schedules?.filter((task) => task.projectId === project.id),
    tasksPending: schedulesPending,
  }
}
