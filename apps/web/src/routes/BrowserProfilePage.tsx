import { Globe, ListChecks, MonitorPlay } from 'lucide-react'
import { useParams, useSearchParams } from 'react-router-dom'
import { BrowserPane } from '../components/browser/BrowserPane'
import { BrowserProfileSites } from '../components/browser/BrowserProfileSites'
import { BackLink } from '../components/BackLink'
import { NavColumnUnfoldButton } from '../components/NavColumnUnfoldButton'
import { PageLoading, PageNotFound } from '../components/PageLoading'
import { BarInfo, BarRow } from '../components/phone/PhoneScreen'
import { Badge, InfoHint, Screen, ScreenHeader, ScrollArea, Segmented, TabStrip } from '../components/ui'
import { useBrowserProfile } from '../lib/browsers'
import { useTranslate } from '../lib/i18n'
import { usePhoneBack, useWaitingElsewhere } from '../lib/phone-nav'
import { useProjects } from '../lib/projects'
import { useMediaQuery, usePhoneLayout } from '../lib/viewport'

/**
 * A browser profile's screen (card #215), in two views. The browser, live and under the person's
 * control, to sign in to the sites agents will use: opening it starts the browser, which closes by
 * itself once nobody watches and nothing uses it, its sign-ins kept on disk. The followed sites,
 * with what their last check found (`?tab=sites`, where notifications lead).
 */
export function BrowserProfilePage() {
  const t = useTranslate()
  const { profileId = '' } = useParams()
  const [search, setSearch] = useSearchParams()
  const view = search.get('tab') === 'sites' ? 'sites' : 'browser'
  const setView = (value: 'browser' | 'sites') => setSearch((params) => {
    if (value === 'browser') params.delete('tab')
    else params.set('tab', value)
    return params
  }, { replace: true })
  const { data: profile, isPending } = useBrowserProfile(profileId)
  const { data: projects = [] } = useProjects()
  // Named views where the header has room, else icons, with their names as tooltips.
  const named = useMediaQuery('(min-width: 640px)')
  const phone = usePhoneLayout()
  const above = usePhoneBack({ to: profile?.projectId ? `/p/${profile.projectId}?section=browsers` : '/settings/navigateurs-sillage', label: t('browserProfiles.backToList') })
  const waiting = useWaitingElsewhere()
  if (isPending) return <PageLoading />
  if (!profile) return <PageNotFound title={t('browserProfiles.notFound')} back={{ to: '/settings/navigateurs-sillage', label: t('browserProfiles.backToList') }} />
  const project = projects.find((entry) => entry.id === profile.projectId)
  const back = profile.projectId ? `/p/${profile.projectId}?section=browsers` : '/settings/navigateurs-sillage'
  const scope = project ? t('browserProfiles.scope.project', { name: project.name }) : t('browserProfiles.scope.personal')

  if (phone) return (
    <Screen data-browser-profile-page="">
      <ScreenHeader flow lined title={profile.name} detail={<span className="truncate">{profile.description ? `${scope} · ${profile.description}` : scope}</span>} back={above} waiting={waiting}
        actions={<BarInfo label={profile.name}>{t('browserProfiles.screenHint')}</BarInfo>}>
        <BarRow>
          <TabStrip look="segments" fill label={t('browserProfiles.views')} value={view} onChange={setView} items={[
            { value: 'browser', label: t('browserProfiles.view.browser') },
            {
              value: 'sites', label: t('browserProfiles.view.sites'),
              // Sites that need the person (signed out, stopped by a check) are counted in red, before the others.
              ...(profile.sites.attention > 0 ? { badge: <Badge tone="critical">{profile.sites.attention}</Badge> } : { count: profile.sites.total || undefined }),
            },
          ]} />
        </BarRow>
      </ScreenHeader>
      {view === 'browser' ? <BrowserPane target={{ kind: 'profile', profileId: profile.id }} onSites={() => setView('sites')} />
        : <ScrollArea contentClassName="px-3 pt-3 pb-4"><BrowserProfileSites profile={profile} /></ScrollArea>}
    </Screen>
  )
  return (
    <div className="flex h-full min-h-0 flex-col" data-browser-profile-page>
      <header className="flex min-h-14 shrink-0 items-center gap-2 border-b border-line bg-surface px-3">
        {/* Only a folded column needs a way back here. */}
        <NavColumnUnfoldButton />
        <BackLink to={back} label={t('browserProfiles.backToList')} className="size-11" />
        <Globe size={16} className="shrink-0 text-ink-faint" />
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="flex min-w-0 items-center gap-1 text-sm font-semibold">
            <span className="truncate">{profile.name}</span>
            <InfoHint label={profile.name} size={13}>{t('browserProfiles.screenHint')}</InfoHint>
          </h1>
          <span className="truncate text-xs text-ink-faint">
            {scope}
            {profile.description ? ` · ${profile.description}` : ''}
          </span>
        </div>
        <Segmented<'browser' | 'sites'>
          label={t('browserProfiles.views')}
          value={view}
          onChange={setView}
          options={[
            { value: 'browser', label: t('browserProfiles.view.browser'), icon: <MonitorPlay size={15} />, ...(named ? { text: t('browserProfiles.view.browser') } : {}) },
            {
              value: 'sites',
              label: t('browserProfiles.view.sites'),
              icon: <ListChecks size={15} />,
              ...(named ? { text: profile.sites.total ? `${t('browserProfiles.view.sites')} · ${profile.sites.total}` : t('browserProfiles.view.sites') } : {}),
            },
          ]}
        />
        {/* Sites needing the person (signed out, stopped by a check), visible from either view. */}
        {profile.sites.attention > 0 ? (
          <button type="button" onClick={() => setView('sites')} aria-label={t('browserProfiles.sitesAttention.open', { count: profile.sites.attention })} data-browser-sites-attention>
            <Badge tone="critical">{profile.sites.attention}</Badge>
          </button>
        ) : null}
      </header>
      {view === 'browser' ? <BrowserPane target={{ kind: 'profile', profileId: profile.id }} onSites={() => setView('sites')} /> : (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="mx-auto max-w-3xl p-4 md:p-6"><BrowserProfileSites profile={profile} /></div>
        </div>
      )}
    </div>
  )
}
