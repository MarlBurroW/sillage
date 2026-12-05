import { ArrowRight, Bell, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { NOTIFICATION_RETENTION_DAYS, NOTIFICATIONS_PATH, notificationPath, type DeleteNotificationsBody, type NotificationAction, type NotificationDetailDto, type NotificationDto } from '@sillage/protocol'
import { MobileNavigationButton } from '../components/MobileNavigation'
import { actionLabel, describeKeptNotification, noticeOrigin } from '../components/notifications/describe'
import { NotificationActionButtons } from '../components/notifications/NotificationActionButtons'
import { NotificationContent } from '../components/notifications/NotificationContent'
import { NotificationList } from '../components/notifications/NotificationList'
import { NotificationMuteToggle } from '../components/notifications/NotificationMuteToggle'
import { NotificationTargetLink } from '../components/notifications/NotificationTargetLink'
import { Badge, Button, ConfirmDialog, EmptyState, IconButton } from '../components/ui'
import { relativeDate } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import { isUnread, leaveAfterDelete, useDeleteNotifications, useMarkNotificationsRead, useNotification, useNotificationAction, useNotificationHistory, useNotificationInbox } from '../lib/notifications'
import { useCurrentUser } from '../lib/session'
import { useMediaQuery } from '../lib/viewport'

/** The shell's own breakpoint: past it the navigation column stands beside the page. */
const WIDE = '(min-width: 48rem)'

/**
 * The Notifications space's page. Beside the column, which is the list, it opens the newest unread
 * message, else the newest, as the benchmarks space opens its latest. On a phone the drawer holds
 * the column and would cover a message opened behind it, reading it unseen: the page shows the list
 * instead. Addresses from before the space had its own pages lead to the message they name. After a
 * deletion nothing opens: the next message would be read without being chosen.
 */
export function NotificationsPage() {
  const t = useTranslate()
  const wide = useMediaQuery(WIDE)
  const afterDelete = (useLocation().state as { picked?: boolean } | null)?.picked === false
  const [params] = useSearchParams()
  const history = useNotificationHistory()
  const inbox = useNotificationInbox()

  // `?act=<notification>:<button>`: a button pressed on a system notification, confirmed on its page.
  const pressed = params.get('act')
  if (pressed) {
    const at = pressed.indexOf(':')
    const id = at > 0 ? pressed.slice(0, at) : pressed
    return <Navigate to={`${notificationPath(id)}${at > 0 ? `?act=${encodeURIComponent(pressed.slice(at + 1))}` : ''}`} replace />
  }
  const focus = params.get('focus')
  if (focus) return <Navigate to={notificationPath(focus)} replace />

  if (wide) {
    if (history.isPending || inbox.isPending) return null
    const newest = inbox.data?.[0] ?? history.data?.pages[0]?.notifications[0]
    if (newest && !afterDelete) return <Navigate to={notificationPath(newest.id)} replace />
  }
  const empty = !history.data?.pages[0]?.notifications.length

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3 md:px-6">
        <MobileNavigationButton />
        <Bell size={19} className="shrink-0 text-ink-faint" />
        <h1 className="text-base font-semibold">{t('notifications.page.title')}</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-2 md:p-6">
        {!wide ? <NotificationList /> : empty
          ? <EmptyState icon={<Bell size={22} />} title={t('notifications.page.empty')} description={t('notifications.page.emptyHint', { days: NOTIFICATION_RETENTION_DAYS })} />
          : <EmptyState icon={<Bell size={22} />} title={t('notifications.page.pick')} />}
      </div>
    </div>
  )
}

/** One message in full: its text and files, its buttons, and where it leads. Opening it reads it. */
export function NotificationPage() {
  const t = useTranslate()
  const navigate = useNavigate()
  const { id = '' } = useParams()
  const { data: notification, isPending, isError } = useNotification(id)
  const markRead = useMarkNotificationsRead()
  // Held here, not by the message: the list rereads before the deletion settles, and the message,
  // gone from the server, would unmount with the callback that leaves.
  const remove = useDeleteNotifications()
  const deleteAndLeave = (body: DeleteNotificationsBody) => remove.mutate(body, { onSuccess: () => leaveAfterDelete(navigate) })
  const [params, setParams] = useSearchParams()
  const pressed = params.get('act')
  const clearPressed = () => {
    const next = new URLSearchParams(params)
    next.delete('act')
    setParams(next, { replace: true })
  }

  const unread = notification ? isUnread(notification) : false
  useEffect(() => {
    if (unread) markRead.mutate({ ids: [id] })
    // Once per arrival: the mutation object changes on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, unread])

  if (isPending) return null
  // Deleted from here: leave for the space without first saying it no longer exists.
  if (remove.isSuccess || (remove.isPending && isError)) return null
  if (isError || !notification) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <header className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3 md:px-6">
          <MobileNavigationButton />
          <Bell size={19} className="shrink-0 text-ink-faint" />
          <h1 className="text-base font-semibold">{t('notifications.page.title')}</h1>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
          <EmptyState
            icon={<Bell size={22} />}
            title={t('notifications.detail.notFound')}
            description={t('notifications.detail.notFoundHint', { days: NOTIFICATION_RETENTION_DAYS })}
            action={<Link to="/notifications" className="text-sm text-accent hover:underline">{t('notifications.detail.all')}</Link>}
          />
        </div>
      </div>
    )
  }
  return <NotificationDetail notification={notification} pressed={pressed} onPressedDone={clearPressed} remove={remove} onDelete={deleteAndLeave} />
}

