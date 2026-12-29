import { NOTIFICATION_RETENTION_DAYS, notificationPath, type NotificationDto } from '@sillage/protocol'
import { Bell, BellOff, CheckCheck, Ellipsis, MailOpen, SlidersHorizontal, Trash2 } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { compactRelativeDate, relativeDate } from '../../lib/dates'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { isUnread, showOlder, useDeleteNotifications, useIsMuted, useMarkNotificationsRead, useNotificationHistory, useNotificationInbox, useSetNotificationMute } from '../../lib/notifications'
import { PhoneScreen } from '../phone/PhoneScreen'
import { SwipeRow, type SwipeAction } from '../phone/SwipeRow'
import { Banner, Button, ContextMenu, ContextMenuItem, EmptyState, Menu, MenuItem, ScreenButton, TabStrip, type TabItem } from '../ui'
import { LoadError } from '../ui/Loading'
import { describeKeptNotification } from './describe'
import { useHousekeeping } from './housekeeping'

const FILTERS = ['all', 'unread', 'messages', 'alerts'] as const
type Filter = typeof FILTERS[number]

const LABELS: Record<Filter, MessageKey> = {
  all: 'notifications.filter.all',
  unread: 'notifications.filter.unread',
  messages: 'notifications.filter.messages',
  alerts: 'notifications.filter.alerts',
}

/**
 * The Notifications space on a phone: its messages, full width. A row opens the message, which reads
 * it. What agents and automations wrote stands apart from what Sillage watches over by itself.
 */
export function PhoneNotifications() {
  const t = useTranslate()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const history = useNotificationHistory()
  const inbox = useNotificationInbox()
  const muted = useIsMuted()
  const markRead = useMarkNotificationsRead()
  const remove = useDeleteNotifications()
  const { anyRead, marking, markAllRead, deleteRead, question } = useHousekeeping()
  const entries = history.data?.pages.flatMap((page) => page.notifications) ?? []
  // A silenced source interrupts nothing, the unread mark included.
  const unread = (entry: NotificationDto) => isUnread(entry) && !muted(entry.source)
  const kept: Record<Filter, NotificationDto[]> = {
    all: entries,
    // The server reads those first: some may sit past the pages loaded here.
    unread: (inbox.data ?? entries).filter(unread),
    messages: entries.filter((entry) => entry.kind === 'notice'),
    alerts: entries.filter((entry) => entry.kind !== 'notice'),
  }
  const filter = FILTERS.find((name) => name === params.get('show')) ?? 'all'
  const shown = kept[filter]
  // Telling two sorts apart is worth a chip only where both are.
  const sorts = kept.messages.length > 0 && kept.alerts.length > 0
  const filters: TabItem<Filter>[] = FILTERS.filter((name) => name === 'all' || name === 'unread' || sorts || name === filter)
    .map((name) => ({ value: name, label: t(LABELS[name]), count: name === 'unread' && kept.unread.length > 0 ? kept.unread.length : undefined }))
  return (
    <PhoneScreen
      title={t('notifications.page.title')} memory={`notifications:${filter}`} onRefresh={() => Promise.all([history.refetch(), inbox.refetch()])}
      row={entries.length > 0 ? <TabStrip look="chips" label={t('notifications.filter.label')} items={filters} value={filter} onChange={(next) => setParams(next === 'all' ? {} : { show: next }, { replace: true })} /> : undefined}
      actions={
        <Menu trigger={<ScreenButton label={t('toolbar.more')}><Ellipsis /></ScreenButton>}>
          <MenuItem icon={<CheckCheck size={16} />} disabled={marking || kept.unread.length === 0} onSelect={markAllRead}>{t('notifications.page.markAllRead')}</MenuItem>
          <MenuItem icon={<Trash2 size={16} />} disabled={!anyRead} onSelect={deleteRead}>{t('notifications.delete.read')}</MenuItem>
          <MenuItem icon={<SlidersHorizontal size={16} />} onSelect={() => navigate('/settings/notifications')}>{t('notifications.column.settings')}</MenuItem>
        </Menu>
      }
      over={question}
    >
      {remove.error || markRead.error ? <div className="px-4 pb-2"><Banner>{(remove.error ?? markRead.error)!.message}</Banner></div> : null}
      {history.isPending ? null : history.isError ? <LoadError layout="page" retry={() => history.refetch()} /> : shown.length > 0 ? (
        <ul data-notification-list>
          {shown.map((entry) => (
            <Row key={entry.id} notification={entry} unread={unread(entry)}
              onRead={() => markRead.mutate({ ids: [entry.id] })} onDelete={() => remove.mutate({ ids: [entry.id] })} />
          ))}
        </ul>
      ) : filter === 'all' ? (
        <EmptyState alone icon={<Bell />} title={t('notifications.page.empty')} description={t('notifications.page.emptyHint', { days: NOTIFICATION_RETENTION_DAYS })} />
      ) : <EmptyState alone icon={<CheckCheck />} title={t(filter === 'unread' ? 'notifications.filter.unreadEmpty' : 'notifications.filter.empty')} />}
      {history.hasNextPage && filter !== 'unread' ? (
        <Button variant="ghost" className="mx-1.5 my-2" disabled={history.isFetchingNextPage} onClick={() => void showOlder(history)}>
          {t('notifications.page.more')}
        </Button>
      ) : null}
    </PhoneScreen>
  )
}

