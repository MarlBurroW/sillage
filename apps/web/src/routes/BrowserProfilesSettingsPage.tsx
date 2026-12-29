import { Globe, Plus, Search } from 'lucide-react'
import { useState } from 'react'
import { DEFAULT_SEARCH_ENGINE, SEARCH_ENGINES, type SearchEngine } from '@sillage/protocol'
import { Button, EmptyState, ListCard, PageState, Select } from '../components/ui'
import { BrowserEngineNotice, BrowserProfileDialog, BrowserProfileRow, useBrowserEngineAnswered } from '../components/browser/BrowserProfileRow'
import { HeaderAction, SettingsGroup, SettingsHeader, SettingsRow, SettingsStack } from '../components/settings/SettingsKit'
import { rowsAwaited, useAwaitedCount } from '../lib/awaited-count'
import { useBrowserProfiles } from '../lib/browsers'
import { useTranslate } from '../lib/i18n'
import { useUpdateSearchEngine, useUserSettings } from '../lib/user-settings'
import { usePhoneLayout } from '../lib/viewport'

const ENGINE_OPTIONS = (Object.keys(SEARCH_ENGINES) as SearchEngine[]).map((engine) => ({ value: engine, label: SEARCH_ENGINES[engine].name }))

/**
 * Settings › Sillage browsers: the account's browser profiles (card #215), browsers that Sillage
 * runs on the server and keeps signed in, without any extension. Its own section rather than a tab
 * beside the extension's: side by side, "your browsers" and "profiles" read as profiles of those
 * browsers, which they are not.
 */
export function BrowserProfilesSettingsPage() {
  const t = useTranslate()
  const [adding, setAdding] = useState(false)
  const phone = usePhoneLayout()
  const query = useBrowserProfiles(null)
  const { data: profiles } = query
  const count = useAwaitedCount('browserProfiles', profiles?.length)
  const answered = useBrowserEngineAnswered()
  const engine = useUserSettings().data?.searchEngine ?? DEFAULT_SEARCH_ENGINE
  const setEngine = useUpdateSearchEngine()
  const search = (
    <SettingsGroup title={phone ? undefined : t('browserProfiles.addressBar')}>
      <SettingsRow icon={<Search size={16} />} title={t('browserProfiles.searchEngine')} hint={t('browserProfiles.searchEngine.hint')} save={setEngine}>
        <Select<SearchEngine> className={phone ? undefined : 'desk-set-field'} placeholder={t('browserProfiles.searchEngine')} value={engine} options={ENGINE_OPTIONS} onChange={(value) => setEngine.mutate(value)} />
      </SettingsRow>
    </SettingsGroup>
  )
  if (!phone) return (
    <SettingsStack>
      <SettingsHeader title={t('browserProfiles.settings.title')} description={t('browserProfiles.settings.description')} hint={t('browserProfiles.about')}
        count={count}
        primary={profiles?.length === 0 ? null : { icon: <Plus size={16} />, label: t('browserProfiles.add'), onSelect: () => setAdding(true), data: { 'data-browser-profile-add': '' } }} />
      <BrowserEngineNotice />
      <PageState query={{ ...query, data: answered ? profiles : undefined }} titled tall rows={rowsAwaited('browserProfiles')} failed={t('browserProfiles.loadError')} icon={<Globe size={22} />}
        empty={profiles?.length === 0 && { title: t('browserProfiles.empty'), text: t('browserProfiles.empty.personal'), action: <Button size="sm" icon={<Plus size={16} />} onClick={() => setAdding(true)} data-browser-profile-add>{t('browserProfiles.add')}</Button> }}>
        {(profiles) => (
          <ListCard title={t('browserProfiles.personal')} data-browser-profile-list="">
            {profiles.map((profile) => <BrowserProfileRow key={profile.id} profile={profile} />)}
          </ListCard>
        )}
      </PageState>
      {/* Personal like the rest of this page: every browser this account drives, profiles or not. After the list, which would else push it. */}
      {(answered && profiles) || query.isError ? search : null}
      {adding ? <BrowserProfileDialog projectId={null} onClose={() => setAdding(false)} /> : null}
    </SettingsStack>
  )

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('browserProfiles.settings.title')}
        description={t('browserProfiles.settings.description')}
        hint={t('browserProfiles.about')}
        action={<HeaderAction icon={<Plus size={14} />} label={t('browserProfiles.add')} onClick={() => setAdding(true)} data-browser-profile-add />}
      />
      {/* Personal like the rest of this page: every browser this account drives, profiles or not. */}
      {search}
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
