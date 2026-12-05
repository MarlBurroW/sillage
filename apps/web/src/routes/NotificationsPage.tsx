import { CheckCheck, CircleHelp } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { NOTIFICATION_RETENTION_DAYS, type NotificationDto } from '@sillage/protocol'
import { MobileNavigationButton } from '../components/MobileNavigation'
import { actionLabel, describeKeptNotification, noticeOrigin } from '../components/notifications/describe'
import { NotificationActionButtons } from '../components/notifications/NotificationActionButtons'
import { NotificationContent } from '../components/notifications/NotificationContent'
import { NotificationTargetLink } from '../components/notifications/NotificationTargetLink'
import { Badge, Button, ConfirmDialog, EmptyState, cx } from '../components/ui'
import { Tooltip } from '../components/ui/Tooltip'
import { relativeDate } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import { useMarkNotificationsRead, useNotification, useNotificationAction, useNotificationHistory } from '../lib/notifications'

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
  // `?act=<notification>:<button>`: a button pressed on a system notification, confirmed here.
  const [params, setParams] = useSearchParams()
  const pressed = params.get('act')
  // `?focus=<notification>`: where a session's message leads, its text and files being the point.
  const focus = params.get('focus')
  const focusedLoaded = focus ? entries.some((entry) => entry.id === focus) : false
  const clearPressed = () => {
    const next = new URLSearchParams(params)
    next.delete('act')
    setParams(next, { replace: true })
  }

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
          {/* An older one, past the loaded pages, shows first rather than nowhere. */}
          {focus && !focusedLoaded && !history.isPending ? <FocusedRow id={focus} /> : null}
          {entries.map((entry) => (
            <NotificationRow key={entry.id} notification={entry} focused={entry.id === focus} onOpen={() => { if (isUnread(entry)) markRead.mutate({ ids: [entry.id] }) }} />
          ))}
        </ul>
      )}
      {history.hasNextPage ? (
        <Button variant="ghost" className="self-center" disabled={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>
          {t('notifications.page.more')}
        </Button>
      ) : null}
      {pressed ? <PressedAction pressed={pressed} onDone={clearPressed} /> : null}
    </div>
  )
}

/**
 * A button pressed on a system notification lands here, never acting from the lock screen alone:
 * a page opens, anything else asks once. A button already used or a settled source has nothing to
 * confirm, and its row says why.
 */
function PressedAction({ pressed, onDone }: { pressed: string; onDone: () => void }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const at = pressed.indexOf(':')
  const id = at > 0 ? pressed.slice(0, at) : pressed
  const actionId = at > 0 ? pressed.slice(at + 1) : ''
  const { data: notification, isError } = useNotification(id)
  const act = useNotificationAction()
  const action = notification?.actions.find((entry) => entry.id === actionId)
  const idle = !notification || !action || action.kind === 'open' || notification.actionResult !== null || notification.resolvedAt !== null

  useEffect(() => {
    if (isError) return onDone()
    if (!notification) return
    if (action?.kind === 'open') navigate(action.to, { replace: true })
    else if (idle) onDone()
  }, [notification, action, idle, isError, navigate, onDone])

  if (idle) return null
  const view = describeKeptNotification(notification, t)
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => { if (!open) onDone() }}
      title={view.title}
      confirmLabel={actionLabel(action, t)}
      busy={act.isPending}
      onConfirm={() => act.mutate({ id, actionId }, { onSuccess: onDone })}
    >
      <p className="text-ink">{view.headline}</p>
      {act.error ? <p role="alert" className="text-critical">{act.error.message}</p> : null}
    </ConfirmDialog>
  )
}

/** Read or resolved needs no word: only what still asks for a look, or what settled since, gets one. */
function isUnread(notification: NotificationDto): boolean {
  return notification.readAt === null && notification.resolvedAt === null
}

/** The focused notification when it is not among the loaded pages. */
function FocusedRow({ id }: { id: string }) {
  const { data } = useNotification(id)
  const markRead = useMarkNotificationsRead()
  return data ? <NotificationRow notification={data} focused onOpen={() => { if (isUnread(data)) markRead.mutate({ ids: [data.id] }) }} /> : null
}

function NotificationRow({ notification, focused = false, onOpen }: { notification: NotificationDto; focused?: boolean; onOpen: () => void }) {
  const t = useTranslate()
  const view = describeKeptNotification(notification, t)
  const Icon = view.icon
  const unread = isUnread(notification)
  const row = useRef<HTMLLIElement>(null)
  const markRead = useMarkNotificationsRead()
  // Arriving on it is reading it: the toast or the Activity row led here for exactly this.
  useEffect(() => {
    if (!focused) return
    row.current?.scrollIntoView({ block: 'center' })
    if (isUnread(notification)) markRead.mutate({ ids: [notification.id] })
    // Once per arrival, not on every refetch of the same notification.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused, notification.id])
  const origin = notification.data?.kind === 'notice' ? noticeOrigin(notification.data) : null
  const session = origin ? { label: t(origin.kind === 'session' ? 'notifications.notice.session' : 'notifications.notice.task'), to: origin.to } : undefined
  return (
    <li
      ref={row}
      data-notification-row={notification.kind}
      data-unread={unread || undefined}
      data-focused={focused || undefined}
      className={cx('surface flex flex-col rounded-xl border hover:border-line-strong', focused ? 'border-accent ring-2 ring-accent/30' : unread ? 'border-accent/40' : 'border-line')}
    >
      {/* Buttons sit beside the link, never inside it: a link holding buttons is invalid and swallows their clicks. */}
      <NotificationTargetLink target={view.target} onOpen={onOpen} className="flex w-full gap-3 rounded-xl px-4 py-3 text-left">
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
      {/* Beside the link too: the text's links and the image viewer must not open the target. */}
      <NotificationContent
        markdown={notification.markdown}
        attachments={notification.attachments}
        projectId={notification.projectId}
        source={session}
        className="-mt-1 pr-4 pb-3 pl-[2.875rem]"
      />
      <NotificationActionButtons
        notificationId={notification.id}
        actions={notification.actions}
        result={notification.actionResult}
        resolved={notification.resolvedAt !== null}
        className="-mt-1 pr-4 pb-3 pl-[2.875rem]"
      />
    </li>
  )
}
