import { CheckCheck, CircleHelp } from 'lucide-react'
import { Link } from 'react-router-dom'
import { NOTIFICATION_RETENTION_DAYS, type NotificationDto } from '@sillage/protocol'
import { MobileNavigationButton } from '../components/MobileNavigation'
import { describeKeptNotification } from '../components/notifications/describe'
import { NotificationTargetLink } from '../components/notifications/NotificationTargetLink'
import { Badge, Button, EmptyState, cx } from '../components/ui'
import { Tooltip } from '../components/ui/Tooltip'
import { relativeDate } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import { useMarkNotificationsRead, useNotificationHistory } from '../lib/notifications'

/**
 * Everything Sillage told the account, latest first, whatever its notification settings: the place
 * to find a toast closed too fast or a push seen on another device. Opening one marks it read.
 */
export function NotificationsPage() {
  const t = useTranslate()
  const history = useNotificationHistory()
  const markRead = useMarkNotificationsRead()
  const entries = history.data?.pages.flatMap((page) => page.notifications) ?? []
  const unread = entries.some(isUnread)

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 md:px-8">
      <header className="flex items-center gap-3">
        <MobileNavigationButton />
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-tight">{t('notifications.page.title')}</h1>
          <p className="text-sm text-ink-faint">{t('notifications.page.description', { days: NOTIFICATION_RETENTION_DAYS })}</p>
        </div>
        {unread ? (
          <Tooltip label={t('notifications.page.markAllRead')} side="bottom">
            <button type="button" aria-label={t('notifications.page.markAllRead')} className="sidebar-add-session" onClick={() => markRead.mutate({ all: true })}>
              <CheckCheck size={16} />
            </button>
          </Tooltip>
        ) : null}
        {/* The Activity column's history button used to lead to decisions: they stay one click away. */}
        <Tooltip label={t('decision.sidebar.history')} side="bottom">
          <Link to="/decisions" aria-label={t('decision.sidebar.history')} className="sidebar-add-session"><CircleHelp size={16} /></Link>
        </Tooltip>
      </header>
      {history.isPending ? null : entries.length === 0 ? (
        <EmptyState title={t('notifications.page.empty')} description={t('notifications.page.emptyHint')} />
      ) : (
        <ul className="flex flex-col gap-2" data-notification-history>
          {entries.map((entry) => (
            <NotificationRow key={entry.id} notification={entry} onOpen={() => { if (isUnread(entry)) markRead.mutate({ ids: [entry.id] }) }} />
          ))}
        </ul>
      )}
      {history.hasNextPage ? (
        <Button variant="ghost" className="self-center" disabled={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>
          {t('notifications.page.more')}
        </Button>
      ) : null}
    </div>
  )
}

/** Read or resolved needs no word: only what still asks for a look, or what settled since, gets one. */
function isUnread(notification: NotificationDto): boolean {
  return notification.readAt === null && notification.resolvedAt === null
}

function NotificationRow({ notification, onOpen }: { notification: NotificationDto; onOpen: () => void }) {
  const t = useTranslate()
  const view = describeKeptNotification(notification, t)
  const Icon = view.icon
  const unread = isUnread(notification)
  return (
    <li data-notification-row={notification.kind} data-unread={unread || undefined}>
      <NotificationTargetLink
        target={view.target}
        onOpen={onOpen}
        className={cx('surface flex w-full gap-3 rounded-xl border px-4 py-3 text-left hover:border-line-strong', unread ? 'border-accent/40' : 'border-line')}
      >
        <Icon size={18} className={cx('mt-0.5 shrink-0', unread ? 'text-accent' : 'text-ink-faint')} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-start gap-2">
            <span className={cx('min-w-0 flex-1 text-xs', unread ? 'font-medium text-accent' : 'text-ink-faint')}>{view.title}</span>
            {notification.resolvedAt !== null ? <Badge tone="positive">{t('notifications.state.resolved')}</Badge> : unread ? <Badge tone="accent">{t('notifications.state.unread')}</Badge> : null}
          </span>
          <span className="line-clamp-2 text-sm font-medium text-ink">{view.headline}</span>
          <span className="flex gap-2 text-xs text-ink-faint">
            {view.detail ? <span className="min-w-0 flex-1 truncate">{view.detail}</span> : <span className="flex-1" />}
            <time dateTime={new Date(notification.updatedAt).toISOString()} className="shrink-0">{relativeDate(notification.updatedAt)}</time>
          </span>
        </span>
      </NotificationTargetLink>
    </li>
  )
}
