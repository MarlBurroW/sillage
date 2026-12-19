import { randomUUID } from 'node:crypto'
import { and, asc, eq } from 'drizzle-orm'
import { projectFolders, writeTransaction, type Db, type UserRow } from '@sillage/db'
import type { ProjectFolderDto } from '@sillage/protocol'
import type { AppContext } from '../context.js'
import { notFound } from '../errors.js'
import type { AppEvents } from '../events/app-events.js'
import { assertScopeWriter } from '../http/scope-access.js'
import { assertAdditionalFolder, canonicalExplorerFolder, canonicalMainFolder } from './folder-path.js'

export function listProjectFolders(db: Db, projectId: string): ProjectFolderDto[] {
  return db.select().from(projectFolders).where(eq(projectFolders.projectId, projectId))
    .orderBy(asc(projectFolders.path)).all()
}

/** Attaching a folder already attached returns its entry and announces nothing. */
export async function attachProjectFolder(ctx: AppContext, events: Pick<AppEvents, 'listsChanged'>, user: UserRow, projectId: string, input: string): Promise<ProjectFolderDto> {
  assertScopeWriter(ctx, user, projectId)
  const path = await canonicalExplorerFolder(input)
  const { folder, added } = writeTransaction(ctx.db, tx => {
    // The main folder can change or the project disappear while validating the attached path.
    const project = assertScopeWriter(ctx, user, projectId)!
    assertAdditionalFolder(canonicalMainFolder(project.workspacePath), path)
    const added = tx.insert(projectFolders).values({ id: randomUUID(), projectId, path }).onConflictDoNothing().run().changes > 0
    const folder = tx.select().from(projectFolders)
      .where(and(eq(projectFolders.projectId, projectId), eq(projectFolders.path, path))).get()!
    return { folder, added }
  })
  if (added) events.listsChanged({ reach: 'shared', kinds: ['folders'] })
  return folder
}

/** Removes the entry only: the files stay on disk. */
export function detachProjectFolder(ctx: AppContext, events: Pick<AppEvents, 'listsChanged'>, user: UserRow, projectId: string, folderId: string): void {
  assertScopeWriter(ctx, user, projectId)
  const removed = ctx.db.delete(projectFolders)
    .where(and(eq(projectFolders.projectId, projectId), eq(projectFolders.id, folderId))).run()
  if (!removed.changes) throw notFound('workspace_not_found', 'Directory not found.')
  events.listsChanged({ reach: 'shared', kinds: ['folders'] })
}
