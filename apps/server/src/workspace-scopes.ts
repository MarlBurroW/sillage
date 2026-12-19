import { and, eq } from 'drizzle-orm'
import { explorerFolders, projectFolders, projects, type Db } from '@sillage/db'
import type { TreeScope } from '@sillage/protocol'
import { personalWorkspace } from './conversations/personal-workspaces.js'
import { notFound } from './errors.js'
import { assertOutsideFilesAllowed } from './outside-files.js'
import { readableProjectsFilter } from './projects/access.js'
import { conversationWorkspace, projectWorkspace } from './workspace.js'

/**
 * The directory a tree scope names, for one account. File watches (`ws/hub.ts`) and the HTTP
 * routes (`http/routes/workspace-scopes.ts`) must resolve the same account's directory for a scope,
 * so both read it here.
 */
export const scopeDirectory = {
  conversation: conversationWorkspace,
  project: projectWorkspace,
  personal: (db, id, userId) => personalWorkspace(db, id, userId).path,
  'project-folder': (db, id, userId) => {
    const row = db.select({ path: projectFolders.path }).from(projectFolders)
      .innerJoin(projects, eq(projects.id, projectFolders.projectId))
      .where(and(eq(projectFolders.id, id), readableProjectsFilter(userId, { includeArchived: true }))).get()
    if (!row) throw notFound('workspace_not_found', 'Directory not found.')
    return row.path
  },
  folder: (db, id, userId) => {
    // Free folders are files outside projects: turning that off closes the ones already open.
    assertOutsideFilesAllowed(db)
    const row = db.select({ path: explorerFolders.path }).from(explorerFolders)
      .where(and(eq(explorerFolders.id, id), eq(explorerFolders.userId, userId))).get()
    if (!row) throw notFound('workspace_not_found', 'Directory not found.')
    return row.path
  },
} satisfies Record<TreeScope, (db: Db, id: string, userId: string) => string>
