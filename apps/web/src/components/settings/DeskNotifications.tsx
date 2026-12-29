import type { NotificationKind, PushDeliveryDto, PushDeviceDto } from '@sillage/protocol'
import { toastPrefs } from '@sillage/protocol'
import { Bell, BellOff, CalendarClock, CalendarX2, Check, CheckCheck, CircleAlert, Cpu, Database, Download, GitPullRequest, Globe, Hand, KeyRound, Laptop, MemoryStick, Minus, Scale, Send, Smartphone, SquareTerminal, Tablet, TimerReset, Trash2, Volume2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useAwaitedCount } from '../../lib/awaited-count'
import { formatDate } from '../../lib/dates'
import { useFeature, useUpdateFeatures } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { useCapability, useInstance } from '../../lib/instance'
import { useNow } from '../../lib/now'
import { pushAvailability, usePushDevices, usePushStatus, usePushTest, useRemovePushDevice, useSendPushTest, useSubscribePush, useUnsubscribePush } from '../../lib/push'
import { useCurrentUser } from '../../lib/session'
import { useUpdateNotificationPrefs, useUpdateToastPrefs, useUserSettings } from '../../lib/user-settings'
import { GROUPS, KINDS, SERVICES, describeDevice, iosOutsideHomeScreen } from '../PushControls'
import { Button, ConfirmDialog, DataTable, IconButton, InfoHint, ListBones, ListCard, ListCards, ListRow, PageNotice, PageState, RowCause, SaveSay, Segmented, Switch, TableGroup, Tabs, Tag, Tooltip, buttonClass, useSaveState } from '../ui'
import { useSettingsTab } from './settings-tab'
import { SettingsGroup, SettingsHeader, SettingsRow } from './SettingsKit'

type Tab = 'alerts' | 'devices'

/**
 * Settings › Notifications on larger screens: one table for what alerts the account, a line per kind
 * and a column per place, and one tab for the devices that receive it. Same choices, same words and
 * same order as on a phone (`NotificationsSection`), where each kind has its own block.
 */
export function DeskNotifications() {
  const t = useTranslate()
  const webPush = useCapability('webPush')
  const [tab, open] = useSettingsTab<Tab>(webPush ? ['alerts', 'devices'] : ['alerts'])
  const { data: devices } = usePushDevices(webPush)
  const count = useAwaitedCount('pushDevices', devices?.devices.length)
  return (
    <>
      <SettingsHeader
        title={t('settings.section.notifications')}
        description={t(webPush ? 'settings.notifications.description' : 'settings.notifications.descriptionToasts')}
        hint={t(webPush ? 'settings.notifications.hint' : 'settings.notifications.hintToasts')}
      />
      {webPush ? (
        <Tabs label={t('settings.section.notifications')} value={tab} onChange={open}
          tabs={[{ value: 'alerts', label: t('settings.notifications.tab.alerts') }, { value: 'devices', label: t('settings.notifications.tab.devices'), count }]}>
          {tab === 'alerts' ? <Alerts onDevices={() => open('devices')} /> : <Devices />}
        </Tabs>
      ) : <Alerts />}
    </>
  )
}

const ICONS: Record<NotificationKind, ReactNode> = {
  decision: <Scale size={16} />,
  cliRequest: <Hand size={16} />,
  turnCompleted: <CheckCheck size={16} />,
  notice: <CalendarClock size={16} />,
  pullRequest: <GitPullRequest size={16} />,
  scheduleFailed: <CalendarX2 size={16} />,
  usageLimit: <TimerReset size={16} />,
  sessionMemory: <MemoryStick size={16} />,
  browserSite: <Globe size={16} />,
  terminal: <SquareTerminal size={16} />,
  credentialExpiry: <KeyRound size={16} />,
  update: <Download size={16} />,
  storage: <Database size={16} />,
  serverMemory: <Cpu size={16} />,
}

type Alert = (typeof KINDS)[number]

/** The two columns of switches, which give way to the names when the page is narrow. */
const SWITCHES = 'clamp(5.5rem, 16cqi, 7rem)'

/** What only administrators receive comes from the server itself: a group of its own here, where one has the room. */
const sectionOf = (alert: Alert) => alert.admin ? 'server' : alert.group

