import { notificationPath, type NotificationDto } from '@sillage/protocol'
import { NavLink } from 'react-router-dom'
import { compactRelativeDate, relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { isUnread, useIsMuted, useNotificationHistory } from '../../lib/notifications'
import { LoadError } from '../ui/Loading'
import { Button, cx } from '../ui'
import { describeKeptNotification } from './describe'

/**
 * The account's messages, latest first, one row each: what happened, then what about. Unread rows
 * wear the session list's unread mark. A row opens the message in full, which reads it. Used by the
 * Notifications column, and by the space's page on a phone, where the drawer holds the column.
 */
export function NotificationList({ onOpen }: {
  /** A row was chosen: the phone drawer closes. */
  onOpen?: () => void
}) {
  const t = useTranslate()
  const history = useNotificationHistory()
  const muted = useIsMuted()
  if (history.isPending) return null
  if (history.isError) return <LoadError retry={() => void history.refetch()} />
  const entries = history.data.pages.flatMap((page) => page.notifications)
  return (
    <>
      <ul className="flex flex-col gap-px" data-notification-list>
        {entries.map((entry) => (
          // A silenced source interrupts nothing, the unread mark included.
          <NotificationListRow key={entry.id} notification={entry} unread={isUnread(entry) && !muted(entry.source)} onOpen={onOpen} />
        ))}
        {entries.length === 0 ? <li role="status" className="px-3 py-3 text-xs text-ink-faint">{t('notifications.page.empty')}</li> : null}
      </ul>
      {history.hasNextPage ? (
        <Button variant="ghost" size="sm" className="mx-2 my-2" disabled={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>
          {t('notifications.page.more')}
        </Button>
      ) : null}
    </>
  )
}

function NotificationListRow({ notification, unread, onOpen }: { notification: NotificationDto; unread: boolean; onOpen?: () => void }) {
  const t = useTranslate()
  const view = describeKeptNotification(notification, t)
  const Icon = view.icon
  return (
    <li>
      <NavLink
        to={notificationPath(notification.id)}
        onClick={onOpen}
        data-notification-row={notification.kind}
        data-unread={unread || undefined}
        className={({ isActive }) => cx('sidebar-session sidebar-session-wide', unread && 'sidebar-unread', isActive && 'sidebar-current')}
      >
        <span className="sidebar-session-link">
          <Icon size={16} className="text-ink-faint" />
          <span className="sidebar-session-text">
            <span className="flex min-w-0 items-baseline gap-1">
              <span className="sidebar-session-title">{view.title}</span>
              {/* A repeat sent again counts here rather than stacking rows. */}
              {notification.repeatCount > 1 ? <span aria-label={t('notifications.repeats.short', { count: notification.repeatCount })} className="shrink-0 text-[10px] font-normal tabular-nums text-ink-faint" data-notification-repeats>×{notification.repeatCount}</span> : null}
            </span>
            <span className="sidebar-session-project"><span>{view.headline}</span></span>
          </span>
        </span>
        {/* Not the session rows' age: that one gives way to a menu on hover, and these rows have none. */}
        <time dateTime={new Date(notification.updatedAt).toISOString()} title={relativeDate(notification.updatedAt)} className="shrink-0 self-start pt-2.5 pr-1.5 text-[10px] text-ink-faint tabular-nums">
          {compactRelativeDate(notification.updatedAt)}
        </time>
      </NavLink>
    </li>
  )
}
