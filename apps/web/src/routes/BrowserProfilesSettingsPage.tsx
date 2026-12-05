import { Globe, Plus } from 'lucide-react'
import { useState } from 'react'
import { Button, EmptyState } from '../components/ui'
import { BrowserEngineNotice, BrowserProfileDialog, BrowserProfileRow } from '../components/browser/BrowserProfileRow'
import { SettingsGroup, SettingsHeader } from '../components/settings/SettingsKit'
import { useBrowserProfiles } from '../lib/browsers'
import { useTranslate } from '../lib/i18n'

/**
 * Settings › Sillage browsers: the account's browser profiles (card #215), browsers that Sillage
 * runs on the server and keeps signed in, without any extension. Its own section rather than a tab
 * beside the extension's: side by side, "your browsers" and "profiles" read as profiles of those
 * browsers, which they are not.
 */
export function BrowserProfilesSettingsPage() {
  const t = useTranslate()
  const [adding, setAdding] = useState(false)
  const { data: profiles } = useBrowserProfiles(null)
  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('browserProfiles.settings.title')}
        description={t('browserProfiles.settings.description')}
        hint={t('browserProfiles.about')}
        action={<Button size="sm" icon={<Plus size={14} />} onClick={() => setAdding(true)} data-browser-profile-add>{t('browserProfiles.add')}</Button>}
      />
      <div className="flex flex-col gap-4" data-browser-profile-list>
        <BrowserEngineNotice />
        {profiles === undefined ? null : profiles.length === 0 ? (
          <EmptyState icon={<Globe size={22} />} title={t('browserProfiles.empty')} description={t('browserProfiles.empty.personal')} />
        ) : (
          <SettingsGroup title={t('browserProfiles.personal')} count={profiles.length}>
            {profiles.map((profile) => <BrowserProfileRow key={profile.id} profile={profile} />)}
          </SettingsGroup>
        )}
      </div>
      {adding ? <BrowserProfileDialog projectId={null} onClose={() => setAdding(false)} /> : null}
    </div>
  )
}
