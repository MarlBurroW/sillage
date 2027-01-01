import { conversationPath, newConversationPath } from '@sillage/protocol'
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { useLocation, useMatch } from 'react-router-dom'
import { useFollowedActivity, type ActivityCounts } from '../../lib/activity'
import { usePublishAwaiting } from '../../lib/awaiting'
import { benchmarkState, useBenchmarks } from '../../lib/benchmarks'
import { useAllConversations } from '../../lib/conversations'
import { useStatusFeed } from '../../lib/conversation-status'
import { useFeature } from '../../lib/features'
import { useRemoteProjects } from '../../lib/machines'
import { projectOfSpace, type NavSpace } from '../../lib/nav-space'
import { useMachineFollows } from '../../lib/machine-follow'
import { remoteState } from '../../lib/machine-activity'
import { remoteLocation, remoteSessionKey } from '../../lib/remote-path'
import { useNotificationInbox } from '../../lib/notifications'
import { projectViewOf, projectViewPath } from '../../lib/project-view'
import { useProjectVisits } from '../../lib/project-visits'
import { useProjects, useReorderProjects } from '../../lib/projects'
import { usePullRequestInbox } from '../../lib/pull-request-inbox'
import { useLegacyPinMigration } from '../../lib/rail-projects'
import { automationCounts, scheduleState, useSchedules } from '../../lib/schedules'
import { useCurrentUser } from '../../lib/session'
import { useTabTitle } from '../../lib/tab-title'
import { prepareThreadReturn } from '../../lib/thread-return'

/**
 * What the navigation knows, whichever form it takes: rail and column beside the page, bottom bar
 * and lists on a phone. Followed once for the whole shell, since it also counts what waits for the
 * installed app's icon, the tab's title and the chevrons.
 */
