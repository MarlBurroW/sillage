import { and, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { boardLinks, cardIssues, cards, users, writeTransaction, type BoardLinkRow, type Db, type ProjectRow } from '@sillage/db'
import {
  agentConfigSchema,
  agentKindSchema,
  boardLinkSettingsSchema,
  type AgentConfig,
  type BoardLinkDto,
  type BoardLinkStateDto,
} from '@sillage/protocol'
import { assertKnownAgents } from '../../acp-agents/known.js'
import { hasLocalWork, parseHidden, type BoardSync } from '../../board/board-sync.js'
import type { AppContext } from '../context.js'
import { conflict, forbidden, notFound } from '../errors.js'
import { parseQuery, queryFlag } from '../query.js'
import { requireUser } from '../require-user.js'
import { requireReadableProject } from '../../projects/access.js'
import { runGit } from '../../platform/git-runner.js'

import { githubRepoFromRemote } from '../../git-credentials/github.js'
export { githubRepoFromRemote } from '../../git-credentials/github.js'

/** `?keep=1` keeps the GitHub cards when the board is disconnected. */
const keepQuerySchema = z.object({ keep: queryFlag })

/** Stored session configuration; unreadable rows mean 'project settings'. */
function readSessionConfig(value: string | null): AgentConfig | null {
  if (!value) return null
  try {
    const parsed = agentConfigSchema.safeParse(JSON.parse(value))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

const settingsWithoutAgent = boardLinkSettingsSchema.innerType().omit({ sessionAgent: true, sessionConfig: true })

/** The columns a save writes. An agent only a newer version knows, sent back by the form, stays with the settings this one cannot read. */
function readSettings(db: Db, body: unknown, link: BoardLinkRow | undefined) {
  const sent = (body as { sessionAgent?: unknown } | null)?.sessionAgent
  if (link && sent === link.sessionAgent && !agentKindSchema.safeParse(sent).success) return settingsWithoutAgent.parse(body)
  const { sessionConfig, ...settings } = boardLinkSettingsSchema.parse(body)
  assertKnownAgents(db, [settings.sessionAgent], link && [link.sessionAgent])
  return { ...settings, sessionConfig: sessionConfig ? JSON.stringify(sessionConfig) : null }
}

/** GitHub repository from the project's `origin`, used to prefill the connection. */
async function originRepo(workspacePath: string): Promise<string | null> {
  try {
    const { code, stdout } = await runGit(undefined, ['-C', workspacePath, 'remote', 'get-url', 'origin'], { mode: 'read', timeout: 3000 })
    return code === 0 ? githubRepoFromRemote(stdout) : null
  } catch {
    return null
  }
}

/**
 * Connects a board to a GitHub repository. Only the project owner can create,
 * configure or remove the link: it publishes through their GitHub identity.
 */
export function registerBoardLinkRoutes(app: FastifyInstance, ctx: AppContext, board: BoardSync): void {
  const loadProject = (projectId: string, userId: string): ProjectRow => requireReadableProject(ctx.db, projectId, userId, { archived: 'include' })
  const requireOwner = (project: ProjectRow, userId: string) => {
    if (project.ownerId !== userId) {
      throw forbidden('board_link_owner_only', 'Only the project owner can link the board.')
    }
  }

  const toDto = (projectId: string): BoardLinkDto | null => {
    const row = ctx.db
      .select({ link: boardLinks, userName: users.displayName })
      .from(boardLinks)
      .innerJoin(users, eq(users.id, boardLinks.userId))
      .where(eq(boardLinks.projectId, projectId))
      .get()
    if (!row) return null
    const { link } = row
    return {
      projectId,
      provider: link.provider,
      repo: link.repo,
      url: `https://github.com/${link.repo}`,
      labelFilter: link.labelFilter,
      closedDays: link.closedDays,
      newCards: link.newCards,
      progressLabel: link.progressLabel,
      reviewLabel: link.reviewLabel,
      onIssue: link.onIssue,
      issueInstructions: link.issueInstructions,
      onComment: link.onComment,
      commentInstructions: link.commentInstructions,
      commentDelivery: link.commentDelivery,
      replyStyle: link.replyStyle,
      identity: link.identity,
      signature: link.signature,
      sessionAgent: link.sessionAgent,
      sessionConfig: readSessionConfig(link.sessionConfig),
      workspace: link.workspace,
      maxSessionsPerHour: link.maxSessionsPerHour,
      decisionsEnabled: link.decisionsEnabled,
      decisionMaxHours: link.decisionMaxHours,
      userId: link.userId,
      userName: row.userName,
      hiddenCount: parseHidden(link.hiddenIssues).length,
      lastSyncedAt: link.lastSyncedAt,
      lastError: link.lastError,
      syncing: board.isSyncing(projectId),
    }
  }

  const state = async (project: ProjectRow, userId: string): Promise<BoardLinkStateDto> => ({
    link: toDto(project.id),
    suggestedRepo: await originRepo(project.workspacePath),
    hasCredential: board.hasCredential(userId),
  })

  app.get('/api/projects/:id/board-link', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    return state(loadProject(id, user.id), user.id)
  })

  /** Connects a board or changes settings; the repository itself stays fixed. */
  app.put('/api/projects/:id/board-link', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const project = loadProject(id, user.id)
    requireOwner(project, user.id)
    const existing = board.link(id)
    const settings = readSettings(ctx.db, request.body, existing)
    const now = Date.now()

    if (!existing) {
      await board.checkRepo(user.id, settings.repo)
      ctx.db
        .insert(boardLinks)
        .values({ projectId: id, provider: 'github', userId: user.id, ...settings, createdAt: now, updatedAt: now })
        .run()
    } else {
      if (existing.repo.toLowerCase() !== settings.repo.toLowerCase()) {
        throw conflict('board_repo_locked', 'Unlink the board before linking another repository.')
      }
      // A different filter or window changes eligible issues: reread from the start,
      // which only adds missing cards.
      const rescan = existing.labelFilter !== settings.labelFilter || existing.closedDays !== settings.closedDays
      ctx.db
        .update(boardLinks)
        .set({ ...settings, repo: existing.repo, updatedAt: now, ...(rescan ? { cursor: null, lastSyncedAt: null } : {}) })
        .where(eq(boardLinks.projectId, id))
        .run()
    }
    board.kick(id)
    void board.syncNow(id).catch(() => {})
    return state(project, user.id)
  })

  /**
   * Disconnects a board. GitHub cards without local work leave with the link
   * unless `?keep=1`; cards with local work remain as local cards.
   */
  app.delete('/api/projects/:id/board-link', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const { keep } = parseQuery(keepQuerySchema, request)
    const project = loadProject(id, user.id)
    requireOwner(project, user.id)
    if (!board.link(id)) throw notFound('board_not_linked', 'This board is not linked to GitHub.')

    const linked = ctx.db
      .select({ cardId: cardIssues.cardId })
      .from(cardIssues)
      .where(and(eq(cardIssues.projectId, id), eq(cardIssues.detached, false)))
      .all()
      .map((row) => row.cardId)
    const removable = keep ? [] : linked.filter((cardId) => !hasLocalWork(ctx.db, cardId))

    writeTransaction(ctx.db, (tx) => {
      for (const cardId of removable) tx.delete(cards).where(eq(cards.id, cardId)).run()
      tx.update(cardIssues).set({ detached: true }).where(eq(cardIssues.projectId, id)).run()
      tx.delete(boardLinks).where(eq(boardLinks.projectId, id)).run()
    })
    return state(project, user.id)
  })

  app.post('/api/projects/:id/board-link/sync', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const project = loadProject(id, user.id)
    if (!board.link(id)) throw notFound('board_not_linked', 'This board is not linked to GitHub.')
    await board.syncNow(id)
    return state(project, user.id)
  })

  /** Manually removed issues return on the next pass. */
  app.post('/api/projects/:id/board-link/hidden/reset', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const project = loadProject(id, user.id)
    requireOwner(project, user.id)
    ctx.db
      .update(boardLinks)
      .set({ hiddenIssues: '[]', cursor: null, lastSyncedAt: null, updatedAt: Date.now() })
      .where(eq(boardLinks.projectId, id))
      .run()
    void board.syncNow(id).catch(() => {})
    return state(project, user.id)
  })
}