function NotificationDetail({ notification, pressed, onPressedDone, remove, onDelete }: {
  notification: NotificationDetailDto
  pressed: string | null
  onPressedDone: () => void
  remove: ReturnType<typeof useDeleteNotifications>
  /** Deletes, then leaves for the space with nothing opened. */
  onDelete: (body: DeleteNotificationsBody) => void
}) {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  const [confirmSource, setConfirmSource] = useState(false)
  const sourceName = notification.data?.kind === 'notice' ? notification.data.sourceLabel : notification.data?.kind === 'scheduleFailed' ? notification.data.taskName : null
  const view = describeKeptNotification(notification, t)
  const Icon = view.icon
  const origin = notification.data?.kind === 'notice' ? noticeOrigin(notification.data) : null
  const session = origin ? { label: t(origin.kind === 'session' ? 'notifications.notice.session' : 'notifications.notice.task'), to: origin.to } : undefined
  // A message is its own target, or the space's for a kind this client does not know: its origin
  // link says where it came from instead.
  const leadsElsewhere = !('to' in view.target) || (view.target.to !== notificationPath(notification.id) && view.target.to !== NOTIFICATIONS_PATH)
  const resolved = notification.resolvedAt !== null
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3 md:px-6">
        <MobileNavigationButton />
        <Icon size={19} className="shrink-0 text-ink-faint" />
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold">{view.title}</h1>
        {/* A task's messages reach its owner only: the reader is the one who can silence them. */}
        {notification.source.type === 'schedule' && user ? <NotificationMuteToggle taskId={notification.source.id} ownerId={user.id} /> : null}
        <IconButton label={t('notifications.delete.one')} disabled={remove.isPending} onClick={() => onDelete({ ids: [notification.id] })} data-notification-delete>
          <Trash2 size={16} />
        </IconButton>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <article className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6 md:px-8" data-notification-detail={notification.kind}>
          <div className="flex flex-col gap-1">
            <p className="text-lg font-medium text-ink">{view.headline}</p>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-faint">
              {view.detail ? <><span className="min-w-0">{view.detail}</span><span aria-hidden="true">·</span></> : null}
              <time dateTime={new Date(notification.updatedAt).toISOString()}>{relativeDate(notification.updatedAt)}</time>
              {notification.repeatCount > 1 ? <><span aria-hidden="true">·</span><span data-notification-repeats>{t('notifications.repeats', { count: notification.repeatCount, since: relativeDate(notification.createdAt) })}</span></> : null}
              {resolved ? <Badge tone="positive">{t('notifications.state.resolved')}</Badge> : null}
            </p>
            {remove.error && !confirmSource ? <p role="alert" className="text-sm text-critical">{remove.error.message}</p> : null}
          </div>
          <NotificationContent markdown={notification.markdown} attachments={notification.attachments} projectId={notification.projectId} source={session} />
          <NotificationActionButtons notificationId={notification.id} actions={notification.actions} result={notification.actionResult} resolved={resolved} />
          {leadsElsewhere ? (
            <NotificationTargetLink target={view.target} className="surface inline-flex h-11 items-center gap-1.5 self-start rounded-md border border-line px-3 text-sm font-medium text-ink hover:border-line-strong md:h-9 pointer-coarse:h-11">
              {view.openLabel}<ArrowRight size={15} />
            </NotificationTargetLink>
          ) : null}
          {/* A source gone wrong is cleaned up from any of its messages, whatever each one says. */}
          {notification.sameSource > 1 ? (
            <Button variant="danger" size="sm" className="self-start" icon={<Trash2 size={15} />} onClick={() => setConfirmSource(true)} data-notification-delete-source>
              {sourceName ? t('notifications.delete.sourceNamed', { count: notification.sameSource, source: sourceName }) : t('notifications.delete.source', { count: notification.sameSource })}
            </Button>
          ) : null}
        </article>
      </div>
      <ConfirmDialog
        open={confirmSource}
        onOpenChange={(open) => { setConfirmSource(open); if (!open) remove.reset() }}
        title={t('notifications.delete.sourceConfirm', { count: notification.sameSource })}
        confirmLabel={t('notifications.delete.one')}
        tone="critical"
        busy={remove.isPending}
        onConfirm={() => onDelete({ source: notification.source })}
      >
        <p className="text-ink">{t('notifications.delete.filesGo')}</p>
        {remove.error ? <p role="alert" className="text-critical">{remove.error.message}</p> : null}
      </ConfirmDialog>
      {pressed ? <PressedAction notification={notification} actionId={pressed} onDone={onPressedDone} /> : null}
    </div>
  )
}

/**
 * A button pressed on a system notification lands on its message, never acting from the lock
 * screen alone: a page opens, anything else asks once. A button already used or a settled source
 * has nothing to confirm, and the message says why.
 */
function PressedAction({ notification, actionId, onDone }: { notification: NotificationDto; actionId: string; onDone: () => void }) {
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
