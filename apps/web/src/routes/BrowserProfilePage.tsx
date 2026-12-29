import { Download, Eraser, Globe, LoaderCircle, Pencil, Plus, Power, Trash2, Upload, UserRound } from 'lucide-react'
import { useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { BrowserFailure } from '../components/browser/BrowserErrorBanner'
import { BrowserPane } from '../components/browser/BrowserPane'
import { BrowserProfileDialog, ClearHistoryDialog, DeleteProfileDialog } from '../components/browser/BrowserProfileRow'
import { AddSiteDialog, BrowserProfileSites, ImportCookiesDialog } from '../components/browser/BrowserProfileSites'
import { DeskProfileSites } from '../components/browser/DeskProfileSites'
import { PageLoadError, PageLoading, PageNotFound, isNotFound } from '../components/PageLoading'
import { BarInfo, BarRow } from '../components/phone/PhoneScreen'
import { ProjectMark } from '../components/ProjectMark'
import { Badge, BarPiece, MenuItem, MenuSeparator, Page, PageBar, PageBody, PageNotice, Screen, ScreenHeader, ScrollArea, SideDot, TabStrip } from '../components/ui'
import { useBrowserHistoryCount, useBrowserProfile, useBrowserProfileSites, useCloseBrowser, useExportBrowserCookies } from '../lib/browsers'
import { useTranslate } from '../lib/i18n'
import { useTellSpace } from '../lib/nav-space'
import { usePhoneBack, useWaitingElsewhere } from '../lib/phone-nav'
import { useProjects } from '../lib/projects'
import { pushToast } from '../lib/toasts'
import { usePhoneLayout } from '../lib/viewport'
import type { BrowserProfileDto, ProjectDto } from '@sillage/protocol'

type View = 'browser' | 'sites'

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
  const setView = (value: View) => setSearch((params) => {
    if (value === 'browser') params.delete('tab')
    else params.set('tab', value)
    return params
  }, { replace: true })
  const { data: profile, isPending, error, refetch } = useBrowserProfile(profileId)
  const { data: projects = [] } = useProjects()
  const phone = usePhoneLayout()
  // The account's own profiles are in its settings, as is the way back from one that is not there.
  useTellSpace(profile?.projectId ? `project:${profile.projectId}` : isPending ? null : 'settings')
  const above = usePhoneBack({ to: profile?.projectId ? `/p/${profile.projectId}?section=browsers` : '/settings/navigateurs-sillage', label: t('browserProfiles.backToList') })
  const waiting = useWaitingElsewhere()
  if (isPending) return <PageLoading />
  if (!profile && !phone && !isNotFound(error)) return <PageLoadError retry={() => void refetch()} />
  if (!profile) return <PageNotFound title={t('browserProfiles.notFound')} back={{ to: '/settings/navigateurs-sillage', label: t('browserProfiles.backToList') }} />
  const project = projects.find((entry) => entry.id === profile.projectId)
  const scope = project ? t('browserProfiles.scope.project', { name: project.name }) : t('browserProfiles.scope.personal')

  if (!phone) return <DeskProfile key={profile.id} profile={profile} project={project} scope={scope} view={view} onView={setView} />
  return (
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
}

/** The window a key or « Plus » opened. */
type Asking = 'edit' | 'history' | 'delete' | 'site' | 'import' | null

function DeskProfile({ profile, project, scope, view, onView }: {
  profile: BrowserProfileDto
  project: ProjectDto | undefined
  scope: string
  view: View
  onView: (view: View) => void
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const [asking, setAsking] = useState<Asking>(null)
  // A followed site to open in the browser, from the other tab: the browser may have to start first.
  const [address, setAddress] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const close = useCloseBrowser()
  const exporter = useExportBrowserCookies(profile)
  const { data: pages } = useBrowserHistoryCount(profile.id, profile.canEdit)
  const { data: list } = useBrowserProfileSites(profile.id)
  const home = profile.projectId ? `/p/${profile.projectId}?section=browsers` : '/settings/navigateurs-sillage'
  const done = () => setAsking(null)
  const sites = view === 'sites'
  // An empty page asks for the first one in its middle: one main action at a time.
  const bare = sites && list?.sites.length === 0 && list.detected.length === 0

  return (
    <Page data-browser-profile-page="">
      <PageBar<View>
        mark={<Globe size={20} />}
        context={<>
          <BarPiece to={home}>{t('browserProfiles.settings.title')}</BarPiece>
          <BarPiece wide icon={project ? <ProjectMark project={project} size={12} /> : <UserRound size={12} />}>{project ? project.name : scope}</BarPiece>
        </>}
        belongs={t('browserProfiles.settings.title')}
        title={profile.name}
        hint={<>{profile.description ? <span className="mb-2 block font-medium text-ink">{profile.description}</span> : null}{t('browserProfiles.screenHint')}</>}
        tabs={[
          { value: 'browser', label: t('browserProfiles.view.browser') },
          {
            value: 'sites', label: t('browserProfiles.view.sites'), count: profile.sites.total || undefined,
            // Sites that need the person, signed out or stopped by a check, seen from either view.
            badge: profile.sites.attention > 0 ? <SideDot label={t('browserProfiles.sitesAttention.open', { count: profile.sites.attention })} color="var(--sg-caution)" /> : undefined,
          },
        ]}
        tab={view} onTab={onView} tabsLabel={t('browserProfiles.views')}
        keys={!sites ? running ? [{
          id: 'close', icon: <Power size={18} />, label: t('browser.closeProfile'), state: t('browserProfiles.desk.closeHint'), disabled: close.isPending,
          onSelect: () => close.mutate({ kind: 'profile', profileId: profile.id }), data: { 'data-browser-close': '' },
        }] : [] : profile.canEdit ? [
          // Whoever holds these cookies holds the accounts: the profile's editor only.
          { id: 'import', icon: <Upload size={18} />, label: t('browserCookies.import'), onSelect: () => setAsking('import'), data: { 'data-browser-cookies-import': '' } },
          {
            id: 'export', icon: exporter.isPending ? <LoaderCircle size={18} className="motion-safe:animate-spin" /> : <Download size={18} />, label: t('browserCookies.export'), busy: exporter.isPending,
            onSelect: () => { if (!exporter.isPending) exporter.mutate(undefined, { onSuccess: () => pushToast({ kind: 'said', about: 'browser-cookies', text: t('browserCookies.desk.exported') }, { ttlMs: 4000 }) }) },
            data: { 'data-browser-cookies-export': '' },
          },
        ] : []}
        more={profile.canEdit ? <>
          <MenuItem icon={<Pencil size={14} />} onSelect={() => setAsking('edit')}>{t('browserProfiles.desk.edit')}</MenuItem>
          <MenuItem icon={<Eraser size={14} />} disabled={!pages} onSelect={() => setAsking('history')}>
            {pages ? t(pages === 1 ? 'browserProfiles.desk.history.one' : 'browserProfiles.desk.history.other', { count: pages }) : t('browserProfiles.desk.history.none')}
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<Trash2 size={14} />} tone="critical" onSelect={() => setAsking('delete')}>{t('browserProfiles.desk.delete')}</MenuItem>
        </> : undefined}
        primary={sites && profile.canEdit && !bare ? { icon: <Plus size={16} />, label: t('browserSites.add'), onSelect: () => setAsking('site'), data: { 'data-browser-site-add': '' } } : null}
      />
      {close.error ? <PageNotice tone="critical">{t('browserProfiles.desk.closeFailed')}</PageNotice> : null}
      {exporter.error && sites ? <BrowserFailure error={exporter.error}><PageNotice tone="critical">{t('browserCookies.export.failed')}</PageNotice></BrowserFailure> : null}
      {sites ? (
        <PageBody width="manage">
          <DeskProfileSites profile={profile} onAdd={() => setAsking('site')} onOpen={(url) => { setAddress(url); onView('browser') }} />
        </PageBody>
      ) : (
        <BrowserPane target={{ kind: 'profile', profileId: profile.id }} onSites={() => onView('sites')} address={address} onAsked={() => setAddress(null)} onShown={setRunning} />
      )}
      {asking === 'edit' ? <BrowserProfileDialog projectId={profile.projectId} profile={profile} onClose={done} /> : null}
      {asking === 'site' ? <AddSiteDialog profileId={profile.id} suggestions={list?.detected ?? []} onClose={done} /> : null}
      {asking === 'import' ? <ImportCookiesDialog profileId={profile.id} onClose={done} /> : null}
      <ClearHistoryDialog profileId={profile.id} open={asking === 'history'} onClose={done} />
      <DeleteProfileDialog profile={profile} open={asking === 'delete'} onClose={done} onDeleted={() => { void navigate(home, { replace: true }) }} />
    </Page>
  )
}
