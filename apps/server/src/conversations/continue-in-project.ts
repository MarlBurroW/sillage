import { constants } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { copyFile, lstat, mkdir, rm, statfs } from 'node:fs/promises'
import { dirname } from 'node:path'
import { eq } from 'drizzle-orm'
import { conversations, projects, type ConversationRow } from '@sillage/db'
import { continueInProjectBodySchema, parseAgentConfig } from '@sillage/protocol'
import type { AppContext } from '../context.js'
import { badRequest, forbidden } from '../errors.js'
import { createProject } from '../projects/create.js'
import type { AppEvents } from '../events/app-events.js'
import type { SessionManager } from '../sessions/session-manager.js'
import { refuseGitInternals, resolveConversationCwd, resolveInside, resolveRealInside } from '../workspace.js'
import { pendingProjectMove } from './project-transfer.js'
import { createConversation } from './create.js'

/** Both workflows copy the same explicit selection before any runner can start in the project. */
export async function continueInProject(
  ctx: AppContext,
  { sessions, events }: { sessions: Pick<SessionManager, 'sendMessage' | 'moveToProject'>; events: AppEvents },
  source: ConversationRow,
  userId: string,
  input: unknown,
) {
  if (source.userId !== userId || source.projectId !== null) throw forbidden('personal_discussion_required', 'Choose one of your personal discussions.')
  const body = continueInProjectBodySchema.parse(input)
  if (body.mode === 'move') {
    if (source.scheduleId || source.benchmarkId || source.welcome || pendingProjectMove(ctx.db, source.id)) {
      throw badRequest('project_move_unavailable', 'Choose an ordinary discussion with no pending move.')
    }
    if (body.project.visibility === 'shared' && !body.allowShared) {
      throw badRequest('project_move_shared', 'Ask before sharing the entire discussion and attachments. Only then set allowShared to true.')
    }
  }
  const root = resolveConversationCwd(ctx.db, source)
  const selected = []
  let bytes = 0
  for (const path of new Set(body.files)) {
    refuseGitInternals(path)
    const absolute = await resolveRealInside(root, path)
    const info = await lstat(absolute)
    if (!info.isFile()) throw badRequest('handoff_file_required', 'Select individual regular files to copy.')
    bytes += info.size
    selected.push({ path, absolute })
  }
  const project = await createProject(ctx, events, userId, body.project)
  const copied: string[] = []
  try {
    const space = await statfs(project.workspacePath).catch(() => null)
    if (space && bytes > space.bavail * space.bsize) throw badRequest('handoff_disk_full', 'Not enough free space in the project folder to copy the selected files.')
    for (const file of selected) {
      const destination = resolveInside(project.workspacePath, file.path)
      await mkdir(dirname(destination), { recursive: true })
      await resolveRealInside(project.workspacePath, dirname(destination))
      // Reflinks avoid duplicating large media where supported; copyFile falls back
      // to a regular disk copy elsewhere. The personal source always stays intact.
      await copyFile(file.absolute, destination, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
      copied.push(destination)
    }
    if (body.mode === 'move') {
      const current = () => ctx.db.select().from(conversations).where(eq(conversations.id, source.id)).get()
      if (current()?.projectId !== null) throw badRequest('project_move_changed', 'The discussion already moved.')
      const move = await sessions.moveToProject(source.id, userId, project.id, { allowShared: body.allowShared, prompt: body.prompt })
      return { project, conversation: current()!, move }
    }
    const row = await createConversation({ db: ctx.db, sessions, events }, {
      projectId: project.id, userId, agent: source.agent, config: parseAgentConfig(source.config),
      worktreeId: null, cardId: null, title: project.name, origin: null,
      handoff: {
        fromConversationId: source.id, throughSeq: source.lastSeq, budgetTokens: 12000,
        text: `# Project brief\n\n${body.brief}\n\n${selected.length ? `Files copied into the project:\n${selected.map(file => `- ${file.path}`).join('\n')}` : 'No files were copied.'}\n\nThe source discussion remains personal. Only the brief above was shared.`,
      },
      firstMessage: body.prompt ? {
        clientMessageId: randomUUID(), text: body.prompt, attachments: [], mentions: [], skills: [],
      } : undefined,
    })
    return { project, conversation: row }
  } catch (error) {
    // Deleting a project cascades to its conversations. Never roll back an applied move.
    if (body.mode === 'move' && (pendingProjectMove(ctx.db, source.id)?.toProjectId === project.id ||
      ctx.db.select({ id: conversations.id }).from(conversations).where(eq(conversations.projectId, project.id)).get())) throw error
    for (const file of copied) await rm(file, { force: true })
    ctx.db.delete(projects).where(eq(projects.id, project.id)).run()
    events.listsChanged({ reach: 'shared', kinds: ['projects'] })
    if ((error as NodeJS.ErrnoException).code === 'ENOSPC') throw badRequest('handoff_disk_full', 'Not enough free space in the project folder to copy the selected files.')
    throw error
  }
}
