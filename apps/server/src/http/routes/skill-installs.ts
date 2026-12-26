import { and, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { conversations } from '@sillage/db'
import { answerSkillInstallBodySchema, type LibrarySkillDto } from '@sillage/protocol'
import { answerSkillInstall, pendingSkillInstall, type SkillInstallAnswerDeps } from '../../skill-library/agent-install.js'
import { readStoredConfig } from '../../conversations/stored-config.js'
import type { AppContext } from '../context.js'
import { notFound } from '../errors.js'
import { requireUser } from '../require-user.js'
import { assertScopeWriter } from '../scope-access.js'

/**
 * Answer to an agent's skill proposal (`install_skill`), by the account the conversation belongs
 * to. Declining needs nothing more; installing needs the right to write the chosen scope, exactly
 * as installing from the skills page would, and an administrator when the repository is not a
 * source yet (checked by `answerSkillInstall`).
 */
export function registerSkillInstallRoutes(app: FastifyInstance, ctx: AppContext, deps: Omit<SkillInstallAnswerDeps, 'paths' | 'enabled'>): void {
  app.post('/api/conversations/:id/skill-installs/:requestId', async (request): Promise<{ skill: LibrarySkillDto | null }> => {
    const user = requireUser(request)
    const { id, requestId } = request.params as { id: string; requestId: string }
    const body = answerSkillInstallBodySchema.parse(request.body)

    const conversation = ctx.db.select().from(conversations).where(and(eq(conversations.id, id), eq(conversations.userId, user.id))).get()
    if (!conversation) throw notFound('conversation_not_found', 'Conversation not found.')
    readStoredConfig('conversation', conversation.config)
    const pending = pendingSkillInstall(deps.log, id)
    if (!pending || pending.requestId !== requestId) {
      throw notFound('skill_install_not_found', 'This proposal is no longer waiting for an answer.')
    }
    // A project scope without a project is refused with its own reason by `answerSkillInstall`.
    if (body.decision === 'installed' && (body.scope === 'global' || conversation.projectId)) {
      assertScopeWriter(ctx, user, body.scope === 'project' ? conversation.projectId : null)
    }

    const skill = await answerSkillInstall(
      { paths: ctx.config.paths, enabled: ctx.config.skills.library, ...deps },
      conversation,
      pending,
      body,
      { id: user.id, isAdmin: user.isAdmin },
    )
    return { skill }
  })
}
