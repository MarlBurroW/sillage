import { CheckCheck, SlidersHorizontal, Trash2 } from 'lucide-react'
import { NavLink } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { useHousekeeping } from '../notifications/housekeeping'
import { NotificationList } from '../notifications/NotificationList'
import { Tooltip } from '../ui/Tooltip'
import { ColumnHead, useColumnScroll } from './chrome'

/**
 * Messages: what Sillage and the account's automations said, read or not. What asks for an answer
 * is not here: a waiting session or a decision is a row in Activity, where it is answered.
 */
export function NotificationsColumn({ unread }: {
  /** Unread messages from sources the account did not silence, as the rail counts them. */
  unread: number
}) {
  const t = useTranslate()
  const list = useColumnScroll('notifications')
  const { anyRead, marking, markAllRead, deleteRead, question } = useHousekeeping()
  return (
    <>
      <ColumnHead title={t('notifications.page.title')} actions={<>
        {unread > 0 ? (
          <Tooltip label={t('notifications.page.markAllRead')} side="bottom">
            <button type="button" aria-label={t('notifications.page.markAllRead')} className="sidebar-add-session" disabled={marking} onClick={markAllRead}>
              <CheckCheck size={15} />
            </button>
          </Tooltip>
        ) : null}
        {anyRead ? (
          <Tooltip label={t('notifications.delete.read')} side="bottom">
            <button type="button" aria-label={t('notifications.delete.read')} className="sidebar-add-session" onClick={deleteRead} data-notification-delete-read>
              <Trash2 size={15} />
            </button>
          </Tooltip>
        ) : null}
        <Tooltip label={t('notifications.column.settings')} side="bottom">
          <NavLink to="/settings/notifications" aria-label={t('notifications.column.settings')} className="sidebar-add-session"><SlidersHorizontal size={15} /></NavLink>
        </Tooltip>
      </>} />
      <div ref={list} className="nav-column-scroll" data-nav-notifications>
        <NotificationList />
      </div>
      {question}
    </>
  )
}
