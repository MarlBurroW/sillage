import { SILLAGE_SENDER, notificationListFilterSchema, type NotificationSenderDto } from '@sillage/protocol'
import { BellOff, Inbox } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { locale, useTranslate } from '../../lib/i18n'
import { notificationsPath, useNotificationSenders } from '../../lib/notifications'
import { useProjects } from '../../lib/projects'
import { Logo } from '../Logo'
import { describeSender } from '../notifications/describe'
import { SideHeading, SideLink, SideList } from '../ui'
import { LoadError } from '../ui/Loading'
import { ColumnHead, useColumnScroll } from './chrome'

interface Speaker extends NotificationSenderDto {
  name: string
  icon: ReturnType<typeof describeSender>['icon']
}

/**
 * Who speaks: everything that comes in, Sillage itself, then each task, session or profile under its
 * project. The messages are in the page (`DeskNotifications`). What asks for an answer is not here:
 * a waiting session or a decision is a row in Activity, where it is answered.
 */
export function NotificationsColumn() {
  const t = useTranslate()
  const list = useColumnScroll('notifications')
  const { data: senders, errorUpdateCount, refetch } = useNotificationSenders()
  const { data: projects = [] } = useProjects()
  const [params] = useSearchParams()
  const chosen = params.get('from')
  const filter = notificationListFilterSchema.safeParse(params.get('show')).data ?? null

  const collator = new Intl.Collator(locale(), { sensitivity: 'base', numeric: true })
  // By name rather than by date: a line keeps its place, whoever speaks next.
  const speakers: Speaker[] = (senders ?? []).filter((sender) => sender.key !== SILLAGE_SENDER)
    .map((sender) => ({ ...sender, ...describeSender(sender, t) }))
    .sort((a, b) => collator.compare(a.name, b.name))
  const known = new Set(projects.map(({ id }) => id))
  const groups = [
    ...projects.map(({ id, name }) => ({ id, name, speakers: speakers.filter((sender) => sender.latest.projectId === id) })),
    // Personal tasks, discussions and browser profiles.
    { id: 'personal', name: t('settings.group.personal'), speakers: speakers.filter(({ latest }) => latest.projectId === null || !known.has(latest.projectId)) },
  ].filter((group) => group.speakers.length > 0)

  const line = (sender: string | null, name: string, icon: Speaker['icon'], unread: number, muted = false) => {
    const Icon = icon
    return (
      <SideLink
        key={sender ?? ''} to={notificationsPath({ sender, filter })} aria-current={chosen === sender ? 'page' : 'false'} data-notification-sender={sender ?? ''} data-off={muted || undefined}
        icon={sender === null ? <Inbox size={16} /> : Icon ? <Icon size={16} /> : <Logo size={16} />}
        count={unread || undefined}
        dot={muted ? <BellOff size={14} role="img" aria-label={t('notifications.sender.muted')} className="shrink-0 text-ink-faint" /> : undefined}
      >
        {name}
      </SideLink>
    )
  }

  return (
    <>
      <ColumnHead title={t('notifications.page.title')} />
      <div ref={list} className="nav-column-scroll desk-senders" data-nav-notifications>
        <SideList>
          {line(null, t('notifications.sender.all'), null, (senders ?? []).reduce((total, sender) => total + sender.unread, 0))}
          {line(SILLAGE_SENDER, 'Sillage', null, senders?.find((sender) => sender.key === SILLAGE_SENDER)?.unread ?? 0)}
        </SideList>
        {/* Every failure counts: a read that is trying again would show a blank column. */}
        {!senders && errorUpdateCount > 0 ? <LoadError retry={refetch} /> : null}
        {groups.map((group) => (
          <section key={group.id} aria-label={group.name}>
            <SideHeading>{group.name}</SideHeading>
            <SideList>{group.speakers.map((sender) => line(sender.key, sender.name, sender.icon, sender.unread, sender.muted))}</SideList>
          </section>
        ))}
      </div>
    </>
  )
}
