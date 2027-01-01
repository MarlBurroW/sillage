import { useMemo, useSyncExternalStore } from 'react'
import type { NavigateFunction } from 'react-router-dom'
import type { ConversationDto, ConversationStatus, DecisionDto } from '@sillage/protocol'
import { useAllConversations } from './conversations'
import { useBenchmarks, useWaitingRuns } from './benchmarks'
import { liveBackground, liveSeq, liveStatus, subscribeStatus } from './conversation-status'
import { useDecisions } from './decisions'
import { useOfferedResumes } from './restart-resume'
import { remoteState, type RemoteSession } from './machine-activity'
import { isUnread } from './reads'

export type ActivityEntry = {
  conversation: ConversationDto
  status: ConversationStatus
  /** Working, in a turn or in the background. */
  running: boolean
  /** Blocked on the user: permission, question, plan. */
  awaiting: boolean
  unread: boolean
}

export type ActivitySession = ConversationDto | RemoteSession
export type FollowedEntry = Omit<ActivityEntry, 'conversation'> & { conversation: ActivitySession }

export type ActivityCounts = { awaiting: number; running: number; unread: number }

const NONE: ActivityCounts = { awaiting: 0, running: 0, unread: 0 }

/**
 * Live state of followed sessions, for whoever shows it: the rail's badges and the Activity list.
 * Scheduled and benchmark runs are excluded by the caller: they are not followed sessions and
 * their own pages report state.
 */
export function useActivity(conversations: ConversationDto[], openId: string | undefined) {
  // Primitive snapshots avoid rendering on every received token or metric.
  const snapshot = () => JSON.stringify(conversations.map((entry) => ({
    status: liveStatus(entry.id) ?? entry.status,
    background: liveBackground(entry.id) > 0,
    unread: entry.id !== openId && isUnread(entry, liveSeq(entry.id)),
  })))
  const serialized = useSyncExternalStore(subscribeStatus, snapshot, snapshot)

  return useMemo(() => {
    const states = JSON.parse(serialized) as { status: ConversationStatus; background: boolean; unread: boolean }[]
    const entries = conversations.flatMap((conversation, index): ActivityEntry[] => {
      const state = states[index]
      if (!state) return []
      const awaiting = state.status === 'awaiting_input'
      const running = !awaiting && (state.status === 'running' || state.background)
      // Archived sessions count only while they still work or wait.
      if (conversation.archivedAt && !running && !awaiting) return []
      return [{ conversation, status: state.status, running, awaiting, unread: state.unread }]
    })
    const byProject = new Map<string, ActivityCounts>()
    for (const entry of entries) {
      // Personal discussions have no project: they share one bucket under the empty key.
      const key = entry.conversation.projectId ?? ''
      const counts = byProject.get(key) ?? { ...NONE }
      if (entry.awaiting) counts.awaiting += 1
      if (entry.running) counts.running += 1
      if (entry.unread) counts.unread += 1
      byProject.set(key, counts)
    }
    return {
      awaiting: entries.filter((entry) => entry.awaiting),
      running: entries.filter((entry) => entry.running),
      unread: entries.filter((entry) => entry.unread),
      /** Counts per project, for its mark in the rail. */
      ofProject: (projectId: string): ActivityCounts => byProject.get(projectId) ?? NONE,
      /** Counts of the discussions held outside any project. */
      personal: byProject.get('') ?? NONE,
    }
  }, [conversations, serialized])
}

/** The one mark a project or a group shows: waiting outranks working, which outranks unread. */
export function activityTone(counts: ActivityCounts): 'awaiting' | 'running' | 'unread' | null {
  return counts.awaiting > 0 ? 'awaiting' : counts.running > 0 ? 'running' : counts.unread > 0 ? 'unread' : null
}

/** The lists Activity shows, in order. Each one is also a way to fill the wall beside it. */
export const ACTIVITY_SECTIONS = ['awaiting', 'running', 'unread', 'favorites'] as const
export type ActivitySection = (typeof ACTIVITY_SECTIONS)[number]

const NO_DECISIONS: DecisionDto[] = []

/**
 * What the Activity space follows, for its list and for the wall beside it: both read this hook so
 * a tile never disagrees with the row that stands for it.
 */
export function useFollowedActivity(openId: string | undefined, linked: RemoteSession[]) {
  const { data: conversations } = useAllConversations()
  const { data: decisions } = useDecisions('pending')
  const { data: benchmarks } = useBenchmarks()
  // A run that asked something stalls its measurement: it waits on the user like any session.
  const waitingRuns = useWaitingRuns(benchmarks)
  const cutSessions = useOfferedResumes()
  // Scheduled and benchmark runs are not followed sessions: their own pages report state.
  const attended = useMemo(() => (conversations ?? []).filter((entry) => !entry.scheduleId && !entry.benchmarkId), [conversations])
  const activity = useActivity(attended, openId)
  /** Account bookmarks across projects, archived threads included: archiving must not hide them. */
  const favorites = useMemo(() => (conversations ?? []).filter((entry) => entry.favorite), [conversations])
  return useMemo(() => {
    const remote = linked.map(session => remoteState(session, openId))
    const section = (name: 'awaiting' | 'running' | 'unread'): FollowedEntry[] =>
      [...activity[name], ...remote.filter(row => row[name])]
    return {
      ...activity, awaiting: section('awaiting'), running: section('running'), unread: section('unread'),
      favorites: [...favorites, ...linked.filter(session => session.favorite)],
      decisions: decisions ?? NO_DECISIONS, waitingRuns, cutSessions,
    }
  }, [activity, linked, openId, favorites, decisions, waitingRuns, cutSessions])
}

