import { useState } from 'react'
import { NotificationAlerts, PushDevices } from '../components/PushControls'
import { SettingsHeader } from '../components/settings/SettingsKit'
import { FeatureSwitch } from '../components/features/FeatureSwitch'
import { Tabs } from '../components/ui'
import { useTranslate } from '../lib/i18n'
import { useCapability } from '../lib/instance'
import { usePhoneLayout } from '../lib/viewport'
import { DeskNotifications } from '../components/settings/DeskNotifications'

type Tab = 'alerts' | 'devices'

/**
 * Notifications, said once for good: nothing Sillage tells the account is lost (messages stay in
 * Notifications, questions in Activity), and this page only chooses what also alerts, then which
 * devices receive pushes. Two tabs, so each list ends clearly; without push (Desktop) the devices
 * tab has nothing to hold and goes.
 */
export function NotificationsSection() {
  const t = useTranslate()
  const webPush = useCapability('webPush')
  const [tab, setTab] = useState<Tab>('alerts')
  if (!usePhoneLayout()) return <DeskNotifications />
  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('settings.section.notifications')}
        description={t(webPush ? 'settings.notifications.description' : 'settings.notifications.descriptionToasts')}
        hint={t(webPush ? 'settings.notifications.hint' : 'settings.notifications.hintToasts')}
      />
      {/* Pushes to the devices only: the toasts in the open app keep their own switches below. */}
      <FeatureSwitch id="phoneNotifications" />
      {webPush ? (
        <Tabs label={t('settings.section.notifications')} pinned="phone" value={tab} onChange={setTab}
          tabs={[{ value: 'alerts', label: t('settings.notifications.tab.alerts') }, { value: 'devices', label: t('settings.notifications.tab.devices') }]}>
          {tab === 'alerts' ? <NotificationAlerts onDevices={() => setTab('devices')} /> : <PushDevices />}
        </Tabs>
      ) : <NotificationAlerts />}
    </div>
  )
}
