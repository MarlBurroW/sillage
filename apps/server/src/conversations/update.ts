import { eq } from 'drizzle-orm'
import { conversations, type ConversationRow } from '@sillage/db'
import type { updateConversationBodySchema } from '@sillage/protocol'
import type { z } from 'zod'
import { assertCardInProject } from '../board/cards.js'
import type { AppContext } from '../context.js'
import { detach } from '../detach.js'
import { badRequest } from '../errors.js'
import { conversationChange, type AppEvents } from '../events/app-events.js'
import type { SessionManager } from '../sessions/session-manager.js'

/**
 * The owner's edits to a conversation: title, pin, archive, card and configuration. The caller
 * has checked that `conversation` is the owner's.
 */
export async function updateConversation(
  ctx: AppContext,
  { sessions, events }: { sessions: Pick<SessionManager, 'dropCheckpoints' | 'reloadConfig'>; events: Pick<AppEvents, 'listsChanged'> },
  conversation: ConversationRow,
  body: z.infer<typeof updateConversationBodySchema>,
): Promise<void> {
  const patch: Partial<ConversationRow> = {}
  if (body.title !== undefined) {
    patch.title = body.title.trim()
    patch.titleSetByUser = true
    patch.titleSetByAgent = false
  }
  if (body.pinned !== undefined) patch.pinned = body.pinned
  if (body.archived !== undefined) patch.archivedAt = body.archived ? Date.now() : null
  // Archived conversations have no turns left to undo: remove their snapshots from git.
  if (body.archived === true && conversation.archivedAt === null) detach(sessions.dropCheckpoints(conversation.id), 'checkpoint cleanup on archive')

  if (body.cardId !== undefined) {
    if (body.cardId) {
      if (!conversation.projectId) throw badRequest('personal_project_target', 'Personal discussions cannot be attached to a project card.')
      assertCardInProject(ctx, body.cardId, conversation.projectId)
    }
    patch.cardId = body.cardId
    // Attaching later does not advance the card: the action says this session already
    // worked on this task, rather than launching anything.
  }

  if (body.config !== undefined) {
    if (body.config.agent !== conversation.agent) {
      throw badRequest('config_agent_immutable', 'The CLI of a conversation cannot change.')
    }
    patch.config = JSON.stringify(body.config)
  }

  if (Object.keys(patch).length > 0) {
    ctx.db.update(conversations).set(patch).where(eq(conversations.id, conversation.id)).run()
    events.listsChanged(conversationChange(conversation))
  }

  // The SDK applies model, effort and permission-mode changes live, preserving session
  // context. The manager handles and reports fallback restarts.
  if (body.config !== undefined) await sessions.reloadConfig(conversation.id)
}
