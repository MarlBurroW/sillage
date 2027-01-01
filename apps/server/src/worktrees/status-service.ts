import { stat } from 'node:fs/promises'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { conversationPaths, conversations, projects, worktreeKeptFiles, worktrees, type Db, type ProjectRow, type WorktreeRow } from '@sillage/db'
import type { WorktreeLink, WorktreeStatusDto, WorktreeStatusListDto } from '@sillage/protocol'
import { readGitStatus } from '../git.js'
import { mapLimited } from '../lifecycle/map-limited.js'
import type { EventLog } from '../events/event-log.js'
import { assessWorktree, defaultBase, listWorktrees, missingFromRemote, remoteBase, type WorktreeAssessment } from './assess.js'
import { hasOwnWork } from './own-work.js'
import type { WorktreeRemoteStatus } from './remote-status.js'
import { isUnder } from '../agents/paths.js'
import { subsystemLogger, type Logger } from '../logging/logger.js'

/** Recalculate lists older than this limit and reuse fresher ones. Keep short because sessions modify trees, but sidebar reads on every turn end would otherwise launch dozens of git processes. */
/** How long a new database entry may wait for `git worktree add` (its own timeout) before a missing directory means anything. */
const CREATING_MS = 130_000
const TTL_MS = 30_000

/** Concurrent worktree assessments: each launches several git processes, costly for large repositories. */
const CONCURRENCY = 3

/** Delay before automatically recalculating projects after turns or git actions: simultaneous completions share one calculation. */
const REFRESH_DELAY_MS = 5_000

type ComputedListener = (project: ProjectRow, list: WorktreeStatusListDto) => void | Promise<void>

interface CacheEntry {
  value: WorktreeStatusListDto | null
  /** Invalidated by turns or git actions; serve once while recalculating. */
  stale: boolean
  /** Ongoing calculation shared by callers arriving before it completes. */
  pending: Promise<WorktreeStatusListDto> | null
}

/** Project worktree progress calculated per tree rather than session, cached until turn completion, git operations or worktree creation invalidates it. Return stale lists immediately while refreshing so sidebars never await `git status` on multi-gigabyte repositories. Only the first project request waits. */
export class WorktreeStatusService {
  private readonly cache = new Map<string, CacheEntry>()
  private readonly listeners: ComputedListener[] = []
  private readonly refreshTimers = new Map<string, NodeJS.Timeout>()

  constructor(
    private readonly db: Db,
    log: EventLog,
    private readonly remote?: Pick<WorktreeRemoteStatus, 'get' | 'onRefreshed'>,
    private readonly logger: Logger = subsystemLogger('worktrees'),
  ) {
    if (remote) remote.onRefreshed = (projectId) => {
      this.invalidate(projectId)
      this.scheduleRefresh(projectId)
    }
    // Trees are most likely to change at turn completion;
    // edits outside cwd may attach sessions to new trees.
    log.subscribeAll((entry) => {
      if (entry.event.type !== 'turn.completed' && entry.event.type !== 'file.edited') return
      const row = this.db
        .select({ projectId: conversations.projectId })
        .from(conversations)
        .where(eq(conversations.id, entry.conversationId))
        .get()
      if (!row?.projectId) return
      this.invalidate(row.projectId)
      if (entry.event.type === 'turn.completed') this.scheduleRefresh(row.projectId)
    })
  }

  /** Notifies after each calculation, when merges become visible. With subscribers, also recalculate automatically after turns and git actions so agent merges are noticed even without an open interface. */
  onComputed(listener: ComputedListener): void {
    this.listeners.push(listener)
  }

  private scheduleRefresh(projectId: string): void {
    if (this.listeners.length === 0) return
    clearTimeout(this.refreshTimers.get(projectId))
    const timer = setTimeout(() => {
      this.refreshTimers.delete(projectId)
      try {
        const project = this.db.select().from(projects).where(eq(projects.id, projectId)).get()
        if (project) void this.get(project).catch(() => undefined)
      } catch {
        // Database closed during daemon shutdown: nothing remains to recalculate.
      }
    }, REFRESH_DELAY_MS)
    timer.unref()
    this.refreshTimers.set(projectId, timer)
  }

  invalidate(projectId: string): void {
    const entry = this.cache.get(projectId)
    if (entry) entry.stale = true
  }

  /** Forget lists rather than mark stale after creating or removing worktrees: serving the old list during refresh would show newly deleted entries. */
  forget(projectId: string): void {
    this.cache.delete(projectId)
  }

