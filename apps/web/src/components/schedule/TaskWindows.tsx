import type { ScheduledTaskDto } from '@sillage/protocol'
import { useDeleteSchedule } from '../../lib/schedules'
import { CheckApprovalDialog } from './CheckReview'
import { TaskDeletion } from './TaskDeletion'

/** What a line, its menu or its page opened over them. */
export type TaskWindow = { window: 'review' | 'remove'; task: ScheduledTaskDto } | null

/** The windows of an automation but its form, which outlives the page it was opened from. */
export function TaskWindows({ over, onClose, onRemoved }: { over: TaskWindow; onClose: () => void; onRemoved?: () => void }) {
  const remove = useDeleteSchedule()
  if (!over) return null
  const close = (open: boolean) => { if (!open) onClose() }
  return over.window === 'review'
    ? <CheckApprovalDialog task={over.task} open onOpenChange={close} />
    : <TaskDeletion task={over.task} remove={remove} open onOpenChange={close} onDeleted={onRemoved} />
}