/** `NotificationAlerts` of a phone, as a table: one Tab stop for its thirty switches, the arrows from one to the next. */
function Alerts({ onDevices }: { onDevices?: () => void }) {
  const t = useTranslate()
  const webPush = useCapability('webPush')
  const { data: settings } = useUserSettings()
  const { data: user } = useCurrentUser()
  const watchPRs = useFeature('pullRequestWatch')
  const pushes = useFeature('phoneNotifications')
  const updateDevices = useUpdateNotificationPrefs()
  const updateToasts = useUpdateToastPrefs()
  const { data: devices, isPending, failureCount } = usePushDevices(webPush)
  const [touched, setTouched] = useState<{ kind: NotificationKind; devices: boolean } | null>(null)
  const save = touched?.devices ? updateDevices : updateToasts
  const { state } = useSaveState({ busy: save.isPending, failed: save.isError })
  // What it says over the table depends on the devices: both come at once, unless these cannot be had.
  if (!settings || (webPush && pushes && pushAvailability() === 'ok' && isPending && failureCount === 0)) return <ListBones table rows={12} />

  const prefs = settings.notifications
  const toasts = toastPrefs(settings)
  const rows = KINDS.filter((entry) => (!entry.admin || user?.isAdmin) && (webPush || !entry.noToast) && (entry.kind !== 'pullRequest' || watchPRs))
    .sort((a, b) => Number(sectionOf(a) === 'server') - Number(sectionOf(b) === 'server'))
  const groupOf = (alert: Alert) => {
    const { hint, place, title } = GROUPS.find((group) => group.id === alert.group)!
    const server = sectionOf(alert) === 'server'
    return {
      label: t(server ? 'push.prefs.group.server' : title), hint: t(server ? 'push.prefs.group.server.hint' : hint),
      // Where the items live, by the heading; the columns say where the alerts show up.
      aside: (
        <Link to={place.to} data-alert-place={sectionOf(alert)} className="inline-flex shrink-0 items-center gap-1 rounded text-xs font-normal normal-case tracking-normal text-ink-faint hover:text-ink">
          {t('push.prefs.keptIn', { place: t(place.label) })}
        </Link>
      ),
    }
  }
  const first = groupOf(rows[0]!)
  const cell = (entry: Alert, place: 'app' | 'devices') => {
    const forDevices = place === 'devices'
    return (
      <span data-alert-cell={place} className="contents">
        <Switch checked={(forDevices ? prefs : toasts)[entry.kind]} disabled={forDevices && !pushes}
          label={t('push.prefs.cell', { kind: t(entry.label), place: t(`push.prefs.column.${place}`) })}
          onCheckedChange={(value) => {
            setTouched({ kind: entry.kind, devices: forDevices })
            if (forDevices) updateDevices.mutate({ ...prefs, [entry.kind]: value })
            else updateToasts.mutate({ ...toasts, [entry.kind]: value })
          }} />
      </span>
    )
  }

  return (
    <ListCards data-notification-alerts="">
      {/* Nothing reaches a device until one subscribes: say so where the devices column is read. */}
      {webPush && !pushes ? (
        <PageNotice box tone="info" icon={<BellOff size={16} className="text-ink-faint" />} action={<Button size="low" variant="secondary" onClick={onDevices}>{t('push.prefs.devicesOff.open')}</Button>}>{t('push.prefs.devicesOff')}</PageNotice>
      ) : webPush && devices && devices.devices.length === 0 && pushAvailability() === 'ok' ? (
        <PageNotice box tone="info" icon={<BellOff size={16} className="text-ink-faint" />} action={<Button size="low" variant="secondary" onClick={onDevices}>{t('push.prefs.noDevice.open')}</Button>}>{t('push.prefs.noDevice')}</PageNotice>
      ) : null}
      <ListCard content="bare">
        <DataTable label={t('settings.section.notifications')} rows={rows} rowKey={(entry) => entry.kind}
          columns={[
            { id: 'icon', label: t('push.prefs.group.questions'), silent: true, width: '1rem', cell: (entry) => <span aria-hidden="true" className="text-ink-soft">{ICONS[entry.kind]}</span> },
            {
              id: 'name', ...first, width: 'minmax(0, 1fr)',
              cell: (entry) => <><span className="truncate text-sm font-medium text-ink @max-[40rem]/desk-body:whitespace-normal">{t(entry.label)}</span><InfoOf entry={entry} />{touched?.kind === entry.kind ? <span className="ml-auto"><SaveSay state={state} /></span> : null}</>,
            },
            {
              id: 'app', label: t('push.prefs.column.app'), hint: t('push.prefs.column.app.hint'), width: SWITCHES, align: 'center',
              cell: (entry) => entry.noToast
                ? <Tooltip label={t('push.prefs.noToast')}><span role="img" aria-label={t('push.prefs.noToast')} data-alert-cell="app" className="text-ink-faint"><Minus size={16} aria-hidden="true" /></span></Tooltip>
                : cell(entry, 'app'),
            },
            ...(webPush ? [{ id: 'devices', label: t('push.prefs.column.devices'), hint: t('push.prefs.column.devices.hint'), width: SWITCHES, align: 'center' as const, cell: (entry: Alert) => cell(entry, 'devices') }] : []),
          ]}
          before={(entry) => {
            const at = rows.indexOf(entry)
            return at > 0 && sectionOf(rows[at - 1]!) !== sectionOf(entry) ? <TableGroup {...groupOf(entry)} /> : null
          }}
          below={(entry) => touched?.kind === entry.kind && save.isError ? <RowCause live tone="critical">{save.error.message}</RowCause> : null} />
      </ListCard>
      <SettingsGroup>
        <SettingsRow icon={<Volume2 size={16} />} title={t('push.prefs.sounds')} hint={t('push.prefs.sounds.hint')}>
          <Link to="/settings/sons" className={buttonClass({ variant: 'secondary', size: 'sm' })}>{t('push.prefs.sounds.open')}</Link>
        </SettingsRow>
      </SettingsGroup>
    </ListCards>
  )
}

