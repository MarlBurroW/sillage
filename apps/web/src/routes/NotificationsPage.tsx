import { ArrowUpRight, Bell, CalendarClock, ListX, MessageSquare, Trash2 } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { NOTIFICATION_RETENTION_DAYS, NOTIFICATIONS_PATH, notificationPath, type DeleteNotificationsBody, type NotificationDetailDto, type ProjectDto } from '@sillage/protocol'
import { Logo } from '../components/Logo'
import { DeskNotifications } from '../components/notifications/DeskNotifications'
import { describeKeptNotification, noticeOrigin, senderOf } from '../components/notifications/describe'
import { NotificationActionButtons } from '../components/notifications/NotificationActionButtons'
import { NotificationContent } from '../components/notifications/NotificationContent'
import { PhoneNotifications } from '../components/notifications/PhoneNotifications'
import { NotificationMuteToggle } from '../components/notifications/NotificationMuteToggle'
import { NotificationTargetLink } from '../components/notifications/NotificationTargetLink'
import { PressedAction } from '../components/notifications/PressedAction'
import { ProjectMark } from '../components/ProjectMark'
import { Badge, Banner, ConfirmDialog, EmptyState, Fact, IconButton, Menu, MenuItem, Screen, ScreenHeader, ScrollArea } from '../components/ui'
import { formatDayTime, relativeDate } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import { isUnread, leaveAfterDelete, useDeleteNotifications, useMarkNotificationsRead, useNotification } from '../lib/notifications'
import { usePhoneBack, useWaitingElsewhere } from '../lib/phone-nav'
import { useProjects } from '../lib/projects'
import { useCurrentUser } from '../lib/session'
import { usePhoneLayout } from '../lib/viewport'

/**
 * The Notifications space. Beside the navigation it is one page, the list and the message opened from
 * it, whichever of the two its address names. On a phone the list is a screen and each message
 * another over it. Addresses from before the space had its own pages lead to the message they name.
 */
export function NotificationsPage() {
  const phone = usePhoneLayout()
  const { id } = useParams()
  const [params] = useSearchParams()

  if (id === undefined) {
    // `?act=<notification>:<button>`: a button pressed on a system notification, confirmed on its page.
    const pressed = params.get('act')
    if (pressed) {
      const at = pressed.indexOf(':')
      const named = at > 0 ? pressed.slice(0, at) : pressed
      return <Navigate to={`${notificationPath(named)}${at > 0 ? `?act=${encodeURIComponent(pressed.slice(at + 1))}` : ''}`} replace />
    }
    const focus = params.get('focus')
    if (focus) return <Navigate to={notificationPath(focus)} replace />
  }
  if (!phone) return <DeskNotifications id={id ?? null} />
  return id === undefined ? <PhoneNotifications /> : <PhoneNotification id={id} />
}

/** One message in full, on a phone: its text and files, its buttons, and where it leads. Opening it reads it. */
function PhoneNotification({ id }: { id: string }) {
  const t = useTranslate()
  const navigate = useNavigate()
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

  // Its bar stays from one message to the next; the rest is there in a moment.
  if (isPending) return <MessageScreen title="">{null}</MessageScreen>
  // Deleted from here: leave for the space without first saying it no longer exists.
  if (remove.isSuccess || (remove.isPending && isError)) return null
  if (isError || !notification) {
    return (
      <MessageScreen title={t('notifications.page.title')} mark={<Bell size={19} className="shrink-0 text-ink-faint" />}>
        <EmptyState
          alone
          icon={<Bell size={22} />}
          title={t('notifications.detail.notFound')}
          description={t('notifications.detail.notFoundHint', { days: NOTIFICATION_RETENTION_DAYS })}
          action={<Link to="/notifications" className="text-sm text-accent hover:underline">{t('notifications.detail.all')}</Link>}
        />
      </MessageScreen>
    )
  }
  return <NotificationDetail notification={notification} pressed={pressed} onPressedDone={clearPressed} remove={remove} onDelete={deleteAndLeave} />
}

/** Links in the action row: outlined when they are the row's main control, quiet beside the message's own buttons. */
const OUTLINED_LINK = 'inline-flex h-11 items-center gap-1.5 rounded-md border border-line px-3 text-sm font-medium text-ink transition-colors hover:border-line-strong md:h-9 pointer-coarse:h-11'
const QUIET_LINK = 'inline-flex h-11 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-ink-soft transition-colors hover:bg-surface-high hover:text-ink md:h-9 pointer-coarse:h-11'

