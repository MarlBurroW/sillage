import { randomUUID } from 'node:crypto'
import { and, desc, eq, isNull } from 'drizzle-orm'
import {
  cardIssues,
  cardNotes,
  cards,
  conversations,
  projects,
  worktrees,
  type BoardLinkRow,
  type CardIssueRow,
  type CardRow,
  type ProjectRow,
} from '@sillage/db'
import {
  agentConfigSchema,
  defaultConfigFor,
  readProjectDefaults,
  sessionMarker,
  type AgentConfig,
} from '@sillage/protocol'
import type { AgentRegistry } from '../agents/registry.js'
import { createConversation } from '../conversations/create.js'
import type { AppContext } from '../context.js'
import type { AppEvents } from '../events/app-events.js'
import type { SessionManager } from '../sessions/session-manager.js'
import { readUserSettings } from '../settings/user-settings.js'
import { createWorktree } from '../worktrees/create.js'
import type { GitHubComment } from './github-issues.js'

const HOUR_MS = 3_600_000
/** Thread excerpt injected into prompts; `read_card` provides the rest. */
const THREAD_NOTES = 12
const DESCRIPTION_CHARS = 6000
const NOTE_CHARS = 2000

/** Trigger opening or messaging maintenance sessions. */
export type MaintenanceEvent =
  | { kind: 'issue'; link: BoardLinkRow; issue: CardIssueRow }
  | { kind: 'comment'; link: BoardLinkRow; issue: CardIssueRow; comments: GitHubComment[] }

export type MaintenanceOutcome = 'launched' | 'messaged' | 'limited'

export interface Responder {
  respond(event: MaintenanceEvent): Promise<MaintenanceOutcome>
}

/** One maintenance session per linked-board issue, created on the first trigger and attached to the card. Later comments become messages so sessions retain prior work and replies. Sillage provides only facts (issue, comment, publication location and loop prevention) followed by verbatim user instructions. Those determine whether agents fix, reply or do nothing, and under which identity. */
export class BoardResponder implements Responder {
  /** Launches and messages per board over a sliding hour; in-memory safeguard. */
  private readonly recent = new Map<string, number[]>()

  constructor(
    private readonly ctx: AppContext,
    private readonly sessions: SessionManager,
    private readonly events: AppEvents,
    private readonly registry: AgentRegistry,
  ) {}

  async respond(event: MaintenanceEvent): Promise<MaintenanceOutcome> {
    const { link, issue } = event
    const now = Date.now()
    const recent = (this.recent.get(link.projectId) ?? []).filter((at) => at > now - HOUR_MS)
    if (recent.length >= link.maxSessionsPerHour) {
      this.recent.set(link.projectId, recent)
      return 'limited'
    }
    const card = this.ctx.db.select().from(cards).where(eq(cards.id, issue.cardId)).get()
    const project = this.ctx.db.select().from(projects).where(eq(projects.id, link.projectId)).get()
    if (!card || !project) return 'limited'
    recent.push(now)
    this.recent.set(link.projectId, recent)

    // Reuse issue sessions while they exist, track this card and remain unarchived:
    // archiving explicitly requests a fresh start.
    const session = issue.responderId
      ? this.ctx.db
          .select({ id: conversations.id })
          .from(conversations)
          .where(and(eq(conversations.id, issue.responderId), eq(conversations.cardId, card.id), isNull(conversations.archivedAt)))
          .get()
      : undefined
    if (session && event.kind === 'comment') {
      await this.deliver(session.id, link, followUpPrompt(event))
      return 'messaged'
    }

    // First: an agent this version does not know fails here, before it leaves a worktree or a session that will never exist.
    const config = await this.config(link, project)
    const id = randomUUID()
    const worktreeId = link.workspace === 'worktree' ? await this.worktree(project, link.userId, issue.number) : null
    // Set before launch: session MCP reads maintenance status for decision tools
    // before creation returns.
    this.ctx.db.update(cardIssues).set({ responderId: id }).where(eq(cardIssues.cardId, card.id)).run()
    const row = await createConversation({ db: this.ctx.db, sessions: this.sessions, events: this.events }, {
      id,
      projectId: link.projectId,
      userId: link.userId,
      agent: link.sessionAgent,
      config,
      worktreeId,
      // Attach without advancing cards: columns describe GitHub issue state,
      // and agents change them only when instructed.
      cardId: card.id,
      title: `Issue #${issue.number} · ${issue.title}`.slice(0, 200),
      origin: null,
      firstMessage: {
        clientMessageId: randomUUID(),
        text: firstPrompt(event, card, this.thread(card.id), id, worktreeId ? `issue-${issue.number}` : null),
        attachments: [],
        mentions: [],
        skills: [],
      },
    })
    void row
    return 'launched'
  }

  /** Comments for existing sessions wait until current turns end, or steer when board settings request it and the CLI supports it. */
  private async deliver(conversationId: string, link: BoardLinkRow, text: string): Promise<void> {
    const messageId = randomUUID()
    // Any GitHub account can comment: steered mid-turn, the CLI must not take it for the user's words.
    if (link.commentDelivery === 'steer' && (await this.sessions.steer(conversationId, messageId, text, [], [], [], { untrusted: true }))) return
    await this.sessions.sendMessage(conversationId, messageId, text)
  }

  /** Board-selected settings, falling back to project settings for this CLI. */
  private async config(link: BoardLinkRow, project: ProjectRow): Promise<AgentConfig> {
    const agent = link.sessionAgent
    const chosen = link.sessionConfig ? agentConfigSchema.safeParse(JSON.parse(link.sessionConfig)) : null
    const base =
      (chosen?.success && chosen.data.agent === agent ? chosen.data : undefined) ??
      readProjectDefaults(project.defaultConfig)[agent] ??
      readUserSettings(this.ctx.db, link.userId).agentDefaults[agent] ??
      defaultConfigFor(agent)
    return this.registry.adapter(agent).resolveDefaults(base)
  }

