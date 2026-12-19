import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { conversations } from '@sillage/db'
import {
  checkpointFileDiffQuerySchema,
  checkpointFileQuerySchema,
  type CheckpointFileDto,
  checkpointKeySchema,
  checkpointRestoreBodySchema,
  type CheckpointRestoreDto,
  type GitFileDiffDto,
} from '@sillage/protocol'
import { CheckpointError, readCheckpointFile, readCheckpointFileDiff } from '../../checkpoints.js'
import type { SessionManager } from '../../sessions/session-manager.js'
import { conversationWorkspace } from '../../workspace.js'
import type { AppContext } from '../context.js'
import { badRequest, notFound, forbidden } from '../errors.js'
import { parseQuery } from '../query.js'
import { requireUser } from '../require-user.js'

/**
 * Turn checkpoints: read a file diff between snapshots and restore the workspace
 * to its previous state.
 *
 * File lists do not go through these routes: the journal's `checkpoint.completed`
 * event already carries them for both the conversation and panel. Conversation
 * scope only, since checkpoints belong to turns.
 */
export function registerCheckpointRoutes(app: FastifyInstance, ctx: AppContext, sessions: SessionManager): void {
  const parseKey = (key: string): string => {
    const parsed = checkpointKeySchema.safeParse(key)
    if (!parsed.success) throw badRequest('bad_checkpoint', 'This is not a checkpoint key.')
    return parsed.data
  }

  const translate = (err: unknown): never => {
    if (err instanceof CheckpointError) {
      if (err.code === 'checkpoint_missing' || err.code === 'checkpoint_file_missing') throw notFound(err.code, err.detail)
      throw badRequest(err.code, err.detail)
    }
    throw err
  }

  app.get('/api/conversations/:id/checkpoints/:key/file-diff', async (request): Promise<GitFileDiffDto> => {
    const user = requireUser(request)
    const { id, key } = request.params as { id: string; key: string }
    const cwd = conversationWorkspace(ctx.db, id, user.id)
    const query = parseQuery(checkpointFileDiffQuerySchema, request)

    try {
      return await readCheckpointFileDiff(cwd, id, parseKey(key), query.path, query.oldPath ?? null)
    } catch (err) {
      return translate(err)
    }
  })

  /** File at the end of the turn, for the code excerpts its answer cites. Readers of the conversation may see it. */
  app.get('/api/conversations/:id/checkpoints/:key/file', async (request): Promise<CheckpointFileDto> => {
    const user = requireUser(request)
    const { id, key } = request.params as { id: string; key: string }
    const cwd = conversationWorkspace(ctx.db, id, user.id)
    const { path } = parseQuery(checkpointFileQuerySchema, request)
    try {
      return await readCheckpointFile(cwd, id, parseKey(key), path)
    } catch (err) {
      return translate(err)
    }
  })

  /**
   * Restores the workspace to its state before the turn. Owner only: this rewrites
   * their repository and records the operation in their conversation.
   */
  app.post('/api/conversations/:id/checkpoints/:key/restore', async (request): Promise<CheckpointRestoreDto> => {
    const user = requireUser(request)
    const { id, key } = request.params as { id: string; key: string }
    conversationWorkspace(ctx.db, id, user.id)
    const conversation = ctx.db
      .select({ userId: conversations.userId })
      .from(conversations)
      .where(eq(conversations.id, id))
      .get()
    if (!conversation || conversation.userId !== user.id) {
      throw forbidden('conversation_write_forbidden', 'Only the conversation owner can restore its workspace.')
    }

    const body = checkpointRestoreBodySchema.parse(request.body ?? {})
    try {
      return await sessions.restoreCheckpoint(id, parseKey(key), { undo: body.undo })
    } catch (err) {
      return translate(err)
    }
  })
}
