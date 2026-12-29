import type { NotificationAction, NotificationDto } from '@sillage/protocol'
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { useNotificationAction } from '../../lib/notifications'
import { ConfirmDialog } from '../ui'
import { actionLabel, describeKeptNotification } from './describe'

/**
 * A button pressed on a system notification lands on its message, never acting from the lock
 * screen alone: a page opens, anything else asks once. A button already used or a settled source
 * has nothing to confirm, and the message says why.
 */
export function PressedAction({ notification, actionId, onDone }: { notification: NotificationDto; actionId: string; onDone: () => void }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const act = useNotificationAction()
  const action: NotificationAction | undefined = notification.actions.find((entry) => entry.id === actionId)
  const idle = !action || action.kind === 'open' || notification.actionResult !== null || notification.resolvedAt !== null

  useEffect(() => {
    if (action?.kind === 'open') navigate(action.to, { replace: true })
    else if (idle) onDone()
  }, [action, idle, navigate, onDone])

  if (idle) return null
  const view = describeKeptNotification(notification, t)
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => { if (!open) onDone() }}
      title={view.title}
      confirmLabel={actionLabel(action, t)}
      busy={act.isPending}
      onConfirm={() => act.mutate({ id: notification.id, actionId }, { onSuccess: onDone })}
    >
      <p className="text-ink">{view.headline}</p>
      {act.error ? <p role="alert" className="text-critical">{act.error.message}</p> : null}
    </ConfirmDialog>
  )
}
