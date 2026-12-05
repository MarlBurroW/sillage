import { CheckCheck, SlidersHorizontal } from 'lucide-react'
import { NavLink } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { useMarkNotificationsRead } from '../../lib/notifications'
import { NotificationList } from '../notifications/NotificationList'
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
        <Tooltip label={t('notifications.column.settings')} side="bottom">
          <NavLink to="/settings/notifications" onClick={onNavigate} aria-label={t('notifications.column.settings')} className="sidebar-add-session"><SlidersHorizontal size={15} /></NavLink>
        </Tooltip>
      </>} />
      <div className="nav-column-scroll" data-nav-notifications>
        <NotificationList onOpen={onNavigate} />
      </div>
    </>
  )
}
