import { eq } from 'drizzle-orm'
import { scheduledTasks, type Db, type ScheduledTaskRow } from '@sillage/db'
import type { ListKind } from '@sillage/protocol'
import type { ListsChange } from '../events/app-events.js'

/**
 * Who rereads after a task changes: its creator's tabs alone for a personal task, which nobody else
 * sees; every tab for a project task, as for the project's other lists.
 */
export function scheduleChange(task: Pick<ScheduledTaskRow, 'projectId' | 'userId'>, kinds: readonly ListKind[] = ['schedules']): ListsChange {
  return task.projectId === null ? { reach: 'personal', userId: task.userId, kinds } : { reach: 'shared', kinds }
}

/** Same, for a change known by its task id (a webhook's settings): every tab when the task is gone. */
export function scheduleChangeOf(db: Db, taskId: string, kinds: readonly ListKind[] = ['schedules']): ListsChange {
  const task = db.select({ projectId: scheduledTasks.projectId, userId: scheduledTasks.userId }).from(scheduledTasks).where(eq(scheduledTasks.id, taskId)).get()
  return task ? scheduleChange(task, kinds) : { reach: 'shared', kinds }
}
