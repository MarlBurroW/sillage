import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm'
import { cardPulls, cards, conversations, projects, pullRequestWatches, worktrees, type CardRow, type ProjectRow, type WorktreeRow } from '@sillage/db'
import type { CardPullDto, PullRequestDetailDto, PullRequestLinksDto, PullRequestRef, PullRequestWorktreeDto } from '@sillage/protocol'
import { CheckpointError, checked, locate, run } from '../checkpoints.js'
import type { AppContext } from '../context.js'
import { conversationWorking } from '../conversations/run-verdict.js'
import { badRequest, conflict, notFound } from '../errors.js'
import { credentialEnv } from '../git-credential/helper.js'
import { NO_HOOKS } from '../git.js'
import { findReadableProject, readableProjectsFilter, requireReadableProject } from '../projects/access.js'
import { createWorktree } from '../worktrees/create.js'
import { withPullCommits } from './commits.js'
import type { PullRequestInbox } from './inbox.js'

interface Deps {
  pulls: Pick<PullRequestInbox, 'detail'>
  /** The project's worktree list, to be read again. */
  treesChanged: (projectId: string) => void
}

const repoOf = (ref: PullRequestRef) => `${ref.owner}/${ref.name}`.toLowerCase()
/** What `worktrees.pull` holds. */
export const pullTreeKey = (ref: PullRequestRef) => `${repoOf(ref)}#${ref.number}`

/** What Sillage does about a pull request beyond reading it: the cards it belongs to, the worktrees agents get on it. */
export class PullRequestWork {
  private readonly opening = new Map<string, Promise<PullRequestWorktreeDto>>()

  constructor(private readonly ctx: AppContext, private readonly deps: Deps) {}

  links(userId: string, ref: PullRequestRef): PullRequestLinksDto {
    const { db } = this.ctx
    const readable = readableProjectsFilter(userId, { includeArchived: false })
    const fields = { id: cards.id, number: cards.number, title: cards.title, column: cards.column, projectId: cards.projectId }
    const linked = db.select(fields).from(cardPulls).innerJoin(cards, eq(cards.id, cardPulls.cardId)).innerJoin(projects, eq(projects.id, cards.projectId))
      .where(and(eq(cardPulls.repo, repoOf(ref)), eq(cardPulls.number, ref.number), readable)).all()
    const followed = db.select(fields).from(pullRequestWatches).innerJoin(conversations, eq(conversations.id, pullRequestWatches.conversationId))
      .innerJoin(cards, eq(cards.id, conversations.cardId)).innerJoin(projects, eq(projects.id, cards.projectId))
      .where(and(eq(pullRequestWatches.repo, repoOf(ref)), eq(pullRequestWatches.number, ref.number), readable)).all()
    const sessions = db.select({ id: conversations.id, title: conversations.title, agent: conversations.agent, projectId: worktrees.projectId, worktree: worktrees.name })
      .from(conversations).innerJoin(worktrees, eq(worktrees.id, conversations.worktreeId)).innerJoin(projects, eq(projects.id, worktrees.projectId))
      .where(and(eq(worktrees.pull, pullTreeKey(ref)), isNull(conversations.archivedAt), readable)).orderBy(desc(conversations.createdAt)).all()
    return { cards: [...new Map([...linked, ...followed].map((card) => [card.id, card])).values()].sort((a, b) => a.number - b.number), sessions }
  }

  /** Read from GitHub first: a card must not point at a pull request that does not exist. */
  async linkCard(userId: string, ref: PullRequestRef, cardId: string): Promise<void> {
    const card = this.card(cardId, userId)
    const { title } = await this.deps.pulls.detail(userId, ref)
    this.ctx.db.insert(cardPulls).values({ cardId: card.id, repo: repoOf(ref), number: ref.number, title, createdBy: userId, createdAt: Date.now() })
      .onConflictDoUpdate({ target: [cardPulls.cardId, cardPulls.repo, cardPulls.number], set: { title } }).run()
  }

  unlinkCard(userId: string, ref: PullRequestRef, cardId: string): void {
    const card = this.card(cardId, userId)
    this.ctx.db.delete(cardPulls).where(and(eq(cardPulls.cardId, card.id), eq(cardPulls.repo, repoOf(ref)), eq(cardPulls.number, ref.number))).run()
  }

  /**
   * A worktree on the pull request's last commit, for an agent to run and change it. One already
   * there is taken back when no session works in it and it holds that commit; otherwise a new one is
   * made, since moving a tree under a session, or over someone's edits, would lose work.
   */
  worktree(userId: string, ref: PullRequestRef): Promise<PullRequestWorktreeDto> {
    // Two tabs asking at once share one tree rather than fight over its name.
    const key = `${userId}:${pullTreeKey(ref)}`
    const pending = this.opening.get(key)
    if (pending) return pending
    const work = this.open(userId, ref).finally(() => this.opening.delete(key))
    this.opening.set(key, work)
    return work
  }

