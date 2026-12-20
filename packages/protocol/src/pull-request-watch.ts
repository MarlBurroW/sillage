import { z } from 'zod'

export const PR_WATCH_EVENTS = [
  'failed', 'conflict', 'changesRequested', 'comment', 'inline', 'approved', 'passed', 'dequeued', 'merged', 'closed',
] as const
export const PR_WATCH_REACTIONS = ['ignore', 'notify', 'wake'] as const
export const PR_WATCH_AUTONOMY = ['analyze', 'edit', 'push', 'merge'] as const
export type PullRequestEvent = typeof PR_WATCH_EVENTS[number]
export type PullRequestReaction = typeof PR_WATCH_REACTIONS[number]

const reaction = z.enum(PR_WATCH_REACTIONS)
const reactions = z.object({
  failed: reaction, conflict: reaction, changesRequested: reaction, comment: reaction, inline: reaction,
  approved: reaction, passed: reaction, dequeued: reaction, merged: reaction, closed: reaction,
}).strict()

export const pullRequestSettingsSchema = z.object({
  automatic: z.boolean(),
  autonomy: z.enum(PR_WATCH_AUTONOMY),
  reactions,
}).strict()
export type PullRequestSettings = z.infer<typeof pullRequestSettingsSchema>
export const pullRequestSettingsPatchSchema = pullRequestSettingsSchema.partial().extend({
  reactions: reactions.partial().optional(),
}).strict()
export type PullRequestSettingsPatch = z.infer<typeof pullRequestSettingsPatchSchema>
export const DEFAULT_PULL_REQUEST_SETTINGS: PullRequestSettings = {
  automatic: true,
  autonomy: 'push',
  reactions: {
    failed: 'wake', conflict: 'wake', changesRequested: 'wake',
    comment: 'notify', inline: 'notify', approved: 'notify', passed: 'notify',
    dequeued: 'notify', merged: 'notify', closed: 'notify',
  },
}

export const watchPullRequestSchema = z.object({
  url: z.string().trim().max(512).regex(/^https:\/\/github\.com\/[a-z\d][a-z\d-]*\/(?!\.{1,2}\/)[a-z\d_.-]+\/pull\/[1-9]\d{0,9}\/?$/i),
}).strict()
export const changePullRequestWatchSchema = z.object({ action: z.enum(['pause', 'resume', 'stop']) }).strict()
export type PullRequestWatchAction = z.infer<typeof changePullRequestWatchSchema>['action']
export type PullRequestWatchState = 'active' | 'paused' | 'stopped' | 'merged' | 'closed'
export type PullRequestWatchIssue = 'access' | 'workspace' | 'attempts' | 'delivery' | 'github' | 'disabled' | 'mergeFailed' | 'stack' | 'archived' | 'moved' | 'ambiguous'
export type PullRequestChecks = 'pending' | 'success' | 'failure' | 'none' | 'unknown'
export type PullRequestMerge = 'pending' | 'queued' | null

export interface PullRequestHistoryItem {
  at: number
  action: 'started' | 'paused' | 'resumed' | 'stopped' | 'notified' | 'woke' | 'ignored' | 'merging' | 'queued' | 'merged' | 'closed' | 'waiting'
  events?: PullRequestEvent[]
  issue?: PullRequestWatchIssue
  head?: string
}

export interface PullRequestWatchDto {
  id: string
  projectId: string
  projectName: string
  conversationId: string
  conversationTitle: string
  repo: string
  number: number
  url: string
  branch: string | null
  base: string | null
  head: string | null
  draft: boolean
  checks: PullRequestChecks
  state: PullRequestWatchState
  merge: PullRequestMerge
  issue: PullRequestWatchIssue | null
  automatic: boolean
  createdAt: number
  checkedAt: number | null
  history: PullRequestHistoryItem[]
}

export interface PullRequestProjectDto {
  repo: string | null
  connected: boolean
  settings: PullRequestSettings
}

/** As with session messages, the runner receives ordinary text. The thread translates
 * the narrow header and shows the full instructions on request. */
const WAKE_PREFIX = '[Sillage · GitHub PR] '
export function pullRequestWakeHeader(url: string, events: PullRequestEvent[]): string {
  return `${WAKE_PREFIX}${url} (${events.join(', ')})`
}

export function parsePullRequestWake(text: string) {
  if (!text.startsWith(WAKE_PREFIX)) return null
  const firstLine = text.slice(WAKE_PREFIX.length, text.indexOf('\n'))
  const match = /^(\S+) \(([A-Za-z, ]+)\)$/.exec(firstLine)
  if (!match) return null
  const pull = watchPullRequestSchema.safeParse({ url: match[1] })
  const events = z.array(z.enum(PR_WATCH_EVENTS)).min(1).max(PR_WATCH_EVENTS.length).safeParse(match[2]!.split(', '))
  return pull.success && events.success ? { url: pull.data.url, events: events.data } : null
}
