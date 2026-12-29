import { Check, Folder, FolderOutput, FolderTree, HardDrive, ShieldCheck } from 'lucide-react'
import { AdminOnly } from '../components/settings/AdminOnly'
import { Banner, EmptyState, PageState, Switch } from '../components/ui'
import { SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { ApiRequestError } from '../lib/api'
import { useAppSettings, useUpdateAppSettings } from '../lib/app-settings'
import { useTranslate } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'
import { usePhoneLayout } from '../lib/viewport'

/**
 * Whether Sillage's screens reach files outside projects: thread links and free explorer folders.
 * Instance-wide, so admin only; project folders and conversation outputs are not concerned.
 */
export function FilesSettingsPage() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const phone = usePhoneLayout()
  const query = useAppSettings()
  const { data: settings } = query
  const update = useUpdateAppSettings()

  if (me?.isAdmin !== true && !phone) return <AdminOnly page={t('settings.section.files')} text={t('files.adminOnly.description')} />
  if (me?.isAdmin !== true) {
    return (
      <EmptyState
        icon={<ShieldCheck size={22} />}
        title={t('sessions.adminOnly.title')}
        description={t('files.adminOnly.description')}
      />
    )
  }

  if (!phone) {
    const always = <><Check size={14} aria-hidden className="text-positive" />{t('files.always')}</>
    return (
      <>
        <SettingsHeader title={t('settings.section.files')} description={t('settings.section.files.description')} hint={t('files.agents')} />
        <PageState query={query} rows={3} tall titled failed={t('settings.loadError')}>
          {({ outsideFiles }) => (
            <SettingsGroup title={t('files.title')}>
              <SettingsRow icon={<Folder size={16} />} title={t('files.projects')} detail={t('files.projects.detail')} status={always} />
              <SettingsRow icon={<FolderOutput size={16} />} title={t('files.outputs')} detail={t('files.outputs.detail')} status={always} />
              <SettingsRow icon={<HardDrive size={16} />} title={t('files.outside.title')} hint={t('files.outside.short')} detail={t(outsideFiles === false ? 'files.outside.off' : 'files.outside.on')} save={update}>
                <Switch checked={outsideFiles !== false} disabled={update.isPending} label={t('files.outside.title')} onCheckedChange={(on) => update.mutate({ outsideFiles: on })} />
              </SettingsRow>
            </SettingsGroup>
          )}
        </PageState>
      </>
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
