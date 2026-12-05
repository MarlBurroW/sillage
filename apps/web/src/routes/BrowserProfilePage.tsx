import { ArrowLeft, Globe } from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'
import { BrowserPane } from '../components/browser/BrowserPane'
import { NavColumnUnfoldButton } from '../components/MobileNavigation'
import { PageLoading, PageNotFound } from '../components/PageLoading'
import { IconButton, InfoHint } from '../components/ui'
import { useBrowserProfile } from '../lib/browsers'
import { useTranslate } from '../lib/i18n'
import { useProjects } from '../lib/projects'

/**
 * A browser profile's screen (card #215): its browser, live and under the person's control, to
 * sign in to the sites agents will use. Opening the screen starts the browser; it closes by itself
 * once nobody watches and nothing uses it, its sign-ins kept on disk.
 */
export function BrowserProfilePage() {
  const t = useTranslate()
  const navigate = useNavigate()
  const { profileId = '' } = useParams()
  const { data: profile, isPending } = useBrowserProfile(profileId)
  const { data: projects = [] } = useProjects()
  if (isPending) return <PageLoading />
  if (!profile) return <PageNotFound title={t('browserProfiles.notFound')} back={{ to: '/settings/navigateur?tab=profils', label: t('browserProfiles.backToList') }} />
  const project = projects.find((entry) => entry.id === profile.projectId)
  const back = profile.projectId ? `/p/${profile.projectId}?section=browsers` : '/settings/navigateur?tab=profils'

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
      </header>
      <BrowserPane target={{ kind: 'profile', profileId: profile.id }} />
    </div>
  )
}