  private async open(userId: string, ref: PullRequestRef): Promise<PullRequestWorktreeDto> {
    const pull = await this.deps.pulls.detail(userId, ref)
    if (pull.state !== 'open') throw conflict('pull_request_not_open', 'This pull request is no longer open.')
    const project = pull.projectId ? findReadableProject(this.ctx.db, pull.projectId, userId, { archived: 'exclude' }) : null
    if (!project) throw badRequest('pull_request_no_project', 'Add this repository as a project first: the agent needs its code.')
    try {
      return await this.onCommits(userId, ref, pull, project)
    } catch (error) {
      if (error instanceof CheckpointError) throw badRequest(error.code, error.detail)
      throw error
    }
  }

  private async onCommits(userId: string, ref: PullRequestRef, pull: PullRequestDetailDto, project: ProjectRow): Promise<PullRequestWorktreeDto> {
    const repo = await locate(project.workspacePath)
    if (!repo) throw badRequest('not_a_repository', 'This project is not a git repository.')
    const source = { url: `https://github.com/${pull.repo}.git`, number: pull.number, base: pull.base }
    return withPullCommits(repo, source, randomUUID(), credentialEnv(this.ctx.config.paths, userId), async (refs) => {
      const head = (await checked(repo.top, 'read', ['rev-parse', refs.head])).trim()
      const known = await this.reusable(project.id, ref, head)
      const row = known ?? await createWorktree(this.ctx, project, userId, await this.freeName(project, repo.top, ref.number), head, pullTreeKey(ref))
      this.deps.treesChanged(project.id)
      return { projectId: project.id, worktreeId: row.id, branch: row.name, head }
    })
  }

  private async reusable(projectId: string, ref: PullRequestRef, head: string): Promise<WorktreeRow | null> {
    const { db } = this.ctx
    const trees = db.select().from(worktrees)
      .where(and(eq(worktrees.projectId, projectId), eq(worktrees.pull, pullTreeKey(ref)), isNull(worktrees.removedAt))).orderBy(desc(worktrees.createdAt)).all()
    for (const tree of trees) {
      if (!existsSync(tree.path)) continue
      const sessions = db.select({ status: conversations.status, background: conversations.backgroundCount, loops: conversations.loopCount })
        .from(conversations).where(eq(conversations.worktreeId, tree.id)).all()
      if (sessions.some(conversationWorking)) continue
      const holds = await run(tree.path, 'read', ['merge-base', '--is-ancestor', head, 'HEAD'])
      if (holds.code === 0) return tree
      const status = await run(tree.path, 'read', ['status', '--porcelain'])
      if (status.code !== 0 || status.stdout.trim()) continue
      // Refused as soon as the tree has a commit of its own, or its author rewrote the branch.
      const moved = await run(tree.path, 'write', [...NO_HOOKS, 'merge', '--ff-only', '--quiet', head])
      if (moved.code === 0) return tree
    }
    return null
  }

  /** `pr-12`, then `pr-12-2`: a branch left by an earlier tree may hold other commits. */
  private async freeName(project: ProjectRow, top: string, number: number): Promise<string> {
    const taken = new Set(this.ctx.db.select({ name: worktrees.name }).from(worktrees).where(and(eq(worktrees.projectId, project.id), isNull(worktrees.removedAt))).all().map((row) => row.name))
    for (let index = 1; ; index++) {
      const name = index === 1 ? `pr-${number}` : `pr-${number}-${index}`
      if (!taken.has(name) && (await run(top, 'read', ['show-ref', '--verify', '--quiet', `refs/heads/${name}`])).code !== 0) return name
    }
  }

  private card(cardId: string, userId: string): CardRow {
    const card = this.ctx.db.select().from(cards).where(eq(cards.id, cardId)).get()
    if (!card) throw notFound('card_not_found', 'Card not found.')
    requireReadableProject(this.ctx.db, card.projectId, userId, { archived: 'include' })
    return card
  }
}

/** Pull requests of these cards: linked by a person, then followed by one of their sessions. */
export function pullsOfCards(db: AppContext['db'], cardIds: string[]): Map<string, CardPullDto[]> {
  const found = new Map<string, CardPullDto[]>()
  const add = (cardId: string, pull: CardPullDto) => {
    const list = found.get(cardId) ?? []
    if (!list.some((known) => known.repo === pull.repo && known.number === pull.number)) list.push(pull)
    found.set(cardId, list)
  }
  for (const row of db.select().from(cardPulls).where(inArray(cardPulls.cardId, cardIds)).orderBy(cardPulls.createdAt).all()) {
    add(row.cardId, { repo: row.repo, number: row.number, title: row.title, linked: true })
  }
  const followed = db.select({ cardId: conversations.cardId, repo: pullRequestWatches.repo, number: pullRequestWatches.number })
    .from(pullRequestWatches).innerJoin(conversations, eq(conversations.id, pullRequestWatches.conversationId))
    .where(and(isNotNull(conversations.cardId), inArray(conversations.cardId, cardIds))).orderBy(pullRequestWatches.createdAt).all()
  for (const { cardId, repo, number } of followed) add(cardId!, { repo, number, title: null, linked: false })
  return found
}
