import type { ScheduledTaskDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { ConfirmDialog } from '../ui'
import type { useTaskControls } from './use-task-controls'

/** Asked before a task goes, with what goes with it. */
export function TaskDeletion({ task, remove, open, onOpenChange, onDeleted }: {
  task: ScheduledTaskDto
  remove: ReturnType<typeof useTaskControls>['remove']
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The page showing only this task leaves once it is gone. */
  onDeleted?: () => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('schedule.delete.title', { name: task.name })}
      confirmLabel={t('schedule.action.delete')}
      tone="critical"
      busy={remove.isPending}
      onConfirm={() => remove.mutate(task.id, { onSettled: () => onOpenChange(false), onSuccess: onDeleted })}
    >
      <p>{t(phone ? 'schedule.delete.body' : task.webhook ? 'automations.delete.webhook' : 'automations.delete.body')}</p>
    </ConfirmDialog>
  )
}