/** A message: pushed to the right it is read, to the left it shows what can be done with it; held, the same in a menu. */
function Row({ notification, unread, onRead, onDelete }: { notification: NotificationDto; unread: boolean; onRead: () => void; onDelete: () => void }) {
  const t = useTranslate()
  const muted = useIsMuted()(notification.source)
  const setMute = useSetNotificationMute()
  const view = describeKeptNotification(notification, t)
  const Icon = view.icon
  const read: SwipeAction | null = unread ? { label: t('notifications.row.read'), icon: <MailOpen size={20} />, onSelect: onRead } : null
  // Only what a task or an automation sends can be silenced from here: the rest has its own settings.
  const mute: SwipeAction | null = notification.source.type === 'schedule' ? {
    label: t(muted ? 'notifications.row.unmute' : 'notifications.row.mute'), icon: muted ? <Bell size={20} /> : <BellOff size={20} />,
    onSelect: () => setMute.mutate({ source: { type: 'schedule', id: notification.source.id }, muted: !muted }),
  } : null
  const removal: SwipeAction = { label: t('notifications.delete.one'), icon: <Trash2 size={20} />, tone: 'critical', removes: true, onSelect: onDelete }
  const link = (
    <Link to={notificationPath(notification.id)} className="list-line" data-notification-row={notification.kind} data-unread={unread || undefined}>
      <Icon aria-hidden size={24} strokeWidth={1.6} className={unread ? 'text-ink-soft' : 'text-ink-faint'} />
      <span className="list-line-text">
        <span className="list-line-title">{view.title}</span>
        <span className="list-line-detail"><span className="truncate">{view.headline}</span></span>
      </span>
      <span className="list-line-end">
        <time dateTime={new Date(notification.updatedAt).toISOString()} aria-label={relativeDate(notification.updatedAt)}>{compactRelativeDate(notification.updatedAt)}</time>
        {/* A repeat sent again counts here rather than stacking rows. */}
        {notification.repeatCount > 1
          ? <span aria-label={t('notifications.repeats.short', { count: notification.repeatCount })} className={unread ? 'font-semibold text-accent' : undefined} data-notification-repeats>×{notification.repeatCount}</span>
          : unread ? <i className="list-line-dot" /> : null}
      </span>
    </Link>
  )

  return (
    <ContextMenu title={view.title} trigger={<li><SwipeRow lead={read} actions={[...(mute ? [mute] : []), removal]}>{link}</SwipeRow></li>}>
      {read ? <ContextMenuItem icon={<MailOpen size={14} />} onSelect={onRead}>{t('activityList.markRead')}</ContextMenuItem> : null}
      {mute ? <ContextMenuItem icon={muted ? <Bell size={14} /> : <BellOff size={14} />} onSelect={mute.onSelect}>{t(muted ? 'notifications.mute.restore' : 'notifications.mute.silence')}</ContextMenuItem> : null}
      <ContextMenuItem icon={<Trash2 size={14} />} tone="critical" onSelect={onDelete}>{t('notifications.delete.this')}</ContextMenuItem>
    </ContextMenu>
  )
}
