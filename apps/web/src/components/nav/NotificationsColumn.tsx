import { NOTIFICATIONS_PATH } from '@sillage/protocol'
import { CheckCheck, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { isUnread, leaveAfterDelete, useDeleteNotifications, useMarkNotificationsRead, useNotificationHistory } from '../../lib/notifications'
import { NotificationList } from '../notifications/NotificationList'
import { ConfirmDialog } from '../ui'
import { Tooltip } from '../ui/Tooltip'
import { ColumnHead, useNavChrome } from './chrome'

/**
 * Messages: what Sillage and the account's automations said, read or not. What asks for an answer
 * is not here: a waiting session or a decision is a row in Activity, where it is answered.
 */
export function NotificationsColumn({ unread }: {
  /** Unread messages from sources the account did not silence, as the rail counts them. */
  unread: number
}) {
  const t = useTranslate()
  const { onNavigate } = useNavChrome()
  const markRead = useMarkNotificationsRead()
  const remove = useDeleteNotifications()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [confirmRead, setConfirmRead] = useState(false)
  const history = useNotificationHistory()
  // Read or settled, as the server counts them: rows without the unread mark.
  const anyRead = history.data?.pages.some((page) => page.notifications.some((entry) => !isUnread(entry))) ?? false
  return (
    <>
      <ColumnHead title={t('notifications.page.title')} actions={<>
        {unread > 0 ? (
          <Tooltip label={t('notifications.page.markAllRead')} side="bottom">
            <button type="button" aria-label={t('notifications.page.markAllRead')} className="sidebar-add-session" disabled={markRead.isPending} onClick={() => markRead.mutate({ all: true })}>
              <CheckCheck size={15} />
            </button>
          </Tooltip>
        ) : null}
        {anyRead ? (
          <Tooltip label={t('notifications.delete.read')} side="bottom">
            <button type="button" aria-label={t('notifications.delete.read')} className="sidebar-add-session" onClick={() => setConfirmRead(true)} data-notification-delete-read>
              <Trash2 size={15} />
            </button>
          </Tooltip>
        ) : null}
        <Tooltip label={t('notifications.column.settings')} side="bottom">
          <NavLink to="/settings/notifications" onClick={onNavigate} aria-label={t('notifications.column.settings')} className="sidebar-add-session"><SlidersHorizontal size={15} /></NavLink>
        </Tooltip>
      </>} />
      <div className="nav-column-scroll" data-nav-notifications>
        <NotificationList onOpen={onNavigate} />
      </div>
      <ConfirmDialog
        open={confirmRead}
        onOpenChange={(open) => { setConfirmRead(open); if (!open) remove.reset() }}
        title={t('notifications.delete.readConfirm')}
        confirmLabel={t('notifications.delete.one')}
        tone="critical"
        busy={remove.isPending}
        onConfirm={() => remove.mutate({ read: true }, {
          onSuccess: () => {
            setConfirmRead(false)
            // The open message may have gone with them.
            if (pathname.startsWith(`${NOTIFICATIONS_PATH}/`)) leaveAfterDelete(navigate)
          },
        })}
      >
        <p className="text-ink">{t('notifications.delete.readHint')}</p>
        {remove.error ? <p role="alert" className="text-critical">{remove.error.message}</p> : null}
      </ConfirmDialog>
    </>
  )
}
