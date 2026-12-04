import { PushControls } from '../components/PushControls'
import { SettingsHeader } from '../components/settings/SettingsKit'
import { useTranslate } from '../lib/i18n'

export function NotificationsSection() {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('settings.section.notifications')}
        description={t('settings.notifications.deviceScope')}
      />
      <PushControls />
    </div>
  )
}