function useModel() {
  const { data: user } = useCurrentUser()
  const { data: projects, isPending: projectsPending, refetch: reloadProjects } = useProjects()
  const { data: conversations } = useAllConversations()
  const { data: messages = [] } = useNotificationInbox()
  const { data: schedules } = useSchedules()
  const { data: benchmarks } = useBenchmarks()
  const { data: pulls } = usePullRequestInbox(useFeature('pullRequests'))
  const directory = useRemoteProjects()
  const { pathname, search } = useLocation()
  const here = remoteLocation(pathname)
  // The phone's Projects tab goes back to the last list, without introducing remote ids in local visits.
  const [lastRemote, setLastRemote] = useState<string | null>(null)
  if (here?.projectId && here.root !== lastRemote) setLastRemote(here.root)
  if (lastRemote && pathname.startsWith('/p/')) setLastRemote(null)
  const remoteTab = directory.projects.find(p => p.root === lastRemote)?.root
  const reorderProjects = useReorderProjects()
  const visits = useProjectVisits(user?.id ?? '')
  useStatusFeed(prepareThreadReturn)
  useLegacyPinMigration(user?.id ?? '', projects)

  const openProjectThread = useMatch('/p/:projectId/c/:conversationId')?.params.conversationId
  const openDiscussion = useMatch('/discussions/:conversationId')?.params.conversationId
  const openId = openProjectThread ?? openDiscussion ?? remoteSessionKey(here)
    ?? (pathname === '/wall' ? new URLSearchParams(search).get('tile') ?? undefined : undefined)
  const feeds = useMachineFollows(directory.sources, directory.watchIds, openId)
  const linked = useMemo(() => feeds.flatMap(feed => feed.rows).sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)), [feeds])
  const activity = useFollowedActivity(openId, linked)
  const linkedCounts = new Map<string, ActivityCounts>()
  for (const session of linked) {
    const state = remoteState(session, openId)
    const counts = linkedCounts.get(session.remote.root) ?? { awaiting: 0, running: 0, unread: 0 }
    for (const key of ['awaiting', 'running', 'unread'] as const) if (state[key]) counts[key]++
    linkedCounts.set(session.remote.root, counts)
  }
  const remote = { ...directory, loadingActivity: directory.pending || feeds.some(feed => feed.pending), projects: directory.projects.map(project => ({
    ...project, counts: linkedCounts.get(project.root) ?? project.counts,
  })) }

  const pending = activity.decisions
  const countsOf = (projectId: string): ActivityCounts => {
    const counts = activity.ofProject(projectId)
    const waiting = pending.filter((decision) => decision.projectId === projectId).length
    return waiting ? { ...counts, awaiting: counts.awaiting + waiting } : counts
  }
  const runningBenchmarks = benchmarks?.filter((benchmark) => benchmarkState(benchmark) === 'running') ?? []
  const { waitingRuns } = activity
  // One question, however many sessions the restart cut.
  const cutSessions = activity.cutSessions.length
  // Automations keep to their own entry: runs are not followed sessions, so the total leaves them out.
  const total: ActivityCounts = { awaiting: activity.awaiting.length + pending.length + waitingRuns.length + (cutSessions ? 1 : 0), running: activity.running.length + runningBenchmarks.length, unread: activity.unread.length }
  usePublishAwaiting(total.awaiting, activity.awaiting.map((entry) => entry.conversation.id), openId)
  const open = openId ? conversations?.find((entry) => entry.id === openId) : undefined
  useTabTitle({ awaiting: total.awaiting, title: open?.title ?? null, context: open ? projects?.find((project) => project.id === open.projectId)?.name ?? null : null, openId })

  /** Where a space opens beside its list: the place last left there, so switching never loses one's position. */
  const pathOf = (target: NavSpace): string => {
    if (target.startsWith('remote:')) return target.slice('remote:'.length)
    const projectId = projectOfSpace(target)
    if (projectId) {
      const visit = visits.find((entry) => entry.projectId === projectId)
      const conversationId = visit?.path?.match(/\/c\/([\w-]+)$/)?.[1]
      const valid = !conversationId || conversationId === 'new' || conversations?.some((entry) => entry.id === conversationId && entry.projectId === projectId)
      return visit?.path && valid ? visit.path : projectViewPath(projectId, projectViewOf(projectId))
    }
    if (target === 'discussions') {
      const recent = conversations?.find((entry) => entry.projectId === null && !entry.benchmarkId && !entry.scheduleId && entry.archivedAt === null)
      return recent ? conversationPath(recent) : newConversationPath(null)
    }
    if (target === 'activity') return '/wall'
    return `/${target}`
  }

  /** Puts a project next to another, `shown` being the part of the projects one sees and drags. */
  const reorder = (shown: readonly string[], draggedId: string, overId: string) => {
    const ids = (projects ?? []).map((project) => project.id).filter((id) => id !== draggedId)
    const anchor = ids.indexOf(overId)
    if (anchor === -1) return
    ids.splice(shown.indexOf(overId) > shown.indexOf(draggedId) ? anchor + 1 : anchor, 0, draggedId)
    reorderProjects.mutate(ids)
  }

  return {
    user, projects, remote, linked, feeds, remoteTab, projectsPending, reloadProjects, conversations, visits, activity, countsOf, total, cutSessions, runningBenchmarks, waitingRuns, pathOf, reorder,
    /** Unread messages, up to the server's cap; questions count in `total` instead. */
    notifications: messages.length,
    /** Runs waiting for the user, and benchmarks still running. */
    benchmarks: { awaiting: waitingRuns.length, running: runningBenchmarks.length, unread: 0 } satisfies ActivityCounts,
    /** Automation runs in progress, and checks awaiting approval. */
    automations: automationCounts(schedules),
    /** Pull requests awaiting the account's review. */
    pulls: pulls?.toReview.length ?? 0,
    /** Those that will run again. */
    activeAutomations: (schedules ?? []).filter((task) => !['paused', 'done'].includes(scheduleState(task))).length,
  }
}

const NavModelContext = createContext<ReturnType<typeof useModel> | null>(null)

/** Around the shell: what does not read the model is not drawn again when it changes. */
export function NavModelProvider({ children }: { children: ReactNode }) {
  return <NavModelContext.Provider value={useModel()}>{children}</NavModelContext.Provider>
}

export function useNavModel(): ReturnType<typeof useModel> {
  const model = useContext(NavModelContext)
  if (!model) throw new Error('useNavModel outside the shell')
  return model
}
