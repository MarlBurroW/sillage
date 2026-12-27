import { NOTIFICATIONS_PATH } from '@sillage/protocol'
import { useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { isUnread, leaveAfterDelete, useDeleteNotifications, useMarkNotificationsRead, useNotificationHistory } from '../../lib/notifications'
import { ConfirmDialog } from '../ui'

/** What is done to the messages as a whole, from the column's buttons and from the phone's menu. */
export function useHousekeeping(): {
  marking: boolean
  markAllRead: () => void
  /** Some are read or settled, as the server counts them: rows without the unread mark. */
  anyRead: boolean
  /** Asks first. */
  deleteRead: () => void
  /** The question, to render once in the page. */
  question: ReactNode
} {
  const t = useTranslate()
  const markRead = useMarkNotificationsRead()
  const remove = useDeleteNotifications()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [asking, setAsking] = useState(false)
  const history = useNotificationHistory()
  return {
    marking: markRead.isPending,
    markAllRead: () => markRead.mutate({ all: true }),
    anyRead: history.data?.pages.some((page) => page.notifications.some((entry) => !isUnread(entry))) ?? false,
    deleteRead: () => setAsking(true),
    question: (
      <ConfirmDialog
        open={asking}
        onOpenChange={(open) => { setAsking(open); if (!open) remove.reset() }}
        title={t('notifications.delete.readConfirm')}
        confirmLabel={t('notifications.delete.one')}
        tone="critical"
        busy={remove.isPending}
        onConfirm={() => remove.mutate({ read: true }, {
          onSuccess: () => {
            setAsking(false)
            // The open message may have gone with them.
            if (pathname.startsWith(`${NOTIFICATIONS_PATH}/`)) leaveAfterDelete(navigate)
          },
        })}
      >
        <p className="text-ink">{t('notifications.delete.readHint')}</p>
        {remove.error ? <p role="alert" className="text-critical">{remove.error.message}</p> : null}
      </ConfirmDialog>
    ),
  }
}
