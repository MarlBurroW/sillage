import { NOTIFICATIONS_PATH, NOTIFICATION_RETENTION_DAYS, notificationPath, type NotificationDto, type NotificationSenderDto } from '@sillage/protocol'
import { ArrowUpRight, Bell, BellOff, CalendarClock, Check, ListX, MessageSquare, Trash2, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ApiRequestError } from '../../lib/api'
import { formatDateTime, formatFullMoment } from '../../lib/dates'
import { giveFocus, lastGestureWasKey } from '../../lib/focus-ring'
import { upperFirst } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import type { MessageWidth } from '../../lib/message-width'
import { isUnread, useMarkNotificationsRead, useNotification, useSourceMute, type useDeleteNotifications } from '../../lib/notifications'
import { useProjects } from '../../lib/projects'
import { useCurrentUser } from '../../lib/session'
import { capOf } from '../../lib/shortcuts'
import { Banner, Bone, Bones, Button, Grip, LoadFailed, MenuItem, PageBar, PageKey, ScrollArea, StateTile, Tag, Tooltip, buttonClass, type BarKey } from '../ui'
import { actionResultText, describeKeptNotification, noticeOrigin, senderDeletion, speakerName } from './describe'
import { NotificationActionButtons } from './NotificationActionButtons'
import { NotificationContent } from './NotificationContent'
import { NotificationTargetLink } from './NotificationTargetLink'
import { PressedAction } from './PressedAction'
import { SpeakerMark } from './SpeakerMark'

/**
 * One message, beside the list it was opened from or over it where the page is narrow: who speaks in
 * its bar, what it says, then what one can do about it, always at the same place. Opening it reads it.
 */
