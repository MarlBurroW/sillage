import { and, eq } from 'drizzle-orm'
import { projectPins, projects, writeTransaction, type Db } from '@sillage/db'
import { notFound } from '../errors.js'
import type { AppEvents } from '../events/app-events.js'
import { readableProjectsFilter } from './access.js'

type ListEvents = Pick<AppEvents, 'listsChanged'>

/**
 * Manual project order. Clients send the entire displayed list; rewriting positions together
 * avoids gaps and ties from individual moves. Positions belong to projects, like conversation
 * positions: accounts viewing the same shared project also share its rank.
 */
export function reorderProjects(db: Db, events: ListEvents, userId: string, ids: string[]): void {
  const visible = new Set(
    db
      .select({ id: projects.id })
      .from(projects)
      .where(readableProjectsFilter(userId, { includeArchived: true }))
      .all()
      .map((row) => row.id),
  )
  // An invisible project in the list would reorder something the user cannot see:
  // reject the entire request rather than apply a partial order.
  const intruder = ids.find((id) => !visible.has(id))
  if (intruder) throw notFound('project_not_found', 'Project not found.')

  writeTransaction(db, (tx) => {
    ids.forEach((id, index) => {
      tx.update(projects).set({ position: index }).where(eq(projects.id, id)).run()
    })
  })
  events.listsChanged({ reach: 'shared', kinds: ['projects'] })
}

/**
 * Pins or unpins a project for one account. Idempotent both ways, like conversation bookmarks,
 * so clients need not know the previous state. A pin concerns nobody else: only the account's
 * tabs reread.
 */
export function setProjectPin(db: Db, events: ListEvents, projectId: string, userId: string, pinned: boolean): void {
  if (pinned) {
    db.insert(projectPins)
      .values({ projectId, userId, createdAt: Date.now() })
      .onConflictDoNothing()
      .run()
  } else {
    db.delete(projectPins)
      .where(and(eq(projectPins.projectId, projectId), eq(projectPins.userId, userId)))
      .run()
  }
  events.listsChanged({ reach: 'personal', userId, kinds: ['projects'] })
}
