import { eq } from 'drizzle-orm'
import { projectFolders, projects, writeTransaction, type ProjectRow } from '@sillage/db'
import {
  applyAgentToolOverrides,
  readProjectDefaults,
  serializeProjectDefaults,
  type updateProjectBodySchema,
} from '@sillage/protocol'
import type { z } from 'zod'
import { assertKnownAgents } from '../acp-agents/known.js'
import { readProjectAgentTools } from '../agents/agent-tools.js'
import { samePath } from '../agents/paths.js'
import type { AppContext } from '../context.js'
import { conflict } from '../errors.js'
import type { ListEvents } from '../events/app-events.js'
import { assertUsableWorkspace, canonicalMainFolder } from './folder-path.js'

/** The owner's edits to a project's settings. The caller has checked that `project` is the owner's. */
export async function updateProject(
  ctx: AppContext,
  events: ListEvents,
  project: ProjectRow,
  body: z.infer<typeof updateProjectBodySchema>,
): Promise<void> {
  const patch: Partial<typeof projects.$inferInsert> = {}
  if (body.name !== undefined) patch.name = body.name
  if (body.workspacePath !== undefined) {
    // Running runners retain their cwd until their next start:
    // CLI working directories are fixed at launch.
    patch.workspacePath = await assertUsableWorkspace(body.workspacePath)
  }
  if (body.visibility !== undefined) patch.visibility = body.visibility
  if (body.color !== undefined) patch.color = body.color
  if (body.defaultConfig !== undefined) {
    // Read and rewrite the whole value: the screen edits one CLI at a time, and writing
    // both would overwrite a preset another tab may have just saved.
    const current = readProjectDefaults(project.defaultConfig)
    assertKnownAgents(ctx.db, [body.defaultConfig.agent], Object.keys(current))
    patch.defaultConfig = serializeProjectDefaults({
      ...current,
      [body.defaultConfig.agent]: body.defaultConfig.config,
    })
  }
  if (body.archived !== undefined) patch.archivedAt = body.archived ? Date.now() : null
  if (body.turnCheckpoints !== undefined) patch.turnCheckpoints = body.turnCheckpoints
  if (body.crossProjects !== undefined) patch.crossProjects = body.crossProjects
  // Merged into the stored choices so one family's switch never resets another's.
  if (body.agentTools !== undefined) {
    patch.agentTools = JSON.stringify(applyAgentToolOverrides(readProjectAgentTools(project.agentTools), body.agentTools))
  }
  // Applied on the next runner launch; running sessions retain their memory.
  if (body.memoryMode !== undefined) patch.memoryMode = body.memoryMode

  if (Object.keys(patch).length === 0) return
  const main = patch.workspacePath && canonicalMainFolder(patch.workspacePath)
  writeTransaction(ctx.db, tx => {
    if (main && tx.select({ path: projectFolders.path }).from(projectFolders)
      .where(eq(projectFolders.projectId, project.id)).all().some(folder => samePath(folder.path, main))) {
      throw conflict('project_folder_attached', 'This folder is attached to the project. Detach it before choosing it as the main folder.')
    }
    tx.update(projects).set(patch).where(eq(projects.id, project.id)).run()
  })
  // Sharing or unsharing changes everything a member can read in the project: its sessions,
  // cards, topics, schedules and actions, not only the project row. A new main folder changes
  // what its worktrees and file views show, which no kind names.
  const visibility = patch.visibility !== undefined && patch.visibility !== project.visibility
  const folder = patch.workspacePath !== undefined && !samePath(patch.workspacePath, project.workspacePath)
  events.listsChanged(visibility || folder ? { reach: 'shared' } : { reach: 'shared', kinds: ['projects'] })
}