export function MessagePane({ id, size, reset, covers, onWidth, listed, senders, onClose, onDelete, onDeleteSender, removal }: {
  id: string
  size: MessageWidth
  /** The width it had at first. */
  reset: number
  covers: boolean
  onWidth: (width: number, settled: boolean) => void
  /** Its line in the list, which already says all of it while the message itself is asked for. */
  listed: NotificationDto | undefined
  senders: NotificationSenderDto[] | undefined
  onClose: () => void
  onDelete: () => void
  onDeleteSender: (sender: string) => void
  removal: ReturnType<typeof useDeleteNotifications>
}) {
  const t = useTranslate()
  const { data: projects } = useProjects()
  const query = useNotification(id)
  // It may be deleted elsewhere while its line is still shown.
  const gone = query.error instanceof ApiRequestError && query.error.status === 404
  const notification = gone ? undefined : query.data ?? listed
  const markRead = useMarkNotificationsRead()
  const [params, setParams] = useSearchParams()
  const pressed = params.get('act')
  const mute = useSourceMute(notification?.source ?? null)
  const pane = useRef<HTMLElement>(null)
  const body = useRef<HTMLElement>(null)

  const unread = notification ? isUnread(notification) : false
  useEffect(() => {
    if (unread) markRead.mutate({ ids: [id] })
    // Once per arrival: the mutation object changes on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, unread])

  // Beside the list, the keyboard stays on the line, for the arrows to go on; over it, the line is hidden.
  useLayoutEffect(() => {
    if (covers && lastGestureWasKey()) giveFocus(body.current)
  }, [covers, id])

  const clearPressed = () => {
    const next = new URLSearchParams(params)
    next.delete('act')
    setParams(next, { replace: true })
  }

  const sender = senders?.find((entry) => entry.key === notification?.sender)
  const project = notification?.projectId ? projects?.find((entry) => entry.id === notification.projectId) : undefined
  const speaker = notification && speakerName(notification, sender, t)
  const keys: BarKey[] = !notification ? [] : [
    ...(mute ? [{
      id: 'mute', icon: mute.muted ? <BellOff size={18} /> : <Bell size={18} />, label: t(mute.muted ? 'notifications.mute.restore' : 'notifications.mute.silence'), busy: mute.busy,
      onSelect: mute.toggle, data: { 'data-notification-mute': mute.muted ? 'muted' : 'on' },
    }] : []),
    {
      id: 'delete', icon: <Trash2 size={18} />, label: t('notifications.delete.one'), busy: removal.isPending, data: { 'data-notification-delete': '' },
      ...(sender && sender.total > 1 ? {
        menu: <>
          <MenuItem icon={<Trash2 size={16} />} onSelect={onDelete}>{t('notifications.delete.this')}</MenuItem>
          <MenuItem icon={<ListX size={16} />} tone="critical" onSelect={() => onDeleteSender(sender.key)}>{senderDeletion(sender, t)}</MenuItem>
        </>,
      } : { onSelect: onDelete }),
    },
  ]

  return (
    <aside ref={pane} aria-label={t('notifications.message')} data-message-pane={covers ? 'over' : 'beside'} className="desk-aside" style={{ width: `${size.width / 16}rem` }}>
      <Grip
        label={t('notifications.message.width')} value={size.width} min={size.min} max={size.max} reset={reset} onChange={onWidth} className="-left-1"
        widthAt={(x) => ((pane.current?.getBoundingClientRect().right ?? x) - x) / (Number.parseFloat(getComputedStyle(document.documentElement).fontSize) / 16)}
      />
      <PageBar
        within
        mark={notification ? <SpeakerMark project={project} size={28} /> : <Bell size={20} />}
        context={project?.name}
        title={speaker ?? t('notifications.message')}
        heading={query.isPending && !notification ? <Bone className="h-3 w-40" /> : undefined}
        keys={keys}
      >
        <PageKey icon={<X size={18} />} label={t('common.close')} shortcut={capOf('escape')} onClick={onClose} className="desk-key-apart" data-message-close="" />
      </PageBar>
      {/* The keyboard goes in to scroll a long text. */}
      <ScrollArea key={id} ref={body} memory={notificationPath(id)} tabIndex={0} aria-label={t('notifications.message')} className="desk-aside-body" contentClassName="desk-aside-in">
        {notification ? <MessageBody notification={notification} speaker={speaker} error={removal.error?.message ?? markRead.error?.message} />
          : gone ? (
            <StateTile
              icon={<Bell />} title={t('notifications.detail.notFound')} text={t('notifications.detail.notFoundHint', { days: NOTIFICATION_RETENTION_DAYS })}
              action={<Button variant="secondary" size="sm" onClick={onClose}>{t('notifications.detail.all')}</Button>}
            />
          ) : query.isError ? <LoadFailed title={t('notifications.message.failed')} error={query.error} icon={<Bell />} retry={() => query.refetch()} />
          : <Bones><Bone className="mt-1 mb-3 h-4 w-3/5" /><Bone className="mb-6 h-2.5 w-1/4" /><Bone className="mb-3 h-3 w-full" /><Bone className="h-3 w-4/5" /></Bones>}
      </ScrollArea>
      {notification ? <MessageFoot notification={notification} /> : null}
      {notification && pressed ? <PressedAction notification={notification} actionId={pressed} onDone={clearPressed} /> : null}
    </aside>
  )
}

function MessageBody({ notification, speaker, error }: { notification: NotificationDto; speaker?: string; error?: string }) {
  const t = useTranslate()
  const view = describeKeptNotification(notification, t)
  // What it says beyond its title, without repeating who speaks, which the bar names (a notice's
  // detail is its sender and project).
  const lead = [view.headline, notification.data?.kind === 'notice' ? null : view.detail].filter((line): line is string => Boolean(line) && line !== speaker)
  const moment = formatFullMoment(notification.updatedAt)
  return (
    <article className="desk-message-text" data-notification-detail={notification.kind}>
      <h3>
        <span>{view.title}</span>
        {notification.resolvedAt !== null ? <Tag tone="positive">{t('notifications.state.resolved')}</Tag> : null}
      </h3>
      <p className="desk-message-when">
        <Tooltip label={formatDateTime(notification.updatedAt)}>
          <time dateTime={new Date(notification.updatedAt).toISOString()}>{upperFirst(moment)}</time>
        </Tooltip>
        {notification.repeatCount > 1 ? (
          <span data-notification-repeats="">{t('notifications.fact.repeatsValue', { count: notification.repeatCount, since: formatFullMoment(notification.createdAt) })}</span>
        ) : null}
      </p>
      {lead.length > 0 ? (
        <div className="flex flex-col gap-3" data-notification-lead="">
          {lead.map((line, index) => <p key={index}>{line}</p>)}
        </div>
      ) : null}
      <NotificationContent markdown={notification.markdown} attachments={notification.attachments} projectId={notification.projectId} />
      {error ? <Banner>{error}</Banner> : null}
    </article>
  )
}

/** What one can do about it, at the same place whatever the length of the text: where it leads, then its own buttons, then what they did. */
function MessageFoot({ notification }: { notification: NotificationDto }) {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  const view = describeKeptNotification(notification, t)
  const { actionResult: result, actions } = notification
  const origin = notification.data?.kind === 'notice' ? noticeOrigin(notification.data) : null
  // A message is its own target, or the space's for a kind this client does not know: its origin
  // link says where it came from instead.
  const leadsElsewhere = !('to' in view.target) || (view.target.to !== notificationPath(notification.id) && view.target.to !== NOTIFICATIONS_PATH)
  const acts = result === null && notification.resolvedAt === null && actions.length > 0
  if (!result && !acts && !leadsElsewhere && (!origin || origin.to === NOTIFICATIONS_PATH)) return null
  const link = buttonClass({ size: 'sm', variant: acts ? 'ghost' : 'secondary' })
  return (
    <div className="desk-aside-foot" data-notification-controls="">
      {result ? (
        <span className="desk-say min-w-0" data-notification-result="">
          <Check size={14} className="shrink-0 text-positive" />
          <span className="truncate">
            {result.outcome === 'done' && user
              ? t('notifications.result.by', { result: actionResultText(result, actions, t), name: user.displayName, when: formatFullMoment(result.at) })
              : actionResultText(result, actions, t)}
          </span>
        </span>
      ) : null}
      <span className="flex-1" />
      {origin && origin.to !== NOTIFICATIONS_PATH ? (
        <Link to={origin.to} className={link} data-ghost={acts ? '' : undefined}>
          {origin.kind === 'session' ? <MessageSquare size={16} /> : <CalendarClock size={16} />}
          {t(origin.kind === 'session' ? 'notifications.notice.session' : 'notifications.notice.task')}
        </Link>
      ) : null}
      {leadsElsewhere ? <NotificationTargetLink target={view.target} className={link}><ArrowUpRight size={16} />{view.openLabel}</NotificationTargetLink> : null}
      {acts ? <NotificationActionButtons notificationId={notification.id} actions={actions} result={result} resolved={false} look="foot" /> : null}
    </div>
  )
}