  /** Invalidates projects whose workspace or worktrees match `cwd`. */
  invalidateForCwd(cwd: string): void {
    const project = this.db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.workspacePath, cwd))
      .get()
    if (project) {
      this.invalidate(project.id)
      return this.scheduleRefresh(project.id)
    }
    const tree = this.db
      .select({ projectId: worktrees.projectId })
      .from(worktrees)
      .where(eq(worktrees.path, cwd))
      .get()
    if (tree) {
      this.invalidate(tree.projectId)
      this.scheduleRefresh(tree.projectId)
    }
  }

  /** Cross-machine overviews may reuse known states without starting Git in every project. */
  known(projectId: string): WorktreeStatusListDto | null {
    const entry = this.cache.get(projectId)
    return entry?.value && !entry.stale ? entry.value : null
  }

  /** A sidebar poll should reach the cache without running git status on the main tree.
   * Keep the initial repository check for plain directories and missing workspaces. */
  async forDisplay(project: ProjectRow): Promise<WorktreeStatusListDto> {
    const entry = this.cache.get(project.id)
    if (!entry?.value && !entry?.pending && !(await readGitStatus(project.workspacePath))) {
      return { base: null, computedAt: Date.now(), fresh: true, worktrees: [] }
    }
    return this.get(project)
  }

  async get(project: ProjectRow): Promise<WorktreeStatusListDto> {
    const entry = this.cache.get(project.id) ?? { value: null, stale: false, pending: null }
    this.cache.set(project.id, entry)

    const current = entry.value
    // A second reader during a calculation gets the list that calculation replaces: not a fresh one.
    if (current && !entry.stale && !entry.pending && Date.now() - current.computedAt < TTL_MS) return current

    if (!entry.pending) {
      // Clear the flag when calculation starts: invalidations arriving during calculation
      // must count because their state may not have been observed.
      entry.stale = false
      entry.pending = this.compute(project)
        .then((value) => {
          entry.value = value
          // Outside the response path: slow subscribers must not delay lists.
          for (const listener of this.listeners) {
            void Promise.resolve()
              .then(() => listener(project, value))
              .catch((err: unknown) => this.logger.warn({ err, projectId: project.id }, 'worktree status subscriber failed'))
          }
          return value
        })
        .finally(() => {
          entry.pending = null
        })
      // Served stale below, nobody awaits this computation: a git failure (a tree being removed,
      // a timeout) must leave the previous list in place, not reject unobserved. Callers that
      // do await it still receive the rejection.
      entry.pending.catch((err: unknown) => this.logger.warn({ err, projectId: project.id }, 'worktree status refresh failed'))
    }
    // Return known stale lists immediately with their stale marker;
    // the new calculation serves the next read.
    if (current) return { ...current, fresh: false }
    return entry.pending
  }

  /** Like `get`, but awaits recalculation instead of returning stale lists. */
  async current(project: ProjectRow): Promise<WorktreeStatusListDto> {
    const list = await this.get(project)
    if (list.fresh) return list
    return (await this.cache.get(project.id)?.pending) ?? list
  }

  /**
   * A list computed from now on, for decisions that act on a tree (removal, keeping leftovers).
   * Invalidation is not enough: a commit or merge an agent runs with git in its shell invalidates
   * nothing until its turn ends, and a computation already running may predate it; `current`
   * would then serve that older state (a merged tree refused as unmerged, card #115).
   */
  async fresh(project: ProjectRow): Promise<WorktreeStatusListDto> {
    await this.cache.get(project.id)?.pending?.catch(() => {})
    this.invalidate(project.id)
    return this.current(project)
  }

  private async compute(project: ProjectRow): Promise<WorktreeStatusListDto> {
    const repo = project.workspacePath
    const [entries, base] = await Promise.all([listWorktrees(repo), defaultBase(repo)])
    const rows = this.db
      .select()
      .from(worktrees)
      .where(and(eq(worktrees.projectId, project.id), isNull(worktrees.removedAt)))
      .all()

    // Reconcile by path: union git's list with database entries.
    // The main tree is not a work item and is excluded.
    type Unified = {
      id: string | null
      name: string
      path: string
      branch: string | null
      head: string | null
      prunable: boolean
    }
    const unified = new Map<string, Unified>()
    for (const entry of entries) {
      if (entry.main) continue
      unified.set(entry.path, {
        id: null,
        name: entry.branch ?? entry.head?.slice(0, 7) ?? entry.path,
        path: entry.path,
        branch: entry.branch,
        head: entry.head,
        prunable: entry.prunable,
      })
    }
    for (const row of rows) {
      const known = unified.get(row.path)
      if (known) {
        known.id = row.id
        known.name = known.branch ?? row.name
      } else if (Date.now() - row.createdAt < CREATING_MS && !(await isDirectory(row.path))) {
        // `createWorktree` claims the name before git builds the tree: not there yet is not gone.
        continue
      } else if (entries.length > 0 && !(await isDirectory(row.path))) {
        // Git listed its trees without this one and the directory is gone: someone ran
        // `git worktree remove` (or pruned) outside Sillage, typically an agent tidying up.
        // Record the removal rather than flag a tree nobody can act on. `missing` stays for
        // directories that vanished while git still lists them, the one state worth attention.
        // `listWorktrees` throws when git fails, so this list is git's real answer.
        this.recordRemoval(project.id, row)
      } else {
        // The directory is still there but git no longer lists it: not `prunable`, which would
        // read as "already gone" and let cleanup delete whatever it holds.
        unified.set(row.path, { id: row.id, name: row.name, path: row.path, branch: null, head: null, prunable: false })
      }
    }

    const list = [...unified.values()]
    const pulls = this.remote?.get(project, list.flatMap((tree) => tree.branch ? [tree.branch] : []))
    const remoteBaseInfo = list.length ? await remoteBase(repo, base) : null
    const assessed = await mapLimited(list, CONCURRENCY, async (tree) => {
      if (!base) return { ...(await assessWorktree(repo, 'HEAD', { ...tree, head: null })), unpushed: false }
      const pull = tree.branch ? pulls?.get(tree.branch) : undefined
      const mergedHead = pull?.state === 'merged' && pull.head === tree.head &&
        pull.base === base.replace(/^(refs\/remotes\/)?origin\//, '')
      const local = await assessWorktree(repo, base, tree, { mergedHead })
      // A merged pull request proves the remote has it, even when later edits hide the content.
      const unpushed = remoteBaseInfo?.ahead === true && tree.head !== null && local.commitsInBase && !mergedHead &&
        await missingFromRemote(repo, remoteBaseInfo.ref, tree.head)
      if (!remoteBaseInfo || local.state === 'merged' || local.state === 'missing') return { ...local, unpushed }
      const remote = await assessWorktree(repo, remoteBaseInfo.ref, tree, { mergedHead })
      // Prefer either proof of delivery; retain local progress when neither base contains it.
      return remote.state === 'merged' || (!local.commitsInBase && remote.commitsInBase) ? { ...remote, unpushed: false } : { ...local, unpushed }
    })

    const kept = new Map(
      this.db
        .select()
        .from(worktreeKeptFiles)
        .where(eq(worktreeKeptFiles.projectId, project.id))
        .all()
        .map((row) => [row.path, row]),
    )
    const result: WorktreeStatusDto[] = list.map((tree, index) => {
      const linked = this.linkedConversations(project.id, tree.id, tree.path)
      const { commitsInBase, ownCommits, unpushed, ...assessment } = assessed[index]!
      // Asked only where delivered work and an untouched tree look alike; it may read the database.
      const delivered = () => this.delivered(tree.id, assessment, ownCommits, linked)
      const settled = this.settleLeftovers(assessment, commitsInBase, delivered, kept.get(tree.path))
      // Its tip is in the base only because nothing was done there: often created a minute ago.
      // Cards closed on merge (`merged-cards.ts`) skip these.
      const untouched = assessment.state === 'merged' && !delivered()
      return {
        id: tree.id,
        name: tree.name,
        path: tree.path,
        branch: tree.branch,
        external: tree.id === null,
        conversations: linked,
        pullRequest: tree.branch ? pulls?.get(tree.branch) ?? null : null,
        ...assessment,
        ...settled,
        untouched,
        // An untouched tree created from an unpushed base has nothing of its own to push.
        unpushed: unpushed && !untouched && (settled.state === 'merged' || settled.state === 'leftovers'),
      }
    })

    // Most urgent first, then most recently active.
    const order = { missing: 0, dirty: 1, unmerged: 2, leftovers: 3, merged: 4 }
    result.sort(
      (a, b) =>
        order[a.state] - order[b.state] ||
        Math.max(b.lastEditAt ?? 0, b.lastCommitAt ?? 0) - Math.max(a.lastEditAt ?? 0, a.lastCommitAt ?? 0),
    )

    return { base, computedAt: Date.now(), fresh: true, worktrees: result }
  }

  /**
   * Tells a merged branch with files left behind from work in progress: a tree created a minute ago
   * with uncommitted edits also has every commit in the base. Kept leftovers count as merged only
   * while their fingerprint still matches.
   */
  private settleLeftovers(
    assessment: Omit<WorktreeAssessment, 'commitsInBase' | 'ownCommits'>,
    commitsInBase: boolean,
    delivered: () => boolean,
    kept: { fingerprint: string; files: number } | undefined,
  ): Pick<WorktreeStatusDto, 'state' | 'fingerprint' | 'kept'> {
    const plain = { state: assessment.state, fingerprint: null, kept: 0 }
    if (assessment.state !== 'dirty' || !commitsInBase) return plain
    if (!delivered()) return plain
    if (kept && assessment.fingerprint && kept.fingerprint === assessment.fingerprint) {
      return { state: 'merged', fingerprint: null, kept: kept.files }
    }
    return { state: 'leftovers', fingerprint: assessment.fingerprint, kept: 0 }
  }

  /**
   * Whether a branch whose commits are all in the base got there with commits of its own, or only
   * by following the base (just created, pulled, fast-forwarded to main). The reflog says so; once
   * it cannot (detached HEAD, expired entries), fall back on the card heuristic: commits ahead, or
   * a last commit after the tree was born, which a session committing on main just before
   * branching can fool.
   */
  private delivered(
    id: string | null,
    assessment: Omit<WorktreeAssessment, 'commitsInBase' | 'ownCommits'>,
    ownCommits: boolean | null,
    linked: { id: string }[],
  ): boolean {
    return ownCommits ??
      (assessment.ahead > 0 ||
        hasOwnWork(this.db, { id, lastCommitAt: assessment.lastCommitAt }, this.creationDates(linked)))
  }

  private recordRemoval(projectId: string, row: WorktreeRow): void {
    this.db.update(worktrees).set({ removedAt: Date.now() }).where(eq(worktrees.id, row.id)).run()
    // A tree recreated at the same path must not inherit a choice made for other files.
    this.db
      .delete(worktreeKeptFiles)
      .where(and(eq(worktreeKeptFiles.projectId, projectId), eq(worktreeKeptFiles.path, row.path)))
      .run()
  }

  private creationDates(linked: { id: string }[]): { createdAt: number }[] {
    if (linked.length === 0) return []
    return this.db
      .select({ createdAt: conversations.createdAt })
      .from(conversations)
      .where(inArray(conversations.id, linked.map((entry) => entry.id)))
      .all()
  }

  /** Conversations attached through cwd (`worktree_id`) or edits (`conversation_paths`). For the same conversation, the former takes precedence. Latest activity is the session's own for cwd links and the last write in the tree for edited ones. */
  private linkedConversations(
    projectId: string,
    worktreeId: string | null,
    path: string,
  ): { id: string; link: WorktreeLink; lastActiveAt: number }[] {
    const linked = new Map<string, { link: WorktreeLink; lastActiveAt: number }>()

    if (worktreeId) {
      const direct = this.db
        .select({ id: conversations.id, updatedAt: conversations.updatedAt })
        .from(conversations)
        .where(eq(conversations.worktreeId, worktreeId))
        .all()
      for (const row of direct) linked.set(row.id, { link: 'worktree', lastActiveAt: row.updatedAt })
    }

    // SQL narrows to paths starting with the tree's, ignoring case and separators (substr rather
    // than LIKE: directory names often contain underscore wildcards); `isUnder` then decides,
    // with the platform's own rules. A byte comparison never matched Windows paths.
    const rows = this.db
      .select({ id: conversationPaths.conversationId, path: conversationPaths.path, lastTs: conversationPaths.lastTs })
      .from(conversationPaths)
      .innerJoin(conversations, eq(conversations.id, conversationPaths.conversationId))
      .where(
        and(
          eq(conversations.projectId, projectId),
          sql`lower(replace(substr(${conversationPaths.path}, 1, ${path.length}), '\\', '/')) = lower(replace(${path}, '\\', '/'))`,
        ),
      )
      .all()
    const edited = new Map<string, number>()
    for (const row of rows) {
      if (!isUnder(path, row.path)) continue
      edited.set(row.id, Math.max(edited.get(row.id) ?? 0, row.lastTs))
    }
    for (const [id, lastTs] of edited) if (!linked.has(id)) linked.set(id, { link: 'edited', lastActiveAt: lastTs })

    return [...linked].map(([id, entry]) => ({ id, ...entry }))
  }
}

function isDirectory(path: string): Promise<boolean> {
  return stat(path).then((entry) => entry.isDirectory(), () => false)
}
