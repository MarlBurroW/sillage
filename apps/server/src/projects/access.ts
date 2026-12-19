import { and, eq, isNull, or } from 'drizzle-orm'
import { projects, type Db, type ProjectRow } from '@sillage/db'
import { conflict, notFound } from '../http/errors.js'

/**
 * Who may read a project, and so work in it: its owner, and every account once the owner shares
 * it. Changing its configuration is narrower, the owner alone (`canWriteScope`).
 *
 * The rule used to be written out by hand in some thirty places, which agreed on it and disagreed
 * only on archived projects. The helpers below therefore make each caller say what an archived
 * project gets. `mcp/sillage-mcp.mjs` keeps its own SQL copy (`visibleProjects`), outside the
 * module graph; `scope-rule.test.ts` holds both to the same answers.
 */
export function canReadProject(project: Pick<ProjectRow, 'ownerId' | 'visibility'>, userId: string): boolean {
  return project.ownerId === userId || project.visibility === 'shared'
}

/**
 * What a read does with an archived project; callers differ, so each one says it.
 * - `include`: like any other project. Archiving hides a project from navigation; it locks nothing.
 * - `exclude`: as if it did not exist. Lists leave it out, and a lookup answers the same 404 as for
 *   an unknown project, so a caller cannot reach what it cannot discover.
 * - `refuse`: found, then refused with `project_archived`, so the caller learns why. Lookups only.
 */
export type ArchivedProjects = 'include' | 'exclude' | 'refuse'

/** The rule as a Drizzle condition on `projects`, for queries that list or join projects. */
export function readableProjectsFilter(userId: string, { includeArchived }: { includeArchived: boolean }) {
  const readable = or(eq(projects.ownerId, userId), eq(projects.visibility, 'shared'))
  return includeArchived ? readable : and(readable, isNull(projects.archivedAt))
}

/** The project if this account may read it, undefined otherwise, for callers that answer in their own words. */
export function findReadableProject(
  db: Db,
  projectId: string,
  userId: string,
  { archived }: { archived: Exclude<ArchivedProjects, 'refuse'> },
): ProjectRow | undefined {
  return db.select().from(projects)
    .where(and(eq(projects.id, projectId), readableProjectsFilter(userId, { includeArchived: archived === 'include' })))
    .get()
}

/**
 * The project if this account may read it. A project it cannot read is reported as missing rather
 * than forbidden: telling the two apart would reveal that a private project exists.
 */
export function requireReadableProject(
  db: Db,
  projectId: string,
  userId: string,
  { archived }: { archived: ArchivedProjects },
): ProjectRow {
  const project = findReadableProject(db, projectId, userId, { archived: archived === 'exclude' ? 'exclude' : 'include' })
  if (!project) throw notFound('project_not_found', 'Project not found.')
  if (archived === 'refuse' && project.archivedAt !== null) {
    throw conflict('project_archived', 'Project “{name}” is archived. Unarchive it before acting on it.', { name: project.name })
  }
  return project
}
