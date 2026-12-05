import { ArrowLeft, Globe, ListChecks, MonitorPlay } from 'lucide-react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { BrowserPane } from '../components/browser/BrowserPane'
import { BrowserProfileSites } from '../components/browser/BrowserProfileSites'
import { NavColumnUnfoldButton } from '../components/MobileNavigation'
import { PageLoading, PageNotFound } from '../components/PageLoading'
import { Badge, IconButton, InfoHint, Segmented } from '../components/ui'
import { useBrowserProfile } from '../lib/browsers'
import { useTranslate } from '../lib/i18n'
import { useProjects } from '../lib/projects'
import { useMediaQuery } from '../lib/viewport'

/**
 * A browser profile's screen (card #215), in two views. The browser, live and under the person's
 * control, to sign in to the sites agents will use: opening it starts the browser, which closes by
 * itself once nobody watches and nothing uses it, its sign-ins kept on disk. The followed sites,
 * with what their last check found (`?tab=sites`, where notifications lead).
 */
export function BrowserProfilePage() {
  const t = useTranslate()
  const navigate = useNavigate()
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
  // Named views where the header has room; icons alone on a phone, with their names as tooltips.
  const named = useMediaQuery('(min-width: 640px)')
  if (isPending) return <PageLoading />
  if (!profile) return <PageNotFound title={t('browserProfiles.notFound')} back={{ to: '/settings/navigateurs-sillage', label: t('browserProfiles.backToList') }} />
  const project = projects.find((entry) => entry.id === profile.projectId)
  const back = profile.projectId ? `/p/${profile.projectId}?section=browsers` : '/settings/navigateurs-sillage'

  return (
    <div className="flex h-full min-h-0 flex-col" data-browser-profile-page>
      <header className="flex min-h-14 shrink-0 items-center gap-2 border-b border-line bg-surface px-3">
        {/* The shell's own bar carries the phone drawer here: only the folded column needs a way back. */}
        <NavColumnUnfoldButton />
        <IconButton label={t('browserProfiles.backToList')} onClick={() => navigate(back)}><ArrowLeft size={16} /></IconButton>
        <Globe size={16} className="shrink-0 text-ink-faint" />
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="flex min-w-0 items-center gap-1 text-sm font-semibold">
            <span className="truncate">{profile.name}</span>
            <InfoHint label={profile.name} size={13}>{t('browserProfiles.screenHint')}</InfoHint>
          </h1>
          <span className="truncate text-xs text-ink-faint">
            {project ? t('browserProfiles.scope.project', { name: project.name }) : t('browserProfiles.scope.personal')}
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