/**
 * A message laid out like a task card, which its readers already know: who sent it in the header,
 * then one card with the title, its facts, the text and files, and a single row of controls, the
 * message's own buttons first and the housekeeping (mute, delete) at the far end.
 */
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
  const { data: projects } = useProjects()
  const [confirmSource, setConfirmSource] = useState(false)
  const view = describeKeptNotification(notification, t)
  const Icon = view.icon
  const sender = senderOf(notification)
  const project = notification.projectId ? projects?.find((entry) => entry.id === notification.projectId) : undefined
  const origin = notification.data?.kind === 'notice' ? noticeOrigin(notification.data) : null
  // A message is its own target, or the space's for a kind this client does not know: its origin
  // link says where it came from instead.
  const leadsElsewhere = !('to' in view.target) || (view.target.to !== notificationPath(notification.id) && view.target.to !== NOTIFICATIONS_PATH)
  const resolved = notification.resolvedAt !== null
  // What it says beyond its title, without repeating the sender the header names (a notice's
  // detail is its sender and project).
  const lead = [view.headline, notification.data?.kind === 'notice' ? null : view.detail]
    .filter((line): line is string => Boolean(line) && line !== sender)
  const ownButtons = notification.actionResult === null && !resolved && notification.actions.length > 0
  const link = ownButtons ? QUIET_LINK : OUTLINED_LINK
  const sourceLabel = notification.sameSource > 1
    ? sender === 'Sillage'
      ? t('notifications.delete.source', { count: notification.sameSource })
      : t('notifications.delete.sourceNamed', { count: notification.sameSource, source: sender })
    : null

  return (
    <>
      <MessageScreen title={sender} detail={project?.name} mark={<SenderMark project={project} />} memory={notificationPath(notification.id)}>
        <article className="surface mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-3 rounded-lg border border-line p-4" data-notification-detail={notification.kind}>
          <div className="flex flex-wrap items-center gap-2">
            <Icon size={16} className="shrink-0 text-ink-faint" />
            <h2 className="min-w-0 flex-1 font-medium break-words">{view.title}</h2>
            {resolved ? <Badge tone="positive">{t('notifications.state.resolved')}</Badge> : null}
          </div>
          <dl className="grid gap-x-6 gap-y-1 text-xs text-ink-soft sm:grid-cols-2">
            <Fact label={t('notifications.fact.received')}>
              <time dateTime={new Date(notification.updatedAt).toISOString()} title={formatDayTime(notification.updatedAt)}>{relativeDate(notification.updatedAt)}</time>
            </Fact>
            {notification.repeatCount > 1 ? (
              <Fact label={t('notifications.fact.repeats')}>
                <span data-notification-repeats>{t('notifications.fact.repeatsValue', { count: notification.repeatCount, since: relativeDate(notification.createdAt) })}</span>
              </Fact>
            ) : null}
          </dl>
          {lead.length > 0 ? (
            <div className="flex flex-col gap-1 text-sm" data-notification-lead>
              {lead.map((line, index) => <p key={index} className={index === 0 ? 'text-ink' : 'text-ink-soft'}>{line}</p>)}
            </div>
          ) : null}
          <NotificationContent markdown={notification.markdown} attachments={notification.attachments} projectId={notification.projectId} />
          {remove.error && !confirmSource ? <Banner>{remove.error.message}</Banner> : null}
          <div className="flex flex-wrap items-center gap-1 border-t border-line pt-3" data-notification-controls>
            <NotificationActionButtons notificationId={notification.id} actions={notification.actions} result={notification.actionResult} resolved={resolved} look="card" />
            {origin ? (
              <Link to={origin.to} className={link}>
                {origin.kind === 'session' ? <MessageSquare size={14} /> : <CalendarClock size={14} />}
                {t(origin.kind === 'session' ? 'notifications.notice.session' : 'notifications.notice.task')}
              </Link>
            ) : null}
            {leadsElsewhere ? (
              <NotificationTargetLink target={view.target} className={link}>
                <ArrowUpRight size={14} />{view.openLabel}
              </NotificationTargetLink>
            ) : null}
            <span className="ml-auto flex items-center gap-1">
              {/* A task's messages reach its owner only: the reader is the one who can silence them. */}
              {notification.source.type === 'schedule' && user ? <NotificationMuteToggle taskId={notification.source.id} ownerId={user.id} /> : null}
              {sourceLabel ? (
                // A source gone wrong is cleaned up from any of its messages, whatever each one says.
                <Menu trigger={<IconButton label={t('notifications.delete.one')} disabled={remove.isPending} data-notification-delete><Trash2 size={16} /></IconButton>}>
                  <MenuItem icon={<Trash2 size={14} />} onSelect={() => onDelete({ ids: [notification.id] })}>{t('notifications.delete.this')}</MenuItem>
                  <MenuItem icon={<ListX size={14} />} tone="critical" onSelect={() => setConfirmSource(true)}>{sourceLabel}</MenuItem>
                </Menu>
              ) : (
                <IconButton label={t('notifications.delete.one')} disabled={remove.isPending} onClick={() => onDelete({ ids: [notification.id] })} data-notification-delete>
                  <Trash2 size={16} />
                </IconButton>
              )}
            </span>
          </div>
        </article>
      </MessageScreen>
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
    </>
  )
}

/** The bar and the scroller around a message: its chevron leads to the list. */
function MessageScreen({ title, detail, mark, memory, children }: { title: string; detail?: string; mark?: ReactNode; memory?: string; children: ReactNode }) {
  const back = usePhoneBack()
  const waiting = useWaitingElsewhere()
  return (
    <Screen>
      <ScreenHeader title={title} detail={detail ? <span className="truncate">{detail}</span> : undefined} mark={mark} back={back} waiting={waiting} />
      <ScrollArea memory={memory} contentClassName="p-3">{children}</ScrollArea>
    </Screen>
  )
}

/** Who speaks: a project's message wears the project's mark, as in the rail; Sillage's own, its logo. */
function SenderMark({ project }: { project: ProjectDto | undefined }) {
  if (project) return <ProjectMark project={project} size={28} className="shrink-0" />
  return (
    <span className="grid size-7 shrink-0 place-items-center rounded-md bg-accent-wash text-accent">
      <Logo size={16} />
    </span>
  )
}