  /** `issue-<n>` worktree, created as needed or reused when present. */
  private async worktree(project: ProjectRow, userId: string, number: number): Promise<string> {
    const name = `issue-${number}`
    const existing = this.ctx.db
      .select({ id: worktrees.id })
      .from(worktrees)
      .where(and(eq(worktrees.projectId, project.id), eq(worktrees.name, name), isNull(worktrees.removedAt)))
      .get()
    if (existing) return existing.id
    return (await createWorktree(this.ctx, project, userId, name, 'HEAD')).id
  }

  /** Latest card notes, oldest first. */
  private thread(cardId: string) {
    return this.ctx.db
      .select({
        body: cardNotes.body,
        createdAt: cardNotes.createdAt,
        externalAuthor: cardNotes.externalAuthor,
        externalId: cardNotes.externalId,
        publication: cardNotes.publication,
        conversationId: cardNotes.conversationId,
      })
      .from(cardNotes)
      .where(eq(cardNotes.cardId, cardId))
      .orderBy(desc(cardNotes.createdAt))
      .limit(THREAD_NOTES)
      .all()
      .reverse()
  }
}

type ThreadNote = ReturnType<BoardResponder['thread']>[number]

function clip(text: string, max: number): string {
  const trimmed = text.trim()
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed
}

function stamp(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

/** Quoted comment: author, date, link, then quoted text. */
function quote(comment: GitHubComment): string {
  const body = clip(comment.body ?? '', NOTE_CHARS)
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')
  return `@${comment.user?.login ?? 'ghost'}, ${stamp(Date.parse(comment.created_at))} — ${comment.html_url}\n${body}`
}

/** Where and how to publish, plus the marker preventing self-triggered sessions. */
function publishing(link: BoardLinkRow, conversationId: string): string {
  const signature = link.identity === 'ai' ? link.signature.trim() : ''
  const added = signature
    ? `Sillage adds the board signature (${JSON.stringify(signature)}) followed by your invisible session marker.`
    : 'Sillage adds your invisible session marker, without a visible signature.'
  const manual = signature ? `the signature ${JSON.stringify(signature)} followed by the marker` : 'the marker'
  return [
    'To act on the issue through Sillage: add_card_note with `github: true` posts a comment; update_issue closes or reopens it. ' + added,
    `Anything published otherwise (\`gh\`, API, issue, comment, pull request) must end with ${manual} ${sessionMarker(conversationId)}: without it, Sillage would treat it as an external message and start another session.`,
  ].join('\n')
}

function userInstructions(title: string, text: string): string | null {
  return text.trim() ? `${title}\n${text.trim()}` : null
}

export function firstPrompt(
  event: MaintenanceEvent,
  card: CardRow,
  thread: ThreadNote[],
  conversationId: string,
  worktree: string | null,
): string {
  const { link, issue } = event
  const labels = JSON.parse(issue.labels || '[]') as string[]
  const fresh = event.kind === 'comment' ? event.comments : []
  const history = thread
    // New comments are already notes and are quoted separately below.
    .filter((note) => !fresh.some((comment) => String(comment.id) === note.externalId))
    .map((note) => {
      const who = note.externalAuthor
        ? `@${note.externalAuthor} on GitHub`
        : note.publication === 'published'
          ? 'published from Sillage'
          : note.conversationId
            ? 'local session note'
            : 'local user note'
      return `[${who}, ${stamp(note.createdAt)}]\n${clip(note.body, NOTE_CHARS)}`
    })

  const what =
    event.kind === 'issue'
      ? `new GitHub issue #${issue.number}`
      : `${fresh.length > 1 ? 'new comments' : 'new comment'} on GitHub issue #${issue.number}`
  const parts: Array<string | null> = [
    `[Sillage — ${what}, repository ${link.repo}]`,
    '',
    `Maintenance session for issue #${issue.number} “${issue.title}” (${issue.url}), opened automatically by Sillage. Attached to board card:${card.number}; future issue comments will arrive here. ${worktree ? `You are working in worktree “${worktree}”.` : 'You are working in the project main tree.'}`,
    '',
    publishing(link, conversationId),
    userInstructions('\nUser reply style instructions:', link.replyStyle),
    event.kind === 'issue'
      ? userInstructions('\nUser instructions for a new issue:', link.issueInstructions)
      : userInstructions('\nUser instructions for a new comment:', link.commentInstructions),
    '',
    `Issue: opened by ${issue.author ? `@${issue.author}` : 'a deleted account'}, ${issue.state === 'open' ? 'open' : 'closed'}${labels.length ? `, labels: ${labels.join(', ')}` : ''}.`,
    `Description:\n${clip(card.description, DESCRIPTION_CHARS) || '(empty)'}`,
  ]
  if (history.length > 0) parts.push('', `Card thread (read_card ${card.number} for the rest):\n\n${history.join('\n\n')}`)
  if (fresh.length > 0) parts.push('', fresh.length > 1 ? 'New comments:' : 'New comment:', '', fresh.map(quote).join('\n\n'))
  return parts.filter((part) => part !== null).join('\n')
}

export function followUpPrompt(event: MaintenanceEvent & { kind: 'comment' }): string {
  const { link, issue, comments } = event
  return [
    `[Sillage — ${comments.length > 1 ? 'new comments' : 'new comment'} on issue #${issue.number}]`,
    '',
    comments.map(quote).join('\n\n'),
    userInstructions('\nUser instructions for a new comment:', link.commentInstructions),
  ]
    .filter((part) => part !== null)
    .join('\n')
}