function InfoOf({ entry }: { entry: Alert }) {
  const t = useTranslate()
  return <InfoHint label={t(entry.label)}>{t(entry.hint)}</InfoHint>
}

/** A laptop, a phone or a tablet, from the user agent it subscribed with. */
function deviceIcon(userAgent: string | null): ReactNode {
  if (/iPad|Tablet/.test(userAgent ?? '')) return <Tablet size={16} />
  return /iPhone|Android|Mobile/.test(userAgent ?? '') ? <Smartphone size={16} /> : <Laptop size={16} />
}

/** The devices that receive pushes: the switch over all of them, this one, the account's others, and a test. */
function Devices() {
  const t = useTranslate()
  const on = useFeature('phoneNotifications')
  const features = useUpdateFeatures()
  const { data: instance } = useInstance()
  const devices = usePushDevices(true)
  const remove = useRemovePushDevice()
  const [leaving, setLeaving] = useState<PushDeviceDto | null>(null)
  const send = useSendPushTest()
  const { data: test } = usePushTest(send.data?.id ?? null)
  const outcomes = new Map(test?.deliveries?.map((delivery) => [delivery.endpoint, delivery]))
  const here = (device: PushDeviceDto) => device.endpoint === devices.data?.current
  return (
    <ListCards>
      <SettingsGroup>
        {instance ? (
          <SettingsRow icon={<Bell size={16} />} title={t('features.phoneNotifications')} hint={t('features.phoneNotifications.hint')} save={features}>
            <span data-feature-switch="phoneNotifications" className="contents">
              <Switch checked={on} label={t('features.phoneNotifications')} disabled={features.isPending} onCheckedChange={(next) => features.mutate({ phoneNotifications: next })} />
            </span>
          </SettingsRow>
        ) : null}
        <ThisDevice />
      </SettingsGroup>
      <PageState query={devices} rows={2} tall failed={t('push.devices.loadError')} icon={<Smartphone size={22} />}
        empty={devices.data?.devices.length === 0 && { icon: <BellOff size={22} />, title: t('push.devices.none.title'), text: t('push.devices.none.text') }}>
        {({ devices: list }) => <>
          <ListCard title={t('push.devices.title')} count={list.length} hint={t('push.devices.hint')} oneStop>
            {list.map((device) => {
              const outcome = outcomes.get(device.endpoint)
              return (
                <ListRow key={device.endpoint} icon={deviceIcon(device.userAgent)} title={describeDevice(device.userAgent)} off={!on}
                  tag={here(device) ? <Tag>{t('push.thisDevice')}</Tag> : null}
                  detail={t('push.devices.since', { service: SERVICES[device.service], date: formatDate(device.createdAt) })}
                  value={outcome ? <Outcome delivery={outcome} /> : null}
                  trailing={<IconButton size="sm" label={t('push.devices.remove')} disabled={remove.isPending} onClick={() => { remove.reset(); setLeaving(device) }}><Trash2 size={16} /></IconButton>}
                  below={outcome?.outcome === 'failed' ? <RowCause live tone="critical">{[outcome.status, outcome.reason].filter(Boolean).join(', ') || t('push.test.outcome.failed')}</RowCause> : null} />
              )
            })}
          </ListCard>
          <Trial on={on} send={send} deliveries={test?.deliveries ?? null} known={list} />
        </>}
      </PageState>
      <ConfirmDialog open={leaving !== null} onOpenChange={(open) => { if (!open) setLeaving(null) }} tone="critical" busy={remove.isPending}
        title={leaving && here(leaving) ? t('push.devices.remove.here') : t('push.devices.remove.title', { device: describeDevice(leaving?.userAgent ?? null) })}
        confirmLabel={t(leaving && here(leaving) ? 'push.disable.short' : 'push.devices.remove.action')}
        onConfirm={() => { if (leaving) remove.mutate(leaving.endpoint, { onSuccess: () => setLeaving(null) }) }}>
        <p>{t('push.devices.remove.text')}</p>
        {remove.isError ? <PageNotice box tone="critical">{remove.error.message}</PageNotice> : null}
      </ConfirmDialog>
    </ListCards>
  )
}

