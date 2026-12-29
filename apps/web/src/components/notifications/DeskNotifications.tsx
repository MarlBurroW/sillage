import { NOTIFICATION_RETENTION_DAYS, SILLAGE_SENDER, notificationListFilterSchema, type DeleteNotificationsBody, type NotificationDto, type NotificationSenderDto, type ProjectDto } from '@sillage/protocol'
import { Bell, BellOff, CheckCheck, Ellipsis, ListX, MailOpen, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { formatFullMoment, formatShortDate, formatTime, formatWeekdayTime } from '../../lib/dates'
import { giveFocus } from '../../lib/focus-ring'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { messageWidth, storedMessageWidth, storeMessageWidth } from '../../lib/message-width'
import { groupByDay, isUnread, notificationsPath, showOlder, useDeleteNotifications, useIsMuted, useMarkNotificationsRead, useNotificationSenders, useShownNotifications, useSourceMute, type DayGroup, type NotificationScope } from '../../lib/notifications'
import { useProjects } from '../../lib/projects'
import { rootScale } from '../../lib/root-scale'
import { useRovingFocus } from '../../lib/roving-focus'
import { layerOpen } from '../../lib/shortcuts'
import { Logo } from '../Logo'
import {
  BarPiece, ConfirmDialog, ContextMenuItem, ContextMenuSeparator, IconButton, ListCard, ListCards, ListRow, Menu, MenuItem, MenuSeparator, MoreLine, Page, PageBar, PageBody, PageState, Tag,
  type BarKey, type EmptyPage, type PageTab,
} from '../ui'
import { describeKeptNotification, describeSender, senderDeletion, speakerName } from './describe'
import { MessagePane } from './MessagePane'
import { SpeakerMark } from './SpeakerMark'

type Tab = 'all' | 'unread' | 'messages' | 'alerts'

const DAYS: Record<DayGroup, MessageKey> = {
  today: 'notifications.day.today',
  yesterday: 'notifications.day.yesterday',
  week: 'notifications.day.week',
  older: 'notifications.day.older',
}

/** The day is in the group's name: a line only says what is left to know. */
const TIMES: Record<DayGroup, (at: number) => string> = {
  today: formatTime,
  yesterday: formatTime,
  week: formatWeekdayTime,
  older: formatShortDate,
}

/** What a deletion takes, once it needs a question first. */
type Asked = { what: 'read'; count: number } | { what: 'sender'; key: string; count: number }

const lineOf = (id: string) => document.querySelector<HTMLElement>(`[data-notification="${CSS.escape(id)}"] .desk-open`)

/**
 * The Notifications space beside the navigation: the list in the page, who speaks in the column
 * (`NotificationsColumn`), and the message one opens beside the list. Nothing opens by itself, since
 * opening a message reads it. The sender and the tab are in the address, and stay while one goes from
 * message to message.
 */
export function DeskNotifications({ id }: { id: string | null }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const sender = params.get('from')
  const filter = notificationListFilterSchema.safeParse(params.get('show')).data ?? null
  const scope = useMemo<NotificationScope>(() => ({ sender, filter }), [sender, filter])
  const { history, rows, drop } = useShownNotifications(scope)
  const { data: senders } = useNotificationSenders()
  const { data: projects } = useProjects()
  const muted = useIsMuted()
  const markRead = useMarkNotificationsRead()
  const remove = useDeleteNotifications()
  const [asked, setAsked] = useState<Asked | null>(null)
  const { box, size, over, setWidth, reset } = useMessageBox(id !== null)
  // The arrows go through the whole list, from one day to the next.
  const lines = useRovingFocus<HTMLDivElement>({ rows: '.desk-row', others: true })

  const from = sender ? senders?.find((entry) => entry.key === sender) : undefined
  const counted = sender ? (from ? [from] : []) : senders ?? []
  const sum = (field: 'total' | 'unread' | 'read') => counted.reduce((total, entry) => total + entry[field], 0)
  const project = (projectId: string | null) => (projectId ? projects?.find((entry) => entry.id === projectId) : undefined)

  const close = useCallback(() => {
    if (id === null) return
    navigate(notificationsPath(scope))
    giveFocus(lineOf(id))
  }, [id, navigate, scope])

  // From anywhere in the page; what stands over it closes first.
  useEffect(() => {
    if (id === null) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || layerOpen()) return
      close()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [id, close])

  /** Deletes, leaves the message when it goes with the rest, and gives the focus to the line that comes next. */
  const erase = (body: DeleteNotificationsBody, goes: (entry: NotificationDto) => boolean) => {
    const at = rows.findIndex(goes)
    const next = rows.slice(at).find((entry) => !goes(entry)) ?? rows.slice(0, at).findLast((entry) => !goes(entry))
    remove.mutate(body, {
      onSuccess: () => {
        setAsked(null)
        const open = id === null ? undefined : rows.find((entry) => entry.id === id)
        const closes = id !== null && (open ? goes(open) : 'ids' in body && body.ids.includes(id))
        drop(goes)
        if (closes) navigate(notificationsPath(scope), { replace: true })
        requestAnimationFrame(() => { if (next && (closes || !document.activeElement?.closest('[data-notification], [data-message-pane]'))) giveFocus(lineOf(next.id)) })
      },
    })
  }
  const deleteOne = (one: string) => erase({ ids: [one] }, (entry) => entry.id === one)
  const askSender = (key: string) => setAsked({ what: 'sender', key, count: senders?.find((entry) => entry.key === key)?.total ?? 0 })
  const confirmed = () => {
    if (asked?.what === 'sender') erase({ sender: asked.key }, (entry) => entry.sender === asked.key)
    else erase(sender ? { read: true, sender } : { read: true }, (entry) => !isUnread(entry))
  }

  const mute = useSourceMute(from?.latest.source ?? null)
  const named = from ? describeSender(from, t) : null
  const FromIcon = named?.icon
  const unread = sum('unread')
  const read = sum('read')
  const keys: BarKey[] = [
    {
      id: 'read-all', icon: <CheckCheck size={18} />, label: t('notifications.page.markAllRead'), disabled: unread === 0, busy: markRead.isPending,
      onSelect: () => markRead.mutate(sender ? { sender } : { all: true }, { onSuccess: () => drop(() => filter === 'unread') }), data: { 'data-notification-read-all': '' },
    },
    ...(mute ? [{
      id: 'mute', icon: mute.muted ? <BellOff size={18} /> : <Bell size={18} />, label: t(mute.muted ? 'notifications.mute.restore' : 'notifications.mute.silence'), busy: mute.busy,
      onSelect: mute.toggle, data: { 'data-notification-mute': mute.muted ? 'muted' : 'on' },
    }] : []),
    // Beside an open message there may be no room for these two and the tabs: they go to « Plus » first.
    {
      id: 'delete-read', pinned: true, icon: <Trash2 size={18} />, label: t('notifications.delete.read'), disabled: read === 0,
      onSelect: () => setAsked({ what: 'read', count: read }), data: { 'data-notification-delete-read': '' },
    },
    { id: 'settings', pinned: true, icon: <SlidersHorizontal size={18} />, label: t('notifications.column.settings'), to: '/settings/notifications' },
  ]
  const tabs: PageTab<Tab>[] = [
    { value: 'all', label: t('notifications.filter.all') },
    { value: 'unread', label: t('notifications.filter.unread'), count: unread || undefined },
    { value: 'messages', label: t('notifications.filter.messages') },
    { value: 'alerts', label: t('notifications.filter.alerts') },
  ]
  const empty: EmptyPage = filter === 'unread'
    ? { icon: <CheckCheck />, title: t('notifications.filter.unreadEmpty'), text: t('notifications.filter.unreadHint') }
    : { icon: <Bell />, title: t(filter || sender ? 'notifications.filter.empty' : 'notifications.page.none'), text: t('notifications.page.emptyHint', { days: NOTIFICATION_RETENTION_DAYS }) }

  const page = (
    <Page className="min-w-0 flex-1">
      <PageBar<Tab>
        mark={!sender ? <Bell size={20} /> : FromIcon ? <FromIcon size={20} /> : named ? <Logo size={20} /> : <Bell size={20} />}
        context={sender ? <>
          <BarPiece to={notificationsPath({ sender: null, filter })}>{t('notifications.page.title')}</BarPiece>
          {from && project(from.latest.projectId) ? <BarPiece secondary>{project(from.latest.projectId)!.name}</BarPiece> : null}
        </> : undefined}
        belongs={sender ? t('notifications.page.title') : undefined}
        title={named?.name ?? t('notifications.page.title')}
        hint={sender ? undefined : t('notifications.page.hint', { days: NOTIFICATION_RETENTION_DAYS })}
        tabs={tabs} tab={filter ?? 'all'} onTab={(next) => navigate(notificationsPath({ sender, filter: next === 'all' ? null : next }, id ?? undefined), { replace: true })}
        tabsLabel={t('notifications.filter.label')}
        keys={keys}
      />
      <PageBody memory={`notifications:${sender ?? ''}:${filter ?? ''}`} onRefresh={() => history.refetch()}>
        <PageState query={history} rows={6} tall failed={t('notifications.page.failed')} icon={<Bell />} empty={rows.length === 0 && empty}>
          <div ref={lines}>
            <ListCards data-notification-list>
              {groupByDay(rows).map(({ group, rows: some }, index, groups) => (
                <ListCard key={group} title={t(DAYS[group])} foot={index === groups.length - 1 && history.hasNextPage ? (
                  <MoreLine busy={history.isFetchingNextPage} onClick={() => void showOlder(history)}>{t('notifications.page.more')}</MoreLine>
                ) : undefined}>
                  {some.map((entry) => (
                    <MessageRow
                      key={entry.id} notification={entry} time={TIMES[group](entry.updatedAt)} to={notificationsPath(scope, entry.id)} replace={id !== null} current={entry.id === id}
                      // A silenced source interrupts nothing, the unread mark included.
                      unread={isUnread(entry) && !muted(entry.source)} alone={sender !== null} project={project(entry.projectId)}
                      sender={senders?.find((one) => one.key === entry.sender)}
                      onRead={() => markRead.mutate({ ids: [entry.id] })} onDelete={() => deleteOne(entry.id)} onDeleteSender={() => askSender(entry.sender)}
                    />
                  ))}
                </ListCard>
              ))}
            </ListCards>
          </div>
        </PageState>
      </PageBody>
    </Page>
  )

  return (
    <div ref={box} className="relative flex h-full min-h-0 overflow-hidden">
      {page}
      {id !== null && size ? (
        <MessagePane
          id={id} size={size} reset={reset} onWidth={setWidth} listed={rows.find((entry) => entry.id === id)} senders={senders} covers={over}
          onClose={close} onDelete={() => deleteOne(id)} onDeleteSender={askSender} removal={remove}
        />
      ) : null}
      <ConfirmDialog
        open={asked !== null}
        onOpenChange={(open) => { if (!open) { setAsked(null); remove.reset() } }}
        title={asked?.what === 'read'
          ? t(asked.count === 1 ? 'notifications.delete.readOne' : 'notifications.delete.readCount', { count: asked.count })
          : t('notifications.delete.sourceConfirm', { count: asked?.count ?? 0 })}
        confirmLabel={t('notifications.delete.one')}
        tone="critical"
        busy={remove.isPending}
        onConfirm={confirmed}
      >
        <p className="text-ink">{t(asked?.what === 'read' ? 'notifications.delete.readHint' : 'notifications.delete.filesGo')}</p>
        {remove.error ? <p role="alert" className="text-critical">{remove.error.message}</p> : null}
      </ConfirmDialog>
    </div>
  )
}

/** The room there is for a message beside the list, and the width its reader gave it. */
function useMessageBox(open: boolean) {
  const [node, box] = useState<HTMLDivElement | null>(null)
  const [page, setPage] = useState(0)
  const [wanted, setWanted] = useState(storedMessageWidth)
  useLayoutEffect(() => {
    if (!node) return
    const measure = () => setPage(node.clientWidth / rootScale())
    measure()
    const sizes = new ResizeObserver(measure)
    sizes.observe(node)
    return () => sizes.disconnect()
  }, [node])
  const size = page > 0 ? messageWidth(page, wanted) : null
  const reset = page > 0 ? messageWidth(page, null).width : 0
  const setWidth = useCallback((width: number, settled: boolean) => {
    // Back at its first width, it follows the window again.
    const kept = Math.abs(width - reset) < 1 ? null : width
    setWanted(kept)
    if (settled) storeMessageWidth(kept)
  }, [reset])
  return { box, size: open ? size : null, over: size !== null && !size.beside, setWidth, reset }
}

/** One message: what happened, from whom and what about, then when. Its surface opens it, which reads it. */
function MessageRow({ notification, time, to, replace, current, unread, alone, project, sender, onRead, onDelete, onDeleteSender }: {
  notification: NotificationDto
  time: string
  to: string
  replace: boolean
  current: boolean
  unread: boolean
  /** The list holds one sender: naming it on every line says nothing. */
  alone: boolean
  project: ProjectDto | undefined
  sender: NotificationSenderDto | undefined
  onRead: () => void
  onDelete: () => void
  onDeleteSender: () => void
}) {
  const t = useTranslate()
  const mute = useSourceMute(notification.source)
  const view = describeKeptNotification(notification, t)
  const Icon = view.icon
  const speaker = speakerName(notification, sender, t)
  const ownWords = [view.headline, notification.data?.kind === 'notice' ? null : view.detail].filter((line) => line && line !== speaker)
  const items = { unread, mute, sender, onRead, onDelete, onDeleteSender }
  return (
    <ListRow
      to={to} replace={replace} className="desk-message"
      data-notification={notification.id} data-notification-row={notification.kind} data-unread={unread || undefined} aria-current={current ? 'true' : undefined}
      icon={<Icon size={16} />}
      title={<>{view.title}{/* Held at the left of the line: at the end of a title cut short it would widen the page. */unread ? <span className="sr-only left-0">, {t('wall.tile.unread')}</span> : null}</>}
      tag={<>
        {/* A repeat sent again counts here rather than stacking rows. */}
        {notification.repeatCount > 1 ? (
          <span role="img" aria-label={t('notifications.repeats.short', { count: notification.repeatCount })} className="desk-message-times" data-notification-repeats="">×{notification.repeatCount}</span>
        ) : null}
        {notification.resolvedAt !== null ? <Tag tone="positive">{t('notifications.state.resolved')}</Tag> : null}
      </>}
      detail={<>
        {!alone && notification.sender !== SILLAGE_SENDER && speaker !== view.title ? <span className="desk-message-from truncate">{speaker}</span> : null}
        <span className="truncate">{ownWords.join(' · ')}</span>
      </>}
      trailing={<>
        <span className="desk-message-end">
          {alone ? null : <SpeakerMark project={project} size={20} />}
          <time dateTime={new Date(notification.updatedAt).toISOString()} aria-label={formatFullMoment(notification.updatedAt)}>{time}</time>
        </span>
        <span className="desk-message-keys">
          {unread ? <IconButton size="sm" label={t('review.read.mark')} onClick={onRead} data-notification-read=""><MailOpen size={16} /></IconButton> : null}
          <Menu trigger={<IconButton size="sm" label={t('session.tile.actions')} data-notification-menu=""><Ellipsis size={16} /></IconButton>}>
            <MessageItems {...items} kit={MENU} />
          </Menu>
        </span>
      </>}
      menu={<MessageItems {...items} kit={CONTEXT} />}
    />
  )
}

const MENU = { Item: MenuItem, Line: MenuSeparator }
const CONTEXT = { Item: ContextMenuItem, Line: ContextMenuSeparator }

/** What can be done with a message, from its menu and from a right click: the two are not made of the same parts. */
function MessageItems({ kit: { Item, Line }, unread, mute, sender, onRead, onDelete, onDeleteSender }: {
  kit: typeof MENU | typeof CONTEXT
  unread: boolean
  mute: ReturnType<typeof useSourceMute>
  sender: NotificationSenderDto | undefined
  onRead: () => void
  onDelete: () => void
  onDeleteSender: () => void
}) {
  const t = useTranslate()
  return (
    <>
      {unread ? <Item icon={<MailOpen size={16} />} onSelect={onRead}>{t('review.read.mark')}</Item> : null}
      {mute ? <Item icon={mute.muted ? <Bell size={16} /> : <BellOff size={16} />} disabled={mute.busy} onSelect={mute.toggle}>{t(mute.muted ? 'notifications.mute.restore' : 'notifications.mute.silence')}</Item> : null}
      {unread || mute ? <Line /> : null}
      <Item icon={<Trash2 size={16} />} onSelect={onDelete}>{t('notifications.delete.this')}</Item>
      {/* A source gone wrong is cleaned up from any of its messages, whatever each one says. */}
      {sender && sender.total > 1 ? <Item icon={<ListX size={16} />} tone="critical" onSelect={onDeleteSender}>{senderDeletion(sender, t)}</Item> : null}
    </>
  )
}
