import type { ScheduledTaskDto } from '@sillage/protocol'
import { scheduleState, useDeleteSchedule, useRunSchedule, useUpdateSchedule } from '../../lib/schedules'

/** What can be done with a task, for its card on larger screens and its row and page on a phone. */
export function useTaskControls(task: ScheduledTaskDto) {
  const update = useUpdateSchedule()
  const run = useRunSchedule()
  const remove = useDeleteSchedule()
  const state = scheduleState(task)
  return {
    state,
    check: task.webhook ? null : task.check,
    running: run.isPending || state === 'running',
    starting: run.isPending,
    runNow: () => run.mutate({ id: task.id }),
    /** Tries the task when its check reports “nothing to do” or is wrong. */
    runWithoutCheck: () => run.mutate({ id: task.id, skipCheck: true }),
    // A finished one-time task needs a new date in the form before it can resume.
    canToggle: !update.isPending && state !== 'done',
    toggle: () => update.mutate({ id: task.id, enabled: !task.enabled }),
    remove,
    error: update.error ?? run.error ?? remove.error,
  }
}
