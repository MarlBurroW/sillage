import { randomUUID } from 'node:crypto'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { conversations, projects, pullRequestPolicies, pullRequestWatches as watches, type Db, type PullRequestWatchRow } from '@sillage/db'
import {
  DEFAULT_PULL_REQUEST_SETTINGS, featureOn, pullRequestSettingsSchema, pullRequestSettingsPatchSchema,
  type PullRequestHistoryItem, type PullRequestSettings, type PullRequestWatchAction, type PullRequestWatchDto,
} from '@sillage/protocol'
import { conflict, forbidden, notFound } from '../errors.js'
import { readableProjectsFilter, requireReadableProject } from '../projects/access.js'
import { readUserSettings } from '../settings/user-settings.js'
import { pullIdentity, pullUrl } from './discovery.js'
import type { Progress } from './policy.js'

export function watchSettings(db: Db, projectId: string): PullRequestSettings {
  const saved = db.select().from(pullRequestPolicies).where(eq(pullRequestPolicies.projectId, projectId)).get()
  return saved ? pullRequestSettingsSchema.parse(saved.settings) : DEFAULT_PULL_REQUEST_SETTINGS
}

export function updateWatchSettings(db: Db, projectId: string, userId: string, input: unknown): PullRequestSettings {
  const project = requireReadableProject(db, projectId, userId, { archived: 'refuse' })
  if (project.ownerId !== userId) throw forbidden('project_edit_forbidden', 'Only the project owner may change PR watch settings.')
  const patch = pullRequestSettingsPatchSchema.parse(input)
  const previous = watchSettings(db, projectId)
  const settings = { ...previous, ...patch, reactions: { ...previous.reactions, ...patch.reactions } }
  db.insert(pullRequestPolicies).values({ projectId, settings })
    .onConflictDoUpdate({ target: pullRequestPolicies.projectId, set: { settings } }).run()
  return settings
}

export function watchEnabled(db: Db, userId: string) {
  return featureOn(readUserSettings(db, userId), 'pullRequestWatch')
}

export function progressOf(row: PullRequestWatchRow): Progress {
  return JSON.parse(row.progress) as Progress
}

export function listWatches(db: Db, userId: string, filter: { conversationId?: string; projectId?: string } = {}): PullRequestWatchDto[] {
  return db.select({ watch: watches, projectName: projects.name, conversationTitle: conversations.title })
    .from(watches)
    .innerJoin(projects, eq(projects.id, watches.projectId))
    .innerJoin(conversations, and(eq(conversations.id, watches.conversationId), eq(conversations.projectId, watches.projectId)))
    .where(and(
      eq(watches.userId, userId), eq(conversations.userId, userId), readableProjectsFilter(userId, { includeArchived: false }),
      filter.conversationId ? eq(watches.conversationId, filter.conversationId) : undefined,
      filter.projectId ? eq(watches.projectId, filter.projectId) : undefined,
    )).orderBy(desc(watches.createdAt)).all()
    .map(({ watch, projectName, conversationTitle }) => {
      const progress = progressOf(watch)
      const snapshot = progress.snapshot
      const { id, projectId, conversationId, repo, number, state, issue, automatic, createdAt, checkedAt, history } = watch
      return {
        id, projectId, projectName, conversationId, conversationTitle, repo, number, url: pullUrl(watch),
        branch: snapshot?.branch ?? null, base: snapshot?.base ?? null, head: snapshot?.head ?? null,
        draft: snapshot?.draft ?? false, checks: snapshot?.checks ?? 'unknown', state, issue, automatic, createdAt, checkedAt, history,
        merge: state !== 'active' ? null : snapshot?.queued ? 'queued' : progress.mergeHead ? 'pending' : null,
      }
    })
}

export function startWatch(db: Db, conversationId: string, userId: string, url: string, discovery?: { started: number; marker: boolean }) {
  const conversation = db.select().from(conversations).where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId))).get()
  if (!conversation?.projectId || conversation.archivedAt !== null) throw notFound('conversation_not_found', 'No active conversation of yours here.')
  const projectId = conversation.projectId
  requireReadableProject(db, projectId, userId, { archived: 'refuse' })
  const automatic = discovery !== undefined
  if (automatic && !watchSettings(db, projectId).automatic) return null
  if (!watchEnabled(db, userId)) {
    if (automatic) return null
    throw conflict('pr_watch_disabled', 'Enable pull request watching in Settings first.')
  }
  const { repo, number } = pullIdentity(url)
  const existing = db.select().from(watches).where(and(
    eq(watches.projectId, projectId), eq(watches.repo, repo), eq(watches.number, number),
    automatic ? undefined : inArray(watches.state, ['active', 'paused']),
  )).get()
  if (existing) {
    if (automatic) return null
    if (existing.conversationId === conversationId) return existing
    throw conflict('pr_watch_claimed', 'Another conversation already watches this pull request.')
  }
  const now = Date.now()
  const progress: Progress = { started: discovery?.started, marker: discovery?.marker, attempts: 0, errors: 0 }
  return db.insert(watches).values({
    id: randomUUID(), conversationId, userId, projectId, repo, number, state: 'active', automatic,
    createdAt: now, nextCheckAt: now, progress: JSON.stringify(progress), history: [{ at: now, action: 'started' }],
  }).returning().get()
}

export function saveWatch(db: Db, row: PullRequestWatchRow, patch: Partial<Pick<PullRequestWatchRow, 'nextCheckAt' | 'checkedAt' | 'issue' | 'state'>>,
  progress: Progress, ...items: PullRequestHistoryItem[]) {
  return db.update(watches).set({
    ...patch, progress: JSON.stringify(progress), revision: sql`revision + 1`,
    ...(items.length ? { history: [...row.history, ...items].slice(-100) } : {}),
  }).where(and(eq(watches.id, row.id), eq(watches.revision, row.revision))).returning().get()
}

export function changeWatch(db: Db, id: string, userId: string, action: PullRequestWatchAction, conversationId?: string) {
  const watch = db.select().from(watches).where(and(eq(watches.id, id), eq(watches.userId, userId),
    conversationId ? eq(watches.conversationId, conversationId) : undefined)).get()
  if (!watch) throw notFound('pr_watch_not_found', 'Pull request watch not found.')
  requireReadableProject(db, watch.projectId, userId, { archived: 'refuse' })
  if (!['active', 'paused'].includes(watch.state)) throw conflict('pr_watch_ended', 'This watch has already ended.')
  if (action === 'resume' && !watchEnabled(db, userId)) throw conflict('pr_watch_disabled', 'Enable pull request watching first.')
  if (action === 'resume' && watch.state !== 'paused' || action === 'pause' && watch.state === 'paused') return
  const progress = progressOf(watch)
  if (action === 'resume') {
    progress.attempts = 0
    progress.errors = 0
    // The failed observation was never consumed. Retry it only if it is still current.
  }
  const state = action === 'resume' ? 'active' : action === 'stop' ? 'stopped' : 'paused'
  saveWatch(db, watch, { state, issue: null, nextCheckAt: Date.now() }, progress,
    { at: Date.now(), action: state === 'active' ? 'resumed' : state })
}
