import { Activity, AppWindow, Bell, BellOff, BellRing, Send, Smartphone, Trash2, Volume2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { toastPrefs, type NotificationKind, type PushDeliveryDto, type PushDeviceDto, type PushServiceKind } from '@sillage/protocol'
import { ApiRequestError } from '../lib/api'
import { formatDate } from '../lib/dates'
import { useTranslate, type MessageKey } from '../lib/i18n'
import {
  pushAvailability,
  usePushDevices,
  usePushStatus,
  usePushTest,
  useRemovePushDevice,
  useSendPushTest,
  useSubscribePush,
  useUnsubscribePush,
} from '../lib/push'
import { useUpdateNotificationPrefs, useUpdateToastPrefs, useUserSettings } from '../lib/user-settings'
import { useFeature } from '../lib/features'
import { useCapability } from '../lib/instance'
import { useCurrentUser } from '../lib/session'
import { Badge, Banner, Button, IconButton, Select, Switch } from './ui'
import { SettingsGroup, SettingsRow } from './settings/SettingsKit'

export const SERVICES: Record<PushServiceKind, string> = {
  apple: 'Apple',
  google: 'Google',
  mozilla: 'Mozilla',
  microsoft: 'Microsoft',
  other: '—',
}

/** Operating system and browser from the subscribed device's user agent. */
export function describeDevice(userAgent: string | null): string {
  if (!userAgent) return '?'
  const os = /iPhone/.test(userAgent)
    ? 'iPhone'
    : /iPad/.test(userAgent)
      ? 'iPad'
      : /Android/.test(userAgent)
        ? 'Android'
        : /Mac OS X|Macintosh/.test(userAgent)
          ? 'macOS'
          : /Windows/.test(userAgent)
            ? 'Windows'
            : /Linux/.test(userAgent)
              ? 'Linux'
              : '?'
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Firefox\//.test(userAgent)
      ? 'Firefox'
      : /Chrome\//.test(userAgent) && !/Chromium/.test(userAgent)
        ? 'Chrome'
        : /Safari\//.test(userAgent)
          ? 'Safari'
          : null
  return browser ? `${browser} · ${os}` : os
}

/** iPhone notifications require a home-screen-installed app. */
export function iosOutsideHomeScreen(): boolean {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
  const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
  return ios && !standalone
}

/**
 * The devices that receive pushes: this one, the account's others, and a test. Subscriptions belong
 * to devices, not accounts; another device's subscription says nothing about this one. What alerts
 * the account is `NotificationAlerts`, which works without any of this.
 */
export function PushDevices() {
  const availability = pushAvailability()
  const t = useTranslate()
  if (availability === 'insecure') return <Banner tone="info">{t('push.insecure')}</Banner>
  if (availability === 'unsupported') {
    return <Banner tone="info">{t(iosOutsideHomeScreen() ? 'push.iosHomeScreen' : 'push.unsupported')}</Banner>
  }
  return (
    <div className="flex flex-col gap-4">
      <ThisDevice />
      <Devices />
      <PushTest />
    </div>
  )
}

/**
 * This-device subscription only for onboarding: full device lists and tests become useful with
 * multiple devices.
 */
export function PushEnrol() {
  const availability = pushAvailability()
  const t = useTranslate()
  if (availability === 'insecure') return <Banner tone="info">{t('push.insecure')}</Banner>
  if (availability === 'unsupported') {
    return <Banner tone="info">{t(iosOutsideHomeScreen() ? 'push.iosHomeScreen' : 'push.unsupported')}</Banner>
  }
  return <ThisDevice />
}

function ThisDevice() {
  const t = useTranslate()
  const { data: status } = usePushStatus(true)
  const { data: devices } = usePushDevices(true)
  const subscribe = useSubscribePush()
  const unsubscribe = useUnsubscribePush()
  const subscribed = Boolean(devices?.current && devices.devices.some((device) => device.endpoint === devices.current))
  const busy = subscribe.isPending || unsubscribe.isPending
  const error =
    subscribe.error instanceof Error ? subscribe.error.message : unsubscribe.error instanceof ApiRequestError ? unsubscribe.error.message : null

  return (
    <div className="flex flex-col gap-2">
      <SettingsGroup>
        <SettingsRow
          icon={<Bell size={16} />}
          title={t('push.thisDevice')}
          hint={t('push.description')}
          // Under the title rather than beside it: the state reads as a sentence and would be cut on a phone.
          detail={devices ? <Badge tone={subscribed ? 'positive' : 'neutral'}>{t(subscribed ? 'push.status.on' : 'push.status.off')}</Badge> : null}
        >
          {subscribed ? (
            <Button variant="secondary" size="sm" icon={<BellOff size={15} className="roomy:size-4" />} disabled={busy} onClick={() => unsubscribe.mutate()}>
              {t('push.disable')}
            </Button>
          ) : (
            <Button size="sm" icon={<Bell size={15} className="roomy:size-4" />} disabled={busy || !status} onClick={() => status && subscribe.mutate(status.publicKey)}>
              {t('push.enable')}
            </Button>
          )}
        </SettingsRow>
      </SettingsGroup>
      {error ? <Banner>{error}</Banner> : null}
    </div>
  )
}

function Devices() {
  const t = useTranslate()
  const { data } = usePushDevices(true)
  const remove = useRemovePushDevice()
  if (!data) return null
  return (
    <SettingsGroup title={t('push.devices.title')} count={data.devices.length} hint={t('push.devices.hint')}>
      {data.devices.length === 0 ? (
        <li className="px-5 py-4 text-sm text-ink-faint">{t('push.devices.none')}</li>
      ) : data.devices.map((device: PushDeviceDto) => (
        <SettingsRow
          key={device.endpoint}
          icon={<Smartphone size={16} />}
          title={<>{describeDevice(device.userAgent)}{device.endpoint === data.current ? <Badge tone="accent">{t('push.devices.current')}</Badge> : null}</>}
          detail={t('push.devices.meta', { service: SERVICES[device.service], date: formatDate(device.createdAt) })}
        >
          <IconButton size="sm" label={t('push.devices.remove')} disabled={remove.isPending} onClick={() => remove.mutate(device.endpoint)}>
            <Trash2 size={14} />
          </IconButton>
        </SettingsRow>
      ))}
    </SettingsGroup>
  )
}

function PushTest() {
  const t = useTranslate()
  const [delay, setDelay] = useState('10')
  const send = useSendPushTest()
  const { data: test } = usePushTest(send.data?.id ?? null)
  const waiting = send.data && !test?.deliveries
  return (
    <SettingsGroup>
      <SettingsRow icon={<BellRing size={16} />} title={t('push.test.title')} hint={t('push.test.hint')}>
        <Select
          className="w-32"
          placeholder={t('push.test.delay')}
          value={delay}
          onChange={setDelay}
          options={[
            { value: '0', label: t('push.test.now') },
            { value: '10', label: t('push.test.seconds', { count: 10 }) },
            { value: '30', label: t('push.test.seconds', { count: 30 }) },
          ]}
        />
        <IconButton label={t('push.test.send')} disabled={send.isPending || Boolean(waiting)} onClick={() => send.mutate(Number(delay))}>
          <Send size={15} />
        </IconButton>
      </SettingsRow>
      {/* The outcome stays under the row that asked for it, in the same card. */}
      {waiting || test?.deliveries || send.isError ? (
        <li className="flex flex-col gap-2 px-5 py-3">
          {waiting ? <p role="status" className="text-sm text-ink-soft">{t('push.test.waiting', { seconds: Math.max(0, Math.round(((send.data?.sendAt ?? 0) - Date.now()) / 1000)) })}</p> : null}
          {test?.deliveries ? <Deliveries deliveries={test.deliveries} /> : null}
          {send.isError ? <Banner>{send.error.message}</Banner> : null}
        </li>
      ) : null}
    </SettingsGroup>
  )
}

function Deliveries({ deliveries }: { deliveries: PushDeliveryDto[] }) {
  const t = useTranslate()
  const { data } = usePushDevices(true)
  if (deliveries.length === 0) return <Banner tone="caution">{t('push.test.noDevice')}</Banner>
  const label = (endpoint: string) => describeDevice(data?.devices.find((device) => device.endpoint === endpoint)?.userAgent ?? null)
  return (
    <ul className="flex flex-col gap-1.5 text-sm">
      {deliveries.map((delivery) => (
        <li key={delivery.endpoint} className="flex flex-wrap items-center gap-2">
          <Badge tone={delivery.outcome === 'sent' ? 'positive' : 'critical'}>{t(`push.test.outcome.${delivery.outcome}`)}</Badge>
          <span className="text-ink-soft">{delivery.outcome === 'removed' ? SERVICES[delivery.service] : label(delivery.endpoint)}</span>
          {delivery.reason ? <span className="text-xs text-ink-faint">{delivery.status ? `${delivery.status} · ` : ''}{delivery.reason}</span> : null}
        </li>
      ))}
    </ul>
  )
}

/**
 * Where each kind lives, which is how the switches are grouped: a question waits in Activity until
 * answered, a finished session shows there as unread, a message stays in Notifications. A switch
 * only decides whether it also alerts; the place keeps it either way.
 */
export type AlertGroup = 'questions' | 'sessions' | 'messages'

/** `admin`: only administrators receive this kind, so only they see its switch. `noToast`: it never shows one. */
export const KINDS: Array<{ kind: NotificationKind; label: MessageKey; hint: MessageKey; group: AlertGroup; admin?: boolean; noToast?: boolean }> = [
  { kind: 'decision', label: 'push.prefs.decision', hint: 'push.prefs.decision.hint', group: 'questions' },
  { kind: 'cliRequest', label: 'push.prefs.cliRequest', hint: 'push.prefs.cliRequest.hint', group: 'questions' },
  { kind: 'turnCompleted', label: 'push.prefs.turnCompleted', hint: 'push.prefs.turnCompleted.hint', group: 'sessions', noToast: true },
  { kind: 'notice', label: 'push.prefs.notice', hint: 'push.prefs.notice.hint', group: 'messages' },
  { kind: 'pullRequest', label: 'push.prefs.pullRequest', hint: 'push.prefs.pullRequest.hint', group: 'messages' },
  { kind: 'scheduleFailed', label: 'push.prefs.scheduleFailed', hint: 'push.prefs.scheduleFailed.hint', group: 'messages' },
  { kind: 'usageLimit', label: 'push.prefs.usageLimit', hint: 'push.prefs.usageLimit.hint', group: 'messages' },
  { kind: 'sessionMemory', label: 'push.prefs.sessionMemory', hint: 'push.prefs.sessionMemory.hint', group: 'messages' },
  { kind: 'browserSite', label: 'push.prefs.browserSite', hint: 'push.prefs.browserSite.hint', group: 'messages' },
  { kind: 'terminal', label: 'push.prefs.terminal', hint: 'push.prefs.terminal.hint', group: 'messages' },
  { kind: 'credentialExpiry', label: 'push.prefs.credentialExpiry', hint: 'push.prefs.credentialExpiry.hint', group: 'messages', admin: true },
  { kind: 'update', label: 'push.prefs.update', hint: 'push.prefs.update.hint', group: 'messages', admin: true },
  { kind: 'storage', label: 'push.prefs.storage', hint: 'push.prefs.storage.hint', group: 'messages', admin: true },
  { kind: 'serverMemory', label: 'push.prefs.serverMemory', hint: 'push.prefs.serverMemory.hint', group: 'messages', admin: true },
]

/** Each group names the place that keeps its kinds, with that place's own rail icon. */
export const GROUPS: Array<{ id: AlertGroup; title: MessageKey; hint: MessageKey; place: { to: string; label: MessageKey; icon: ReactNode } }> = [
  { id: 'questions', title: 'push.prefs.group.questions', hint: 'push.prefs.group.questions.hint', place: { to: '/wall', label: 'shell.overview.heading', icon: <Activity size={13} className="roomy:size-3.5" /> } },
  { id: 'sessions', title: 'push.prefs.group.sessions', hint: 'push.prefs.group.sessions.hint', place: { to: '/wall', label: 'shell.overview.heading', icon: <Activity size={13} className="roomy:size-3.5" /> } },
  { id: 'messages', title: 'push.prefs.group.messages', hint: 'push.prefs.group.messages.hint', place: { to: '/notifications', label: 'notifications.page.title', icon: <Bell size={13} className="roomy:size-3.5" /> } },
]

/** A switch column's width, shared by its label above and its cells below so they line up. */
const CELL = 'flex w-14 shrink-0 justify-center sm:w-24'

/**
 * What alerts the account, as a grid: one row per kind, grouped by where it is kept, and one
 * column per place an alert shows up, in Sillage (a toast while it is open in front of you) and on
 * devices (a push on every subscribed one, except the one Sillage is open on). Turning a cell off
 * removes that alert only: the place keeps the item. Without push (Desktop) only the first column
 * exists, and finished turns, which never show a toast, have nothing to set.
 */
export function NotificationAlerts({ onDevices }: {
  /** Opens the devices tab, from the notice that no device receives pushes yet. */
  onDevices?: () => void
}) {
  const t = useTranslate()
  const webPush = useCapability('webPush')
  const { data: settings } = useUserSettings()
  const { data: user } = useCurrentUser()
  const watchPRs = useFeature('pullRequestWatch')
  const updateDevices = useUpdateNotificationPrefs()
  const updateToasts = useUpdateToastPrefs()
  const { data: devices } = usePushDevices(webPush)
  if (!settings) return null
  const prefs = settings.notifications
  const toasts = toastPrefs(settings)
  // Said once over every group, right above the switches: the card's border and the row's padding.
  const columns = (
    <div className="flex justify-end gap-1 pr-[1.3125rem] roomy:-mb-5 text-[0.6875rem] font-medium text-ink-faint sm:text-xs" data-alert-columns>
      <span className={CELL} title={t('push.prefs.column.app.hint')}>
        <span className="flex flex-col items-center gap-0.5 text-center sm:flex-row sm:gap-1 sm:whitespace-nowrap"><AppWindow size={13} />{t('push.prefs.column.app')}</span>
      </span>
      {webPush ? (
        <span className={CELL} title={t('push.prefs.column.devices.hint')}>
          <span className="flex flex-col items-center gap-0.5 text-center sm:flex-row sm:gap-1 sm:whitespace-nowrap"><Smartphone size={13} />{t('push.prefs.column.devices')}</span>
        </span>
      ) : null}
    </div>
  )
  return (
    <div className="flex flex-col gap-4" data-notification-alerts>
      {/* Nothing reaches a device until one subscribes: say so where the devices column is read. */}
      {webPush && devices && devices.devices.length === 0 && pushAvailability() === 'ok' ? (
        <Banner tone="info">
          <span className="block">{t('push.prefs.noDevice')}</span>
          {onDevices ? <Button className="mt-1.5" size="sm" variant="secondary" icon={<Smartphone size={14} />} onClick={onDevices}>{t('push.prefs.noDevice.open')}</Button> : null}
        </Banner>
      ) : null}
      {columns}
      {GROUPS.map((group) => {
        const rows = KINDS.filter((entry) => entry.group === group.id && (!entry.admin || user?.isAdmin) &&
          (webPush || !entry.noToast) && (entry.kind !== 'pullRequest' || watchPRs))
        if (rows.length === 0) return null
        return (
          <SettingsGroup key={group.id} title={t(group.title)} hint={t(group.hint)}
            // Where the items live, by the heading; the columns above say where the alerts show up.
            aside={
              <Link to={group.place.to} className="inline-flex min-w-0 items-center gap-1 rounded px-1 text-xs text-ink-faint transition-colors hover:text-ink" data-alert-place={group.id}>
                {group.place.icon}<span className="truncate">{t('push.prefs.keptIn', { place: t(group.place.label) })}</span>
              </Link>
            }>
            {rows.map((entry) => (
              <SettingsRow key={entry.kind} title={t(entry.label)} hint={t(entry.hint)}>
                <span className={CELL} data-alert-cell="app">
                  {entry.noToast
                    ? <span className="text-ink-faint" title={t('push.prefs.noToast')}><span aria-hidden="true">—</span><span className="sr-only">{t('push.prefs.noToast')}</span></span>
                    : <Switch checked={toasts[entry.kind]} label={t('push.prefs.cell', { kind: t(entry.label), place: t('push.prefs.column.app') })} onCheckedChange={(value) => updateToasts.mutate({ ...toasts, [entry.kind]: value })} />}
                </span>
                {webPush ? (
                  <span className={CELL} data-alert-cell="devices">
                    <Switch checked={prefs[entry.kind]} label={t('push.prefs.cell', { kind: t(entry.label), place: t('push.prefs.column.devices') })} onCheckedChange={(value) => updateDevices.mutate({ ...prefs, [entry.kind]: value })} />
                  </span>
                ) : null}
              </SettingsRow>
            ))}
          </SettingsGroup>
        )
      })}
      <SettingsGroup>
        <SettingsRow icon={<Volume2 size={16} />} title={t('push.prefs.sounds')} hint={t('push.prefs.sounds.hint')}>
          <Link to="/settings/sons" className="inline-flex h-11 items-center rounded-md border border-line px-3 text-sm font-medium text-ink transition-colors hover:border-line-strong md:h-9">
            {t('push.prefs.sounds.open')}
          </Link>
        </SettingsRow>
      </SettingsGroup>
    </div>
  )
}