function Outcome({ delivery }: { delivery: PushDeliveryDto }) {
  const t = useTranslate()
  return (
    <span role="status" className="inline-flex items-center gap-1.5 text-xs">
      {delivery.outcome === 'sent' ? <Check size={14} aria-hidden="true" className="text-positive" /> : <CircleAlert size={14} aria-hidden="true" className="text-critical" />}
      {t(`push.test.outcome.${delivery.outcome}`)}
    </span>
  )
}

/** This device is always a line, whatever the list holds: on, off, or why it cannot be. */
function ThisDevice() {
  const t = useTranslate()
  const availability = pushAvailability()
  const { data: status } = usePushStatus(true)
  const { data: devices } = usePushDevices(true)
  const subscribe = useSubscribePush()
  const unsubscribe = useUnsubscribePush()
  const subscribed = Boolean(devices?.current && devices.devices.some((device) => device.endpoint === devices.current))
  const busy = subscribe.isPending || unsubscribe.isPending
  const blocked = availability === 'insecure' ? t('push.insecure')
    : availability === 'unsupported' ? t(iosOutsideHomeScreen() ? 'push.iosHomeScreen' : 'push.unsupported')
    : !subscribed && Notification.permission === 'denied' ? t('push.permission.blocked') : null
  const error = subscribe.error ?? unsubscribe.error
  const device = describeDevice(navigator.userAgent)
  return (
    <SettingsRow icon={deviceIcon(navigator.userAgent)} title={t('push.thisDevice')} hint={t('push.description')}
      detail={blocked ? device : devices ? t(subscribed ? 'push.thisDevice.on' : 'push.thisDevice.off', { device }) : device}
      below={blocked ? <RowCause>{blocked}</RowCause> : error ? <RowCause live tone="critical">{error.message}</RowCause> : null}>
      {subscribed ? <Button size="sm" variant="secondary" busy={busy} onClick={() => { subscribe.reset(); unsubscribe.mutate() }}>{t('push.disable.short')}</Button>
        : <Button size="sm" variant="secondary" busy={busy} disabled={!status || blocked !== null} onClick={() => { unsubscribe.reset(); if (status) subscribe.mutate(status.publicKey) }}>{t('push.enable.short')}</Button>}
    </SettingsRow>
  )
}

function Trial({ on, send, deliveries, known }: { on: boolean; send: ReturnType<typeof useSendPushTest>; deliveries: PushDeliveryDto[] | null; known: PushDeviceDto[] }) {
  const t = useTranslate()
  const [delay, setDelay] = useState('10')
  const waiting = Boolean(send.data && !deliveries)
  const now = useNow(1_000, waiting)
  const left = Math.max(0, Math.round(((send.data?.sendAt ?? 0) - now) / 1000))
  // A device whose subscription had expired is no longer in the list, which could say it.
  const gone = deliveries?.filter((delivery) => delivery.outcome === 'removed' && !known.some((device) => device.endpoint === delivery.endpoint)) ?? []
  return (
    <ListCard title={t('push.test.group')}>
      <ListRow icon={<Send size={16} />} title={t('push.test.title')} hint={t('push.test.hint')} off={!on}
        trailing={<>
          <Segmented label={t('push.test.when')} value={delay} onChange={setDelay} className="mr-2" options={['0', '10', '30'].map((value) => ({ value, label: value === '0' ? t('push.test.now') : t('push.test.seconds', { count: Number(value) }) }))} />
          <Button size="sm" variant="secondary" disabled={!on || send.isPending || waiting} busy={send.isPending} aria-label={waiting ? undefined : t('push.test.send')} onClick={() => send.mutate(Number(delay))}>
            {waiting ? t('push.test.in', { seconds: left }) : t('push.test.send.short')}
          </Button>
        </>}
        below={waiting && left > 0 ? <RowCause live tone="info">{t('push.test.waiting', { seconds: Math.round(((send.data?.sendAt ?? 0) - (send.submittedAt ?? 0)) / 1000) })}</RowCause>
          : send.isError ? <RowCause live tone="critical">{send.error.message}</RowCause>
          : deliveries?.length === 0 ? <RowCause live>{t('push.test.noDevice')}</RowCause>
          : gone.length > 0 ? gone.map((delivery) => <RowCause key={delivery.endpoint} live>{t('push.test.removed', { service: SERVICES[delivery.service] })}</RowCause>) : null} />
    </ListCard>
  )
}