type FollowedActivity = ReturnType<typeof useFollowedActivity>

/** Sessions of one section in list order; without a section, what is live: waiting, then working. */
export function activitySectionIds(followed: FollowedActivity, section: ActivitySection | null): string[] {
  // A pending decision waits on the user like a permission does, and so do a session a restart cut
  // and a benchmark run that asked something: the order of the list, its question first.
  const awaiting = [
    ...followed.cutSessions.map((session) => session.conversationId),
    ...followed.decisions.map((decision) => decision.conversationId),
    ...followed.waitingRuns.map((entry) => entry.run.conversationId),
    ...followed.awaiting.map((entry) => entry.conversation.id),
  ]
  const running = followed.running.map((entry) => entry.conversation.id)
  const ids = section === 'awaiting' ? awaiting
    : section === 'running' ? running
    : section === 'unread' ? followed.unread.map((entry) => entry.conversation.id)
    : section === 'favorites' ? followed.favorites.map((entry) => entry.id)
    : [...awaiting, ...running]
  return [...new Set(ids)]
}

/** The section a wall address asks for, or null for the live one. */
export function activitySectionOf(params: URLSearchParams): ActivitySection | null {
  const value = params.get('show')
  return ACTIVITY_SECTIONS.find((section) => section === value) ?? null
}

/** Address of the wall showing a section or a saved view. */
export function activityWallPath({ section, view }: { section?: ActivitySection | null; view?: string } = {}): string {
  const params = new URLSearchParams()
  if (view) params.set('view', view)
  else if (section) params.set('show', section)
  return wallAddress(params)
}

function wallAddress(params: URLSearchParams): string {
  const query = params.toString()
  return query ? `/wall?${query}` : '/wall'
}

/** Address of a session in the foreground of the wall, which stays as it is behind it. */
export function wallSessionPath(id: string, from: { pathname: string; search: string }): string {
  const params = new URLSearchParams(from.pathname === '/wall' ? from.search : '')
  params.set('tile', id)
  return wallAddress(params)
}

/** Marks a history entry whose session stands over the wall it was opened from: going back closes it. */
const OVER_WALL = { overWall: true }

/** What the current history entry was given, which React Router keeps under `usr`. */
const entryState = () => (window.history.state as { usr?: Partial<typeof OVER_WALL> | null } | null)?.usr ?? null

/**
 * Bring a session to the foreground of the wall, for a card and for a row of the list beside it.
 * Going from one session to the next replaces the history entry, so Back always closes the window
 * instead of replaying each session looked at. Where we stand is read from the browser rather than
 * from the last render: a key held down runs through the list faster than the page follows.
 */
export function openOverWall(id: string, navigate: NavigateFunction): void {
  const { location } = window
  const onWall = location.pathname === '/wall'
  const replace = onWall && new URLSearchParams(location.search).has('tile')
  void navigate(wallSessionPath(id, location), { replace, state: replace ? entryState() : onWall ? OVER_WALL : null })
}

/** The wall on screen: what it has in front, and how it brings a session there. */
let wall: { front: string | null; show: (id: string) => void } | null = null
const watchers = new Set<() => void>()
const watchWall = (changed: () => void) => {
  watchers.add(changed)
  return () => { watchers.delete(changed) }
}

/** Told by the wall at each change of its windows; the returned function when it leaves the page. */
export function announceWall(front: string | null, show: (id: string) => void): () => void {
  const told = { front, show }
  wall = told
  for (const changed of watchers) changed()
  return () => {
    if (wall !== told) return
    wall = null
    for (const changed of watchers) changed()
  }
}

/** The session in front of the wall, from the click that brings it there: the address comes later. Undefined without a wall on screen. */
export const useWallFront = (): string | null | undefined => useSyncExternalStore(watchWall, () => wall?.front)

/** Opens a session over the wall from the list beside it: the wall answers at once where it is on screen. */
export function showOverWall(id: string, navigate: NavigateFunction): void {
  if (wall) wall.show(id)
  else openOverWall(id, navigate)
}

/** Back to the wall alone: a step back when the session was opened from there. */
export function closeOverWall(navigate: NavigateFunction): void {
  if (entryState()?.overWall) return void navigate(-1)
  const params = new URLSearchParams(window.location.search)
  params.delete('tile')
  void navigate(wallAddress(params), { replace: true })
}

/** Whether a click on a link asks for this page: with a modifier, the browser opens it elsewhere. */
export function opensHere(event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  return !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}
