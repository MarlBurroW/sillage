import { FolderTree, ShieldCheck } from 'lucide-react'
import { Banner, EmptyState, Switch } from '../components/ui'
import { SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { ApiRequestError } from '../lib/api'
import { useAppSettings, useUpdateAppSettings } from '../lib/app-settings'
import { useTranslate } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'

/**
 * Whether Sillage's screens reach files outside projects: thread links and free explorer folders.
 * Instance-wide, so admin only; project folders and conversation outputs are not concerned.
 */
export function FilesSettingsPage() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const { data: settings } = useAppSettings()
  const update = useUpdateAppSettings()

  if (me?.isAdmin !== true) {
    return (
      <EmptyState
        icon={<ShieldCheck size={22} />}
        title={t('sessions.adminOnly.title')}
        description={t('files.adminOnly.description')}
      />
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader title={t('settings.section.files')} description={t('settings.section.files.description')} />
      <SettingsGroup>
        <SettingsRow icon={<FolderTree size={16} />} title={t('files.outside.title')} hint={t('files.outside.hint')}>
          <Switch
            checked={settings?.outsideFiles !== false}
            disabled={settings === undefined || update.isPending}
            label={t('files.outside.title')}
            onCheckedChange={(on) => update.mutate({ outsideFiles: on })}
          />
        </SettingsRow>
        {update.error instanceof ApiRequestError ? (
          <li className="px-5 py-4"><Banner tone="critical">{update.error.message}</Banner></li>
        ) : null}
      </SettingsGroup>
    </div>
  )
}
