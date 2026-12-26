import { randomUUID } from 'node:crypto'
import { createPersonalWorkspace, personalWorkspace } from './personal-workspaces.js'
import { and, eq, isNull, min } from 'drizzle-orm'
import { conversationHandoffs, conversations, type ConversationRow, type Db } from '@sillage/db'
import type { AgentConfig, AgentKind } from '@sillage/protocol'
import type { OutgoingAttachment } from '../agents/types.js'
import { conversationChange, type ListEvents } from '../events/app-events.js'
import type { SessionManager } from '../sessions/session-manager.js'
import { assertTopicInProject } from '../topics/topics.js'

const PROVISIONAL_TITLE_MAX = 60

/** Title between creation and CLI summarization, during the first turn. Message excerpts already identify the subject instead of identical 'New conversation' labels. */
export function provisionalTitle(firstMessage: string | undefined): string {
  const text = firstMessage?.trim().replace(/\s+/g, ' ')
  if (!text) return 'Nouvelle conversation'
  return text.length <= PROVISIONAL_TITLE_MAX
    ? text
    : `${text.slice(0, PROVISIONAL_TITLE_MAX).trimEnd()}...`
}

export interface CreateConversationInput {
  /** Explicit ID when the first message must reference it: webhook-created sessions receive the forge marker carrying their own identifier. */
  id?: string
  projectId: string | null
  workspaceId?: string | null
  workspaceRoot?: string
  userId: string
  agent: AgentKind
  /** Already resolved: replace `CLI_DEFAULT` before writing. */
  config: AgentConfig
  worktreeId: string | null
  /** Target card when launched from the board. */
  cardId: string | null
  /**
   * Topic to file the conversation under; checked against the project. Callers pass the source's
   * for forks, continuations and delegated sessions, so related work stays together.
   */
  topicId?: string | null
  title?: string
  /** Text for provisional titles when the first message is unsuitable: delegated missions start with a tagged envelope. */
  titleSource?: string
  /** Originating API token; null for interface-created conversations. */
  origin: { tokenId: string; label: string } | null
  /** Scheduled task whose run this conversation represents; absent otherwise. */
  scheduleId?: string
  /** Benchmark whose run this conversation measures; absent otherwise. Personal only. */
  benchmarkId?: string
  /** The welcome conversation (`welcome/start.ts`). Personal only. */
  welcome?: boolean
  /** Context handed off from another conversation when continuing in another CLI. Write alongside the row so the first CLI start can find it. */
  handoff?: {
    fromConversationId: string
    throughSeq: number
    budgetTokens: number
    text: string
  }
  firstMessage?: {
    clientMessageId: string
    text: string
    attachments: OutgoingAttachment[]
    mentions: string[]
    skills: string[]
    voice?: boolean
  }
}

/** What creating a conversation writes to, starts and announces. */
export interface CreateConversationDeps {
  db: Db
  sessions: Pick<SessionManager, 'sendMessage'>
  events: ListEvents
}

/** Creates conversations and sends their first message. Shared by interface and API: terminology differs but the action is identical, and duplicated code would diverge at the first added field. */
export async function createConversation(
  { db, sessions, events }: CreateConversationDeps,
  input: CreateConversationInput,
): Promise<ConversationRow> {
  // Place first within the project, matching the previous date order:
  // new conversations at the bottom would go unnoticed.
  const [lowest] = db
    .select({ min: min(conversations.position) })
    .from(conversations)
    .where(input.projectId ? eq(conversations.projectId, input.projectId) : and(isNull(conversations.projectId), eq(conversations.userId, input.userId)))
    .all()

  const title = input.title ?? provisionalTitle(input.titleSource ?? input.firstMessage?.text)
  let workspaceId: string | null = null
  if (input.benchmarkId && input.projectId !== null) throw new Error('Benchmark runs are personal conversations.')
  if (input.welcome && input.projectId !== null) throw new Error('The welcome conversation is a personal discussion.')
  if (input.projectId === null) {
    if (input.worktreeId || input.cardId || input.topicId) throw new Error('Personal discussions cannot target a project worktree, card or topic.')
    if (input.workspaceId) workspaceId = personalWorkspace(db, input.workspaceId, input.userId).id
    else if (input.workspaceRoot) workspaceId = createPersonalWorkspace(db, input.workspaceRoot, input.userId, title).id
    else throw new Error('A personal discussion requires its managed directory.')
  }
  assertTopicInProject(db, input.topicId ?? null, input.projectId)
  const now = Date.now()
  const row: ConversationRow = {
    id: input.id ?? randomUUID(),
    projectId: input.projectId,
    workspaceId,
    worktreeId: input.worktreeId,
    cardId: input.cardId,
    topicId: input.topicId ?? null,
    userId: input.userId,
    title,
    titleSetByUser: input.title !== undefined,
    titleSetByAgent: false,
    agent: input.agent,
    agentSessionId: null,
    instructionsSent: null,
    forkedFromId: null,
    handoffFromId: input.handoff?.fromConversationId ?? null,
    createdByTokenId: input.origin?.tokenId ?? null,
    originLabel: input.origin?.label ?? null,
    scheduleId: input.scheduleId ?? null,
    benchmarkId: input.benchmarkId ?? null,
    welcome: input.welcome ?? false,
    config: JSON.stringify(input.config),
    status: 'idle',
    statusChangedAt: now,
    lastExcerpt: null,
    lastExcerptRole: null,
    backgroundCount: 0,
    loopCount: 0,
    lastSeq: 0,
    lastNotableSeq: 0,
    costUsd: 0,
    inputTokens: 0,
    outputTokens: 0,
    turnCount: 0,
    journalBytes: 0,
    // Written by this version: images go to the media store from the first event.
    journalMediaMoved: true,
    journalLightenedAt: null,
    contextUsedTokens: null,
    contextMaxTokens: null,
    contextCompactTokens: null,
    model: null,
    pinned: false,
    position: (lowest?.min ?? 0) - 1,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  }
  db.insert(conversations).values(row).run()
  if (input.handoff) {
    db.insert(conversationHandoffs)
      .values({ conversationId: row.id, createdAt: now, ...input.handoff })
      .run()
  }

  if (input.firstMessage) {
    // Failed sends must not leave empty conversations:
    // remove it and propagate the original error.
    try {
      await sessions.sendMessage(
        row.id,
        input.firstMessage.clientMessageId,
        input.firstMessage.text,
        input.firstMessage.attachments,
        input.firstMessage.mentions,
        input.firstMessage.skills,
        input.firstMessage.voice,
      )
    } catch (err) {
      db.delete(conversations).where(eq(conversations.id, row.id)).run()
      throw err
    }
  }

  // Every door announces it here, the interface, the API, agents, schedules and automations
  // alike: a session without a first turn never emits a status that could reveal it.
  events.listsChanged(conversationChange(row))
  return row
}
